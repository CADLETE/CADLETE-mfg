import { describe, expect, it } from 'vitest';
import { computePricing, DEFAULT_SETTINGS, type ActiveRules } from '../src/pricing/engine';
import { threeDPrinting } from '../src/pricing/services/three-d-printing';
import { laserCutting } from '../src/pricing/services/laser-cutting';
import { pcbFabrication } from '../src/pricing/services/pcb-fabrication';
import { demoLaser, demoPcb, demoThreeD } from '../src/pricing/demo-params';
import type { ItemInput } from '../src/pricing/types';

const rules = (params: unknown): ActiveRules => ({
  versionId: 'v-test',
  version: 1,
  currency: 'INR',
  isDemo: true,
  publishedAt: new Date(),
  params,
});
const settings = { ...DEFAULT_SETTINGS, taxRules: [{ country: 'IN', label: 'GST', ratePct: 18 }] };

const cube = (size: [number, number, number], over: Record<string, unknown> = {}): ItemInput['analysis'] => ({
  formatKey: 'stl',
  readiness: 'READY',
  issues: [],
  metrics: {
    unitsSource: 'assumed',
    partCount: 1,
    bboxMm: { size },
    volumeMm3: size[0] * size[1] * size[2],
    surfaceAreaMm2: 2 * (size[0] * size[1] + size[0] * size[2] + size[1] * size[2]),
    ...over,
  },
});

const fdm = {
  technology: 'FDM',
  material: 'PLA',
  color: 'Black',
  layer: 'standard',
  infill: '20',
  finish: 'standard',
  units: 'mm',
  unitsConfirmed: true,
};

describe('3D printing pricing', () => {
  it('matches the documented formula for an FDM part (hand-calculated)', () => {
    const { outcome, trace } = computePricing(
      threeDPrinting,
      rules(demoThreeD),
      [{ id: 'a', name: 'Bracket', quantity: 10, config: fdm, analysis: cube([40, 30, 20]) }],
      {},
      settings,
      { country: 'IN' },
    );
    // effective 24 x (0.35 + 0.65 x 0.2) x 1.15 = 13.248 cm3; mass 0.01642752 kg
    // material 0.01642752 x 1200 x 1.05 = 20.6987; machine 13.248/15 x 250 = 220.8
    // post 40 + 52 x 0.15 = 47.8; qc 20; setup 150/10 = 15 -> unit cost 324.2987
    // x 1.35 margin x 0.95 (qty 10) = 415.91
    expect(trace.items[0]!.unitCost).toBe('324.2987');
    expect(outcome.items[0]!.unitPrice).toBe('415.91');
    expect(outcome.subtotal).toBe('4159.10');
    expect(outcome.tax).toEqual({ label: 'GST', ratePct: 18, amount: '748.64' });
    expect(outcome.total).toBe('4907.74');
    expect(outcome.mode).toBe('INSTANT');
    expect(outcome.confidence).toBe('HIGH');
  });

  it('applies quantity discounts in the quantity breaks', () => {
    const { outcome } = computePricing(
      threeDPrinting,
      rules(demoThreeD),
      [{ id: 'a', name: 'P', quantity: 10, config: fdm, analysis: cube([40, 30, 20]) }],
      {},
      settings,
    );
    const breaks = outcome.items[0]!.quantityBreaks;
    expect(breaks.map((b) => b.quantity)).toEqual([10, 50, 100]);
    expect(Number(breaks[2]!.unitPrice)).toBeLessThan(Number(breaks[0]!.unitPrice));
  });

  it('never lets a quantity discount sell below cost', () => {
    const params = { ...demoThreeD, marginPct: 30, quantityDiscounts: [{ minQty: 10, pct: 25 }] };
    const { outcome, trace } = computePricing(
      threeDPrinting,
      rules(params),
      [{ id: 'a', name: 'P', quantity: 10, config: fdm, analysis: cube([40, 30, 20]) }],
      {},
      settings,
    );
    // 1.30 x 0.75 = 0.975 of cost, so the discount stops at cost (324.2987).
    expect(trace.items[0]!.unitCost).toBe('324.2987');
    expect(outcome.items[0]!.unitPrice).toBe('324.30');
    expect(trace.items[0]!.discountCapped).toBe(true);
  });

  it('applies the minimum part price and the minimum order adjustment', () => {
    const { outcome } = computePricing(
      threeDPrinting,
      rules(demoThreeD),
      [{ id: 'a', name: 'Tiny', quantity: 1, config: fdm, analysis: cube([5, 5, 5]) }],
      {},
      settings,
    );
    // A 5 mm cube costs far less than the 150 minimum part price... plus setup; result must respect both floors.
    expect(Number(outcome.items[0]!.unitPrice)).toBeGreaterThanOrEqual(150);
    expect(outcome.minimumOrderAdjustment).not.toBeNull();
    expect(Number(outcome.subtotal) + Number(outcome.minimumOrderAdjustment)).toBe(1000);
  });

  it('express lead time multiplies the price', () => {
    const base = computePricing(
      threeDPrinting,
      rules(demoThreeD),
      [{ id: 'a', name: 'P', quantity: 10, config: fdm, analysis: cube([40, 30, 20]) }],
      { leadTime: 'standard' },
      settings,
    );
    const fast = computePricing(
      threeDPrinting,
      rules(demoThreeD),
      [{ id: 'a', name: 'P', quantity: 10, config: fdm, analysis: cube([40, 30, 20]) }],
      { leadTime: 'express' },
      settings,
    );
    // 324.2986752 x 1.35 x 0.95 x 1.4 = 582.278 (rounded once, from the exact cost, not from 415.91)
    expect(fast.outcome.items[0]!.unitPrice).toBe('582.28');
    expect(fast.outcome.leadTime?.days).toBe(3);
    expect(base.outcome.leadTime?.days).toBe(7);
  });

  it('routes a non-watertight model to engineering review with no price', () => {
    const { outcome } = computePricing(
      threeDPrinting,
      rules(demoThreeD),
      [{ id: 'a', name: 'P', quantity: 1, config: fdm, analysis: cube([10, 10, 10], { volumeMm3: null }) }],
      {},
      settings,
    );
    expect(outcome.mode).toBe('REVIEW_REQUIRED');
    expect(outcome.items[0]!.unitPrice).toBeNull();
    expect(outcome.total).toBeNull();
  });

  it('gives only a preliminary estimate until assumed units are confirmed', () => {
    const { outcome } = computePricing(
      threeDPrinting,
      rules(demoThreeD),
      [{ id: 'a', name: 'P', quantity: 10, config: { ...fdm, unitsConfirmed: false }, analysis: cube([40, 30, 20]) }],
      {},
      settings,
    );
    expect(outcome.mode).toBe('PRELIMINARY_ESTIMATE');
    expect(outcome.estimateRange).not.toBeNull();
  });

  it('scales measurements by the chosen units', () => {
    const inch = computePricing(
      threeDPrinting,
      rules(demoThreeD),
      [{ id: 'a', name: 'P', quantity: 1, config: { ...fdm, units: 'in' }, analysis: cube([2, 2, 2]) }],
      {},
      settings,
    );
    expect(inch.outcome.items[0]!.specs.Size).toBe('50.8 x 50.8 x 50.8 mm');
  });

  it('sends parts larger than the build volume to review', () => {
    const { outcome } = computePricing(
      threeDPrinting,
      rules(demoThreeD),
      [{ id: 'a', name: 'Big', quantity: 1, config: fdm, analysis: cube([400, 100, 100]) }],
      {},
      settings,
    );
    expect(outcome.mode).toBe('REVIEW_REQUIRED');
    expect(outcome.items[0]!.reasons[0]).toMatch(/build volume/);
  });

  it('rejects options that are not offered (server-side validation)', () => {
    const { outcome } = computePricing(
      threeDPrinting,
      rules(demoThreeD),
      [{ id: 'a', name: 'P', quantity: 1, config: { ...fdm, material: 'PA12' }, analysis: cube([10, 10, 10]) }],
      {},
      settings,
    );
    expect(outcome.mode).toBe('INCOMPLETE');
    expect(outcome.items[0]!.fieldErrors?.[0]?.path).toBe('material');
  });

  it('above the instant ceiling, issues an estimate instead of an instant price', () => {
    const { outcome } = computePricing(
      threeDPrinting,
      rules({ ...demoThreeD, instantMaxOrderValue: 1000 }),
      [{ id: 'a', name: 'P', quantity: 10, config: fdm, analysis: cube([40, 30, 20]) }],
      {},
      settings,
    );
    expect(outcome.mode).toBe('PRELIMINARY_ESTIMATE');
  });
});

const plate = (over: Record<string, unknown> = {}): ItemInput['analysis'] => ({
  formatKey: 'dxf',
  readiness: 'READY',
  issues: [],
  metrics: {
    unitsSource: 'file',
    bboxMm: { size: [100, 50] },
    cutLengthMm: 331.42,
    pierceCount: 2,
    openContours: 0,
    bendLines: 0,
    netAreaMm2: 4921.46,
    smallestHoleDiaMm: 10,
    ...over,
  },
});
const ms2 = { material: 'MS_CRCA', thicknessMm: 2, finish: 'none', deburr: true, hasBends: false, units: 'mm', unitsConfirmed: true };

describe('laser cutting pricing', () => {
  it('matches the documented formula (hand-calculated)', () => {
    const { outcome, trace } = computePricing(
      laserCutting,
      rules(demoLaser),
      [{ id: 'a', name: 'Plate', quantity: 10, config: ms2, analysis: plate() }],
      {},
      settings,
    );
    // sheet (110 x 60) / 0.75 = 0.0088 m2 x 1200 = 10.56
    // cut 331.42/3500 + 2 x 1/60 = 0.12802 min -> /60 x 1500 = 3.2005
    // handling 10; deburr 10 + 0.33142 x 8 = 12.65136; setup 300/10 = 30
    expect(Number(trace.items[0]!.unitCost)).toBeCloseTo(66.4119, 3);
    expect(outcome.items[0]!.unitPrice).toBe('86.34'); // x 1.30, no discount below 25
    expect(outcome.mode).toBe('INSTANT');
  });

  it('routes open contours and bends to review', () => {
    expect(
      computePricing(
        laserCutting,
        rules(demoLaser),
        [{ id: 'a', name: 'P', quantity: 1, config: ms2, analysis: plate({ openContours: 1 }) }],
        {},
        settings,
      ).outcome.mode,
    ).toBe('REVIEW_REQUIRED');
    expect(
      computePricing(
        laserCutting,
        rules(demoLaser),
        [{ id: 'a', name: 'P', quantity: 1, config: { ...ms2, hasBends: true }, analysis: plate() }],
        {},
        settings,
      ).outcome.mode,
    ).toBe('REVIEW_REQUIRED');
  });

  it('flags holes smaller than the material thickness', () => {
    const { outcome } = computePricing(
      laserCutting,
      rules(demoLaser),
      [{ id: 'a', name: 'P', quantity: 1, config: ms2, analysis: plate({ smallestHoleDiaMm: 1 }) }],
      {},
      settings,
    );
    expect(outcome.mode).toBe('PRELIMINARY_ESTIMATE');
  });
});

const board = (over: Record<string, unknown> = {}): ItemInput['analysis'] => ({
  formatKey: 'gerber-zip',
  readiness: 'READY',
  issues: [],
  metrics: { boardWidthMm: 50, boardHeightMm: 30, sizeFromOutline: true, layerCount: 2, ...over },
});
const pcbCfg = {
  layers: 2,
  widthMm: 50,
  heightMm: 30,
  thicknessMm: 1.6,
  copperOz: 1,
  surfaceFinish: 'HASL',
  solderMask: 'green',
  silkscreen: 'white',
  electricalTest: true,
};

describe('PCB fabrication pricing', () => {
  it('applies the minimum fabrication charge per design', () => {
    const { outcome } = computePricing(
      pcbFabrication,
      rules(demoPcb),
      [{ id: 'a', name: 'Board', quantity: 5, config: pcbCfg, analysis: board() }],
      {},
      settings,
    );
    // 5 boards of 15 cm2 are far below the 1,500 minimum per design.
    expect(outcome.items[0]!.total).toBe('1500.00');
  });

  it('refuses to price a layer count that contradicts the Gerbers', () => {
    const { outcome } = computePricing(
      pcbFabrication,
      rules(demoPcb),
      [{ id: 'a', name: 'B', quantity: 5, config: { ...pcbCfg, layers: 4 }, analysis: board() }],
      {},
      settings,
    );
    expect(outcome.mode).toBe('REVIEW_REQUIRED');
  });

  it('refuses a board size that contradicts the outline, but accepts rotation', () => {
    expect(
      computePricing(
        pcbFabrication,
        rules(demoPcb),
        [{ id: 'a', name: 'B', quantity: 5, config: { ...pcbCfg, widthMm: 80 }, analysis: board() }],
        {},
        settings,
      ).outcome.mode,
    ).toBe('REVIEW_REQUIRED');
    expect(
      computePricing(
        pcbFabrication,
        rules(demoPcb),
        [{ id: 'a', name: 'B', quantity: 5, config: { ...pcbCfg, widthMm: 30, heightMm: 50 }, analysis: board() }],
        {},
        settings,
      ).outcome.mode,
    ).toBe('INSTANT');
  });

  it('adds layer-dependent lead days', () => {
    const { outcome } = computePricing(
      pcbFabrication,
      rules(demoPcb),
      [{ id: 'a', name: 'B', quantity: 100, config: { ...pcbCfg, layers: 4 }, analysis: board({ layerCount: 4 }) }],
      {},
      settings,
    );
    expect(outcome.leadTime?.days).toBe(9);
  });
});
