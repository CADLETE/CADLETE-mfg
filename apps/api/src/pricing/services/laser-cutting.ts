import { z } from 'zod';
import type { CostLine, ItemPricing, PricingModule } from '../types';
import { commonParams } from '../types';
import { dec } from '../money';

/**
 * Laser cutting cost model (per part / per drawing set):
 *
 *   material = (bbox + 2 x edge margin) area / sheet utilisation x sheet price per m2
 *              Utilisation is a nesting assumption, not a real nest; it is a
 *              published parameter so the estimate is explainable.
 *   cutting  = (cut length / cut speed + pierces x pierce time) x machine rate,
 *              or, when the rate card gives them, cut metres x price per metre
 *              + pierces x price per pierce (CADLETE's rate sheet prices it so)
 *   handling = per part
 *   finish   = net area x rate per m2 + per part
 *   deburr   = per part + per metre of cut edge
 *   setup    = per unique part (CAM, nesting), spread over quantity
 *
 * Bending is not priced here: any bend lines (from the DXF or declared by the
 * customer) route the item to an engineer.
 */

export const laserParams = z.object({
  materials: z
    .array(
      z.object({
        code: z.string().regex(/^[A-Z0-9_-]+$/),
        name: z.string(),
        enabled: z.boolean(),
        thicknesses: z
          .array(
            z.object({
              mm: z.number().positive(),
              sheetPricePerM2: z.number().min(0),
              cutSpeedMmPerMin: z.number().positive(),
              pierceSeconds: z.number().min(0),
              /** Smallest hole diameter as a multiple of thickness. */
              minHoleFactor: z.number().min(0),
              /** Price per metre of cut, from the rate card. Replaces speed x machine rate when set. */
              cutPricePerM: z.number().min(0).optional(),
              /** Price per pierce (each hole or outline start), from the rate card. */
              piercePrice: z.number().min(0).optional(),
            }),
          )
          .min(1),
      }),
    )
    .min(1),
  machineRatePerHour: z.number().min(0),
  setupFeePerPart: z.number().min(0),
  handlingPerPart: z.number().min(0),
  edgeMarginMm: z.number().min(0),
  sheetUtilization: z.number().min(0.3).max(0.98),
  maxPartMm: z.tuple([z.number().positive(), z.number().positive()]),
  minPartMm: z.number().positive(),
  finishes: z.array(z.object({ code: z.string(), name: z.string(), perM2: z.number().min(0), perPart: z.number().min(0) })).min(1),
  deburrPerPart: z.number().min(0),
  deburrPerMetre: z.number().min(0),
  modelConfidence: z.number().min(0).max(100),
  ...commonParams,
});
export type LaserParams = z.infer<typeof laserParams>;

const UNIT_MM = { mm: 1, cm: 10, in: 25.4 } as const;

export const laserCutting: PricingModule<LaserParams> = {
  slug: 'laser-cutting',
  paramsSchema: laserParams,

  configSchema: (p) =>
    z
      .object({
        material: z.enum(p.materials.filter((m) => m.enabled).map((m) => m.code) as [string, ...string[]]),
        thicknessMm: z.number().positive(),
        finish: z.string(),
        deburr: z.boolean().default(true),
        hasBends: z.boolean().default(false),
        units: z.enum(['mm', 'cm', 'in']).default('mm'),
        unitsConfirmed: z.boolean().default(false),
      })
      .superRefine((c, ctx) => {
        const mat = p.materials.find((m) => m.code === c.material);
        if (!mat?.thicknesses.some((t) => t.mm === c.thicknessMm))
          ctx.addIssue({ code: 'custom', path: ['thicknessMm'], message: 'Choose a stocked thickness for this material.' });
        if (!p.finishes.some((f) => f.code === c.finish)) ctx.addIssue({ code: 'custom', path: ['finish'], message: 'Choose a finish.' });
      }),

  customerOptions: (p) => ({
    materials: p.materials
      .filter((m) => m.enabled)
      .map((m) => ({ code: m.code, name: m.name, thicknessesMm: m.thicknesses.map((t) => t.mm) })),
    finishes: p.finishes.map((f) => ({ code: f.code, name: f.name })),
    maxPartMm: p.maxPartMm,
    units: ['mm', 'cm', 'in'],
  }),

  defaultConfig: (p, analysis) => {
    const mat = p.materials.find((m) => m.enabled)!;
    return {
      material: mat.code,
      thicknessMm: mat.thicknesses[0]!.mm,
      finish: p.finishes[0]!.code,
      deburr: true,
      hasBends: (analysis?.metrics?.bendLines ?? 0) > 0,
      units: 'mm',
      unitsConfirmed: analysis?.metrics?.unitsSource === 'file',
    };
  },

  priceItem: (p, item): ItemPricing => {
    const c = item.config as Record<string, any>;
    const mat = p.materials.find((m) => m.code === c.material)!;
    const th = mat.thicknesses.find((t) => t.mm === c.thicknessMm)!;
    const finish = p.finishes.find((f) => f.code === c.finish)!;
    const m = item.analysis?.metrics ?? {};
    const f = UNIT_MM[c.units as keyof typeof UNIT_MM] ?? 1;
    const reasons: string[] = [];
    let status: ItemPricing['status'] = 'priced';
    let modelConfidence = p.modelConfidence;
    const base = { modelConfidence, costLines: [], oneTime: [], specs: {}, inputs: {} };

    if (!item.analysis || item.analysis.readiness === 'UNABLE_TO_PROCESS') {
      return { ...base, status: 'review', reasons: ['We could not read this drawing automatically. An engineer will price it.'] };
    }
    if (item.analysis.formatKey !== 'dxf') {
      return { ...base, status: 'review', reasons: ['Instant laser-cutting prices need a DXF. An engineer will price this file.'] };
    }
    if ((m.openContours ?? 0) > 0) {
      return {
        ...base,
        status: 'review',
        reasons: ['Some outlines are not closed, so the parts cannot be cut cleanly as drawn. An engineer will check the drawing.'],
      };
    }
    if (c.hasBends || (m.bendLines ?? 0) > 0) {
      return { ...base, status: 'review', reasons: ['Bent parts are quoted by an engineer (bend count, tooling and tolerances).'] };
    }

    const w = (m.bboxMm?.size?.[0] ?? 0) * f;
    const h = (m.bboxMm?.size?.[1] ?? 0) * f;
    const [big, small] = w >= h ? [w, h] : [h, w];
    const [maxA, maxB] = [...p.maxPartMm].sort((a, b) => b - a) as [number, number];
    if (big > maxA || small > maxB) {
      return {
        ...base,
        status: 'review',
        reasons: [
          `At ${big.toFixed(0)} x ${small.toFixed(0)} mm the part is larger than our standard sheet. An engineer will check options.`,
        ],
      };
    }
    if (small < p.minPartMm) {
      return {
        ...base,
        status: 'review',
        reasons: [`Parts smaller than ${p.minPartMm} mm need special handling; an engineer will price this.`],
      };
    }
    const minHole = typeof m.smallestHoleDiaMm === 'number' ? m.smallestHoleDiaMm * f : null;
    if (minHole !== null && minHole < th.mm * th.minHoleFactor) {
      status = 'estimate';
      reasons.push(
        `The smallest hole (${minHole.toFixed(2)} mm) is small for ${th.mm} mm material; an engineer will confirm it can be cut.`,
      );
      modelConfidence -= 20;
    }
    if (item.analysis.readiness === 'REVIEW_RECOMMENDED') {
      status = 'estimate';
      reasons.push('Your drawing has issues an engineer should check before this price is confirmed.');
      modelConfidence -= 25;
    }
    if (m.unitsSource !== 'file' && !c.unitsConfirmed) {
      status = status === 'priced' ? 'estimate' : status;
      reasons.push('Confirm the drawing units to get a firm instant price.');
      modelConfidence -= 10;
    }

    const cutLengthMm = (m.cutLengthMm ?? 0) * f;
    const pierces = m.pierceCount ?? 0;
    const netAreaM2 = ((m.netAreaMm2 ?? 0) * f * f) / 1e6;
    const sheetAreaM2 = ((w + 2 * p.edgeMarginMm) * (h + 2 * p.edgeMarginMm)) / 1e6 / p.sheetUtilization;
    const cutMinutes = cutLengthMm / th.cutSpeedMmPerMin + (pierces * th.pierceSeconds) / 60;
    const priced = th.cutPricePerM !== undefined && th.piercePrice !== undefined;

    const lines: CostLine[] = [
      {
        code: 'material',
        label: `${mat.name} ${th.mm} mm sheet`,
        group: 'material',
        perUnit: dec(sheetAreaM2).times(th.sheetPricePerM2),
        basis: `${sheetAreaM2.toFixed(4)} m2 (bbox + margin / utilisation ${p.sheetUtilization}) x ${th.sheetPricePerM2}/m2`,
      },
      priced
        ? {
            code: 'cutting',
            label: 'Laser cutting',
            group: 'machine',
            perUnit: dec(cutLengthMm / 1000)
              .times(th.cutPricePerM!)
              .plus(dec(pierces).times(th.piercePrice!)),
            basis: `${(cutLengthMm / 1000).toFixed(3)} m x ${th.cutPricePerM}/m + ${pierces} pierces x ${th.piercePrice}`,
          }
        : {
            code: 'cutting',
            label: 'Laser cutting',
            group: 'machine',
            perUnit: dec(cutMinutes).div(60).times(p.machineRatePerHour),
            basis: `${(cutLengthMm / 1000).toFixed(3)} m at ${th.cutSpeedMmPerMin} mm/min + ${pierces} pierces x ${th.pierceSeconds}s = ${cutMinutes.toFixed(2)} min x ${p.machineRatePerHour}/h`,
          },
      { code: 'handling', label: 'Handling', group: 'labour', perUnit: dec(p.handlingPerPart), basis: 'per part' },
    ];
    if (finish.perM2 > 0 || finish.perPart > 0) {
      lines.push({
        code: 'finish',
        label: `${finish.name} finish`,
        group: 'finishing',
        perUnit: dec(netAreaM2).times(finish.perM2).times(2).plus(finish.perPart),
        basis: `${netAreaM2.toFixed(4)} m2 x 2 sides x ${finish.perM2} + ${finish.perPart}`,
      });
    }
    if (c.deburr) {
      lines.push({
        code: 'deburr',
        label: 'Deburring',
        group: 'labour',
        perUnit: dec(p.deburrPerPart).plus(dec(cutLengthMm / 1000).times(p.deburrPerMetre)),
        basis: `${p.deburrPerPart} + ${(cutLengthMm / 1000).toFixed(3)} m x ${p.deburrPerMetre}`,
      });
    }

    return {
      status,
      reasons,
      modelConfidence: Math.max(0, modelConfidence),
      costLines: lines,
      oneTime: [
        { code: 'setup', label: 'CAM and nesting setup', group: 'setup', perUnit: dec(p.setupFeePerPart), basis: 'once per unique part' },
      ],
      specs: {
        Material: `${mat.name}, ${th.mm} mm`,
        Finish: finish.name,
        Deburring: c.deburr ? 'Yes' : 'No',
        Size: `${w.toFixed(1)} x ${h.toFixed(1)} mm`,
        'Cut length': `${(cutLengthMm / 1000).toFixed(2)} m`,
        Pierces: String(pierces),
      },
      inputs: { w, h, cutLengthMm, pierces, netAreaM2, sheetAreaM2, cutMinutes, unitsFactor: f },
    };
  },
};
