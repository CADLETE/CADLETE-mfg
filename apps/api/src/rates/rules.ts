import type { Request } from 'express';
import type { AppContext } from '../context';
import type { Prisma } from '../generated/prisma/client';
import type { UserActor } from '../auth/actor';
import { badRequest, conflict } from '../http/errors';
import { audit } from '../audit';
import { PRICING_MODULES } from '../pricing/engine';
import type { ThreeDParams } from '../pricing/services/three-d-printing';
import type { LaserParams } from '../pricing/services/laser-cutting';
import type { PcbParams } from '../pricing/services/pcb-fabrication';
import { loadRates, type Rates } from './service';

/**
 * Turns the published rate card into draft instant-quote rules for the three
 * services that price parts automatically (3D printing, laser cutting, PCB
 * fabrication). Only the money values and lead times come from the card.
 * Technical values the card does not hold (printer speeds, build volumes,
 * support factors, cutting speeds, board size limits) are kept from the
 * version the draft is based on, and the report lists each of them so an
 * administrator can check them before publishing.
 */

export type RuleReport = { slug: string; used: string[]; kept: string[]; notes: string[] };

class Reader {
  used = new Set<string>();
  constructor(private rates: Rates) {}
  /** A rate the card must have. */
  num(code: string): number {
    const r = this.rates[code];
    if (!r || !r.offered || r.value === null) throw badRequest(`The rate card has no value for ${code}${r ? ` (${r.item})` : ''}.`);
    this.used.add(code);
    return r.value;
  }
  /** A rate that may be missing or marked NO; undefined then. */
  opt(code: string): number | undefined {
    const r = this.rates[code];
    if (!r || !r.offered || r.value === null) return undefined;
    this.used.add(code);
    return r.value;
  }
  offered(code: string): boolean {
    const r = this.rates[code];
    return !!r && r.offered && r.value !== null;
  }
}

function commercial(rd: Reader, prefix: { minPart?: string; normal: string; express: string }) {
  const rush = rd.num('gen.rush');
  const discounts = (
    [
      [10, 'gen.disc.10'],
      [50, 'gen.disc.50'],
      [100, 'gen.disc.100'],
      [500, 'gen.disc.500'],
      [1000, 'gen.disc.1000'],
    ] as const
  )
    .map(([minQty, code]) => ({ minQty, pct: rd.opt(code) ?? 0 }))
    .filter((d) => d.pct > 0);
  const express = rd.opt(prefix.express);
  return {
    marginPct: rd.num('gen.margin'),
    minimumPartPrice: prefix.minPart ? rd.num(prefix.minPart) : 0,
    minimumOrderValue: rd.num('gen.min_order'),
    quantityDiscounts: discounts,
    leadTimes: [
      { code: 'standard', name: 'Standard', days: Math.max(1, Math.round(rd.num(prefix.normal))), multiplier: 1 },
      ...(express !== undefined
        ? [
            {
              code: 'express',
              name: 'Express',
              days: Math.max(1, Math.round(express)),
              multiplier: Math.round((1 + rush / 100) * 100) / 100,
            },
          ]
        : []),
    ],
    validityDays: Math.max(1, Math.min(180, Math.round(rd.num('gen.quote_valid')))),
  };
}

// Typical published densities (kg/m3) to turn a price per kg into a price per square metre of sheet.
const SHEET_DENSITY: Record<string, number> = { MS: 7850, GI: 7850, SS: 7930, AL: 2680 };
const SQFT_PER_M2 = 10.7639;

export function threeDFromRates(rates: Rates, base: ThreeDParams): { params: ThreeDParams; report: RuleReport } {
  const rd = new Reader(rates);
  const kept: string[] = [];
  const notes: string[] = [];
  const machine: Record<string, string> = { FDM: '3dp.machine.fdm', SLA: '3dp.machine.sla', MJF: '3dp.machine.mjf' };
  const technologies = base.technologies.map((t) => {
    const code = machine[t.code]!;
    const offered = rd.offered(code);
    const next = {
      ...t,
      enabled: t.enabled && offered,
      setupFeePerPart: rd.num('3dp.handle.setup'),
      postProcessPerPart: rd.num('3dp.handle.support'),
    };
    if (t.code !== 'MJF' && offered) next.machineRatePerHour = rd.num(code);
    if (t.code === 'MJF') {
      rd.opt(code);
      notes.push(
        'MJF is priced by the space a part takes in the powder bed, not by the hour. Its bed cost per cm³ was kept; check it against the MJF hourly rate.',
      );
    }
    kept.push(`${t.name}: speed, build volume, support and waste factors, minimum feature`);
    return next;
  });
  const materialCode: Record<string, string> = {
    PLA: '3dp.mat.pla',
    PETG: '3dp.mat.petg',
    ABS: '3dp.mat.abs',
    RESIN_STD: '3dp.mat.resin_std',
    RESIN_TOUGH: '3dp.mat.resin_tough',
    PA12: '3dp.mat.pa12',
  };
  const materials = base.materials.map((m) => {
    const code = materialCode[m.code];
    if (!code) {
      kept.push(`${m.name}: price (no row on the rate card)`);
      return m;
    }
    const price = rd.opt(code);
    return price === undefined ? { ...m, enabled: false } : { ...m, pricePerKg: price };
  });
  for (const [code, label] of [
    ['3dp.mat.asa', 'ASA'],
    ['3dp.mat.tpu', 'TPU'],
    ['3dp.mat.nylon_fdm', 'FDM nylon'],
    ['3dp.mat.resin_clear', 'Clear resin'],
    ['3dp.mat.pa12_gf', 'PA12 glass filled'],
  ] as const) {
    if (rd.offered(code))
      notes.push(
        `${label} has a rate but is not offered for instant quotes yet. Add it in the pricing console with its density and colours.`,
      );
  }
  const finishCode: Record<string, string> = { sanded: '3dp.finish.sanding', painted: '3dp.finish.paint' };
  const finishes = base.finishes.map((f) => {
    const code = finishCode[f.code];
    if (!code) return f;
    const price = rd.opt(code);
    // The rate card prices finishing per average part, so the area part of the formula is set to zero.
    return price === undefined ? f : { ...f, perPart: price, perCm2: 0 };
  });
  kept.push('Quality check per part, infill options, wall fraction, instant limits');
  const params: ThreeDParams = {
    ...base,
    technologies,
    materials,
    finishes,
    ...commercial(rd, { minPart: '3dp.order.min_part', normal: '3dp.order.days_normal', express: '3dp.order.days_express' }),
  };
  return { params, report: { slug: '3d-printing', used: [...rd.used], kept, notes } };
}

export function laserFromRates(rates: Rates, base: LaserParams): { params: LaserParams; report: RuleReport } {
  const rd = new Reader(rates);
  const kept: string[] = ['Machine rate per hour, cutting speeds and pierce times (used only where the card has no price per metre)'];
  const notes: string[] = [];
  const families: { code: string; name: string; family: keyof typeof SHEET_DENSITY; kg: string; prefix: string; mm: number[] }[] = [
    {
      code: 'MS_CRCA',
      name: 'Mild steel (CRCA)',
      family: 'MS',
      kg: 'laser.mat.ms_crca',
      prefix: 'laser.cut.ms',
      mm: [1, 1.5, 2, 3, 4, 5, 6],
    },
    { code: 'GI', name: 'Galvanised steel (GI)', family: 'GI', kg: 'laser.mat.gi', prefix: 'laser.cut.gi', mm: [0.8, 1, 1.5, 2] },
    { code: 'SS304', name: 'Stainless steel 304', family: 'SS', kg: 'laser.mat.ss304', prefix: 'laser.cut.ss', mm: [1, 1.5, 2, 3, 4] },
    { code: 'AL5052', name: 'Aluminium 5052', family: 'AL', kg: 'laser.mat.al5052', prefix: 'laser.cut.al', mm: [1, 1.5, 2, 3, 4] },
  ];
  const thin = rd.num('laser.pierce.thin');
  const thick = rd.num('laser.pierce.thick');
  const materials: LaserParams['materials'] = [];
  for (const fam of families) {
    const perKg = rd.opt(fam.kg);
    if (perKg === undefined) continue;
    const baseMat = base.materials.find((m) => m.code === fam.code);
    const thicknesses = fam.mm
      .map((mm) => {
        const price = rd.opt(`${fam.prefix}.${String(mm).replace('.', '_')}`);
        if (price === undefined) return null;
        // Technical values come from the nearest thickness of the base version.
        const near = (baseMat ?? base.materials[0]!).thicknesses.reduce((a, b) => (Math.abs(b.mm - mm) < Math.abs(a.mm - mm) ? b : a));
        return {
          mm,
          sheetPricePerM2: Math.round(perKg * SHEET_DENSITY[fam.family]! * (mm / 1000) * 100) / 100,
          cutSpeedMmPerMin: near.cutSpeedMmPerMin,
          pierceSeconds: near.pierceSeconds,
          minHoleFactor: near.minHoleFactor,
          cutPricePerM: price,
          piercePrice: mm <= 3 ? thin : thick,
        };
      })
      .filter((t): t is NonNullable<typeof t> => t !== null);
    if (thicknesses.length) materials.push({ code: fam.code, name: fam.name, enabled: true, thicknesses });
  }
  if (!materials.length) throw badRequest('The rate card has no laser cutting prices.');
  notes.push(
    `Sheet prices per m² are worked out from the price per kg and typical densities (steel ${SHEET_DENSITY.MS}, stainless ${SHEET_DENSITY.SS}, aluminium ${SHEET_DENSITY.AL} kg/m³).`,
  );
  for (const code of ['laser.mat.ss316', 'laser.mat.al6061', 'laser.mat.brass', 'laser.mat.copper', 'laser.mat.ms_hr'])
    if (rd.offered(code))
      notes.push(`${rates[code]!.item} has a material price but no cutting prices, so it is not offered for instant quotes.`);
  const util = 1 - rd.num('laser.mat.scrap') / 100;
  const finishes = base.finishes.map((f) =>
    f.code === 'powder'
      ? { ...f, perM2: Math.round(rd.num('fin.powder') * SQFT_PER_M2 * 100) / 100 }
      : f.code === 'zinc'
        ? { ...f, perM2: Math.round(rd.num('fin.zinc') * SQFT_PER_M2 * 100) / 100 }
        : f,
  );
  kept.push('Handling per part, edge margin, part size limits, deburring per metre, per-part finishing charge');
  const params: LaserParams = {
    ...base,
    materials,
    setupFeePerPart: rd.num('laser.handle.setup'),
    deburrPerPart: rd.num('laser.handle.deburr'),
    sheetUtilization: Math.min(0.98, Math.max(0.3, Math.round(util * 100) / 100)),
    finishes,
    ...commercial(rd, { minPart: 'laser.order.min_part', normal: 'laser.order.days_normal', express: 'laser.order.days_express' }),
  };
  return { params, report: { slug: 'laser-cutting', used: [...rd.used], kept, notes } };
}

export function pcbFromRates(rates: Rates, base: PcbParams): { params: PcbParams; report: RuleReport } {
  const rd = new Reader(rates);
  const notes: string[] = [];
  const layerOptions = [1, 2, 4, 6, 8]
    .map((layers) => {
      const price = rd.opt(`pcb.l${layers}.cm2`);
      if (price === undefined) return null;
      return {
        layers,
        pricePerCm2: price,
        setupFee: rd.num(`pcb.l${layers}.setup`),
        extraDays: Math.round(rd.opt(`pcb.l${layers}.days`) ?? 0),
        enabled: true,
      };
    })
    .filter((l): l is NonNullable<typeof l> => l !== null);
  const offered = layerOptions.map((l) => l.layers);
  const extra = 1 + rd.num('pcb.ex.thickness') / 100;
  const thicknesses = base.thicknesses.map((t) => ({
    ...t,
    multiplier: t.mm === 1.6 ? 1 : Math.round(extra * 1000) / 1000,
    // An 8-layer board is offered at 1.6 mm and thicker.
    layers: [...new Set([...t.layers, ...(offered.includes(8) && t.mm >= 1.6 ? [8] : [])])].filter((l) => offered.includes(l)),
  }));
  const copper = 1 + rd.num('pcb.ex.copper2') / 100;
  const mask = 1 + rd.num('pcb.ex.mask_colour') / 100;
  const finishRate: Record<string, [string, string?]> = {
    LF_HASL: ['pcb.ex.lf_hasl'],
    ENIG: ['pcb.ex.enig', 'pcb.ex.enig_setup'],
    OSP: ['pcb.ex.osp'],
  };
  const surfaceFinishes = base.surfaceFinishes.map((f) => {
    const codes = finishRate[f.code];
    if (!codes) return f;
    return { ...f, perCm2: rd.num(codes[0]), ...(codes[1] ? { setupFee: rd.num(codes[1]) } : {}) };
  });
  notes.push(
    'Fine tracks, impedance control and filled vias have rates for the engineer’s estimate; the instant configurator does not offer them.',
  );
  const params: PcbParams = {
    ...base,
    layerOptions,
    thicknesses,
    copperWeights: base.copperWeights.map((w) => ({ ...w, multiplier: w.oz === 1 ? 1 : Math.round(copper * 1000) / 1000 })),
    surfaceFinishes,
    solderMaskColors: base.solderMaskColors.map((c) => ({ ...c, multiplier: c.code === 'green' ? 1 : Math.round(mask * 1000) / 1000 })),
    electricalTestPerBoard: rd.num('pcb.ex.e_test'),
    minimumFabPerDesign: rd.num('pcb.order.min'),
    ...commercial(rd, { normal: 'pcb.order.days_normal', express: 'pcb.order.days_express' }),
  };
  return {
    params,
    report: { slug: 'pcb-fabrication', used: [...rd.used], kept: ['Board size limits, silkscreen colours, instant limits'], notes },
  };
}

const BUILDERS: Record<string, (rates: Rates, base: any) => { params: any; report: RuleReport }> = {
  '3d-printing': threeDFromRates,
  'laser-cutting': laserFromRates,
  'pcb-fabrication': pcbFromRates,
};

/**
 * Creates one draft pricing version per instant-quote service from the
 * published rate card. Drafts are reviewed and published in the pricing
 * console like any other version.
 */
export async function generateRules(ctx: AppContext, req: Request, me: UserActor) {
  const card = await loadRates(ctx.db);
  if (!card) throw conflict('Publish a rate card first.');
  const out: (RuleReport & { versionId: string; version: number })[] = [];
  for (const [slug, build] of Object.entries(BUILDERS)) {
    const service = await ctx.db.service.findUnique({ where: { slug } });
    if (!service) continue;
    const base = await ctx.db.pricingRuleVersion.findFirst({
      where: { serviceId: service.id, status: { in: ['PUBLISHED', 'DRAFT'] } },
      orderBy: [{ status: 'desc' }, { version: 'desc' }],
    });
    if (!base) continue;
    const { params, report } = build(card.rates, base.params);
    // Above m / (1 + m), a discount sells below cost; the engine then holds the price at cost.
    const margin = Number((params as { marginPct: number }).marginPct);
    const limit = (100 * margin) / (100 + margin);
    const over = ((params as { quantityDiscounts?: { minQty: number; pct: number }[] }).quantityDiscounts ?? []).filter(
      (d) => d.pct > limit,
    );
    if (over.length)
      report.notes.push(
        `Discounts of ${over.map((d) => `${d.pct}% (${d.minQty}+)`).join(', ')} are more than a ${margin}% margin allows (${limit.toFixed(1)}%). ` +
          'Those quantities are priced at cost, with no profit: lower the discount or raise the margin on the rate card.',
      );
    const parsed = PRICING_MODULES[slug]!.paramsSchema.safeParse(params);
    if (!parsed.success) {
      throw badRequest(
        `The ${service.name} rules built from the rate card are not valid: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`,
      );
    }
    const v = await ctx.db.$transaction(async (tx) => {
      const last = await tx.pricingRuleVersion.findFirst({ where: { serviceId: service.id }, orderBy: { version: 'desc' } });
      const created = await tx.pricingRuleVersion.create({
        data: {
          serviceId: service.id,
          version: (last?.version ?? 0) + 1,
          status: 'DRAFT',
          // Technical values came from the base version; a demo base keeps the demo flag until an admin confirms on publish.
          isDemo: base.isDemo,
          currency: 'INR',
          params: parsed.data as Prisma.InputJsonValue,
          notes: `Rates from rate card v${card.version}. Technical values kept from v${base.version}.`.slice(0, 1000),
          createdById: me.userId,
        },
      });
      await audit(tx, req, 'pricing.version_from_rates', 'PricingRuleVersion', created.id, {
        slug,
        rateCard: card.version,
        basedOn: base.id,
      });
      return created;
    });
    out.push({ ...report, versionId: v.id, version: v.version });
  }
  return { rateCard: card.version, rules: out };
}
