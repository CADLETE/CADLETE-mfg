import { z } from 'zod';
import type { Request } from 'express';
import type { AppContext } from '../context';
import { appUrl } from '../config';
import type { Prisma } from '../generated/prisma/client';
import type { DocumentKind } from '../generated/prisma/enums';
import type { Db, Tx } from '../db';
import type { UserActor } from '../auth/actor';
import { requireUser } from '../auth/actor';
import { AppError, badRequest, conflict, notFound } from '../http/errors';
import { audit } from '../audit';
import { enqueue } from '../jobs/queue';
import { dec, money } from '../pricing/money';

/**
 * What happens to an order after it is placed, beyond its status: where it is
 * delivered, the documents that belong to it, the first-sample sign-off and
 * its shipments. Customer functions check that the order belongs to the
 * caller's company; staff functions are called behind a permission check.
 */

const uuid = z.string().uuid();

// ---------------------------------------------------------------- addresses

export const addressInput = z.object({
  name: z.string().trim().min(2).max(120),
  line1: z.string().trim().min(2).max(200),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(1).max(100),
  region: z.string().trim().max(100).optional(),
  postalCode: z.string().trim().max(20).optional(),
  country: z.string().trim().length(2).toUpperCase(),
  phone: z.string().trim().max(40).optional(),
});
export type AddressInput = z.infer<typeof addressInput>;

export const deliveryFields = {
  /** One of the company's saved addresses. */
  shippingAddressId: uuid.optional(),
  /** Or an address typed for this order only. */
  shippingAddress: addressInput.optional(),
  deliveryNote: z.string().trim().max(500).optional(),
};

/** The address an order ships to, copied so later edits to the address book do not rewrite history. */
export async function resolveShipping(
  db: Db | Tx,
  companyId: string,
  recipient: { name: string; phone?: string | null },
  input: { shippingAddressId?: string; shippingAddress?: AddressInput },
): Promise<Prisma.InputJsonValue | undefined> {
  if (input.shippingAddress) return input.shippingAddress;
  if (!input.shippingAddressId) return undefined;
  const a = await db.address.findFirst({ where: { id: input.shippingAddressId, companyId } });
  if (!a) throw notFound('Address');
  return {
    name: recipient.name,
    line1: a.line1,
    ...(a.line2 ? { line2: a.line2 } : {}),
    city: a.city,
    ...(a.region ? { region: a.region } : {}),
    ...(a.postalCode ? { postalCode: a.postalCode } : {}),
    country: a.country,
    ...(recipient.phone ? { phone: recipient.phone } : {}),
    ...(a.label ? { label: a.label } : {}),
  };
}

/** Once the goods are packed, the address is the dispatcher's to change, not the customer's. */
const DELIVERY_LOCKED = ['READY_TO_DISPATCH', 'SHIPPED', 'DELIVERED', 'COMPLETED', 'CANCELLED'];
export const deliveryEditable = (status: string) => !DELIVERY_LOCKED.includes(status);

async function ownedOrder(ctx: AppContext, me: UserActor, orderId: string) {
  if (!uuid.safeParse(orderId).success) throw notFound('Order');
  const o = await ctx.db.order.findFirst({ where: { id: orderId, companyId: { in: me.companyIds } } });
  if (!o) throw notFound('Order');
  return o;
}

export const deliveryBody = z
  .object(deliveryFields)
  .refine((b) => b.shippingAddressId || b.shippingAddress || b.deliveryNote !== undefined, { message: 'Nothing to change.' });

export async function updateDelivery(ctx: AppContext, req: Request, orderId: string, body: z.infer<typeof deliveryBody>) {
  const me = requireUser(req);
  const o = await ownedOrder(ctx, me, orderId);
  if (!deliveryEditable(o.status)) throw conflict('This order is already packed or on its way. Message us to change the delivery details.');
  const user = await ctx.db.user.findUniqueOrThrow({ where: { id: me.userId }, select: { name: true, phone: true } });
  const shipping = await resolveShipping(ctx.db, o.companyId, user, body);
  await ctx.db.$transaction(async (tx) => {
    await tx.order.update({
      where: { id: o.id },
      data: {
        ...(shipping !== undefined ? { shippingAddress: shipping } : {}),
        ...(body.deliveryNote !== undefined ? { deliveryNote: body.deliveryNote || null } : {}),
      },
    });
    await tx.orderEvent.create({
      data: { orderId: o.id, title: 'Delivery details updated by the customer', isInternal: true, actorUserId: me.userId },
    });
    await audit(tx, req, 'order.delivery_updated', 'Order', o.id);
  });
}

// ---------------------------------------------------------------- documents

export const DOCUMENT_LABEL: Record<DocumentKind, string> = {
  PURCHASE_ORDER: 'Purchase order',
  PROFORMA_INVOICE: 'Proforma invoice',
  INVOICE: 'Invoice',
  PACKING_LIST: 'Packing list',
  INSPECTION_REPORT: 'Inspection report',
  FIRST_ARTICLE_INSPECTION: 'First article inspection (FAI) report',
  CMM_REPORT: 'CMM report',
  DIMENSION_REPORT: 'Dimension report',
  MATERIAL_CERTIFICATE: 'Material certificate',
  CONFORMANCE_CERTIFICATE: 'Certificate of conformance',
  SAMPLE_MEDIA: 'Sample photo or video',
  PRODUCTION_MEDIA: 'Production photo or video',
  SHIPPING_DOCUMENT: 'Shipping document',
  OTHER: 'Other document',
};
const DOCUMENT_KINDS = Object.keys(DOCUMENT_LABEL) as [DocumentKind, ...DocumentKind[]];

type DocRow = Prisma.OrderDocumentGetPayload<object>;

async function documentDtos(db: Db | Tx, docs: DocRow[]) {
  const files = docs.length
    ? await db.fileAsset.findMany({
        where: { id: { in: docs.map((d) => d.fileId) }, deletedAt: null },
        select: { id: true, originalName: true, sizeBytes: true },
      })
    : [];
  const byId = new Map(files.map((f) => [f.id, f]));
  return docs
    .filter((d) => byId.has(d.fileId))
    .map((d) => ({
      id: d.id,
      kind: d.kind,
      label: DOCUMENT_LABEL[d.kind],
      title: d.title,
      fileId: d.fileId,
      fileName: byId.get(d.fileId)!.originalName,
      sizeBytes: byId.get(d.fileId)!.sizeBytes,
      sampleId: d.sampleId,
      eventId: d.eventId,
      fromCustomer: d.fromCustomer,
      visibleToCustomer: d.visibleToCustomer,
      createdAt: d.createdAt,
    }));
}

/** Documents, sample rounds and shipments of an order. Customers never get internal documents. */
export async function orderExtras(db: Db | Tx, orderId: string, forCustomer: boolean) {
  const [docs, samples, shipments] = await Promise.all([
    db.orderDocument.findMany({
      where: { orderId, ...(forCustomer ? { visibleToCustomer: true } : {}) },
      orderBy: { createdAt: 'asc' },
    }),
    db.orderSample.findMany({ where: { orderId }, orderBy: { round: 'asc' } }),
    db.shipment.findMany({ where: { orderId }, orderBy: { shippedAt: 'asc' } }),
  ]);
  const documents = await documentDtos(db, docs);
  // Photos and videos posted with a stage update, by update.
  const stageMedia: Record<string, typeof documents> = {};
  for (const d of documents) if (d.eventId) (stageMedia[d.eventId] ??= []).push(d);
  return {
    documents: documents.filter((d) => !d.sampleId && !d.eventId),
    stageMedia,
    samples: samples.map((s) => ({
      id: s.id,
      round: s.round,
      note: s.note,
      videoUrl: s.videoUrl,
      status: s.status,
      customerNote: s.customerNote,
      decidedAt: s.decidedAt,
      createdAt: s.createdAt,
      media: documents.filter((d) => d.sampleId === s.id),
    })),
    shipments: shipments.map((s) => ({
      id: s.id,
      carrier: s.carrier,
      trackingNumber: s.trackingNumber,
      trackingUrl: s.trackingUrl,
      shippedAt: s.shippedAt,
      deliveredAt: s.deliveredAt,
      note: s.note,
    })),
  };
}

/** A file can be attached to an order only if it belongs to the order's company. */
async function companyFile(db: Db | Tx, companyId: string, fileId: string) {
  const f = await db.fileAsset.findFirst({ where: { id: fileId, companyId, deletedAt: null } });
  if (!f) throw notFound('File');
  if (f.status === 'REJECTED') throw badRequest('This file could not be accepted.');
  return f;
}

export const customerDocumentBody = z.object({
  fileId: uuid,
  kind: z.enum(['PURCHASE_ORDER', 'OTHER']),
  title: z.string().trim().min(2).max(160).optional(),
});

export async function addCustomerDocument(ctx: AppContext, req: Request, orderId: string, body: z.infer<typeof customerDocumentBody>) {
  const me = requireUser(req);
  const o = await ownedOrder(ctx, me, orderId);
  const file = await companyFile(ctx.db, o.companyId, body.fileId);
  const doc = await ctx.db.$transaction(async (tx) => {
    const d = await tx.orderDocument.create({
      data: {
        orderId: o.id,
        kind: body.kind,
        title: body.title ?? (body.kind === 'PURCHASE_ORDER' ? `Purchase order${o.poNumber ? ` ${o.poNumber}` : ''}` : file.originalName),
        fileId: file.id,
        fromCustomer: true,
        uploadedById: me.userId,
      },
    });
    await tx.orderEvent.create({
      data: { orderId: o.id, title: `${DOCUMENT_LABEL[body.kind]} added by the customer`, isInternal: true, actorUserId: me.userId },
    });
    await audit(tx, req, 'order.document_added', 'OrderDocument', d.id, { orderId: o.id, kind: body.kind, by: 'customer' });
    return d;
  });
  return doc.id;
}

export const staffDocumentBody = z.object({
  fileId: uuid,
  kind: z.enum(DOCUMENT_KINDS),
  title: z.string().trim().min(2).max(160),
  visibleToCustomer: z.boolean().default(true),
});

export async function addStaffDocument(
  ctx: AppContext,
  req: Request,
  me: UserActor,
  orderId: string,
  body: z.infer<typeof staffDocumentBody>,
) {
  if (!uuid.safeParse(orderId).success) throw notFound('Order');
  const o = await ctx.db.order.findUnique({ where: { id: orderId } });
  if (!o) throw notFound('Order');
  const file = await companyFile(ctx.db, o.companyId, body.fileId);
  const doc = await ctx.db.$transaction(async (tx) => {
    const d = await tx.orderDocument.create({
      data: {
        orderId: o.id,
        kind: body.kind,
        title: body.title,
        fileId: file.id,
        visibleToCustomer: body.visibleToCustomer,
        uploadedById: me.userId,
      },
    });
    if (body.visibleToCustomer) {
      await tx.orderEvent.create({
        data: { orderId: o.id, title: `${DOCUMENT_LABEL[body.kind]} added`, note: body.title, actorUserId: me.userId },
      });
    }
    await audit(tx, req, 'order.document_added', 'OrderDocument', d.id, { orderId: o.id, kind: body.kind, by: 'staff' });
    return d;
  });
  return doc.id;
}

export async function removeStaffDocument(ctx: AppContext, req: Request, documentId: string) {
  if (!uuid.safeParse(documentId).success) throw notFound('Document');
  const d = await ctx.db.orderDocument.findUnique({ where: { id: documentId } });
  if (!d) throw notFound('Document');
  if (d.fromCustomer) throw conflict('A document the customer sent stays on the order.');
  await ctx.db.$transaction(async (tx) => {
    await tx.orderDocument.delete({ where: { id: d.id } });
    await audit(tx, req, 'order.document_removed', 'OrderDocument', d.id, { orderId: d.orderId, kind: d.kind });
  });
}

// ---------------------------------------------------------------- first-sample sign-off

const httpsUrl = z
  .string()
  .trim()
  .max(500)
  .url()
  .refine((u) => u.startsWith('https://'), 'The link must start with https://');

export const sampleBody = z.object({
  /** What the customer should look at and confirm. */
  note: z.string().trim().min(3).max(2000),
  /** A link to the sample video, when it is hosted elsewhere. */
  videoUrl: httpsUrl.optional(),
  /** Photos or video uploaded for this order (see POST /staff/files). */
  fileIds: z.array(uuid).max(12).default([]),
});

async function notifyPlacer(
  ctx: AppContext,
  tx: Tx,
  order: { id: string; reference: string; placedById: string },
  headline: string,
  note: string,
) {
  const user = await tx.user.findUnique({ where: { id: order.placedById } });
  if (!user) return;
  await enqueue(tx, 'email.send', {
    template: 'job-update',
    to: user.email,
    data: { name: user.name, reference: order.reference, headline, note, link: appUrl(ctx.config, 'client', `/order/?id=${order.id}`) },
  });
}

/** Staff show the first sample (or a reworked one) and hand the order to the customer for sign-off. */
// ---------------------------------------------------------------- stage updates

export const stageUpdateBody = z
  .object({
    /** What happened, in a few words: "Mold T1 shots", "Production 40% done", "Packed". */
    title: z.string().trim().min(2).max(160),
    note: z.string().trim().max(2000).optional(),
    videoUrl: httpsUrl.optional(),
    /** Photos uploaded for this order (see POST /staff/files). */
    fileIds: z.array(uuid).max(12).default([]),
  })
  .refine((b) => b.note || b.videoUrl || b.fileIds.length, 'Add a note, a photo or a video link.');

/**
 * Staff post a production update the customer sees on their order: a short
 * title, a note, photos and an optional video link. The person who placed
 * the order is emailed.
 */
export async function postStageUpdate(
  ctx: AppContext,
  req: Request,
  me: UserActor,
  orderId: string,
  body: z.infer<typeof stageUpdateBody>,
) {
  if (!uuid.safeParse(orderId).success) throw notFound('Order');
  const o = await ctx.db.order.findUnique({ where: { id: orderId } });
  if (!o) throw notFound('Order');
  if (['CANCELLED'].includes(o.status)) throw conflict('This order was cancelled.');
  const files: Awaited<ReturnType<typeof companyFile>>[] = [];
  for (const id of body.fileIds) files.push(await companyFile(ctx.db, o.companyId, id));
  return ctx.db.$transaction(async (tx) => {
    const e = await tx.orderEvent.create({
      data: { orderId: o.id, title: body.title, note: body.note ?? null, videoUrl: body.videoUrl ?? null, actorUserId: me.userId },
    });
    for (const f of files) {
      await tx.orderDocument.create({
        data: { orderId: o.id, eventId: e.id, kind: 'PRODUCTION_MEDIA', title: f.originalName, fileId: f.id, uploadedById: me.userId },
      });
    }
    await notifyPlacer(
      ctx,
      tx,
      o,
      `New update on your order: ${body.title}`,
      body.note ?? 'Photos from production are on your order page.',
    );
    await audit(tx, req, 'order.stage_update', 'Order', o.id, { eventId: e.id, photos: files.length, video: !!body.videoUrl });
    return { id: e.id };
  });
}

export async function postSample(ctx: AppContext, req: Request, me: UserActor, orderId: string, body: z.infer<typeof sampleBody>) {
  if (!uuid.safeParse(orderId).success) throw notFound('Order');
  const o = await ctx.db.order.findUnique({ where: { id: orderId }, include: { samples: { orderBy: { round: 'desc' }, take: 1 } } });
  if (!o) throw notFound('Order');
  if (['SHIPPED', 'DELIVERED', 'COMPLETED', 'CANCELLED'].includes(o.status)) throw conflict('This order is past the sample stage.');
  if (o.samples[0]?.status === 'WAITING') throw conflict('The customer has not answered the last sample yet.');
  if (!body.videoUrl && body.fileIds.length === 0) throw badRequest('Add a video link or at least one photo or video of the sample.');
  for (const fileId of body.fileIds) await companyFile(ctx.db, o.companyId, fileId);
  const round = (o.samples[0]?.round ?? 0) + 1;
  const sample = await ctx.db.$transaction(async (tx) => {
    const s = await tx.orderSample.create({
      data: { orderId: o.id, round, note: body.note, videoUrl: body.videoUrl ?? null, createdById: me.userId },
    });
    if (body.fileIds.length) {
      await tx.orderDocument.createMany({
        data: body.fileIds.map((fileId, i) => ({
          orderId: o.id,
          kind: 'SAMPLE_MEDIA' as const,
          title: `Sample ${round}, file ${i + 1}`,
          fileId,
          sampleId: s.id,
          uploadedById: me.userId,
        })),
      });
    }
    await tx.order.update({ where: { id: o.id }, data: { status: 'SAMPLE_APPROVAL' } });
    await tx.orderEvent.create({
      data: {
        orderId: o.id,
        status: 'SAMPLE_APPROVAL',
        title: round === 1 ? 'First sample ready for your approval' : `Sample ${round} ready for your approval`,
        note: body.note,
        actorUserId: me.userId,
      },
    });
    await notifyPlacer(
      ctx,
      tx,
      o,
      round === 1 ? 'Your first sample is ready to approve' : 'A new sample is ready to approve',
      `We have made ${round === 1 ? 'the first sample' : `sample ${round}`} of your order. Please look at it and approve it, or tell us what to change. Production of the full quantity starts after your approval.\n\n${body.note}`,
    );
    await audit(tx, req, 'order.sample_posted', 'OrderSample', s.id, { orderId: o.id, round });
    return s;
  });
  return { id: sample.id, round };
}

export const sampleDecisionBody = z
  .object({ decision: z.enum(['approve', 'changes']), note: z.string().trim().max(2000).optional() })
  .refine((b) => b.decision === 'approve' || (b.note?.length ?? 0) >= 3, { path: ['note'], message: 'Please say what should change.' });

export async function decideSample(
  ctx: AppContext,
  req: Request,
  orderId: string,
  sampleId: string,
  body: z.infer<typeof sampleDecisionBody>,
) {
  const me = requireUser(req);
  if (!me.emailVerified) throw new AppError(403, 'email_not_verified', 'Please confirm your email address before approving a sample.');
  const o = await ownedOrder(ctx, me, orderId);
  if (!uuid.safeParse(sampleId).success) throw notFound('Sample');
  const sample = await ctx.db.orderSample.findFirst({ where: { id: sampleId, orderId: o.id } });
  if (!sample) throw notFound('Sample');
  if (sample.status !== 'WAITING') throw conflict('This sample has already been answered.');
  const approved = body.decision === 'approve';
  await ctx.db.$transaction(async (tx) => {
    await tx.orderSample.update({
      where: { id: sample.id },
      data: {
        status: approved ? 'APPROVED' : 'CHANGES_REQUESTED',
        customerNote: body.note ?? null,
        decidedAt: new Date(),
        decidedById: me.userId,
      },
    });
    // Approval releases the run. A request for changes keeps the order at the sample stage, in CADLETE's hands.
    if (approved) await tx.order.update({ where: { id: o.id }, data: { status: 'PRODUCTION_SCHEDULED' } });
    await tx.orderEvent.create({
      data: {
        orderId: o.id,
        status: approved ? 'PRODUCTION_SCHEDULED' : null,
        title: approved ? `Sample ${sample.round} approved` : `Changes requested on sample ${sample.round}`,
        note: body.note ?? (approved ? 'Production of the full quantity is scheduled.' : null),
        actorUserId: me.userId,
      },
    });
    await enqueue(tx, 'email.send', {
      template: 'staff-notice',
      to: ctx.config.STAFF_NOTIFY_EMAIL,
      data: {
        subject: `${o.reference}: sample ${sample.round} ${approved ? 'approved' : 'needs changes'}`,
        lines: [`${me.name} ${approved ? 'approved' : 'asked for changes to'} sample ${sample.round}.`, ...(body.note ? [body.note] : [])],
        link: appUrl(ctx.config, 'staff', `/order/?id=${o.id}`),
      },
    });
    await audit(tx, req, 'order.sample_decided', 'OrderSample', sample.id, { orderId: o.id, decision: body.decision });
  });
}

// ---------------------------------------------------------------- shipments

export const shipmentBody = z.object({
  carrier: z.string().trim().min(2).max(80),
  trackingNumber: z.string().trim().max(80).optional(),
  trackingUrl: httpsUrl.optional(),
  shippedAt: z.coerce.date().optional(),
  note: z.string().trim().max(500).optional(),
  /** Also move the order to "Shipped" and email the customer. */
  markShipped: z.boolean().default(true),
});

export async function addShipment(ctx: AppContext, req: Request, me: UserActor, orderId: string, body: z.infer<typeof shipmentBody>) {
  if (!uuid.safeParse(orderId).success) throw notFound('Order');
  const o = await ctx.db.order.findUnique({ where: { id: orderId } });
  if (!o) throw notFound('Order');
  if (['COMPLETED', 'CANCELLED'].includes(o.status)) throw conflict('This order is closed.');
  const shippedAt = body.shippedAt ?? new Date();
  if (shippedAt.getTime() > Date.now() + 86_400_000) throw badRequest('The dispatch date is in the future.');
  const tracking = [body.carrier, body.trackingNumber ? `tracking number ${body.trackingNumber}` : null].filter(Boolean).join(', ');
  const shipment = await ctx.db.$transaction(async (tx) => {
    const s = await tx.shipment.create({
      data: {
        orderId: o.id,
        carrier: body.carrier,
        trackingNumber: body.trackingNumber ?? null,
        trackingUrl: body.trackingUrl ?? null,
        shippedAt,
        note: body.note ?? null,
        createdById: me.userId,
      },
    });
    const ship = body.markShipped && !['SHIPPED', 'DELIVERED'].includes(o.status);
    if (ship) await tx.order.update({ where: { id: o.id }, data: { status: 'SHIPPED' } });
    await tx.orderEvent.create({
      data: {
        orderId: o.id,
        status: ship ? 'SHIPPED' : null,
        title: ship ? 'Shipped' : 'Shipment added',
        note: `Sent with ${tracking}.${body.note ? ` ${body.note}` : ''}`,
        actorUserId: me.userId,
      },
    });
    if (ship) {
      await notifyPlacer(
        ctx,
        tx,
        o,
        'Your order is on its way',
        `Your order has been dispatched with ${tracking}.${body.trackingUrl ? `\nTrack it here: ${body.trackingUrl}` : ''}${body.note ? `\n\n${body.note}` : ''}`,
      );
    }
    await audit(tx, req, 'order.shipment_added', 'Shipment', s.id, { orderId: o.id, carrier: body.carrier });
    return s;
  });
  return shipment.id;
}

export async function markShipmentDelivered(ctx: AppContext, req: Request, me: UserActor, shipmentId: string, deliveredAt: Date | null) {
  if (!uuid.safeParse(shipmentId).success) throw notFound('Shipment');
  const s = await ctx.db.shipment.findUnique({ where: { id: shipmentId } });
  if (!s) throw notFound('Shipment');
  if (deliveredAt && deliveredAt.getTime() < s.shippedAt.getTime()) throw badRequest('The delivery date is before the dispatch date.');
  await ctx.db.$transaction(async (tx) => {
    await tx.shipment.update({ where: { id: s.id }, data: { deliveredAt } });
    await audit(tx, req, 'order.shipment_updated', 'Shipment', s.id, { deliveredAt, by: me.userId });
  });
}

// ---------------------------------------------------------------- payment terms

export const termsBody = z.object({
  /** Amount that must be received before production starts. 0 means credit terms: production may start. */
  amountDueNow: z.number().min(0).max(1_000_000_000),
  note: z.string().trim().min(3).max(500),
});

/**
 * Finance sets what must be paid before production for one order, for
 * example nothing up front for a customer on agreed credit terms. Every
 * change is written to the order's history and the audit log.
 */
export async function setOrderTerms(ctx: AppContext, req: Request, me: UserActor, orderId: string, body: z.infer<typeof termsBody>) {
  if (!uuid.safeParse(orderId).success) throw notFound('Order');
  const o = await ctx.db.order.findUnique({ where: { id: orderId } });
  if (!o) throw notFound('Order');
  if (['COMPLETED', 'CANCELLED'].includes(o.status)) throw conflict('This order is closed.');
  const due = money(dec(body.amountDueNow));
  if (due.gt(dec(o.grandTotal.toString()))) throw badRequest('The amount due before production cannot be more than the order total.');
  await ctx.db.$transaction(async (tx) => {
    await tx.order.update({ where: { id: o.id }, data: { amountDueNow: due.toFixed(2) } });
    await tx.orderEvent.create({
      data: { orderId: o.id, title: 'Payment terms updated', note: body.note, actorUserId: me.userId },
    });
    await audit(tx, req, 'order.terms_changed', 'Order', o.id, { from: o.amountDueNow.toString(), to: due.toFixed(2), note: body.note });
  });
}
