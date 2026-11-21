import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context';
import { appUrl } from '../config';
import type { Prisma } from '../generated/prisma/client';
import { requireStaff } from '../auth/actor';
import { roleHas } from '../auth/rbac';
import { notFound } from '../http/errors';
import { audit } from '../audit';
import { enqueue } from '../jobs/queue';
import { quoteAdminDto } from '../quotes/dto';
import { createManualQuote, decideApproval, draftBody, issueQuote, reviseQuote, updateDraftVersion } from '../quotes/manage';
import { renderQuotePdf } from '../quotes/pdf';
import { recordManualPayment, STATUS_TITLES, updateOrderStatus } from '../orders/service';
import { orderCustomerDto } from '../orders/routes';
import { orderExtras } from '../orders/fulfilment';
import { orderRouting } from '../suppliers/routes';
import { markReplied } from '../ownership/service';

const uuid = z.string().uuid();
const ORDER_STATUSES = Object.keys(STATUS_TITLES) as [keyof typeof STATUS_TITLES, ...(keyof typeof STATUS_TITLES)[]];

/** /api/v1/staff: quote builder, approvals, customer messages and orders. Staff console only. */
export function staffQuoteOrderRoutes(ctx: AppContext) {
  const r = Router();
  r.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  // ------------------------------------------------------------ quote builder

  r.post('/quote-requests/:id/quotes', async (req, res) => {
    const me = requireStaff(req, 'quotes:build');
    const quote = await createManualQuote(ctx, req, me, String(req.params.id));
    res.status(201).json({ quoteId: quote.id });
  });

  r.get('/quotes/:id', async (req, res) => {
    const me = requireStaff(req, 'requests:read');
    if (!uuid.safeParse(req.params.id).success) throw notFound('Quote');
    const q = await ctx.db.quote.findUnique({
      where: { id: req.params.id },
      include: {
        versions: {
          orderBy: { version: 'desc' },
          include: { lineItems: { orderBy: { sortOrder: 'asc' } }, approvals: { orderBy: { createdAt: 'desc' } } },
        },
        quoteRequest: { select: { id: true, reference: true } },
      },
    });
    if (!q) throw notFound('Quote');
    const canCost = roleHas(me.staffRole, 'pricing:view_costs');
    const latest = q.versions[0]!;
    res.json({
      quote: {
        ...quoteAdminDto(q, canCost),
        request: q.quoteRequest,
        draft: !latest.issuedAt
          ? {
              version: latest.version,
              kind: latest.kind,
              currency: latest.currency,
              validUntil: latest.validUntil,
              leadTimeDays: latest.leadTimeDays,
              tax: (latest.calculation as any)?.tax ?? null,
              assumptions: latest.assumptions,
              exclusions: latest.exclusions,
              terms: latest.terms,
              customerNotes: latest.customerNotes,
              internalNotes: latest.internalNotes,
              lineItems: latest.lineItems.map((l) => ({
                kind: l.kind,
                title: l.title,
                description: l.description ?? undefined,
                quantity: Number(l.quantity),
                unitPrice: Number(l.unitPrice),
                ...(canCost && l.unitCost !== null ? { unitCost: Number(l.unitCost) } : {}),
                fileId: l.fileId,
                requestItemId: l.requestItemId,
                specs: (l.specs as Record<string, string>) ?? undefined,
              })),
            }
          : null,
        approvals: q.versions.flatMap((v) => v.approvals.map((a) => ({ ...a, version: v.version }))),
      },
    });
  });

  r.put('/quotes/:id/draft', async (req, res) => {
    const me = requireStaff(req, 'quotes:build');
    const body = draftBody.parse(req.body);
    // Staff without cost visibility cannot set costs (and so cannot game margin checks).
    if (!roleHas(me.staffRole, 'pricing:view_costs')) body.lineItems = body.lineItems.map(({ unitCost: _c, ...l }) => l);
    const { totals } = await updateDraftVersion(ctx, req, me, String(req.params.id), body);
    res.json({
      totals: {
        subtotal: totals.subtotal.toFixed(2),
        discountTotal: totals.discountTotal.toFixed(2),
        shippingTotal: totals.shippingTotal.toFixed(2),
        taxTotal: totals.taxTotal.toFixed(2),
        grandTotal: totals.grandTotal.toFixed(2),
        ...(roleHas(me.staffRole, 'pricing:view_costs')
          ? { internalCost: totals.internalCost?.toFixed(2) ?? null, marginPct: totals.marginPct }
          : {}),
      },
    });
  });

  r.post('/quotes/:id/issue', async (req, res) => {
    const me = requireStaff(req, 'quotes:build');
    res.json(await issueQuote(ctx, req, me, String(req.params.id)));
  });

  r.post('/quotes/:id/revise', async (req, res) => {
    const me = requireStaff(req, 'quotes:build');
    await reviseQuote(ctx, req, me, String(req.params.id));
    res.json({ ok: true });
  });

  r.get('/quotes/:id/pdf', async (req, res) => {
    requireStaff(req, 'requests:read');
    if (!uuid.safeParse(req.params.id).success) throw notFound('Quote');
    const q = await ctx.db.quote.findUnique({
      where: { id: req.params.id },
      include: {
        versions: { orderBy: { version: 'desc' }, take: 1, include: { lineItems: { orderBy: { sortOrder: 'asc' } } } },
        quoteRequest: true,
      },
    });
    if (!q?.versions[0]) throw notFound('Quote');
    const pdf = await renderQuotePdf({
      quote: q,
      version: q.versions[0],
      customer: (q.quoteRequest?.contact as any) ?? null,
      requestReference: q.quoteRequest?.reference ?? null,
      approveUrl: appUrl(ctx.config, 'client', `/request/?id=${q.quoteRequestId}`),
    });
    res
      .set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${q.reference}-v${q.versions[0].version}.pdf"`,
        'Cache-Control': 'private, no-store',
      })
      .send(pdf);
  });

  // ------------------------------------------------------------ approvals

  r.get('/approvals', async (req, res) => {
    requireStaff(req, 'quotes:approve');
    const rows = await ctx.db.quoteApproval.findMany({
      where: { status: 'PENDING' },
      include: { quoteVersion: { include: { quote: { select: { id: true, reference: true, quoteRequestId: true } } } } },
      orderBy: { createdAt: 'asc' },
    });
    res.json({
      approvals: rows.map((a) => ({
        id: a.id,
        reasons: a.reasons,
        createdAt: a.createdAt,
        requestedById: a.requestedById,
        quote: a.quoteVersion.quote,
        version: a.quoteVersion.version,
        grandTotal: a.quoteVersion.grandTotal.toFixed(2),
        currency: a.quoteVersion.currency,
      })),
    });
  });

  r.post('/approvals/:id/decide', async (req, res) => {
    const me = requireStaff(req, 'quotes:approve');
    const body = z.object({ decision: z.enum(['approve', 'reject']), note: z.string().trim().max(1000).optional() }).parse(req.body);
    await decideApproval(ctx, req, me, String(req.params.id), body.decision, body.note);
    res.json({ ok: true });
  });

  // ------------------------------------------------------------ customer messages

  r.post('/quote-requests/:id/messages', async (req, res) => {
    const me = requireStaff(req, 'requests:manage');
    const { body } = z.object({ body: z.string().trim().min(1).max(4000) }).parse(req.body);
    if (!uuid.safeParse(req.params.id).success) throw notFound('Quote request');
    const x = await ctx.db.quoteRequest.findUnique({ where: { id: req.params.id }, include: { lead: true } });
    if (!x) throw notFound('Quote request');
    await ctx.db.$transaction(async (tx) => {
      await tx.crmActivity.create({
        data: { leadId: x.leadId, quoteRequestId: x.id, actorUserId: me.userId, type: 'message.staff', summary: body, isInternal: false },
      });
      await markReplied(tx, x.id);
      if (x.lead) {
        await enqueue(tx, 'email.send', {
          template: 'order-status',
          to: x.lead.email,
          data: {
            name: x.lead.name,
            reference: x.reference,
            status: 'New message from CADLETE',
            note: body,
            link: appUrl(ctx.config, 'client', `/request/?id=${x.id}`),
          },
        });
      }
      await audit(tx, req, 'request.message_sent', 'QuoteRequest', x.id);
    });
    res.status(201).json({ ok: true });
  });

  // ------------------------------------------------------------ orders

  r.get('/orders', async (req, res) => {
    requireStaff(req, 'orders:read');
    const q = z.object({ status: z.enum(ORDER_STATUSES).optional(), page: z.coerce.number().int().min(1).default(1) }).parse(req.query);
    const where: Prisma.OrderWhereInput = q.status ? { status: q.status } : {};
    const [total, orders] = await Promise.all([
      ctx.db.order.count({ where }),
      ctx.db.order.findMany({ where, orderBy: { createdAt: 'desc' }, take: 25, skip: (q.page - 1) * 25 }),
    ]);
    const companies = await ctx.db.company.findMany({
      where: { id: { in: orders.map((o) => o.companyId) } },
      select: { id: true, name: true },
    });
    res.json({
      total,
      page: q.page,
      orders: orders.map((o) => ({ ...orderCustomerDto(o), company: companies.find((c) => c.id === o.companyId)?.name ?? null })),
    });
  });

  r.get('/orders/:id', async (req, res) => {
    const me = requireStaff(req, 'orders:read');
    if (!uuid.safeParse(req.params.id).success) throw notFound('Order');
    const o = await ctx.db.order.findUnique({
      where: { id: req.params.id },
      include: {
        items: { orderBy: { sortOrder: 'asc' } },
        events: { orderBy: { createdAt: 'asc' } },
        payments: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!o) throw notFound('Order');
    const [company, placedBy, request] = await Promise.all([
      ctx.db.company.findUnique({ where: { id: o.companyId }, select: { id: true, name: true, country: true } }),
      ctx.db.user.findUnique({ where: { id: o.placedById }, select: { name: true, email: true, phone: true } }),
      o.quoteRequestId
        ? ctx.db.quoteRequest.findUnique({
            where: { id: o.quoteRequestId },
            select: {
              id: true,
              reference: true,
              service: { select: { slug: true } },
              items: { select: { id: true, name: true }, orderBy: { sortOrder: 'asc' } },
            },
          })
        : null,
    ]);
    res.json({
      // Internal documents included: this is the staff view.
      ...(await orderExtras(ctx.db, o.id, false)),
      company,
      placedBy,
      request,
      /** Where it is made. Internal: never part of a customer response. */
      routing: await orderRouting(ctx, o, roleHas(me.staffRole, 'pricing:view_costs')),
      order: {
        ...orderCustomerDto(o),
        events: o.events,
        payments: o.payments.map((p) => ({ ...p, amount: p.amount.toFixed(2) })),
      },
    });
  });

  r.patch('/orders/:id/status', async (req, res) => {
    const me = requireStaff(req, 'orders:manage');
    const body = z
      .object({
        status: z.enum(ORDER_STATUSES),
        note: z.string().trim().max(2000).optional(),
        internal: z.boolean().default(false),
        notify: z.boolean().default(true),
      })
      .parse(req.body);
    await updateOrderStatus(ctx, req, me.userId, String(req.params.id), body);
    res.json({ ok: true });
  });

  r.post('/orders/:id/payments', async (req, res) => {
    const me = requireStaff(req, 'payments:record');
    const body = z
      .object({
        amount: z.number().positive().max(1_000_000_000),
        method: z.enum(['bank_transfer', 'upi', 'cheque', 'card_offline', 'other']),
        reference: z.string().trim().max(120).optional(),
      })
      .parse(req.body);
    await recordManualPayment(ctx, req, me.userId, String(req.params.id), body);
    res.status(201).json({ ok: true });
  });

  return r;
}
