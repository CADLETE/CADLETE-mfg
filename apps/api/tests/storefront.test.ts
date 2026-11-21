import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { browser, makeApp, resetDb, testContext, type TestCtx } from './helpers';

/**
 * The public storefront (cadletemfg.com): what a visitor can do before they
 * have an account. Today that is the PCB estimate from typed specifications.
 */

let ctx: TestCtx;
let app: Express;

beforeAll(async () => {
  ctx = testContext();
  app = makeApp(ctx);
});
afterAll(async () => {
  await ctx.db.$disconnect();
});
beforeEach(async () => {
  await resetDb(ctx);
});

const board = {
  layers: 2,
  widthMm: 100,
  heightMm: 80,
  thicknessMm: 1.6,
  copperOz: 1,
  surfaceFinish: 'HASL',
  solderMask: 'green',
  silkscreen: 'white',
  electricalTest: true,
};

describe('PCB estimate from typed specifications', () => {
  it('prices without an account and always labels the result an estimate', async () => {
    const b = browser(app);
    const res = await b.post('/api/v1/services/pcb-fabrication/estimate', { quantity: 50, config: board }).expect(200);
    expect(res.body.state).toBe('priced');
    const o = res.body.outcome;
    // No file means no instant quote, however clean the specifications are.
    expect(o.mode).toBe('PRELIMINARY_ESTIMATE');
    expect(o.estimateRange).not.toBeNull();
    expect(Number(o.estimateRange.low)).toBeLessThan(Number(o.total));
    expect(Number(o.estimateRange.high)).toBeGreaterThan(Number(o.total));
    expect(o.items[0].reasons.join(' ')).toContain('Gerber');
    expect(o.items[0].quantityBreaks.length).toBeGreaterThan(0);
    expect(o.isDemoPricing).toBe(true);
    // The internal trace (costs, margins) never leaves the server.
    expect(res.body).not.toHaveProperty('trace');
    expect(JSON.stringify(res.body)).not.toMatch(/unitCost|marginPct|costLines/);
    // Nothing is stored: no guest workspace, no request.
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(await ctx.db.quoteRequest.count()).toBe(0);
  });

  it('a larger quantity never costs more per board', async () => {
    const b = browser(app);
    const small = await b.post('/api/v1/services/pcb-fabrication/estimate', { quantity: 10, config: board }).expect(200);
    const large = await b.post('/api/v1/services/pcb-fabrication/estimate', { quantity: 1000, config: board }).expect(200);
    expect(Number(large.body.outcome.items[0].unitPrice)).toBeLessThanOrEqual(Number(small.body.outcome.items[0].unitPrice));
  });

  it('reports missing or impossible options instead of guessing', async () => {
    const b = browser(app);
    const res = await b
      .post('/api/v1/services/pcb-fabrication/estimate', { quantity: 5, config: { ...board, layers: 3 } })
      .expect(200);
    expect(res.body.outcome.mode).toBe('INCOMPLETE');
    expect(res.body.outcome.total).toBeNull();
    expect(res.body.outcome.items[0].fieldErrors.map((e: { path: string }) => e.path)).toContain('layers');
  });

  it('sends boards outside the standard size range to an engineer', async () => {
    const b = browser(app);
    const res = await b
      .post('/api/v1/services/pcb-fabrication/estimate', { quantity: 5, config: { ...board, widthMm: 1900, heightMm: 1900 } })
      .expect(200);
    expect(res.body.outcome.mode).toBe('REVIEW_REQUIRED');
    expect(res.body.outcome.total).toBeNull();
  });

  it('adds tax only for a country with a tax rule', async () => {
    const b = browser(app);
    const india = await b.post('/api/v1/services/pcb-fabrication/estimate', { quantity: 20, config: board, country: 'IN' }).expect(200);
    const usa = await b.post('/api/v1/services/pcb-fabrication/estimate', { quantity: 20, config: board, country: 'US' }).expect(200);
    expect(india.body.outcome.tax).toMatchObject({ label: 'GST', ratePct: 18 });
    expect(usa.body.outcome.tax).toBeNull();
  });

  it('is offered only for services that can be estimated from specifications', async () => {
    const b = browser(app);
    await b.post('/api/v1/services/3d-printing/estimate', { quantity: 1, config: {} }).expect(404);
    await b.post('/api/v1/services/cnc-machining/estimate', { quantity: 1, config: {} }).expect(404);
    await b.post('/api/v1/services/no-such-service/estimate', { quantity: 1, config: {} }).expect(404);
  });

  it('validates the body', async () => {
    const b = browser(app);
    await b.post('/api/v1/services/pcb-fabrication/estimate', { quantity: 0, config: board }).expect(400);
    await b.post('/api/v1/services/pcb-fabrication/estimate', { quantity: 5 }).expect(400);
  });

  it('says so when no pricing rules are published', async () => {
    await resetDb(ctx, { demoPricing: false });
    const b = browser(app);
    const res = await b.post('/api/v1/services/pcb-fabrication/estimate', { quantity: 5, config: board }).expect(200);
    expect(res.body).toMatchObject({ state: 'unavailable' });
    expect(res.body).not.toHaveProperty('outcome');
  });

  it('refuses demonstration rates when demo pricing is off', async () => {
    const strict = testContext({ ALLOW_DEMO_PRICING: 'false' });
    const strictApp = makeApp(strict);
    try {
      const res = await browser(strictApp).post('/api/v1/services/pcb-fabrication/estimate', { quantity: 5, config: board }).expect(200);
      expect(res.body.state).toBe('unavailable');
    } finally {
      await strict.db.$disconnect();
    }
  });

  it('accepts browser requests from the customer app only', async () => {
    await browser(app, 'staff').post('/api/v1/services/pcb-fabrication/estimate', { quantity: 5, config: board }).expect(403);
  });
});
