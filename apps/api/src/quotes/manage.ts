import { z } from 'zod';
import type { Request } from 'express';
import type { AppContext } from '../context';
import { appUrl } from '../config';
import type { Prisma } from '../generated/prisma/client';
import type { Tx, Db } from '../db';
import { AppError, badRequest, conflict, forbidden, notFound } from '../http/errors';
import { nextReference } from '../references';
import { audit } from '../audit';
import { enqueue } from '../jobs/queue';
import { dec, money, sum, ZERO, type Dec } from '../pricing/money';
import type { UserActor } from '../auth/actor';
import { assertReviewAllowsFirmQuote } from '../review/service';
import { markQuoted } from '../ownership/service';

const uuid = z.string().uuid();

// ---------------------------------------------------------------- settings

export const approvalSettingsSchema = z.object({
  maxDiscountPct: z.number().min(0).max(100),
  minMarginPct: z.number().min(0).max(100),
  highValueThreshold: z.number().min(0),
  requireForTooling: z.boolean(),
});
export type ApprovalSettings = z.infer<typeof approvalSettingsSchema>;
/** Defaults until an admin sets real policy in the console. */
export const DEFAULT_APPROVALS: ApprovalSettings = {
  maxDiscountPct: 10,
  minMarginPct: 15,
  highValueThreshold: 500_000,
  requireForTooling: true,
};

export const paymentSettingsSchema = z.object({
  advancePct: z.number().min(0).max(100),
  termsNote: z.string().max(500),
  /** Shown on orders paid by bank transfer. Empty until finance enters the real account. */
  bankDetails: z.string().max(1000).default(''),
  /** The account for each quote currency (INR, USD by ACH or wire, EUR by SEPA, GBP). Falls back to bankDetails. */
  bankAccounts: z
    .object({
      INR: z.string().max(1000).optional(),
      USD: z.string().max(1000).optional(),
      EUR: z.string().max(1000).optional(),
      GBP: z.string().max(1000).optional(),
    })
    .default({}),
});
export type PaymentSettings = z.infer<typeof paymentSettingsSchema>;
export const DEFAULT_PAYMENTS: PaymentSettings = {
  advancePct: 100,
  termsNote: 'Production starts after the advance payment is received.',
  bankDetails: '',
  bankAccounts: {},
};

export async function loadSetting<T>(db: Db | Tx, key: string, fallback: T): Promise<T> {
  const row = await db.setting.findUnique({ where: { key } });
  return { ...fallback, ...((row?.value as Partial<T>) ?? {}) };
}

// ---------------------------------------------------------------- totals

export const lineInput = z.object({
  kind: z.enum(['PART', 'TOOLING', 'ENGINEERING', 'FINISHING', 'INSPECTION', 'PACKAGING', 'SHIPPING', 'SERVICE', 'DISCOUNT', 'CUSTOM']),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).optional(),
  quantity: z.number().positive().max(10_000_000),
  unitPrice: z.number().min(0).max(1_000_000_000),
  unitCost: z.number().min(0).max(1_000_000_000).optional(),
  fileId: uuid.nullable().optional(),
  requestItemId: uuid.nullable().optional(),
  specs: z.record(z.string(), z.string().max(300)).optional(),
});
export type LineInput = z.infer<typeof lineInput>;

export const draftBody = z.object({
  kind: z.enum(['FIRM', 'PRELIMINARY_ESTIMATE']),
  currency: z.string().length(3).toUpperCase(),
  validUntil: z.coerce.date(),
  leadTimeDays: z.number().int().min(1).max(730).nullable().optional(),
  lineItems: z.array(lineInput).min(1).max(200),
  tax: z
    .object({ label: z.string().min(1).max(40), ratePct: z.number().min(0).max(50) })
    .nullable()
    .optional(),
  assumptions: z.array(z.string().trim().min(1).max(500)).max(30).default([]),
  exclusions: z.array(z.string().trim().min(1).max(500)).max(30).default([]),
  terms: z.string().trim().max(4000).nullable().optional(),
  customerNotes: z.string().trim().max(4000).nullable().optional(),
  internalNotes: z.string().trim().max(4000).nullable().optional(),
});
export type DraftBody = z.infer<typeof draftBody>;

export interface Totals {
  lines: { total: Dec }[];
  subtotal: Dec;
  discountTotal: Dec;
  shippingTotal: Dec;
  taxTotal: Dec;
  grandTotal: Dec;
  internalCost: Dec | null;
  marginPct: number | null;
}

/** All quotation arithmetic in Decimal. Discounts are entered as positive
 * DISCOUNT lines and subtracted; tax applies to goods + shipping - discount. */
export function computeTotals(lines: LineInput[], tax: DraftBody['tax']): Totals {
  const totals = lines.map((l) => ({ l, total: money(dec(l.quantity).times(l.unitPrice)) }));
  const subtotal = sum(totals.filter((t) => t.l.kind !== 'DISCOUNT' && t.l.kind !== 'SHIPPING').map((t) => t.total));
  const discountTotal = sum(totals.filter((t) => t.l.kind === 'DISCOUNT').map((t) => t.total));
  const shippingTotal = sum(totals.filter((t) => t.l.kind === 'SHIPPING').map((t) => t.total));
  if (discountTotal.gt(subtotal)) throw badRequest('Discounts cannot exceed the subtotal.');
  const taxable = subtotal.minus(discountTotal).plus(shippingTotal);
  const taxTotal = tax ? money(taxable.times(tax.ratePct).div(100)) : ZERO;
  const costed = lines.filter((l) => l.unitCost !== undefined && l.kind !== 'DISCOUNT');
  const internalCost = costed.length ? money(sum(costed.map((l) => dec(l.quantity).times(l.unitCost!)))) : null;
  const costedRevenue = sum(totals.filter((t) => t.l.unitCost !== undefined && t.l.kind !== 'DISCOUNT').map((t) => t.total)).minus(
    discountTotal,
  );
  const marginPct =
    internalCost && costedRevenue.gt(0) ? Number(costedRevenue.minus(internalCost).div(costedRevenue).times(100).toFixed(2)) : null;
  return {
    lines: totals.map((t) => ({ total: t.total })),
    subtotal,
    discountTotal,
    shippingTotal,
    taxTotal,
    grandTotal: money(taxable.plus(taxTotal)),
    internalCost,
    marginPct,
  };
}

export function approvalReasons(t: Totals, lines: LineInput[], policy: ApprovalSettings, autoPrices: Map<string, number>): string[] {
  const reasons: string[] = [];
  if (t.subtotal.gt(0)) {
    const pct = Number(t.discountTotal.div(t.subtotal).times(100).toFixed(2));
    if (pct > policy.maxDiscountPct) reasons.push(`Discount of ${pct}% exceeds the ${policy.maxDiscountPct}% limit.`);
  }
  if (t.marginPct !== null && t.marginPct < policy.minMarginPct)
    reasons.push(`Margin of ${t.marginPct}% is below the ${policy.minMarginPct}% minimum.`);
  if (t.grandTotal.gt(policy.highValueThreshold)) reasons.push(`High-value quotation (above ${policy.highValueThreshold}).`);
  if (policy.requireForTooling && lines.some((l) => l.kind === 'TOOLING')) reasons.push('Includes a tooling commitment.');
  for (const l of lines) {
    const auto = l.requestItemId ? autoPrices.get(l.requestItemId) : undefined;
    if (auto !== undefined && l.unitPrice < auto) reasons.push(`"${l.title}" is priced below the automatic price (manual override).`);
  }
  return reasons;
}

// ---------------------------------------------------------------- staff: build

const versionInclude = { lineItems: { orderBy: { sortOrder: 'asc' } } } as const;

async function automaticPrices(db: Db | Tx, quoteRequestId: string | null) {
  const map = new Map<string, number>();
  if (!quoteRequestId) return map;
  const auto = await db.quoteLineItem.findMany({
    where: { quoteVersion: { quote: { quoteRequestId }, kind: { in: ['INSTANT', 'PRELIMINARY_ESTIMATE'] } }, requestItemId: { not: null } },
  });
  for (const l of auto) map.set(l.requestItemId!, Number(l.unitPrice));
  return map;
}

/** Starts a firm quotation for a request, prefilled from the automatic
 * quote (if any) or from the requested items. */
export async function createManualQuote(ctx: AppContext, req: Request, me: UserActor, requestId: string) {
  if (!uuid.safeParse(requestId).success) throw notFound('Quote request');
  const r = await ctx.db.quoteRequest.findUnique({ where: { id: requestId }, include: { items: { orderBy: { sortOrder: 'asc' } } } });
  if (!r || r.status === 'DRAFT') throw notFound('Quote request');
  const existing = await ctx.db.quote.findFirst({ where: { quoteRequestId: r.id, versions: { some: { kind: 'FIRM' } } } });
  if (existing) throw conflict('A firm quotation already exists for this request. Revise it instead.', { quoteId: existing.id });

  const auto = await ctx.db.quote.findFirst({
    where: { quoteRequestId: r.id },
    orderBy: { createdAt: 'desc' },
    include: { versions: { orderBy: { version: 'desc' }, take: 1, include: versionInclude } },
  });
  const autoV = auto?.versions[0];
  const commercial = await loadSetting(ctx.db, 'commercial', { taxRules: [] as { country: string; label: string; ratePct: number }[] });
  const country = (r.contact as { country?: string } | null)?.country;
  const taxRule = country ? commercial.taxRules.find((t) => t.country === country) : undefined;

  const lines: Prisma.QuoteLineItemCreateManyQuoteVersionInput[] = autoV
    ? autoV.lineItems.map((l, i) => ({
        sortOrder: i,
        kind: l.kind,
        title: l.title,
        description: l.description,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        total: l.total,
        unitCost: l.unitCost,
        fileId: l.fileId,
        requestItemId: l.requestItemId,
        specs: l.specs ?? undefined,
      }))
    : r.items.map((it, i) => ({
        sortOrder: i,
        kind: 'PART',
        title: it.name,
        quantity: it.quantity,
        unitPrice: 0,
        total: 0,
        fileId: it.fileId,
        requestItemId: it.id,
      }));
  const subtotal = money(sum(lines.map((l) => dec(String(l.total)))));
  const taxTotal = taxRule ? money(subtotal.times(taxRule.ratePct).div(100)) : ZERO;

  return ctx.db.$transaction(async (tx) => {
    const quote = await tx.quote.create({
      data: {
        reference: await nextReference(tx, 'Q'),
        quoteRequestId: r.id,
        companyId: r.companyId,
        guestId: r.guestId,
        status: 'DRAFT',
        currentVersion: 1,
        createdById: me.userId,
        versions: {
          create: {
            version: 1,
            kind: 'FIRM',
            currency: autoV?.currency ?? 'INR',
            subtotal: subtotal.toFixed(2),
            taxTotal: taxTotal.toFixed(2),
            grandTotal: subtotal.plus(taxTotal).toFixed(2),
            validUntil: new Date(Date.now() + 30 * 86_400_000),
            leadTimeDays: autoV?.leadTimeDays ?? null,
            confidence: 'HIGH',
            assumptions: autoV?.assumptions ?? [],
            exclusions: autoV?.exclusions ?? ['Shipping and insurance', 'Customs duties for international deliveries'],
            // Automatic terms embed their own validity date; firm quotations start from neutral terms.
            terms: 'Production starts after order confirmation and receipt of the advance payment.',
            calculation: {
              source: autoV ? `copied from ${auto!.reference} v${autoV.version}` : 'manual',
              tax: taxRule ?? null,
            } as Prisma.InputJsonValue,
            pricingRuleVersionIds: autoV?.pricingRuleVersionIds ?? [],
            createdById: me.userId,
            lineItems: { createMany: { data: lines } },
          },
        },
      },
    });
    await tx.quoteRequest.update({
      where: { id: r.id },
      data: { status: 'COSTING', ...(r.assignedToId ? {} : { assignedToId: me.userId, assignedAt: new Date() }) },
    });
    await tx.crmActivity.create({
      data: {
        leadId: r.leadId,
        quoteRequestId: r.id,
        quoteId: quote.id,
        actorUserId: me.userId,
        type: 'quote.draft_created',
        summary: `Draft quotation ${quote.reference} started.`,
      },
    });
    await audit(tx, req, 'quote.draft_created', 'Quote', quote.id, { requestId: r.id });
    return quote;
  });
}

async function latestVersion(db: Db | Tx, quoteId: string) {
  return db.quoteVersion.findFirst({ where: { quoteId }, orderBy: { version: 'desc' }, include: versionInclude });
}

export async function updateDraftVersion(ctx: AppContext, req: Request, me: UserActor, quoteId: string, body: DraftBody) {
  if (!uuid.safeParse(quoteId).success) throw notFound('Quote');
  const quote = await ctx.db.quote.findUnique({ where: { id: quoteId } });
  if (!quote) throw notFound('Quote');
  if (quote.status === 'PENDING_APPROVAL')
    throw conflict('This quotation is waiting for approval. Ask the approver to reject it to make changes.');
  if (['ACCEPTED', 'CONVERTED', 'WITHDRAWN', 'REJECTED'].includes(quote.status)) throw conflict('This quotation is closed.');
  const v = await latestVersion(ctx.db, quote.id);
  if (!v || v.issuedAt) throw conflict('The latest version is already issued. Start a revision first.');
  if (body.validUntil.getTime() < Date.now()) throw badRequest('Validity date must be in the future.');

  // Files on lines must belong to the same request.
  const fileIds = body.lineItems.map((l) => l.fileId).filter((f): f is string => !!f);
  if (fileIds.length && quote.quoteRequestId) {
    const allowed = await ctx.db.quoteRequestItem.count({ where: { quoteRequestId: quote.quoteRequestId, fileId: { in: fileIds } } });
    if (allowed !== new Set(fileIds).size) throw badRequest('Line items can only reference files from this request.');
  }
  const t = computeTotals(body.lineItems, body.tax ?? null);
  await ctx.db.$transaction(async (tx) => {
    await tx.quoteLineItem.deleteMany({ where: { quoteVersionId: v.id } });
    await tx.quoteVersion.update({
      where: { id: v.id },
      data: {
        kind: body.kind,
        currency: body.currency,
        validUntil: body.validUntil,
        leadTimeDays: body.leadTimeDays ?? null,
        subtotal: t.subtotal.toFixed(2),
        discountTotal: t.discountTotal.toFixed(2),
        shippingTotal: t.shippingTotal.toFixed(2),
        taxTotal: t.taxTotal.toFixed(2),
        grandTotal: t.grandTotal.toFixed(2),
        internalCostTotal: t.internalCost?.toFixed(2) ?? null,
        assumptions: body.assumptions,
        exclusions: body.exclusions,
        terms: body.terms ?? null,
        customerNotes: body.customerNotes ?? null,
        internalNotes: body.internalNotes ?? null,
        calculation: { source: 'manual', tax: body.tax ?? null, marginPct: t.marginPct, editedBy: me.userId } as Prisma.InputJsonValue,
        lineItems: {
          createMany: {
            data: body.lineItems.map((l, i) => ({
              sortOrder: i,
              kind: l.kind,
              title: l.title,
              description: l.description ?? null,
              quantity: l.quantity,
              unitPrice: l.unitPrice,
              total: t.lines[i]!.total.toFixed(2),
              unitCost: l.unitCost ?? null,
              fileId: l.fileId ?? null,
              requestItemId: l.requestItemId ?? null,
              specs: l.specs,
            })),
          },
        },
      },
    });
    await audit(tx, req, 'quote.draft_updated', 'Quote', quote.id, { version: v.version, grandTotal: t.grandTotal.toFixed(2) });
  });
  return { totals: t };
}

async function issueVersion(ctx: AppContext, tx: Tx, req: Request, actorId: string, quoteId: string, versionId: string) {
  const quote = await tx.quote.findUniqueOrThrow({ where: { id: quoteId } });
  const v = await tx.quoteVersion.update({ where: { id: versionId }, data: { issuedAt: new Date() } });
  await tx.quote.update({ where: { id: quote.id }, data: { status: 'SENT', currentVersion: v.version } });
  if (quote.quoteRequestId) {
    // A firm quotation replaces the automatic preliminary estimate.
    await tx.quote.updateMany({
      where: {
        quoteRequestId: quote.quoteRequestId,
        id: { not: quote.id },
        status: 'SENT',
        versions: { every: { kind: 'PRELIMINARY_ESTIMATE' } },
      },
      data: { status: 'WITHDRAWN' },
    });
    const r = await tx.quoteRequest.update({
      where: { id: quote.quoteRequestId },
      data: { status: 'QUOTE_SENT' },
      include: { lead: true },
    });
    await markQuoted(tx, r.id);
    await tx.crmActivity.create({
      data: {
        leadId: r.leadId,
        quoteRequestId: r.id,
        quoteId: quote.id,
        actorUserId: actorId,
        type: 'quote.issued',
        summary: `${quote.reference} v${v.version} issued to the customer.`,
      },
    });
    if (r.lead && !r.lead.doNotContact) {
      await enqueue(tx, 'email.send', {
        template: 'quote-issued',
        to: r.lead.email,
        data: { name: r.lead.name, reference: quote.reference, link: appUrl(ctx.config, 'client', `/request/?id=${r.id}`) },
      });
    }
    for (const days of [3, 7]) {
      await enqueue(
        tx,
        'quote.followup',
        { quoteId: quote.id, version: v.version },
        { dedupeKey: `followup:${quote.id}:${v.version}:${days}`, runAfter: new Date(Date.now() + days * 86_400_000) },
      );
    }
  }
  await audit(tx, req, 'quote.issued', 'Quote', quote.id, { version: v.version });
}

export async function issueQuote(ctx: AppContext, req: Request, me: UserActor, quoteId: string) {
  if (!uuid.safeParse(quoteId).success) throw notFound('Quote');
  const quote = await ctx.db.quote.findUnique({ where: { id: quoteId } });
  if (!quote) throw notFound('Quote');
  const v = await latestVersion(ctx.db, quote.id);
  if (!v || v.issuedAt) throw conflict('Nothing to issue: the latest version is already issued.');
  if (quote.status === 'PENDING_APPROVAL') throw conflict('Already waiting for approval.');
  if (v.lineItems.length === 0 || Number(v.grandTotal) <= 0) throw badRequest('Add priced line items before issuing.');
  if (v.validUntil.getTime() < Date.now()) throw badRequest('Validity date is in the past.');
  // A firm price for a part that cannot be made as drawn would be a promise we cannot keep.
  if (v.kind === 'FIRM') await assertReviewAllowsFirmQuote(ctx.db, quote.quoteRequestId);

  const lines: LineInput[] = v.lineItems.map((l) => ({
    kind: l.kind,
    title: l.title,
    quantity: Number(l.quantity),
    unitPrice: Number(l.unitPrice),
    unitCost: l.unitCost === null ? undefined : Number(l.unitCost),
    requestItemId: l.requestItemId,
  }));
  const tax = (v.calculation as { tax?: DraftBody['tax'] } | null)?.tax ?? null;
  const policy = await loadSetting(ctx.db, 'approvals', DEFAULT_APPROVALS);
  const reasons = approvalReasons(computeTotals(lines, tax), lines, policy, await automaticPrices(ctx.db, quote.quoteRequestId));

  return ctx.db.$transaction(async (tx) => {
    if (reasons.length) {
      await tx.quoteApproval.create({ data: { quoteVersionId: v.id, reasons, requestedById: me.userId } });
      await tx.quote.update({ where: { id: quote.id }, data: { status: 'PENDING_APPROVAL' } });
      if (quote.quoteRequestId) {
        await tx.quoteRequest.update({ where: { id: quote.quoteRequestId }, data: { status: 'APPROVAL_REQUIRED' } });
        await tx.crmActivity.create({
          data: {
            quoteRequestId: quote.quoteRequestId,
            quoteId: quote.id,
            actorUserId: me.userId,
            type: 'quote.approval_requested',
            summary: reasons.join(' '),
          },
        });
      }
      await audit(tx, req, 'quote.approval_requested', 'Quote', quote.id, { reasons });
      return { status: 'pending_approval' as const, reasons };
    }
    await issueVersion(ctx, tx, req, me.userId, quote.id, v.id);
    return { status: 'issued' as const, reasons: [] };
  });
}

export async function decideApproval(
  ctx: AppContext,
  req: Request,
  me: UserActor,
  approvalId: string,
  decision: 'approve' | 'reject',
  note?: string,
) {
  if (!uuid.safeParse(approvalId).success) throw notFound('Approval');
  const a = await ctx.db.quoteApproval.findUnique({ where: { id: approvalId }, include: { quoteVersion: true } });
  if (!a || a.status !== 'PENDING') throw notFound('Pending approval');
  // Separation of duties: nobody approves their own exception (super admins excepted).
  if (a.requestedById === me.userId && me.staffRole !== 'SUPER_ADMIN') throw forbidden('You cannot approve a quotation you submitted.');
  await ctx.db.$transaction(async (tx) => {
    await tx.quoteApproval.update({
      where: { id: a.id },
      data: { status: decision === 'approve' ? 'APPROVED' : 'REJECTED', decidedById: me.userId, decidedAt: new Date(), note: note ?? null },
    });
    const quote = await tx.quote.findUniqueOrThrow({ where: { id: a.quoteVersion.quoteId } });
    if (decision === 'approve') {
      await issueVersion(ctx, tx, req, me.userId, quote.id, a.quoteVersionId);
    } else {
      const wasIssued = await tx.quoteVersion.count({ where: { quoteId: quote.id, issuedAt: { not: null } } });
      await tx.quote.update({ where: { id: quote.id }, data: { status: wasIssued ? 'SENT' : 'DRAFT' } });
      if (quote.quoteRequestId) {
        await tx.quoteRequest.update({ where: { id: quote.quoteRequestId }, data: { status: 'COSTING' } });
        await tx.crmActivity.create({
          data: {
            quoteRequestId: quote.quoteRequestId,
            quoteId: quote.id,
            actorUserId: me.userId,
            type: 'quote.approval_rejected',
            summary: note ? `Approval rejected: ${note}` : 'Approval rejected.',
          },
        });
      }
    }
    await audit(tx, req, `quote.approval_${decision}d`, 'Quote', quote.id, { approvalId: a.id, note });
  });
}

/** New editable version; customers keep seeing the last issued one meanwhile. */
export async function reviseQuote(ctx: AppContext, req: Request, me: UserActor, quoteId: string) {
  if (!uuid.safeParse(quoteId).success) throw notFound('Quote');
  const quote = await ctx.db.quote.findUnique({ where: { id: quoteId } });
  if (!quote) throw notFound('Quote');
  if (!['SENT', 'EXPIRED', 'REJECTED'].includes(quote.status)) throw conflict('Only issued quotations can be revised.');
  const v = await latestVersion(ctx.db, quote.id);
  if (!v?.issuedAt) throw conflict('A draft revision already exists.');
  await ctx.db.$transaction(async (tx) => {
    await tx.quoteVersion.create({
      data: {
        quoteId: quote.id,
        version: v.version + 1,
        kind: v.kind === 'INSTANT' ? 'FIRM' : v.kind,
        currency: v.currency,
        subtotal: v.subtotal,
        discountTotal: v.discountTotal,
        taxTotal: v.taxTotal,
        shippingTotal: v.shippingTotal,
        grandTotal: v.grandTotal,
        internalCostTotal: v.internalCostTotal,
        validUntil: new Date(Date.now() + 30 * 86_400_000),
        leadTimeDays: v.leadTimeDays,
        confidence: v.confidence,
        assumptions: v.assumptions,
        exclusions: v.exclusions,
        terms: v.terms,
        customerNotes: v.customerNotes,
        internalNotes: v.internalNotes,
        calculation: v.calculation as Prisma.InputJsonValue,
        pricingRuleVersionIds: v.pricingRuleVersionIds,
        createdById: me.userId,
        lineItems: {
          createMany: {
            data: v.lineItems.map((l) => ({
              sortOrder: l.sortOrder,
              kind: l.kind,
              title: l.title,
              description: l.description,
              quantity: l.quantity,
              unitPrice: l.unitPrice,
              total: l.total,
              unitCost: l.unitCost,
              fileId: l.fileId,
              requestItemId: l.requestItemId,
              specs: l.specs ?? undefined,
              pricingRuleVersionId: l.pricingRuleVersionId,
            })),
          },
        },
      },
    });
    if (quote.status !== 'SENT') await tx.quote.update({ where: { id: quote.id }, data: { status: 'DRAFT' } });
    await audit(tx, req, 'quote.revision_started', 'Quote', quote.id, { from: v.version });
  });
}

// ---------------------------------------------------------------- customer actions

export async function requestChanges(ctx: AppContext, req: Request, quoteId: string, scope: object, message: string) {
  const quote = await ctx.db.quote.findFirst({
    where: { id: quoteId, ...scope, status: 'SENT' },
    include: { quoteRequest: { include: { lead: true } } },
  });
  if (!quote) throw notFound('Quote');
  await ctx.db.$transaction(async (tx) => {
    if (quote.quoteRequestId) {
      await tx.quoteRequest.update({ where: { id: quote.quoteRequestId }, data: { status: 'NEGOTIATION' } });
      await tx.crmActivity.create({
        data: {
          leadId: quote.quoteRequest?.leadId,
          quoteRequestId: quote.quoteRequestId,
          quoteId: quote.id,
          actorUserId: req.actor.kind === 'user' ? req.actor.userId : null,
          type: 'message.customer',
          summary: message,
          isInternal: false,
        },
      });
    }
    await enqueue(tx, 'email.send', {
      template: 'quote-changes-requested',
      to: ctx.config.STAFF_NOTIFY_EMAIL,
      data: {
        reference: quote.reference,
        customer: quote.quoteRequest?.lead?.name ?? 'Customer',
        message,
        link: appUrl(ctx.config, 'staff', `/request/?id=${quote.quoteRequestId}`),
      },
    });
    await audit(tx, req, 'quote.changes_requested', 'Quote', quote.id);
  });
}

export async function rejectQuote(ctx: AppContext, req: Request, quoteId: string, scope: object, reason: string | undefined) {
  const quote = await ctx.db.quote.findFirst({ where: { id: quoteId, ...scope, status: 'SENT' } });
  if (!quote) throw notFound('Quote');
  await ctx.db.$transaction(async (tx) => {
    await tx.quote.update({ where: { id: quote.id }, data: { status: 'REJECTED' } });
    if (quote.quoteRequestId) {
      const open = await tx.quote.count({
        where: { quoteRequestId: quote.quoteRequestId, status: { in: ['SENT', 'DRAFT', 'PENDING_APPROVAL'] } },
      });
      if (open === 0) await tx.quoteRequest.update({ where: { id: quote.quoteRequestId }, data: { status: 'REJECTED' } });
      await tx.crmActivity.create({
        data: {
          quoteRequestId: quote.quoteRequestId,
          quoteId: quote.id,
          type: 'quote.rejected',
          summary: reason ? `Customer declined: ${reason}` : 'Customer declined the quotation.',
          isInternal: false,
        },
      });
    }
    await audit(tx, req, 'quote.rejected', 'Quote', quote.id, { reason });
  });
}

// ---------------------------------------------------------------- reminders + expiry

export async function sendFollowUp(ctx: AppContext, quoteId: string, version: number) {
  const q = await ctx.db.quote.findUnique({
    where: { id: quoteId },
    include: { quoteRequest: { include: { lead: true } }, versions: { where: { version } } },
  });
  const v = q?.versions[0];
  const lead = q?.quoteRequest?.lead;
  // Stop once the quote is closed, revised, expired, or the contact opted out.
  if (!q || !v || !lead || q.status !== 'SENT' || q.currentVersion !== version || lead.doNotContact || v.validUntil < new Date()) return;
  await ctx.db.$transaction(async (tx) => {
    await enqueue(tx, 'email.send', {
      template: 'quote-followup',
      to: lead.email,
      data: {
        name: lead.name,
        reference: q.reference,
        validUntil: v.validUntil.toISOString().slice(0, 10),
        link: appUrl(ctx.config, 'client', `/request/?id=${q.quoteRequestId}`),
      },
    });
    await tx.crmActivity.create({
      data: {
        leadId: lead.id,
        quoteRequestId: q.quoteRequestId,
        quoteId: q.id,
        type: 'quote.followup_sent',
        summary: `Follow-up reminder sent for ${q.reference}.`,
      },
    });
  });
}

export async function expireQuotes(db: Db): Promise<number> {
  return db.$executeRaw`
    UPDATE "Quote" q SET "status" = 'EXPIRED', "updatedAt" = now()
    WHERE q."status" = 'SENT'
      AND EXISTS (SELECT 1 FROM "QuoteVersion" v WHERE v."quoteId" = q."id" AND v."issuedAt" IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM "QuoteVersion" v WHERE v."quoteId" = q."id" AND v."issuedAt" IS NOT NULL AND v."validUntil" > now())`;
}

export { AppError };
