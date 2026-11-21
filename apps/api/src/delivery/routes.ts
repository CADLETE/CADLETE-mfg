import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context';
import type { Prisma } from '../generated/prisma/client';
import { requireStaff } from '../auth/actor';
import { badRequest, notFound } from '../http/errors';
import { audit } from '../audit';
import { loadOwnedRequest } from '../quotes/requests';
import { weighItems } from '../quotes/weight';
import { deliveredBody, deliveredPrice, deliveryAnswers, deliveryContext, destinationFor, modesFor, packedSize } from './service';

const uuid = z.string().uuid();
const LOCKED = ['CONVERTED', 'CANCELLED'];

/** /api/v1/quote-requests/:id/delivery: the customer's delivery and import answers. */
export function clientDeliveryRoutes(ctx: AppContext) {
  const r = Router();

  r.put('/:id/delivery', async (req, res) => {
    const request = await loadOwnedRequest(ctx, req, String(req.params.id));
    if (LOCKED.includes(request.status)) throw badRequest('This job is closed. Message your engineer to change the delivery.');
    const answers = deliveryAnswers.parse(req.body ?? {});
    await ctx.db.$transaction(async (tx) => {
      await tx.quoteRequest.update({
        where: { id: request.id },
        data: { delivery: answers as Prisma.InputJsonValue, deliveryAnsweredAt: new Date() },
      });
      if (request.status !== 'DRAFT')
        await tx.crmActivity.create({
          data: {
            leadId: request.leadId,
            quoteRequestId: request.id,
            actorUserId: req.actor.kind === 'user' ? req.actor.userId : null,
            type: 'delivery.answered',
            summary: `Delivery: ${answers.terms === 'NOT_SURE' ? 'terms to suggest' : answers.terms} to ${answers.country}${answers.city ? ` (${answers.city})` : ''}.`,
            isInternal: true,
          },
        });
      await audit(tx, req, 'request.delivery_answered', 'QuoteRequest', request.id, { terms: answers.terms, country: answers.country });
    });
    res.json({ delivery: answers });
  });

  return r;
}

/** /api/v1/staff: the delivered price an engineer adds to a quotation. */
export function staffDeliveryRoutes(ctx: AppContext) {
  const r = Router();
  r.use('/quote-requests/:id/delivered-price', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  async function request(id: unknown) {
    if (!uuid.safeParse(id).success) throw notFound('Quote request');
    const x = await ctx.db.quoteRequest.findUnique({
      where: { id: String(id) },
      include: { service: { select: { slug: true } }, items: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!x || x.status === 'DRAFT') throw notFound('Quote request');
    return x;
  }

  /** Starting values: the customer's answers, the packed size from the parts, the modes the card covers. */
  r.get('/quote-requests/:id/delivered-price/defaults', async (req, res) => {
    requireStaff(req, 'quotes:build');
    const x = await request(req.params.id);
    const { card, duties } = await deliveryContext(ctx.db);
    const files = await ctx.db.fileAsset.findMany({
      where: { id: { in: x.items.map((i) => i.fileId).filter((f): f is string => !!f) } },
      select: { id: true, status: true, analysis: { select: { metrics: true } } },
    });
    const byId = new Map(files.map((f) => [f.id, f]));
    const weight = await weighItems(
      ctx,
      x.service.slug,
      x.options,
      x.items.map((i) => ({ quantity: i.quantity, configuration: i.configuration, file: i.fileId ? (byId.get(i.fileId) ?? null) : null })),
    );
    const answers = (x.delivery ?? null) as { country?: string; terms?: string; hsCode?: string } | null;
    const company = x.companyId ? await ctx.db.company.findUnique({ where: { id: x.companyId }, select: { country: true } }) : null;
    const country = answers?.country ?? company?.country ?? (x.contact as { country?: string } | null)?.country ?? null;
    res.json({
      answers,
      answeredAt: x.deliveryAnsweredAt,
      country,
      destination: country ? (destinationFor(country)?.label ?? null) : null,
      modes: country ? modesFor(card.rates, country) : [],
      size: await packedSize(ctx.db, x.items, weight.job?.totalGrams ?? null),
      dutyCountries: [...new Set(duties.map((d) => d.country))],
      fx: {
        USD: card.rates['gen.fx.usd']?.value ?? null,
        EUR: card.rates['gen.fx.eur']?.value ?? null,
        GBP: card.rates['gen.fx.gbp']?.value ?? null,
        bufferPct: card.rates['gen.fx.buffer']?.value ?? 0,
      },
      rateCardVersion: card.version,
    });
  });

  r.post('/quote-requests/:id/delivered-price', async (req, res) => {
    requireStaff(req, 'quotes:build');
    await request(req.params.id);
    const body = deliveredBody.parse(req.body ?? {});
    const { card, duties } = await deliveryContext(ctx.db);
    res.json({ delivered: { ...deliveredPrice(card.rates, duties, body), rateCardVersion: card.version } });
  });

  return r;
}
