import { z } from 'zod';
import type { Request } from 'express';
import type { AppContext } from '../context';
import { appUrl } from '../config';
import type { Prisma } from '../generated/prisma/client';
import type { OrderStatus } from '../generated/prisma/enums';
import type { Tx } from '../db';
import { AppError, badRequest, conflict, forbidden, notFound } from '../http/errors';
import { nextReference } from '../references';
import { audit } from '../audit';
import { enqueue } from '../jobs/queue';
import { requireUser, ownerScope } from '../auth/actor';
import { dec, money } from '../pricing/money';
import { expireQuotes } from '../quotes/manage';
import { paymentTermsFor } from './terms';
import { toMinor, type ProviderPayment } from '../payments/provider';
import { addressInput, deliveryFields, resolveShipping } from './fulfilment';
import { assertMayOrder } from '../team/service';

const uuid = z.string().uuid();
const fmtMoney = (amount: { toString(): string }, currency: string) =>
  new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-GB', { style: 'currency', currency }).format(Number(amount.toString()));

export const STATUS_TITLES: Record<OrderStatus, string> = {
  CONFIRMED: 'Order confirmed',
  ENGINEERING_REVIEW: 'Engineering review',
  PROCUREMENT: 'Procurement',
  PRODUCTION_SCHEDULED: 'Production scheduled',
  SAMPLE_APPROVAL: 'Sample approval',
  IN_PRODUCTION: 'In production',
  QUALITY_INSPECTION: 'Quality inspection',
  READY_TO_DISPATCH: 'Ready to dispatch',
  SHIPPED: 'Shipped',
  DELIVERED: 'Delivered',
  COMPLETED: 'Completed',
  ON_HOLD: 'On hold',
  CANCELLED: 'Cancelled',
};

/** Everything a customer states when they confirm an order. Only `acceptTerms` is required. */
export const acceptBody = z
  .object({
    acceptTerms: z.literal(true, { message: 'Please accept the quotation terms.' }),
    poNumber: z.string().trim().max(80).optional(),
    ...deliveryFields,
    /** Who the invoice is made out to. Defaults to the company on the account. */
    billing: z
      .object({
        companyName: z.string().trim().min(2).max(160),
        taxId: z.string().trim().max(40).optional(),
        email: z.string().trim().email().max(254).optional(),
        address: z.string().trim().max(500).optional(),
      })
      .optional(),
    paymentRoute: z.enum(['ONLINE', 'BANK_TRANSFER', 'PURCHASE_ORDER']).optional(),
    /** The customer's purchase order document, uploaded beforehand. */
    poFileId: uuid.optional(),
  })
  .refine((b) => b.paymentRoute !== 'PURCHASE_ORDER' || !!b.poNumber, {
    path: ['poNumber'],
    message: 'Enter your purchase order number.',
  });
export { addressInput };

/** Customer approves an issued instant or firm quotation. Exactly one order
 * per quote (unique constraint), all inside one transaction. */
export async function acceptQuote(ctx: AppContext, req: Request, quoteId: string, body: z.infer<typeof acceptBody>) {
  const me = requireUser(req);
  if (me.userKind !== 'CUSTOMER') throw forbidden('Staff accounts cannot place orders.');
  if (!me.emailVerified) throw new AppError(403, 'email_not_verified', 'Please confirm your email address before approving a quotation.');
  const scope = ownerScope(req);
  if (!scope || !uuid.safeParse(quoteId).success) throw notFound('Quote');
  await expireQuotes(ctx.db);
  const quote = await ctx.db.quote.findFirst({
    where: { id: quoteId, ...scope },
    include: {
      versions: {
        where: { issuedAt: { not: null } },
        orderBy: { version: 'desc' },
        take: 1,
        include: { lineItems: { orderBy: { sortOrder: 'asc' } } },
      },
      quoteRequest: { include: { lead: true } },
    },
  });
  if (!quote) throw notFound('Quote');
  const existing = await ctx.db.order.findUnique({ where: { quoteId: quote.id } });
  if (existing) return existing; // idempotent: a double click returns the same order
  if (quote.status === 'EXPIRED') throw conflict('This quotation has expired. Ask us to revise it.');
  if (quote.status !== 'SENT') throw conflict('This quotation can no longer be accepted.');
  const v = quote.versions[0];
  if (!v) throw notFound('Quote');
  if (v.kind === 'PRELIMINARY_ESTIMATE')
    throw conflict('A preliminary estimate cannot be accepted. An engineer will send a confirmed quotation.');
  if (!quote.companyId) throw conflict('Sign in to accept this quotation.');
  await assertMayOrder(ctx, me, quote.companyId);

  if (body.paymentRoute === 'ONLINE' && !ctx.payments) {
    throw badRequest('Online payment is not available yet. Please choose bank transfer or purchase order.');
  }
  const [user, company] = await Promise.all([
    ctx.db.user.findUniqueOrThrow({ where: { id: me.userId }, select: { name: true, phone: true, email: true } }),
    ctx.db.company.findUniqueOrThrow({ where: { id: quote.companyId } }),
  ]);
  const shipping = await resolveShipping(ctx.db, quote.companyId, user, body);
  const billing = {
    companyName: body.billing?.companyName ?? (company.isPersonal ? user.name : company.name),
    taxId: body.billing?.taxId ?? company.taxId ?? undefined,
    email: body.billing?.email ?? user.email,
    address: body.billing?.address,
    country: company.country ?? undefined,
  };
  const poFile = body.poFileId
    ? await ctx.db.fileAsset.findFirst({ where: { id: body.poFileId, companyId: quote.companyId, deletedAt: null } })
    : null;
  if (body.poFileId && !poFile) throw notFound('File');

  // The company's agreed terms, else the standard ones.
  const terms = await paymentTermsFor(ctx.db, quote.companyId);
  const dueNow = money(dec(v.grandTotal.toString()).times(terms.advancePct).div(100));

  try {
    const order = await ctx.db.$transaction(async (tx) => {
      const o = await tx.order.create({
        data: {
          reference: await nextReference(tx, 'ORD'),
          quoteId: quote.id,
          quoteVersionId: v.id,
          quoteRequestId: quote.quoteRequestId,
          companyId: quote.companyId!,
          placedById: me.userId,
          currency: v.currency,
          grandTotal: v.grandTotal,
          amountDueNow: dueNow.toFixed(2),
          paymentDays: terms.paymentDays,
          poNumber: body.poNumber ?? null,
          paymentRoute: body.paymentRoute ?? null,
          shippingAddress: shipping,
          billing: billing as Prisma.InputJsonValue,
          deliveryNote: body.deliveryNote ?? null,
          ...(poFile
            ? {
                documents: {
                  create: {
                    kind: 'PURCHASE_ORDER' as const,
                    title: `Purchase order ${body.poNumber ?? ''}`.trim(),
                    fileId: poFile.id,
                    fromCustomer: true,
                    uploadedById: me.userId,
                  },
                },
              }
            : {}),
          items: {
            createMany: {
              data: v.lineItems.map((l) => ({
                sortOrder: l.sortOrder,
                kind: l.kind,
                title: l.title,
                description: l.description,
                quantity: l.quantity,
                unitPrice: l.unitPrice,
                total: l.total,
                fileId: l.fileId,
                specs: l.specs ?? undefined,
              })),
            },
          },
          events: {
            create: {
              status: 'CONFIRMED',
              title: 'Order confirmed',
              note: dueNow.gt(0) ? `${terms.termsNote} Amount due now: ${fmtMoney(dueNow, v.currency)}.` : null,
              actorUserId: me.userId,
            },
          },
        },
      });
      await tx.quote.update({ where: { id: quote.id }, data: { status: 'ACCEPTED', acceptedAt: new Date(), acceptedVersionId: v.id } });
      if (quote.quoteRequestId) {
        await tx.quoteRequest.update({ where: { id: quote.quoteRequestId }, data: { status: 'CONVERTED' } });
        // Other open quotes on the same request are superseded by this order.
        await tx.quote.updateMany({
          where: { quoteRequestId: quote.quoteRequestId, id: { not: quote.id }, status: { in: ['SENT', 'DRAFT'] } },
          data: { status: 'WITHDRAWN' },
        });
      }
      if (quote.quoteRequest?.leadId) await tx.lead.update({ where: { id: quote.quoteRequest.leadId }, data: { status: 'CUSTOMER' } });
      await tx.crmActivity.create({
        data: {
          leadId: quote.quoteRequest?.leadId,
          quoteRequestId: quote.quoteRequestId,
          quoteId: quote.id,
          actorUserId: me.userId,
          type: 'order.placed',
          summary: `Order ${o.reference} placed from ${quote.reference} v${v.version}.`,
        },
      });
      await enqueue(tx, 'email.send', {
        template: 'order-confirmed',
        to: me.email,
        data: {
          name: me.name,
          reference: o.reference,
          total: fmtMoney(v.grandTotal, v.currency),
          dueNow: fmtMoney(dueNow, v.currency),
          link: appUrl(ctx.config, 'client', `/order/?id=${o.id}`),
        },
      });
      await enqueue(tx, 'email.send', {
        template: 'staff-order-placed',
        to: ctx.config.STAFF_NOTIFY_EMAIL,
        data: {
          reference: o.reference,
          quote: quote.reference,
          customer: me.name,
          total: fmtMoney(v.grandTotal, v.currency),
          link: appUrl(ctx.config, 'staff', `/order/?id=${o.id}`),
        },
      });
      await audit(tx, req, 'order.placed', 'Order', o.id, { quoteId: quote.id, version: v.version, total: v.grandTotal.toString() });
      return o;
    });
    return order;
  } catch (err: any) {
    // Lost a race with a concurrent accept: return the order that won.
    if (err?.code === 'P2002') return ctx.db.order.findUniqueOrThrow({ where: { quoteId: quote.id } });
    throw err;
  }
}

// ---------------------------------------------------------------- payments

export async function createPaymentIntent(ctx: AppContext, req: Request, orderId: string) {
  const me = requireUser(req);
  if (!uuid.safeParse(orderId).success) throw notFound('Order');
  const order = await ctx.db.order.findFirst({ where: { id: orderId, companyId: { in: me.companyIds } } });
  if (!order) throw notFound('Order');
  if (!ctx.payments) {
    throw new AppError(503, 'payments_unavailable', 'Online payment is not available yet. Our team will send you bank transfer details.');
  }
  const outstanding = money(dec(order.amountDueNow.toString()).minus(order.amountPaid.toString()));
  if (outstanding.lte(0)) throw conflict('Nothing is due on this order right now.');
  // Reuse an open intent for the same amount instead of creating duplicates.
  const open = await ctx.db.payment.findFirst({
    where: { orderId: order.id, status: 'CREATED', provider: ctx.payments.name, amount: outstanding.toFixed(2) },
    orderBy: { createdAt: 'desc' },
  });
  let providerOrderId = open?.providerOrderId ?? null;
  if (!providerOrderId) {
    const created = await ctx.payments.createOrder({
      amountMinor: toMinor(outstanding.toFixed(2)),
      currency: order.currency,
      receipt: order.reference,
      notes: { orderId: order.id },
    });
    providerOrderId = created.providerOrderId;
    await ctx.db.payment.create({
      data: { orderId: order.id, provider: ctx.payments.name, providerOrderId, amount: outstanding.toFixed(2), currency: order.currency },
    });
    await audit(ctx.db, req, 'payment.intent_created', 'Order', order.id, { providerOrderId, amount: outstanding.toFixed(2) });
  }
  return {
    provider: ctx.payments.name,
    keyId: ctx.payments.publicKey,
    providerOrderId,
    amountMinor: toMinor(outstanding.toFixed(2)),
    currency: order.currency,
    reference: order.reference,
    customer: { name: me.name, email: me.email },
  };
}

/** Applies a captured provider payment exactly once. Used by both the checkout
 * callback and the webhook, so whichever arrives first wins and the other is a no-op. */
async function applyCapture(ctx: AppContext, tx: Tx, req: Request | null, pp: ProviderPayment) {
  const payment = await tx.payment.findUnique({ where: { providerOrderId: pp.orderId }, include: { order: true } });
  if (!payment) throw notFound('Payment');
  if (payment.status === 'CAPTURED') return { applied: false, payment };
  if (pp.currency !== payment.currency || pp.amountMinor !== toMinor(payment.amount.toString())) {
    // Written through the main client, not `tx`: the transaction is rolled back
    // by the error below, and the evidence of the mismatch must survive it.
    await audit(ctx.db, req, 'payment.amount_mismatch', 'Payment', payment.id, {
      expected: payment.amount.toString(),
      receivedMinor: pp.amountMinor,
      currency: pp.currency,
    });
    throw new AppError(409, 'payment_mismatch', 'The payment amount did not match the order. Our team has been notified.');
  }
  await tx.payment.update({
    where: { id: payment.id },
    data: { status: 'CAPTURED', providerPaymentId: pp.id, method: pp.method, capturedAt: new Date() },
  });
  const paid = money(dec(payment.order.amountPaid.toString()).plus(payment.amount.toString()));
  const fully = paid.gte(dec(payment.order.grandTotal.toString()));
  await tx.order.update({
    where: { id: payment.orderId },
    data: { amountPaid: paid.toFixed(2), paymentStatus: fully ? 'PAID' : 'PARTIALLY_PAID' },
  });
  await tx.orderEvent.create({
    data: {
      orderId: payment.orderId,
      title: 'Payment received',
      note: `${fmtMoney(payment.amount, payment.currency)} received${pp.method ? ` by ${pp.method}` : ''}.`,
    },
  });
  const user = await tx.user.findUnique({ where: { id: payment.order.placedById } });
  if (user) {
    await enqueue(tx, 'email.send', {
      template: 'payment-received',
      to: user.email,
      data: {
        name: user.name,
        reference: payment.order.reference,
        amount: fmtMoney(payment.amount, payment.currency),
        link: appUrl(ctx.config, 'client', `/order/?id=${payment.orderId}`),
      },
    });
  }
  await audit(tx, req, 'payment.captured', 'Payment', payment.id, { orderId: payment.orderId, providerPaymentId: pp.id });
  return { applied: true, payment };
}

export const verifyBody = z.object({
  razorpay_order_id: z.string().min(1).max(100),
  razorpay_payment_id: z.string().min(1).max(100),
  razorpay_signature: z.string().min(1).max(200),
});

export async function verifyCheckout(ctx: AppContext, req: Request, orderId: string, body: z.infer<typeof verifyBody>) {
  const me = requireUser(req);
  if (!ctx.payments) throw new AppError(503, 'payments_unavailable', 'Online payment is not available.');
  if (!uuid.safeParse(orderId).success) throw notFound('Order');
  const payment = await ctx.db.payment.findFirst({
    where: { providerOrderId: body.razorpay_order_id, orderId, order: { companyId: { in: me.companyIds } } },
  });
  if (!payment) throw notFound('Payment');
  if (
    !ctx.payments.verifyCheckoutSignature({
      providerOrderId: body.razorpay_order_id,
      providerPaymentId: body.razorpay_payment_id,
      signature: body.razorpay_signature,
    })
  ) {
    await audit(ctx.db, req, 'payment.signature_invalid', 'Payment', payment.id);
    throw badRequest('Payment verification failed.');
  }
  // The browser callback alone is never trusted: confirm with the provider.
  const pp = await ctx.payments.fetchPayment(body.razorpay_payment_id);
  if (pp.orderId !== body.razorpay_order_id) throw badRequest('Payment verification failed.');
  if (pp.status !== 'captured') return { status: pp.status === 'failed' ? 'failed' : 'pending' };
  await ctx.db.$transaction((tx) => applyCapture(ctx, tx, req, pp));
  return { status: 'captured' };
}

/** Webhook entry point: signature-checked, stored once, processed idempotently. */
export async function handleRazorpayWebhook(
  ctx: AppContext,
  raw: Buffer,
  signature: string | undefined,
  eventIdHeader: string | undefined,
) {
  if (!ctx.payments || !ctx.payments.verifyWebhook(raw, signature))
    throw new AppError(400, 'invalid_signature', 'Invalid webhook signature.');
  const evt = JSON.parse(raw.toString('utf8')) as any;
  const eventId = eventIdHeader || `${evt?.event}:${evt?.payload?.payment?.entity?.id ?? evt?.created_at}`;
  try {
    await ctx.db.webhookEvent.create({ data: { provider: 'razorpay', eventId, type: String(evt?.event ?? 'unknown'), payload: evt } });
  } catch (err: any) {
    if (err?.code === 'P2002') return { duplicate: true };
    throw err;
  }
  let outcome = 'ignored';
  if (evt?.event === 'payment.captured' || evt?.event === 'order.paid') {
    const e = evt.payload?.payment?.entity;
    if (e?.order_id) {
      try {
        const r = await ctx.db.$transaction((tx) =>
          applyCapture(ctx, tx, null, {
            id: String(e.id),
            orderId: String(e.order_id),
            status: 'captured',
            amountMinor: Number(e.amount),
            currency: String(e.currency),
            method: e.method ?? null,
          }),
        );
        outcome = r.applied ? 'captured' : 'already_captured';
      } catch (err) {
        outcome = `error: ${(err as Error).message.slice(0, 200)}`;
      }
    }
  } else if (evt?.event === 'payment.failed') {
    const e = evt.payload?.payment?.entity;
    if (e?.order_id)
      await ctx.db.payment.updateMany({ where: { providerOrderId: String(e.order_id), status: 'CREATED' }, data: { status: 'FAILED' } });
    outcome = 'failed';
  }
  await ctx.db.webhookEvent.update({
    where: { provider_eventId: { provider: 'razorpay', eventId } },
    data: { processedAt: new Date(), outcome },
  });
  return { duplicate: false, outcome };
}

// ---------------------------------------------------------------- staff

export async function recordManualPayment(
  ctx: AppContext,
  req: Request,
  actorId: string,
  orderId: string,
  body: { amount: number; method: string; reference?: string },
) {
  if (!uuid.safeParse(orderId).success) throw notFound('Order');
  const order = await ctx.db.order.findUnique({ where: { id: orderId } });
  if (!order) throw notFound('Order');
  const amount = money(dec(body.amount));
  const paid = money(dec(order.amountPaid.toString()).plus(amount));
  if (paid.gt(dec(order.grandTotal.toString()))) throw badRequest('This payment would exceed the order total.');
  await ctx.db.$transaction(async (tx) => {
    await tx.payment.create({
      data: {
        orderId: order.id,
        provider: 'manual',
        amount: amount.toFixed(2),
        currency: order.currency,
        status: 'CAPTURED',
        method: body.method,
        reference: body.reference ?? null,
        recordedById: actorId,
        capturedAt: new Date(),
      },
    });
    await tx.order.update({
      where: { id: order.id },
      data: { amountPaid: paid.toFixed(2), paymentStatus: paid.gte(dec(order.grandTotal.toString())) ? 'PAID' : 'PARTIALLY_PAID' },
    });
    await tx.orderEvent.create({
      data: {
        orderId: order.id,
        title: 'Payment received',
        note: `${fmtMoney(amount, order.currency)} received by ${body.method}.`,
        actorUserId: actorId,
      },
    });
    await audit(tx, req, 'payment.recorded_manually', 'Order', order.id, {
      amount: amount.toFixed(2),
      method: body.method,
      reference: body.reference,
    });
  });
}

export async function updateOrderStatus(
  ctx: AppContext,
  req: Request,
  actorId: string,
  orderId: string,
  body: { status: OrderStatus; note?: string; internal?: boolean; notify?: boolean },
) {
  if (!uuid.safeParse(orderId).success) throw notFound('Order');
  const order = await ctx.db.order.findUnique({ where: { id: orderId } });
  if (!order) throw notFound('Order');
  if (['COMPLETED', 'CANCELLED'].includes(order.status) && body.status !== order.status) throw conflict('This order is closed.');
  await ctx.db.$transaction(async (tx) => {
    await tx.order.update({ where: { id: order.id }, data: { status: body.status } });
    await tx.orderEvent.create({
      data: {
        orderId: order.id,
        status: body.status,
        title: STATUS_TITLES[body.status],
        note: body.note ?? null,
        isInternal: !!body.internal,
        actorUserId: actorId,
      },
    });
    if (body.notify && !body.internal) {
      const user = await tx.user.findUnique({ where: { id: order.placedById } });
      if (user) {
        await enqueue(tx, 'email.send', {
          template: 'order-status',
          to: user.email,
          data: {
            name: user.name,
            reference: order.reference,
            status: STATUS_TITLES[body.status],
            note: body.note ?? '',
            link: appUrl(ctx.config, 'client', `/order/?id=${order.id}`),
          },
        });
      }
    }
    await audit(tx, req, 'order.status_changed', 'Order', order.id, { from: order.status, to: body.status });
  });
}
