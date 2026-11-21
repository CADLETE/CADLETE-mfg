import type { Request } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context';
import type { DbOrTx } from '../db';
import type { Prisma } from '../generated/prisma/client';
import type { UserActor } from '../auth/actor';
import { badRequest, conflict, notFound } from '../http/errors';
import { audit } from '../audit';
import { loadRates, type Rates } from '../rates/service';
import { ESTIMATORS, EstimateError, estimatorFor, priceEstimate, type Field, type Geometry, type Priced } from './estimators';

/**
 * Engineers' cost estimates: pick a part of a request and a process, answer
 * the estimator's questions, and get cost lines and a price from CADLETE's
 * published rate card. Estimates are internal. The engineer copies them into
 * a quotation, where approval rules and the customer-facing review still apply.
 */

export const geometryInput = z
  .object({
    volumeCm3: z.number().positive().max(1e8).nullable().optional(),
    areaCm2: z.number().positive().max(1e8).nullable().optional(),
    sizeMm: z
      .tuple([z.number().min(0).max(20_000), z.number().min(0).max(20_000), z.number().min(0).max(20_000)])
      .nullable()
      .optional(),
  })
  .strict();

export const estimateBody = z.object({
  process: z.string().max(40),
  itemId: z.string().uuid().nullable().optional(),
  quantity: z.number().int().min(1).max(10_000_000),
  express: z.boolean().default(false),
  inputs: z.record(z.string().max(40), z.union([z.string().max(60), z.number(), z.boolean(), z.null()])).default({}),
  /** Measurements typed by the engineer; they replace what was read from the file. */
  geometry: geometryInput.optional(),
});
export type EstimateBody = z.infer<typeof estimateBody>;

const fx = (rates: Rates) => ({
  USD: rates['gen.fx.usd']?.value ?? null,
  EUR: rates['gen.fx.eur']?.value ?? null,
  GBP: rates['gen.fx.gbp']?.value ?? null,
  bufferPct: rates['gen.fx.buffer']?.value ?? 0,
});

/** Every estimator with its questions, built from the published card. */
export async function costingProcesses(db: DbOrTx) {
  const card = await loadRates(db);
  if (!card) return { rateCard: null, fx: null, processes: [] };
  return {
    rateCard: { version: card.version, currency: 'INR' },
    fx: fx(card.rates),
    processes: ESTIMATORS.map((e) => ({ key: e.key, name: e.name, services: e.services, fields: e.fields(card.rates) })),
  };
}

/** Turns the file analysis of a part into the measurements the estimators use. */
export function geometryFromMetrics(m: Record<string, any> | null | undefined): Geometry {
  const empty: Geometry = { volumeCm3: null, areaCm2: null, sizeMm: null };
  if (!m) return empty;
  const raw: number[] = Array.isArray(m.bboxMm?.size) ? m.bboxMm.size.map(Number).filter((n: number) => Number.isFinite(n)) : [];
  const size = raw.length ? ([...raw, 0, 0].slice(0, 3).sort((a, b) => b - a) as [number, number, number]) : null;
  if (typeof m.cutLengthMm === 'number') {
    return {
      volumeCm3: null,
      areaCm2: typeof m.netAreaMm2 === 'number' ? m.netAreaMm2 / 100 : null,
      sizeMm: size,
      cutLengthMm: m.cutLengthMm,
      pierces: typeof m.pierceCount === 'number' ? m.pierceCount : null,
      bendLines: typeof m.bendLines === 'number' ? m.bendLines : null,
      parts: typeof m.separateParts === 'number' ? m.separateParts : null,
    };
  }
  return {
    volumeCm3: typeof m.volumeMm3 === 'number' ? m.volumeMm3 / 1000 : null,
    areaCm2: typeof m.surfaceAreaMm2 === 'number' ? m.surfaceAreaMm2 / 100 : null,
    sizeMm: size,
    parts: typeof m.bodies === 'number' ? m.bodies : null,
  };
}

/** Checks the engineer's answers against the estimator's questions and fills in defaults. */
function readInputs(fields: Field[], raw: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  const problems: { path: string; message: string }[] = [];
  for (const f of fields) {
    const v = raw[f.key];
    const missing = v === undefined || v === null || v === '';
    if (missing) {
      if (f.default !== undefined) out[f.key] = f.default;
      else if (f.type === 'select') problems.push({ path: f.key, message: `Choose ${f.label.toLowerCase()}.` });
      continue;
    }
    if (f.type === 'number') {
      const n = Number(v);
      if (!Number.isFinite(n) || n < (f.min ?? 0) || n > 10_000_000)
        problems.push({ path: f.key, message: `${f.label} must be a number of ${f.min ?? 0} or more.` });
      else out[f.key] = n;
    } else if (f.type === 'boolean') {
      out[f.key] = v === true || v === 'true';
    } else if (!f.options.some((o) => o.value === v)) {
      problems.push({ path: f.key, message: `${f.label}: choose one of the listed options.` });
    } else out[f.key] = v;
  }
  if (problems.length) throw badRequest('Some answers need attention.', problems);
  return out;
}

/** Wraps the card so the rows an estimate reads are recorded, to flag the ones marked "Approx.". */
function recording(rates: Rates) {
  const used = new Set<string>();
  const proxy = new Proxy(rates, {
    get(target, key) {
      if (typeof key === 'string' && key in target) used.add(key);
      return Reflect.get(target, key);
    },
  });
  return { proxy, used };
}

export type WorkedEstimate = Priced & {
  process: string;
  processName: string;
  rateCardVersion: number;
  geometry: Geometry;
  inputs: Record<string, unknown>;
  /** Rates this estimate used that the sheet marks "Approx.". */
  approximateRates: { code: string; item: string; note: string }[];
};

/** Works an estimate out without saving it. */
export async function workEstimate(db: DbOrTx, requestId: string, body: EstimateBody): Promise<WorkedEstimate> {
  const est = estimatorFor(body.process);
  if (!est) throw badRequest('Unknown process.');
  const card = await loadRates(db);
  if (!card) throw conflict('No rate card is published yet. An administrator uploads and publishes it in the admin console.');
  const request = await db.quoteRequest.findUnique({ where: { id: requestId }, select: { id: true, status: true } });
  if (!request || request.status === 'DRAFT') throw notFound('Quote request');

  let geometry: Geometry = { volumeCm3: null, areaCm2: null, sizeMm: null };
  if (body.itemId) {
    const item = await db.quoteRequestItem.findFirst({ where: { id: body.itemId, quoteRequestId: requestId }, select: { fileId: true } });
    if (!item) throw notFound('Part');
    if (item.fileId) {
      const a = await db.fileAnalysis.findUnique({ where: { fileId: item.fileId }, select: { metrics: true } });
      geometry = geometryFromMetrics(a?.metrics as Record<string, any> | undefined);
    }
  }
  if (body.geometry) {
    const g = body.geometry;
    geometry = {
      ...geometry,
      ...(g.volumeCm3 !== undefined ? { volumeCm3: g.volumeCm3 } : {}),
      ...(g.areaCm2 !== undefined ? { areaCm2: g.areaCm2 } : {}),
      ...(g.sizeMm !== undefined ? { sizeMm: g.sizeMm ? ([...g.sizeMm].sort((a, b) => b - a) as [number, number, number]) : null } : {}),
    };
  }

  const inputs = readInputs(est.fields(card.rates), { ...body.inputs, ...(body.express ? { express: true } : {}) });
  const { proxy, used } = recording(card.rates);
  let priced: Priced;
  try {
    const raw = est.estimate(proxy, geometry, inputs, body.quantity);
    priced = priceEstimate(proxy, raw, body.quantity, body.express);
  } catch (e) {
    if (e instanceof EstimateError) throw badRequest(e.message);
    throw e;
  }
  if (priced.raisedTo === 'order')
    priced.warnings.push('The order total is below CADLETE’s minimum order, so the unit price is raised to reach it.');
  if (priced.raisedTo === 'part') priced.warnings.push('The unit price is raised to the minimum price per part.');
  if (priced.discountCapped)
    priced.warnings.push(
      `The ${priced.discountPct}% quantity discount is more than the ${priced.marginPct}% margin allows, so the price is held at cost. ` +
        'Decide the price yourself, or ask an administrator to change the margin or discounts on the rate card.',
    );
  return {
    ...priced,
    process: est.key,
    processName: est.name,
    rateCardVersion: card.version,
    geometry,
    inputs,
    approximateRates: [...used]
      .map((code) => ({ code, r: card.rates[code]! }))
      .filter(({ r }) => /^approx/i.test(r.note ?? ''))
      .map(({ code, r }) => ({ code, item: r.item, note: r.note! })),
  };
}

export async function saveEstimate(ctx: AppContext, req: Request, me: UserActor, requestId: string, body: EstimateBody, label?: string) {
  const worked = await workEstimate(ctx.db, requestId, body);
  const item = body.itemId ? await ctx.db.quoteRequestItem.findUnique({ where: { id: body.itemId }, select: { name: true } }) : null;
  return ctx.db.$transaction(async (tx) => {
    const row = await tx.costEstimate.create({
      data: {
        quoteRequestId: requestId,
        itemId: body.itemId ?? null,
        process: worked.process,
        label: (label?.trim() || `${worked.processName}${item ? `: ${item.name}` : ''}`).slice(0, 200),
        quantity: body.quantity,
        express: body.express,
        inputs: worked.inputs as Prisma.InputJsonValue,
        geometry: worked.geometry as unknown as Prisma.InputJsonValue,
        result: worked as unknown as Prisma.InputJsonValue,
        rateCardVersion: worked.rateCardVersion,
        createdById: me.userId,
      },
    });
    await audit(tx, req, 'estimate.saved', 'CostEstimate', row.id, {
      quoteRequestId: requestId,
      process: worked.process,
      quantity: body.quantity,
      unitPrice: worked.unitPrice,
      rateCard: worked.rateCardVersion,
    });
    return row;
  });
}

export async function listEstimates(db: DbOrTx, requestId: string) {
  const [rows, card] = await Promise.all([
    db.costEstimate.findMany({ where: { quoteRequestId: requestId }, orderBy: { createdAt: 'desc' }, take: 50 }),
    loadRates(db),
  ]);
  const [people, items] = await Promise.all([
    db.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.createdById))] } }, select: { id: true, name: true } }),
    db.quoteRequestItem.findMany({ where: { quoteRequestId: requestId }, select: { id: true, name: true, fileId: true } }),
  ]);
  const names = new Map(people.map((p) => [p.id, p.name]));
  const parts = new Map(items.map((i) => [i.id, i]));
  return {
    fx: card ? fx(card.rates) : null,
    publishedVersion: card?.version ?? null,
    estimates: rows.map((r) => ({
      id: r.id,
      itemId: r.itemId,
      itemName: r.itemId ? (parts.get(r.itemId)?.name ?? null) : null,
      fileId: r.itemId ? (parts.get(r.itemId)?.fileId ?? null) : null,
      process: r.process,
      label: r.label,
      quantity: r.quantity,
      express: r.express,
      rateCardVersion: r.rateCardVersion,
      outdated: card ? card.version !== r.rateCardVersion : false,
      createdAt: r.createdAt,
      createdBy: names.get(r.createdById) ?? null,
      result: r.result as unknown as WorkedEstimate,
    })),
  };
}

export async function deleteEstimate(ctx: AppContext, req: Request, requestId: string, id: string) {
  const row = await ctx.db.costEstimate.findFirst({ where: { id, quoteRequestId: requestId } });
  if (!row) throw notFound('Estimate');
  await ctx.db.$transaction(async (tx) => {
    await tx.costEstimate.delete({ where: { id } });
    await audit(tx, req, 'estimate.deleted', 'CostEstimate', id, { quoteRequestId: requestId });
  });
}
