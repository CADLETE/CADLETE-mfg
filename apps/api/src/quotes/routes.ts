import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context';
import { appUrl } from '../config';
import { ownerScope } from '../auth/actor';
import { notFound } from '../http/errors';
import {
  createBody,
  createRequest,
  itemDefaults,
  loadOwnedRequest,
  priceRequest,
  submitBody,
  submitRequest,
  toCustomerDto,
  updateBody,
  updateDraft,
} from './requests';
import { quoteCustomerDto } from './dto';
import { rejectQuote, requestChanges } from './manage';
import { paymentTermsFor } from '../orders/terms';
import { renderQuotePdf } from './pdf';
import { quoteAcceptRoute } from '../orders/routes';
import { audit } from '../audit';
import type { Prisma } from '../generated/prisma/client';
import { STATUS_GROUPS, requestRow, requestRowInclude } from '../home/rows';

const uuid = z.string().uuid();
const PAGE_SIZE = 25;

export function quoteRequestRoutes(ctx: AppContext, pricingLimiter: RequestHandler) {
  const r = Router();
  r.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  r.post('/', async (req, res) => {
    const created = await createRequest(ctx, req, res, createBody.parse(req.body));
    res.status(201).json({ request: await toCustomerDto(ctx, created) });
  });

  r.get('/', async (req, res) => {
    const scope = ownerScope(req);
    if (!scope) {
      res.json({ total: 0, page: 1, pageSize: PAGE_SIZE, requests: [] });
      return;
    }
    const q = z
      .object({
        status: z.enum(['draft', 'review', 'quoted', 'ordered', 'closed']).optional(),
        projectId: uuid.optional(),
        search: z.string().trim().max(120).optional(),
        page: z.coerce.number().int().min(1).default(1),
      })
      .parse(req.query);
    const where: Prisma.QuoteRequestWhereInput = {
      ...scope,
      ...(q.status ? { status: { in: [...STATUS_GROUPS[q.status]] } } : { NOT: { status: 'CANCELLED' } }),
      ...(q.projectId ? { projectId: q.projectId } : {}),
      ...(q.search
        ? {
            OR: [
              { reference: { contains: q.search, mode: 'insensitive' } },
              { project: { name: { contains: q.search, mode: 'insensitive' } } },
              { items: { some: { name: { contains: q.search, mode: 'insensitive' } } } },
            ],
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      ctx.db.quoteRequest.count({ where }),
      ctx.db.quoteRequest.findMany({
        where,
        include: requestRowInclude,
        orderBy: { updatedAt: 'desc' },
        take: PAGE_SIZE,
        skip: (q.page - 1) * PAGE_SIZE,
      }),
    ]);
    res.json({ total, page: q.page, pageSize: PAGE_SIZE, requests: rows.map(requestRow) });
  });

  r.get('/:id', async (req, res) => {
    res.json({ request: await toCustomerDto(ctx, await loadOwnedRequest(ctx, req, req.params.id!)) });
  });

  r.patch('/:id', async (req, res) => {
    const updated = await updateDraft(ctx, req, req.params.id!, updateBody.parse(req.body));
    res.json({ request: await toCustomerDto(ctx, updated) });
  });

  r.get('/:id/item-defaults', async (req, res) => {
    const request = await loadOwnedRequest(ctx, req, req.params.id!);
    const raw = req.query.fileId;
    const fileId = typeof raw === 'string' && uuid.safeParse(raw).success ? raw : null;
    res.json({ defaults: await itemDefaults(ctx, request, fileId) });
  });

  r.post('/:id/price', pricingLimiter, async (req, res) => {
    const request = await loadOwnedRequest(ctx, req, String(req.params.id));
    const country = z.object({ country: z.string().length(2).toUpperCase().optional() }).parse(req.body ?? {}).country;
    const result = await priceRequest(ctx, request, country);
    // The internal trace (costs, margins) never leaves the server here.
    res.json(result.state === 'priced' ? { state: result.state, outcome: result.outcome } : result);
  });

  r.post('/:id/messages', async (req, res) => {
    const request = await loadOwnedRequest(ctx, req, String(req.params.id));
    const { body } = z.object({ body: z.string().trim().min(1).max(4000) }).parse(req.body);
    if (request.status === 'DRAFT') throw notFound('Quote request');
    await ctx.db.crmActivity.create({
      data: {
        leadId: request.leadId,
        quoteRequestId: request.id,
        actorUserId: req.actor.kind === 'user' ? req.actor.userId : null,
        type: 'message.customer',
        summary: body,
        isInternal: false,
      },
    });
    await audit(ctx.db, req, 'request.customer_message', 'QuoteRequest', request.id);
    res.status(201).json({ ok: true });
  });

  r.post('/:id/submit', async (req, res) => {
    const { request, quoteId } = await submitRequest(ctx, req, req.params.id!, submitBody.parse(req.body));
    res.json({ request: await toCustomerDto(ctx, request), quoteId });
  });

  return r;
}

export function quoteRoutes(ctx: AppContext) {
  const r = Router();
  r.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  r.get('/', async (req, res) => {
    const scope = ownerScope(req);
    if (!scope) {
      res.json({ quotes: [] });
      return;
    }
    const quotes = await ctx.db.quote.findMany({
      where: { ...scope, versions: { some: { issuedAt: { not: null } } } },
      include: {
        versions: {
          where: { issuedAt: { not: null } },
          orderBy: { version: 'desc' },
          take: 1,
          include: { lineItems: { orderBy: { sortOrder: 'asc' } } },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    res.json({ quotes: quotes.map(quoteCustomerDto) });
  });

  r.get('/:id', async (req, res) => {
    const scope = ownerScope(req);
    if (!scope || !uuid.safeParse(req.params.id).success) throw notFound('Quote');
    const q = await ctx.db.quote.findFirst({
      // Customers only ever see issued versions, never internal drafts.
      where: { id: req.params.id, ...scope, versions: { some: { issuedAt: { not: null } } } },
      include: {
        versions: {
          where: { issuedAt: { not: null } },
          orderBy: { version: 'desc' },
          take: 1,
          include: { lineItems: { orderBy: { sortOrder: 'asc' } } },
        },
        quoteRequest: { select: { id: true, reference: true } },
      },
    });
    if (!q) throw notFound('Quote');
    const terms = await paymentTermsFor(ctx.db, q.companyId);
    const total = Number(q.versions[0]?.grandTotal ?? 0);
    res.json({
      quote: { ...quoteCustomerDto(q), request: q.quoteRequest },
      /** What the customer needs to know to confirm an order from this quotation. */
      checkout: {
        paymentsEnabled: !!ctx.payments,
        advancePct: terms.advancePct,
        termsNote: terms.termsNote,
        paymentDays: terms.paymentDays,
        agreedTerms: terms.agreed,
        dueNow: ((total * terms.advancePct) / 100).toFixed(2),
      },
    });
  });

  r.get('/:id/pdf', async (req, res) => {
    const scope = ownerScope(req);
    if (!scope || !uuid.safeParse(req.params.id).success) throw notFound('Quote');
    const q = await ctx.db.quote.findFirst({
      where: { id: req.params.id, ...scope },
      include: {
        versions: {
          where: { issuedAt: { not: null } },
          orderBy: { version: 'desc' },
          take: 1,
          include: { lineItems: { orderBy: { sortOrder: 'asc' } } },
        },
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
        'Content-Disposition': `attachment; filename="${q.reference}.pdf"`,
        'Cache-Control': 'private, no-store',
      })
      .send(pdf);
  });

  r.post('/:id/accept', quoteAcceptRoute(ctx));

  r.post('/:id/request-changes', async (req, res) => {
    const scope = ownerScope(req);
    if (!scope || !uuid.safeParse(req.params.id).success) throw notFound('Quote');
    const { message } = z.object({ message: z.string().trim().min(3).max(4000) }).parse(req.body);
    await requestChanges(ctx, req, String(req.params.id), scope, message);
    res.json({ ok: true });
  });

  r.post('/:id/reject', async (req, res) => {
    const scope = ownerScope(req);
    if (!scope || !uuid.safeParse(req.params.id).success) throw notFound('Quote');
    const { reason } = z.object({ reason: z.string().trim().max(2000).optional() }).parse(req.body ?? {});
    await rejectQuote(ctx, req, String(req.params.id), scope, reason);
    res.json({ ok: true });
  });

  return r;
}
