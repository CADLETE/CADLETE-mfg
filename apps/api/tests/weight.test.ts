import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { WEIGHED_SERVICES, densityOf, formatWeight, weighJob, weighPart, type PartWeight } from '@cadlete/shared';
import { SERVICES } from '../src/catalog/services';
import { DEMO_PARAMS } from '../src/pricing/demo-params';
import { BASE, makeApp, resetDb, testContext, type TestCtx } from './helpers';
import { fdm, scenario } from './scenario';

/**
 * Part weight: the volume measured from the file times the material's density,
 * per part and for the quantity, with the same part in the other materials.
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

const ok = (w: PartWeight | null) => {
  if (!w?.ok) throw new Error(`expected a weight, got ${JSON.stringify(w)}`);
  return w;
};
const cnc = SERVICES.find((x) => x.slug === 'cnc-machining')!;
/** A 10 mm cube: 1,000 mm³, which is 1 cm³. */
const cube = { volumeMm3: 1000, watertight: true, unitsSource: 'file', partCount: 1 };

describe('the weight rule', () => {
  it('knows the density of every material the weighed services offer', () => {
    for (const [slug, rule] of Object.entries(WEIGHED_SERVICES)) {
      if (rule.material !== 'answer') continue;
      const field = SERVICES.find((x) => x.slug === slug)!.requirements.find((f) => f.key === rule.answerKey)!;
      expect(field, slug).toBeDefined();
      for (const option of field.options!.filter((o) => !/not sure|other/i.test(o))) {
        expect(densityOf(option), `${slug}: ${option}`).toBeDefined();
      }
    }
    const laser = DEMO_PARAMS['laser-cutting'] as { materials: { code: string; name: string }[] };
    for (const m of laser.materials) expect(densityOf(m.name) ?? densityOf(m.code), m.name).toBeDefined();
    const printing = DEMO_PARAMS['3d-printing'] as { materials: { code: string; name: string }[] };
    for (const m of printing.materials) expect(densityOf(m.name) ?? densityOf(m.code), m.name).toBeDefined();
  });

  it('multiplies the measured volume by the density, per part and for the quantity', () => {
    const w = ok(
      weighPart({
        service: 'cnc-machining',
        metrics: cube,
        config: {},
        answers: { material: 'Aluminium 6061' },
        quantity: 250,
        requirements: cnc.requirements,
      }),
    );
    expect(w).toMatchObject({
      material: 'Aluminium 6061',
      density: 2.7,
      gramsEach: 2.7,
      totalGrams: 675,
      basis: 'volume',
      approximate: false,
    });
    expect(w.notes).toContain('This is the finished part. The stock it is machined from weighs more.');
    // The same part in every other material the service offers, for comparison.
    expect(w.compare.map((c) => c.material)).toEqual(cnc.requirements[0]!.options!.filter((o) => !/not sure|other/i.test(o)));
    expect(w.compare.find((c) => c.material === 'Brass')!.gramsEach).toBe(8.5);
    expect(formatWeight(w.gramsEach)).toBe('2.70 g');
    expect(formatWeight(w.totalGrams)).toBe('675 g');
    expect(formatWeight(99_840)).toBe('99.8 kg');
    expect(formatWeight(1_250)).toBe('1.25 kg');
  });

  it('asks for a material first, and still shows the part in each one', () => {
    const w = weighPart({
      service: 'cnc-machining',
      metrics: cube,
      config: {},
      answers: { material: 'Other / not sure' },
      quantity: 1,
      requirements: cnc.requirements,
    });
    expect(w).toMatchObject({ ok: false, reason: 'no-material' });
    expect(w!.compare.length).toBeGreaterThan(5);
  });

  it('cannot weigh an open model, a file still being measured, or a service whose parts are not weighed', () => {
    expect(
      weighPart({
        service: 'cnc-machining',
        metrics: { volumeMm3: null, watertight: false },
        config: {},
        answers: { material: 'Brass' },
        quantity: 1,
      }),
    ).toMatchObject({
      ok: false,
      reason: 'no-geometry',
    });
    expect(weighPart({ service: 'cnc-machining', metrics: null, measuring: true, config: {}, answers: {}, quantity: 1 })).toMatchObject({
      ok: false,
      reason: 'measuring',
    });
    expect(weighPart({ service: 'pcb-assembly', metrics: cube, config: {}, answers: {}, quantity: 1 })).toBeNull();
  });

  it('weighs a flat outline at the sheet thickness, and says the units are assumed', () => {
    const sheet = SERVICES.find((x) => x.slug === 'sheet-metal-fabrication')!;
    const outline = { netAreaMm2: 10_000, unitsSource: 'assumed' };
    expect(
      weighPart({
        service: 'sheet-metal-fabrication',
        metrics: outline,
        config: {},
        answers: { material: 'Mild steel (CRCA)' },
        quantity: 1,
      }),
    ).toMatchObject({
      ok: false,
      reason: 'no-thickness',
    });
    const w = ok(
      weighPart({
        service: 'sheet-metal-fabrication',
        metrics: outline,
        config: {},
        answers: { material: 'Mild steel (CRCA)', thicknessMm: 2 },
        quantity: 4,
        requirements: sheet.requirements,
      }),
    );
    // 100 cm² x 0.2 cm = 20 cm³ of steel at 7.85 g/cm³.
    expect(w).toMatchObject({ gramsEach: 157, totalGrams: 628, basis: 'area', approximate: true });
    expect(w.notes).toContain('Assumes the file is in millimetres.');
  });

  it('weighs an FDM print at its infill, and scales the volume by the file units', () => {
    const options = {
      technologies: [
        {
          code: 'FDM',
          materials: [
            { code: 'PLA', name: 'PLA', densityGPerCm3: 1.24 },
            { code: 'ABS', name: 'ABS', densityGPerCm3: 1.04 },
          ],
        },
      ],
      infill: [{ code: '20', name: '20% (light)', solidFraction: 0.48 }],
    };
    const w = ok(weighPart({ service: '3d-printing', metrics: cube, config: { ...fdm, units: 'cm' }, answers: {}, quantity: 1, options }));
    // 1 cm cube read as centimetres: 1,000 cm³ of PLA, printed 48% solid.
    expect(w).toMatchObject({ material: 'PLA', solidGramsEach: 1240, gramsEach: 595.2, infill: '20%' });
    expect(w.compare.find((c) => c.material === 'ABS')!.gramsEach).toBe(499.2);
  });

  it('adds up the lines of a job and counts the ones it could not weigh', () => {
    const a = weighPart({ service: 'cnc-machining', metrics: cube, config: {}, answers: { material: 'Brass' }, quantity: 10 });
    const b = weighPart({ service: 'cnc-machining', metrics: null, measuring: true, config: {}, answers: {}, quantity: 1 });
    expect(weighJob([a, b])).toEqual({ totalGrams: 85, weighed: 1, missing: 1 });
    expect(weighJob([null])).toBeNull();
  });
});

describe('weights on the job page and in the staff console', () => {
  it('weighs each part from its file and the material answer', async () => {
    const b = await s.customer();
    const job = await s.moldingJob(b, { parts: ['Housing', 'Lid'] });
    const detail = (await b.get(`${C}/quote-requests/${job.id}`).expect(200)).body.request;
    // Each part is a 60 x 40 x 20 mm block: 48 cm³ of ABS at 1.04 g/cm³, 2,000 of each.
    expect(detail.items[0].weight).toMatchObject({ ok: true, material: 'ABS', gramsEach: 49.92, totalGrams: 99_840, quantity: 2000 });
    expect(detail.items[0].weight.notes).toContain('This is the moulded part. The runner and sprue are not included.');
    expect(detail.weight).toEqual({ totalGrams: 199_680, weighed: 2, missing: 0 });

    const eng = await s.staff('ENGINEER');
    const staffView = (await eng.get(`${S}/quote-requests/${job.id}`).expect(200)).body.request;
    expect(staffView.items[1].weight).toMatchObject({ ok: true, gramsEach: 49.92 });
    expect(staffView.weight.totalGrams).toBe(199_680);
  });

  it('uses the printing material and infill from the published options for a 3D print', async () => {
    const b = await s.customer();
    const job = await s.instantJob(b);
    const w = (await b.get(`${C}/quote-requests/${job.id}`).expect(200)).body.request.items[0].weight;
    // A 40 x 30 x 20 mm block is 24 cm³: 29.76 g of solid PLA, 48% of it at 20% infill.
    expect(w).toMatchObject({ ok: true, material: 'PLA', solidGramsEach: 29.76, gramsEach: 14.285, totalGrams: 142.8, infill: '20%' });
  });

  it('leaves weight out for services whose parts are not weighed', async () => {
    const b = await s.customer();
    const id = (await b.post(`${C}/quote-requests`, { serviceSlug: 'box-build' }).expect(201)).body.request.id;
    const detail = (await b.get(`${C}/quote-requests/${id}`).expect(200)).body.request;
    expect(detail.weight).toBeNull();
  });
});
