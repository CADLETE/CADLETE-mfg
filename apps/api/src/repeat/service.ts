import { z } from 'zod';
import type { Request } from 'express';
import type { AppContext } from '../context';
import { appUrl } from '../config';
import type { Prisma } from '../generated/prisma/client';
import type { UserActor } from '../auth/actor';
import { requireUser } from '../auth/actor';
import { AppError, badRequest, conflict, notFound } from '../http/errors';
import { nextReference } from '../references';
import { audit } from '../audit';
import { enqueue } from '../jobs/queue';
import { assignOnSubmit } from '../ownership/service';
import { dec, money } from '../pricing/money';
import { loadCommercialSettings } from '../pricing/engine';
import { normalizeEmail } from '../auth/service';

/**
 * Repeat parts. Once CADLETE has made a part for a customer, a price can be
 * agreed for ordering it again: a short price list by quantity, a production
 * time and a date the agreement runs to. The customer then orders the part
 * at that price without waiting for a new quotation.
 *
 * Rules (docs/quoting-sop.md, "Repeat parts"):
 *  - Only a part from a job that became an order can get a repeat price.
 *  - Only staff who may approve quotations set or change a repeat price: it
 *    is a standing offer, so it carries the same authority as an approval.
 *  - An order from a repeat part goes through the normal quotation and
 *    confirmation steps, so tax, payment terms and documents work as usual.
 */

const uuid = z.string().uuid();

/** Job answers that belong to one order, not to the part. */
const ORDER_SPECIFIC_ANSWERS = ['neededBy', 'customerRef', 'targetPrice'];
/** How long a quotation raised from a repeat part stays open. Never past the agreement itself. */
const ORDER_QUOTE_DAYS = 14;

const priceBreak = z.object({
  minQty: z.number().int().min(1).max(10_000_000),
  unitPrice: z.number().positive().max(1_000_000_000),
});
export type PriceBreak = z.infer<typeof priceBreak>;

const priceBreaks = z
  .array(priceBreak)
  .min(1, 'Add at least one price.')
  .max(8)
  .refine((list) => list.every((b, i) => i === 0 || b.minQty > list[i - 1]!.minQty), 'Quantities must go up from one row to the next.')
  .refine((list) => list.every((b, i) => i === 0 || b.unitPrice <= list[i - 1]!.unitPrice), 'A larger quantity cannot cost more per part.');

const agreement = {
  partNumber: z.string().trim().max(80).nullable().optional(),
  priceBreaks,
  leadTimeDays: z.number().int().min(1).max(365).nullable().optional(),
  validUntil: z.coerce.date(),
  notes: z.string().trim().max(1000).nullable().optional(),
};

export const createBody = z.object({ requestItemId: uuid, currency: z.string().length(3).toUpperCase().default('INR'), ...agreement });
export const updateBody = z.object({ ...agreement, status: z.enum(['ACTIVE', 'RETIRED']) }).partial();
export const orderBody = z.object({ quantity: z.number().int().min(1).max(10_000_000), projectId: uuid.optional() });

type Row = Prisma.RepeatPartGetPayload<{ include: { service: { select: { slug: true; name: true } } } }>;

const breaksOf = (p: { priceBreaks: unknown }) => p.priceBreaks as PriceBreak[];

/** The price per part for a quantity: the last row whose minimum the quantity reaches. */
export function unitPriceFor(breaks: PriceBreak[], quantity: number): number | null {
  let price: number | null = null;
  for (const b of breaks) if (quantity >= b.minQty) price = b.unitPrice;
  return price;
}

async function fileSummaries(ctx: AppContext, parts: { fileId: string | null }[]) {
  const ids = [...new Set(parts.map((p) => p.fileId).filter((x): x is string => !!x))];
  const files = ids.length
    ? await ctx.db.fileAsset.findMany({
        where: { id: { in: ids }, deletedAt: null },
        include: { analysis: { select: { metrics: true } }, artifacts: { select: { kind: true } } },
      })
    : [];
  return new Map(
    files.map((f) => {
      const m = (f.analysis?.metrics ?? {}) as { bboxMm?: { size?: number[] }; boardWidthMm?: number; boardHeightMm?: number };
      return [
        f.id,
        {
          id: f.id,
          name: f.originalName,
          sizeMm: m.bboxMm?.size ?? (m.boardWidthMm && m.boardHeightMm ? [m.boardWidthMm, m.boardHeightMm] : null),
          previews: f.artifacts.map((a) => a.kind),
        },
      ] as const;
    }),
  );
}

function dto(p: Row, files: Awaited<ReturnType<typeof fileSummaries>>) {
  const breaks = breaksOf(p);
  return {
    id: p.id,
    name: p.name,
    partNumber: p.partNumber,
    service: p.service,
    file: p.fileId ? (files.get(p.fileId) ?? null) : null,
    currency: p.currency,
    priceBreaks: breaks.map((b) => ({ minQty: b.minQty, unitPrice: b.unitPrice.toFixed(2) })),
    minQuantity: breaks[0]?.minQty ?? 1,
    leadTimeDays: p.leadTimeDays,
    validUntil: p.validUntil,
    expired: p.validUntil.getTime() < Date.now(),
    notes: p.notes,
    status: p.status,
    updatedAt: p.updatedAt,
  };
}

const include = { service: { select: { slug: true, name: true } } } as const;

// ---------------------------------------------------------------- staff

export async function createRepeatPart(ctx: AppContext, req: Request, me: UserActor, body: z.infer<typeof createBody>) {
  const item = await ctx.db.quoteRequestItem.findUnique({
    where: { id: body.requestItemId },
    include: { quoteRequest: { include: { orders: { where: { status: { not: 'CANCELLED' } }, select: { id: true }, take: 1 } } } },
  });
  if (!item) throw notFound('Part');
  const r = item.quoteRequest;
  if (!r.companyId) throw badRequest('This job does not belong to a customer account.');
  if (r.orders.length === 0) throw conflict('A repeat price can be set once the part has been ordered. This job has no order yet.');
  if (body.validUntil.getTime() <= Date.now()) throw badRequest('The agreement must run to a date in the future.');
  const existing = await ctx.db.repeatPart.findFirst({ where: { sourceItemId: item.id, status: 'ACTIVE' } });
  if (existing) throw conflict('This part already has a repeat price. Change that one instead.', { id: existing.id });

  const options = Object.fromEntries(
    Object.entries((r.options ?? {}) as Record<string, unknown>).filter(([k]) => !ORDER_SPECIFIC_ANSWERS.includes(k)),
  );
  const part = await ctx.db.$transaction(async (tx) => {
    const p = await tx.repeatPart.create({
      data: {
        companyId: r.companyId!,
        serviceId: r.serviceId,
        name: item.name,
        partNumber: body.partNumber ?? null,
        fileId: item.fileId,
        specification: { configuration: item.configuration ?? {}, options, note: item.note } as Prisma.InputJsonValue,
        sourceItemId: item.id,
        currency: body.currency,
        priceBreaks: body.priceBreaks as Prisma.InputJsonValue,
        leadTimeDays: body.leadTimeDays ?? null,
        validUntil: body.validUntil,
        notes: body.notes ?? null,
        createdById: me.userId,
      },
    });
    await audit(tx, req, 'repeat_part.created', 'RepeatPart', p.id, { companyId: p.companyId, priceBreaks: body.priceBreaks });
    return p;
  });
  return part.id;
}

export async function updateRepeatPart(ctx: AppContext, req: Request, me: UserActor, id: string, body: z.infer<typeof updateBody>) {
  if (!uuid.safeParse(id).success) throw notFound('Repeat part');
  const p = await ctx.db.repeatPart.findUnique({ where: { id } });
  if (!p) throw notFound('Repeat part');
  if (body.validUntil && body.validUntil.getTime() <= Date.now() && body.status !== 'RETIRED') {
    throw badRequest('The agreement must run to a date in the future.');
  }
  await ctx.db.$transaction(async (tx) => {
    await tx.repeatPart.update({
      where: { id: p.id },
      data: {
        ...(body.partNumber !== undefined ? { partNumber: body.partNumber } : {}),
        ...(body.priceBreaks ? { priceBreaks: body.priceBreaks as Prisma.InputJsonValue } : {}),
        ...(body.leadTimeDays !== undefined ? { leadTimeDays: body.leadTimeDays } : {}),
        ...(body.validUntil ? { validUntil: body.validUntil } : {}),
        ...(body.notes !== undefined ? { notes: body.notes } : {}),
        ...(body.status ? { status: body.status } : {}),
        updatedById: me.userId,
      },
    });
    // The old price list is kept in the audit log, so every past offer can be traced.
    await audit(tx, req, 'repeat_part.updated', 'RepeatPart', p.id, {
      before: { priceBreaks: p.priceBreaks, validUntil: p.validUntil, status: p.status },
      change: body,
    });
  });
}

export async function listRepeatPartsForStaff(ctx: AppContext, q: { companyId?: string; search?: string }) {
  const parts = await ctx.db.repeatPart.findMany({
    where: {
      ...(q.companyId ? { companyId: q.companyId } : {}),
      ...(q.search
        ? { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { partNumber: { contains: q.search, mode: 'insensitive' } }] }
        : {}),
    },
    include,
    orderBy: { updatedAt: 'desc' },
    take: 200,
  });
  const [files, companies] = await Promise.all([
    fileSummaries(ctx, parts),
    ctx.db.company.findMany({ where: { id: { in: [...new Set(parts.map((p) => p.companyId))] } }, select: { id: true, name: true } }),
  ]);
  return parts.map((p) => ({
    ...dto(p, files),
    company: companies.find((c) => c.id === p.companyId) ?? null,
    sourceItemId: p.sourceItemId,
  }));
}

// ---------------------------------------------------------------- customer

export async function listRepeatParts(ctx: AppContext, req: Request) {
  const me = requireUser(req);
  const parts = await ctx.db.repeatPart.findMany({
    where: { companyId: { in: me.companyIds }, status: 'ACTIVE' },
    include,
    orderBy: { name: 'asc' },
  });
  const files = await fileSummaries(ctx, parts);
  return parts.map((p) => dto(p, files));
}

/**
 * Orders a repeat part: raises a job with a firm quotation at the agreed
 * price, ready for the customer to confirm. Nothing is ordered until they
 * confirm it on the usual page.
 */
export async function orderRepeatPart(ctx: AppContext, req: Request, id: string, body: z.infer<typeof orderBody>) {
  const me = requireUser(req);
  if (me.userKind !== 'CUSTOMER') throw new AppError(403, 'forbidden', 'Staff accounts cannot place orders.');
  if (!uuid.safeParse(id).success) throw notFound('Repeat part');
  const part = await ctx.db.repeatPart.findFirst({ where: { id, companyId: { in: me.companyIds }, status: 'ACTIVE' }, include });
  if (!part) throw notFound('Repeat part');
  if (part.validUntil.getTime() < Date.now()) throw conflict('This price agreement has run out. Ask us for an updated price.');
  const breaks = breaksOf(part);
  const unit = unitPriceFor(breaks, body.quantity);
  if (unit === null) throw badRequest(`The smallest order for this part is ${breaks[0]!.minQty.toLocaleString('en-GB')}.`);
  if (body.projectId) {
    const project = await ctx.db.project.findFirst({ where: { id: body.projectId, companyId: part.companyId } });
    if (!project) throw notFound('Project');
  }

  const [user, company, commercial] = await Promise.all([
    ctx.db.user.findUniqueOrThrow({ where: { id: me.userId } }),
    ctx.db.company.findUniqueOrThrow({ where: { id: part.companyId } }),
    loadCommercialSettings(ctx.db),
  ]);
  const spec = (part.specification ?? {}) as {
    configuration?: Record<string, unknown>;
    options?: Record<string, unknown>;
    note?: string | null;
  };
  const country = company.country?.toUpperCase();
  const taxRule = country ? commercial.taxRules.find((t) => t.country.toUpperCase() === country) : undefined;
  const subtotal = money(dec(body.quantity).times(unit));
  const tax = taxRule ? money(subtotal.times(taxRule.ratePct).div(100)) : money(dec(0));
  const total = subtotal.plus(tax);
  const quoteOpenUntil = new Date(Math.min(part.validUntil.getTime(), Date.now() + ORDER_QUOTE_DAYS * 86_400_000));
  const email = normalizeEmail(user.email);
  const contact = {
    name: user.name,
    email,
    ...(user.phone ? { phone: user.phone } : {}),
    ...(company.isPersonal ? {} : { company: company.name }),
    ...(country?.length === 2 ? { country } : {}),
  };

  return ctx.db.$transaction(async (tx) => {
    const lead = await tx.lead.upsert({
      where: { email },
      create: {
        email,
        name: user.name,
        phone: user.phone,
        companyName: company.isPersonal ? null : company.name,
        country: country ?? null,
        source: 'repeat-part',
        userId: user.id,
        companyId: company.id,
      },
      update: { userId: user.id, companyId: company.id },
    });
    const request = await tx.quoteRequest.create({
      data: {
        reference: await nextReference(tx, 'QR'),
        serviceId: part.serviceId,
        mode: 'MANUAL',
        status: 'QUOTE_SENT',
        companyId: part.companyId,
        projectId: body.projectId ?? null,
        createdById: me.userId,
        leadId: lead.id,
        contact: contact as Prisma.InputJsonValue,
        options: (spec.options ?? {}) as Prisma.InputJsonValue,
        source: 'repeat-part',
        routingReason: 'Repeat order at an agreed price. No new quotation was needed.',
        submittedAt: new Date(),
        items: {
          create: {
            fileId: part.fileId,
            name: part.name,
            quantity: body.quantity,
            configuration: (spec.configuration ?? {}) as Prisma.InputJsonValue,
            note: spec.note ?? null,
          },
        },
      },
      include: { items: true },
    });
    const quote = await tx.quote.create({
      data: {
        reference: await nextReference(tx, 'Q'),
        quoteRequestId: request.id,
        companyId: part.companyId,
        status: 'SENT',
        currentVersion: 1,
        createdById: part.updatedById ?? part.createdById,
        versions: {
          create: {
            version: 1,
            kind: 'FIRM',
            currency: part.currency,
            subtotal: subtotal.toFixed(2),
            taxTotal: tax.toFixed(2),
            shippingTotal: '0',
            grandTotal: total.toFixed(2),
            validUntil: quoteOpenUntil,
            leadTimeDays: part.leadTimeDays,
            confidence: 'HIGH',
            assumptions: ['Made to the same specification as the earlier order of this part.'],
            exclusions: [
              'Shipping and insurance',
              ...(taxRule ? [] : ['Taxes (confirmed on your invoice)']),
              'Customs duties for international deliveries',
            ],
            terms: `Repeat order at the price agreed for ${part.name}${part.partNumber ? ` (${part.partNumber})` : ''}.`,
            customerNotes: part.notes,
            calculation: {
              repeatPartId: part.id,
              unitPrice: unit,
              tax: taxRule ? { label: taxRule.label, ratePct: taxRule.ratePct } : null,
            } as Prisma.InputJsonValue,
            pricingRuleVersionIds: [],
            createdById: part.updatedById ?? part.createdById,
            issuedAt: new Date(),
            lineItems: {
              create: {
                sortOrder: 0,
                kind: 'PART',
                title: part.name,
                description: part.partNumber ? `Part number ${part.partNumber}` : null,
                quantity: body.quantity,
                unitPrice: unit,
                total: subtotal.toFixed(2),
                fileId: part.fileId,
                requestItemId: request.items[0]!.id,
              },
            },
          },
        },
      },
    });
    await tx.crmActivity.create({
      data: {
        leadId: lead.id,
        quoteRequestId: request.id,
        quoteId: quote.id,
        actorUserId: me.userId,
        type: 'repeat_part.ordered',
        summary: `${body.quantity.toLocaleString('en-GB')} × ${part.name} requested at the agreed repeat price (${quote.reference}).`,
      },
    });
    // A repeat order stays with the engineer who ran the customer's earlier jobs.
    await assignOnSubmit(
      ctx,
      tx,
      { id: request.id, reference: request.reference, companyId: part.companyId, leadId: lead.id, assignedToId: null },
      {
        serviceSlug: part.service.slug,
        serviceName: part.service.name,
        quoted: true,
        replied: true,
        customer: company.isPersonal ? user.name : `${user.name} (${company.name})`,
      },
    );
    await enqueue(tx, 'email.send', {
      template: 'staff-notice',
      to: ctx.config.STAFF_NOTIFY_EMAIL,
      data: {
        subject: `${request.reference}: repeat order started`,
        lines: [
          `${user.name}${company.isPersonal ? '' : ` (${company.name})`} started a repeat order: ${body.quantity.toLocaleString('en-GB')} × ${part.name}.`,
          'It becomes an order when they confirm it.',
        ],
        link: appUrl(ctx.config, 'staff', `/request/?id=${request.id}`),
      },
    });
    await audit(tx, req, 'repeat_part.order_started', 'RepeatPart', part.id, {
      requestId: request.id,
      quoteId: quote.id,
      quantity: body.quantity,
      unitPrice: unit,
    });
    return { requestId: request.id, quoteId: quote.id, total: total.toFixed(2), currency: part.currency };
  });
}
