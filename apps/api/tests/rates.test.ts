import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { BASE, createStaff, makeApp, resetDb, signIn, testContext, type TestCtx } from './helpers';
import { scenario } from './scenario';
import { sheet, templateRows, toRates, type Row } from './rate-card';
import { ESTIMATORS, priceEstimate } from '../src/costing/estimators';

/**
 * CADLETE's rate card (import, compare, publish, rules made from it) and the
 * engineers' cost estimates worked out from it.
 *
 * Test sheets come from the blank template with neutral numbers (rate-card.ts).
 */
let ctx: TestCtx;
let app: Express;
let s: ReturnType<typeof scenario>;
const S = BASE.staff;
const A = BASE.admin;

let rows0: Row[] = [];

function rowsWith(patch: (rows: Row[]) => Row[] = (r) => r): Row[] {
  return patch(rows0.map((r) => ({ ...r })));
}

async function admin() {
  return signIn(app, 'admin', await createStaff(ctx, 'ADMIN', `admin-${Date.now()}-${Math.random()}@cadlete.test`));
}

async function importCard(tab: Awaited<ReturnType<typeof admin>>, rows: Row[]) {
  return (await tab.uploadTo(`${A}/rates/import`, await sheet(rows), 'rates.xlsx').expect(201)).body as { id: string; version: number };
}

async function publishedCard(rows = rowsWith()) {
  const a = await admin();
  const card = await importCard(a, rows);
  await a.post(`${A}/rates/${card.id}/publish`, { confirmRealRates: true }).expect(200);
  return { a, card };
}

beforeAll(async () => {
  ctx = testContext({ ALLOW_GUEST_QUOTES: 'false' });
  app = makeApp(ctx);
  s = scenario(ctx, app);
  rows0 = await templateRows();
});
afterAll(() => ctx.db.$disconnect());
beforeEach(async () => {
  await resetDb(ctx);
  ctx.mailer.sent.length = 0;
});

describe('rate card', () => {
  it('imports a sheet as a draft, reports unfilled and repeated rows, and needs confirmation to publish', async () => {
    const a = await admin();
    const rows = rowsWith((r) => [
      ...r.map((x) => (x.code === 'cnc.mat.peek' ? { ...x, value: 'XX' } : x.code === 'cnc.machine.axis5' ? { ...x, value: 'NO' } : x)),
      { code: 'gen.margin', item: 'Margin again', unit: '%', value: 99 },
    ]);
    const card = await importCard(a, rows);
    expect(card.version).toBe(1);

    const d = (await a.get(`${A}/rates/${card.id}`).expect(200)).body.card;
    expect(d.status).toBe('DRAFT');
    expect(d.rates['cnc.machine.axis5']).toMatchObject({ offered: false, value: null });
    expect(d.rates['gen.margin'].value).toBe(25);
    expect(d.problems.map((p: { code: string }) => p.code).sort()).toEqual(['cnc.mat.peek', 'gen.margin']);

    await a.uploadTo(`${A}/rates/import`, Buffer.from('not a sheet'), 'rates.csv').expect(400);
    await a.post(`${A}/rates/${card.id}/publish`, {}).expect(400);
    await a.post(`${A}/rates/${card.id}/publish`, { confirmRealRates: true }).expect(200);
    await a.post(`${A}/rates/${card.id}/publish`, { confirmRealRates: true }).expect(409);
  });

  it('compares a new draft with the published card and archives the old card on publish', async () => {
    const { a, card } = await publishedCard();
    const v2 = await importCard(
      a,
      rowsWith((r) => r.map((x) => (x.code === 'cnc.machine.vmc3' ? { ...x, value: 750 } : x))),
    );
    const d = (await a.get(`${A}/rates/${v2.id}`).expect(200)).body.card;
    expect(d.comparedWith).toBe(1);
    expect(d.changes).toEqual([expect.objectContaining({ code: 'cnc.machine.vmc3', from: 600, to: 750 })]);

    await a.post(`${A}/rates/${v2.id}/publish`, { confirmRealRates: true }).expect(200);
    const list = (await a.get(`${A}/rates`).expect(200)).body.cards;
    expect(list.map((c: { version: number; status: string }) => [c.version, c.status])).toEqual([
      [2, 'PUBLISHED'],
      [1, 'ARCHIVED'],
    ]);
    expect(card.version).toBe(1);
  });

  it('creates valid draft instant-quote rules from the published card', async () => {
    const a = await admin();
    await a.post(`${A}/rates/generate-rules`).expect(409);
    await publishedCard();
    const r = (await a.post(`${A}/rates/generate-rules`).expect(201)).body;
    expect(r.rateCard).toBe(1);
    expect(r.rules.map((x: { slug: string }) => x.slug).sort()).toEqual(['3d-printing', 'laser-cutting', 'pcb-fabrication']);
    const drafts = await ctx.db.pricingRuleVersion.findMany({ where: { status: 'DRAFT' } });
    expect(drafts).toHaveLength(3);
    // Built on demo rules, so they stay demo until an administrator confirms real rates.
    expect(drafts.every((v) => v.isDemo)).toBe(true);
    // 25% margin: the 30% discount at 1,000+ would sell below cost, and the report says so.
    for (const rule of r.rules) expect(rule.notes.join(' ')).toContain('30% (1000+) are more than a 25% margin allows');
  });
});

describe('cost estimators', () => {
  it('every estimator runs on a card built from the template', () => {
    const rates = toRates(rows0);
    for (const e of ESTIMATORS) {
      const input: Record<string, unknown> = {};
      for (const f of e.fields(rates)) {
        if (f.default !== undefined) input[f.key] = f.default;
        else if (f.type === 'select') input[f.key] = f.options[0]?.value;
      }
      Object.assign(input, { thicknessMm: 1.5, l: 120, w: 80, h: 40, smtPoints: 200 });
      const est = e.estimate(rates, { volumeCm3: 48, areaCm2: 88, sizeMm: [60, 40, 20] }, input, 100);
      const priced = priceEstimate(rates, est, 100, false);
      expect(est.perPart.length, e.key).toBeGreaterThan(0);
      expect(priced.unitPrice, e.key).toBeGreaterThan(0);
      for (const l of [...est.perPart, ...est.oneTime, ...est.tooling]) expect(Number.isFinite(l.amount), `${e.key} ${l.code}`).toBe(true);
    }
  });

  it('works out a CNC estimate from the part’s file and saves it for the quote', async () => {
    await publishedCard(rowsWith((r) => r.map((x) => (x.code === 'cnc.mat.al6061' ? { ...x, note: 'Approx. test price' } : x))));
    const b = await s.verifiedCustomer();
    const job = await s.moldingJob(b);
    const eng = await s.staff('ENGINEER');
    const body = {
      process: 'cnc',
      itemId: job.itemIds[0],
      quantity: 10,
      inputs: { material: 'al6061', machine: 'vmc3', setups: 2 },
    };
    const est = (await eng.post(`${S}/quote-requests/${job.id}/estimates/preview`, body).expect(200)).body.estimate;

    // 60 x 40 x 20 mm box: 48 cm³, 88 cm². Block 66 x 46 x 26 mm of aluminium at 2.7 g/cm³.
    const stockKg = (66 * 46 * 26 * 2.7) / 1e6;
    const line = (code: string) => est.perPart.find((l: { code: string }) => l.code === code).amount;
    expect(line('material')).toBeCloseTo(stockKg * 500 * 1.05, 2);
    const minutes = ((66 * 46 * 26) / 1000 - 48) / 18 + 88 / 12 + 2 * 2.5;
    expect(line('machining')).toBeCloseTo((minutes / 60) * 600, 2);
    expect(line('deburr')).toBe(20);
    const once = est.oneTime.reduce((t: number, l: { amount: number }) => t + l.amount, 0);
    expect(once).toBeCloseTo(2 * 400 + (0.5 + 1 + 88 / 400) * 600, 2);
    const perPart = est.perPart.reduce((t: number, l: { amount: number }) => t + l.amount, 0);
    expect(est.unitPrice).toBeCloseTo((perPart + once / 10) * 1.25 * 0.96, 1);
    expect(est.discountPct).toBe(4);
    expect(est.approximateRates).toEqual([expect.objectContaining({ code: 'cnc.mat.al6061' })]);
    expect(est.rateCardVersion).toBe(1);

    await eng.post(`${S}/quote-requests/${job.id}/estimates`, body).expect(201);
    const list = (await eng.get(`${S}/quote-requests/${job.id}/estimates`).expect(200)).body;
    expect(list.estimates).toHaveLength(1);
    expect(list.estimates[0]).toMatchObject({ process: 'cnc', quantity: 10, outdated: false, label: 'CNC machining: Housing' });
    expect(list.fx).toMatchObject({ USD: 90, bufferPct: 10 });

    await eng.del(`${S}/quote-requests/${job.id}/estimates/${list.estimates[0].id}`).expect(204);
    expect((await eng.get(`${S}/quote-requests/${job.id}/estimates`).expect(200)).body.estimates).toHaveLength(0);
  });

  it('prices a mold as its own tooling and warns below the usual minimum run', async () => {
    await publishedCard();
    const b = await s.verifiedCustomer();
    const job = await s.moldingJob(b);
    const eng = await s.staff('ENGINEER');
    const est = (
      await eng
        .post(`${S}/quote-requests/${job.id}/estimates/preview`, {
          process: 'injection-molding',
          itemId: job.itemIds[0],
          quantity: 50,
          inputs: { material: 'abs', tool: 'p20', wallMm: 2 },
        })
        .expect(200)
    ).body.estimate;
    expect(est.tooling[0]).toMatchObject({ code: 'mold', amount: 250000 });
    const tooling = est.tooling.reduce((t: number, l: { amount: number }) => t + l.amount, 0);
    expect(est.toolingPrice).toBeCloseTo(tooling * 1.25, 1);
    expect(est.warnings.join(' ')).toContain('below CADLETE’s usual minimum run');
  });

  it('raises the unit price to reach the minimum order', async () => {
    await publishedCard();
    const b = await s.verifiedCustomer();
    const job = await s.moldingJob(b);
    const eng = await s.staff('ENGINEER');
    const est = (
      await eng
        .post(`${S}/quote-requests/${job.id}/estimates/preview`, { process: 'box-build', quantity: 1, inputs: { screw: 4 } })
        .expect(200)
    ).body.estimate;
    expect(est.raisedTo).toBe('order');
    expect(est.unitPrice).toBe(1000);
    expect(est.warnings.join(' ')).toContain('minimum order');
  });

  it('holds the price at cost when a quantity discount is larger than the margin allows', async () => {
    await publishedCard();
    const b = await s.verifiedCustomer();
    const job = await s.moldingJob(b);
    const eng = await s.staff('ENGINEER');
    const body = { process: 'cnc', itemId: job.itemIds[0], inputs: { material: 'al6061', machine: 'vmc3' } };
    // 25% margin: 16% off at 500+ still covers cost, 30% off at 1,000+ would not.
    const at500 = (await eng.post(`${S}/quote-requests/${job.id}/estimates/preview`, { ...body, quantity: 500 }).expect(200)).body.estimate;
    expect(at500.discountCapped).toBe(false);
    const at1000 = (await eng.post(`${S}/quote-requests/${job.id}/estimates/preview`, { ...body, quantity: 1000 }).expect(200)).body
      .estimate;
    expect(at1000.discountCapped).toBe(true);
    expect(at1000.unitPrice).toBeGreaterThanOrEqual(at1000.unitCost);
    expect(at1000.unitPrice).toBeCloseTo(at1000.unitCost, 1);
    expect(at1000.warnings.join(' ')).toContain('held at cost');
  });

  it('refuses estimates without a published card, bad answers, and roles that may not see costs', async () => {
    const b = await s.verifiedCustomer();
    const job = await s.moldingJob(b);
    const eng = await s.staff('ENGINEER');
    const body = { process: 'cnc', itemId: job.itemIds[0], quantity: 10, inputs: { material: 'al6061' } };
    expect((await eng.get(`${S}/costing/processes`).expect(200)).body.rateCard).toBeNull();
    await eng.post(`${S}/quote-requests/${job.id}/estimates/preview`, body).expect(409);

    await publishedCard();
    const p = (await eng.get(`${S}/costing/processes`).expect(200)).body;
    expect(p.rateCard.version).toBe(1);
    expect(p.processes.map((x: { key: string }) => x.key)).toContain('cnc');

    const bad = await eng
      .post(`${S}/quote-requests/${job.id}/estimates/preview`, { ...body, inputs: { material: 'unobtainium' } })
      .expect(400);
    expect(bad.body.error.details[0].path).toBe('material');

    const sales = await s.staff('SALES');
    await sales.get(`${S}/costing/processes`).expect(403);
    await sales.post(`${S}/quote-requests/${job.id}/estimates/preview`, body).expect(403);
    const finance = await s.staff('FINANCE');
    await finance.get(`${S}/quote-requests/${job.id}/estimates`).expect(200);
    await finance.post(`${S}/quote-requests/${job.id}/estimates/preview`, body).expect(403);
  });
});
