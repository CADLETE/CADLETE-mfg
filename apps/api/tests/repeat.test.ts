import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { BASE, makeApp, resetDb, testContext, type TestCtx } from './helpers';
import { scenario } from './scenario';
import { unitPriceFor } from '../src/repeat/service';

/**
 * Repeat parts: a price agreed for ordering a part again, and ordering from it
 * without a new quotation.
 */
let ctx: TestCtx;
let app: Express;
let s: ReturnType<typeof scenario>;
const C = BASE.client;
const S = BASE.staff;

beforeAll(() => {
  ctx = testContext({ ALLOW_GUEST_QUOTES: 'false' });
  app = makeApp(ctx);
  s = scenario(ctx, app);
});
afterAll(() => ctx.db.$disconnect());
beforeEach(async () => {
  await resetDb(ctx);
  ctx.mailer.sent.length = 0;
});

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
const breaks = [
  { minQty: 500, unitPrice: 46 },
  { minQty: 2000, unitPrice: 41.5 },
  { minQty: 10000, unitPrice: 36.25 },
];

/** A customer with a delivered order and a repeat price on its part. */
async function agreed() {
  const { b, job, orderId } = await s.placedOrder();
  const fin = await s.staff('FINANCE');
  const itemId = job.itemIds[0]!;
  const id = (
    await fin
      .post(`${S}/repeat-parts`, {
        requestItemId: itemId,
        partNumber: 'VD-1042',
        priceBreaks: breaks,
        leadTimeDays: 21,
        validUntil: inDays(180),
        notes: 'Mould is in place. Price is for ABS, black.',
      })
      .expect(201)
  ).body.id as string;
  return { b, job, orderId, fin, itemId, id };
}

describe('the price list', () => {
  it('prices a quantity from the last row it reaches', () => {
    expect(unitPriceFor(breaks, 499)).toBeNull();
    expect(unitPriceFor(breaks, 500)).toBe(46);
    expect(unitPriceFor(breaks, 1999)).toBe(46);
    expect(unitPriceFor(breaks, 2000)).toBe(41.5);
    expect(unitPriceFor(breaks, 50000)).toBe(36.25);
  });
});

describe('agreeing a repeat price', () => {
  it('needs an order behind the part, a future date, a sane price list and the right to approve quotations', async () => {
    const b = await s.verifiedCustomer();
    const job = await s.quotedJob(b); // quoted, not ordered yet
    const fin = await s.staff('FINANCE');
    const body = { requestItemId: job.itemIds[0], priceBreaks: breaks, validUntil: inDays(90) };

    const early = await fin.post(`${S}/repeat-parts`, body).expect(409);
    expect(early.body.error.message).toMatch(/once the part has been ordered/);
    await b.post(`${C}/quotes/${job.quoteId}/accept`, { acceptTerms: true }).expect(201);

    const eng = await s.staff('ENGINEER');
    await eng.post(`${S}/repeat-parts`, body).expect(403); // can build quotations, cannot approve them
    await fin.post(`${S}/repeat-parts`, { ...body, validUntil: inDays(-1) }).expect(400);
    await fin.post(`${S}/repeat-parts`, { ...body, priceBreaks: [] }).expect(400);
    // A larger quantity that costs more per part is a typing mistake.
    await fin
      .post(`${S}/repeat-parts`, {
        ...body,
        priceBreaks: [
          { minQty: 100, unitPrice: 10 },
          { minQty: 500, unitPrice: 12 },
        ],
      })
      .expect(400);
    await fin
      .post(`${S}/repeat-parts`, {
        ...body,
        priceBreaks: [
          { minQty: 500, unitPrice: 10 },
          { minQty: 100, unitPrice: 9 },
        ],
      })
      .expect(400);

    await fin.post(`${S}/repeat-parts`, body).expect(201);
    await fin.post(`${S}/repeat-parts`, body).expect(409); // one live agreement per part
    expect((await eng.get(`${S}/repeat-parts`).expect(200)).body.parts).toHaveLength(1);
  });

  it('shows the customer their repeat parts, and nobody else’s', async () => {
    const { b, id } = await agreed();
    const parts = (await b.get(`${C}/repeat-parts`).expect(200)).body.parts;
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({
      id,
      name: 'Housing',
      partNumber: 'VD-1042',
      service: { slug: 'injection-molding' },
      currency: 'INR',
      minQuantity: 500,
      leadTimeDays: 21,
      expired: false,
      notes: 'Mould is in place. Price is for ABS, black.',
      file: { name: 'housing.stl', sizeMm: [60, 40, 20] },
    });
    expect(parts[0].priceBreaks).toEqual([
      { minQty: 500, unitPrice: '46.00' },
      { minQty: 2000, unitPrice: '41.50' },
      { minQty: 10000, unitPrice: '36.25' },
    ]);
    expect(JSON.stringify(parts)).not.toMatch(/createdById|unitCost|specification/);

    const other = await s.verifiedCustomer({ email: 'other@example.com', companyName: 'Other Co' });
    expect((await other.get(`${C}/repeat-parts`)).body.parts).toEqual([]);
    await other.post(`${C}/repeat-parts/${id}/order`, { quantity: 2000 }).expect(404);
  });
});

describe('ordering a repeat part', () => {
  it('raises a ready quotation at the agreed price, which the customer confirms as an order', async () => {
    const { b, id } = await agreed();
    const small = await b.post(`${C}/repeat-parts/${id}/order`, { quantity: 100 }).expect(400);
    expect(small.body.error.message).toBe('The smallest order for this part is 500.');

    const started = (await b.post(`${C}/repeat-parts/${id}/order`, { quantity: 3000 }).expect(201)).body;
    // 3,000 × 41.50 = 124,500; GST 18% = 22,410
    expect(started).toMatchObject({ total: '146910.00', currency: 'INR' });

    const job = (await b.get(`${C}/quote-requests/${started.requestId}`).expect(200)).body.request;
    expect(job.status).toBe('QUOTE_SENT');
    expect(job.track).toMatchObject({ stop: 'quotation', turn: 'you', move: 'decide' });
    expect(job.items[0]).toMatchObject({ name: 'Housing', quantity: 3000, file: { name: 'housing.stl' } });
    expect(job.options).toMatchObject({ material: 'ABS', annualVolume: 20000 });
    expect(job.quotes[0].version).toMatchObject({
      kind: 'FIRM',
      subtotal: '124500.00',
      taxTotal: '22410.00',
      taxLabel: 'GST (18%)',
      grandTotal: '146910.00',
      leadTimeDays: 21,
      customerNotes: 'Mould is in place. Price is for ABS, black.',
    });
    expect(job.quotes[0].version.lineItems[0]).toMatchObject({
      title: 'Housing',
      quantity: '3000',
      unitPrice: '41.50',
      description: 'Part number VD-1042',
    });
    expect(await ctx.db.order.count()).toBe(1); // still only the first order

    // Confirming it is the same step as for any quotation.
    const order = (await b.post(`${C}/quotes/${started.quoteId}/accept`, { acceptTerms: true, poNumber: 'PO-9001' }).expect(201)).body
      .order;
    expect(order).toMatchObject({ grandTotal: '146910.00', poNumber: 'PO-9001' });
    expect((await b.get(`${C}/jobs?view=you`)).body.jobs.some((j: any) => j.order?.id === order.id && j.track.move === 'pay')).toBe(true);
  });

  it('files the repeat order under a project when asked', async () => {
    const { b, id } = await agreed();
    const project = (await b.post(`${C}/projects`, { name: 'Autumn batch' }).expect(201)).body.project;
    const started = (await b.post(`${C}/repeat-parts/${id}/order`, { quantity: 500, projectId: project.id }).expect(201)).body;
    expect((await b.get(`${C}/quote-requests/${started.requestId}`)).body.request.project).toMatchObject({ name: 'Autumn batch' });
    await b.post(`${C}/repeat-parts/${id}/order`, { quantity: 500, projectId: '11111111-1111-4111-8111-111111111111' }).expect(404);
  });

  it('stops at the end of the agreement, and when the part is retired', async () => {
    const { b, fin, id } = await agreed();
    await ctx.db.repeatPart.update({ where: { id }, data: { validUntil: new Date(Date.now() - 1000) } });
    expect((await b.get(`${C}/repeat-parts`)).body.parts[0].expired).toBe(true);
    const late = await b.post(`${C}/repeat-parts/${id}/order`, { quantity: 2000 }).expect(409);
    expect(late.body.error.message).toMatch(/run out/);

    // Finance renews it with a new price list; the old list stays in the audit log.
    await fin.patch(`${S}/repeat-parts/${id}`, { validUntil: inDays(90), priceBreaks: [{ minQty: 500, unitPrice: 48 }] }).expect(200);
    const log = await ctx.db.auditLog.findFirst({ where: { action: 'repeat_part.updated' } });
    expect((log?.data as any).before.priceBreaks).toEqual(breaks);
    const renewed = (await b.post(`${C}/repeat-parts/${id}/order`, { quantity: 500 }).expect(201)).body;
    expect(renewed.total).toBe('28320.00'); // 500 × 48 = 24,000 + 18%

    const eng = await s.staff('ENGINEER');
    await eng.patch(`${S}/repeat-parts/${id}`, { status: 'RETIRED' }).expect(403);
    await fin.patch(`${S}/repeat-parts/${id}`, { status: 'RETIRED' }).expect(200);
    expect((await b.get(`${C}/repeat-parts`)).body.parts).toEqual([]);
    await b.post(`${C}/repeat-parts/${id}/order`, { quantity: 500 }).expect(404);
  });
});
