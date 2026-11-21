import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { BASE, createStaff, makeApp, resetDb, signIn, testContext, type TestCtx } from './helpers';
import { scenario } from './scenario';
import { publishRates } from './rate-card';

/**
 * Delivered price: the customer's delivery and import answers, the dated duty
 * table, and the engineer's calculation of packing, export, freight,
 * insurance, broker and duty. Test rates come from rate-card.ts.
 */
let ctx: TestCtx;
let app: Express;
let s: ReturnType<typeof scenario>;
const C = BASE.client;
const S = BASE.staff;
const A = BASE.admin;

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

async function admin() {
  return signIn(app, 'admin', await createStaff(ctx, 'ADMIN', `admin-${Date.now()}@cadlete.test`));
}

async function duties(rows: object[]) {
  const a = await admin();
  await a.put(`${A}/settings/duties`, { rows }).expect(200);
}

const US_DUTIES = [
  { country: 'US', hsPrefix: '', dutyPct: 3, dutyBasis: 'FOB', asOf: '2026-10-01', source: 'test schedule' },
  {
    country: 'US',
    hsPrefix: '3926',
    label: 'Plastic articles',
    dutyPct: 5.3,
    dutyBasis: 'FOB',
    asOf: '2026-10-01',
    source: 'test schedule',
  },
];

describe('customer delivery answers', () => {
  it('saves the answers on the job, shows them to staff and logs them', async () => {
    const b = await s.verifiedCustomer();
    const job = await s.moldingJob(b);
    const answers = {
      terms: 'DDP',
      country: 'us',
      city: 'Austin',
      importer: 'CADLETE',
      customsBond: 'NO',
      importId: '12-3456789',
      hsCode: '3926.90',
      speed: 'BALANCED',
    };
    await b.put(`${C}/quote-requests/${job.id}/delivery`, { ...answers, country: 'USA' }).expect(400);
    await b.put(`${C}/quote-requests/${job.id}/delivery`, { ...answers, hsCode: 'plastic' }).expect(400);
    await b.put(`${C}/quote-requests/${job.id}/delivery`, answers).expect(200);

    const mine = (await b.get(`${C}/quote-requests/${job.id}`).expect(200)).body.request;
    expect(mine.delivery).toMatchObject({ terms: 'DDP', country: 'US', importer: 'CADLETE', hsCode: '3926.90' });
    expect(mine.deliveryAnsweredAt).toBeTruthy();

    const eng = await s.staff('ENGINEER');
    const staffView = (await eng.get(`${S}/quote-requests/${job.id}`).expect(200)).body.request;
    expect(staffView.delivery).toMatchObject({ country: 'US', customsBond: 'NO' });
    expect(staffView.activities.some((x: { type: string }) => x.type === 'delivery.answered')).toBe(true);

    // Another company cannot see or change it.
    const other = await s.verifiedCustomer({ email: 'other@example.com', companyName: 'Other Co' });
    await other.put(`${C}/quote-requests/${job.id}/delivery`, answers).expect(404);
  });
});

describe('duty table', () => {
  it('stores dated rates and rejects rows without a date', async () => {
    const a = await admin();
    await a.put(`${A}/settings/duties`, { rows: [{ country: 'US', dutyPct: 3, dutyBasis: 'FOB', asOf: 'last week' }] }).expect(400);
    await a.put(`${A}/settings/duties`, { rows: US_DUTIES }).expect(200);
    const saved = (await a.get(`${A}/settings/duties`).expect(200)).body.settings.rows;
    expect(saved).toHaveLength(2);
    expect(saved[1]).toMatchObject({ hsPrefix: '3926', dutyPct: 5.3, taxBasis: 'CIF_DUTY', taxPct: 0 });
  });
});

describe('delivered price', () => {
  async function setup() {
    await publishRates(ctx);
    const b = await s.verifiedCustomer();
    const job = await s.moldingJob(b);
    const eng = await s.staff('ENGINEER');
    return { b, job, eng };
  }
  const base = { country: 'US', mode: 'AIR', grossKg: 100, cbm: 0.2, cartons: 3, pallets: 1, goodsValue: 100000, hsCode: '3926.90' };

  it('starts from the customer’s answers and the packed size of the parts', async () => {
    const { b, job, eng } = await setup();
    await b.put(`${C}/quote-requests/${job.id}/delivery`, { terms: 'DDP', country: 'US', hsCode: '3926.90' }).expect(200);
    const d = (await eng.get(`${S}/quote-requests/${job.id}/delivered-price/defaults`).expect(200)).body;
    expect(d).toMatchObject({ country: 'US', destination: 'USA', answers: { terms: 'DDP' } });
    expect(d.modes).toEqual(['COURIER', 'AIR', 'LCL', 'FCL20', 'FCL40']);
    // 2,000 parts of 60 x 40 x 20 mm, packed at 1.6 times their boxes: 0.154 m³ in 3 cartons.
    expect(d.size.cbm).toBeCloseTo(0.154, 3);
    expect(d.size.cartons).toBe(3);
    // ABS at 1.04 g/cm³: 49.92 g x 2,000 plus 15% packaging.
    expect(d.size.grossKg).toBeCloseTo(114.82, 1);
    expect(d.fx).toMatchObject({ USD: 90, bufferPct: 10 });
  });

  it('prices door delivery with duty paid, using the longest matching duty row', async () => {
    const { job, eng } = await setup();
    await duties(US_DUTIES);
    const r = (await eng.post(`${S}/quote-requests/${job.id}/delivered-price`, { ...base, terms: 'DDP' }).expect(200)).body.delivered;
    const amount = (code: string) => r.lines.find((l: { code: string }) => l.code === code)?.amount;
    expect(amount('ship.pack.carton')).toBe(300);
    expect(amount('ship.pack.pallet')).toBe(2000);
    expect(amount('ship.pack.labour')).toBe(500);
    expect(amount('ship.in.transport') + amount('ship.in.customs') + amount('ship.in.docs')).toBe(13000);
    // Air: 100 kg actual beats 0.2 m³ x 166.7 kg volume weight.
    expect(amount('ship.air.usa')).toBe(50000);
    expect(amount('ship.dest.insurance')).toBe(500);
    expect(amount('ship.dest.delivery')).toBe(20000);
    expect(amount('ship.dest.broker_us')).toBe(15000);
    // HS 3926.90 matches the 3926 row (5.3%) over the general US row, on the FOB value 100,000 + 2,800 + 13,000.
    expect(amount('duty')).toBeCloseTo(115800 * 0.053, 2);
    expect(r.shipping).toBe(101300);
    expect(r.duties).toBeCloseTo(6137.4, 2);
    expect(r.dutyRule).toMatchObject({ asOf: '2026-10-01', dutyPct: 5.3, manual: false });
    expect(r.assumptions.join(' ')).toContain('as of 2026-10-01');
  });

  it('stops at the right point for each term', async () => {
    const { job, eng } = await setup();
    const exw = (await eng.post(`${S}/quote-requests/${job.id}/delivered-price`, { ...base, terms: 'EXW' }).expect(200)).body.delivered;
    expect(exw.lines.map((l: { group: string }) => l.group)).toEqual(['packing', 'packing', 'packing']);
    expect(exw.total).toBe(2800);
    const fob = (await eng.post(`${S}/quote-requests/${job.id}/delivered-price`, { ...base, terms: 'FOB' }).expect(200)).body.delivered;
    expect(fob.total).toBe(15800);
    const dap = (await eng.post(`${S}/quote-requests/${job.id}/delivered-price`, { ...base, terms: 'DAP', mode: 'COURIER' }).expect(200))
      .body.delivered;
    // Courier: no pallets, no export or broker lines, no duty; 100 kg x 700.
    expect(dap.lines.map((l: { code: string }) => l.code)).toEqual([
      'ship.pack.carton',
      'ship.pack.labour',
      'ship.courier.usa',
      'ship.dest.insurance',
    ]);
    expect(dap.total).toBe(300 + 500 + 70000 + 500);
    const small = (
      await eng
        .post(`${S}/quote-requests/${job.id}/delivered-price`, { ...base, terms: 'DAP', mode: 'COURIER', grossKg: 2, cbm: 0.001 })
        .expect(200)
    ).body.delivered;
    expect(small.lines.find((l: { code: string }) => l.code === 'ship.courier.usa').amount).toBe(3000);
  });

  it('asks the engineer when the card or the duty table has no figure', async () => {
    const { job, eng } = await setup();
    const de = (await eng.post(`${S}/quote-requests/${job.id}/delivered-price`, { ...base, terms: 'DDP', country: 'DE' }).expect(200)).body
      .delivered;
    expect(de.warnings.join(' ')).toContain('The duty table has no rate for DE');
    expect(de.duties).toBe(0);
    const manual = (
      await eng
        .post(`${S}/quote-requests/${job.id}/delivered-price`, { ...base, terms: 'DDP', country: 'DE', dutyPctOverride: 4 })
        .expect(200)
    ).body.delivered;
    expect(manual.dutyRule).toMatchObject({ dutyPct: 4, manual: true });
    expect(manual.warnings.join(' ')).toContain('CIF value');

    const br = (await eng.post(`${S}/quote-requests/${job.id}/delivered-price`, { ...base, terms: 'DAP', country: 'BR' }).expect(200)).body
      .delivered;
    expect(br.warnings.join(' ')).toContain('no air cargo rate to BR');
    const brOwn = (
      await eng
        .post(`${S}/quote-requests/${job.id}/delivered-price`, { ...base, terms: 'DAP', country: 'BR', freightOverride: 42000 })
        .expect(200)
    ).body.delivered;
    expect(brOwn.lines.find((l: { code: string }) => l.code === 'freight').amount).toBe(42000);
  });

  it('needs a published card and a role that builds quotes', async () => {
    const b = await s.verifiedCustomer();
    const job = await s.moldingJob(b);
    const eng = await s.staff('ENGINEER');
    await eng.get(`${S}/quote-requests/${job.id}/delivered-price/defaults`).expect(409);
    await publishRates(ctx);
    const sales = await s.staff('SALES');
    await sales.post(`${S}/quote-requests/${job.id}/delivered-price`, { ...base, terms: 'FOB' }).expect(200);
    const pm = await s.staff('PRODUCTION_MANAGER');
    await pm.get(`${S}/quote-requests/${job.id}/delivered-price/defaults`).expect(403);
  });
});
