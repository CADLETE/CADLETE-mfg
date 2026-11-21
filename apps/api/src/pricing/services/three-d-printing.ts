import { z } from 'zod';
import type { CostLine, ItemPricing, PricingModule } from '../types';
import { commonParams } from '../types';
import { dec } from '../money';

/**
 * 3D printing cost model (per part, then x quantity in the engine).
 *
 *   material  = effective volume x density x price/kg x (1 + waste)
 *               FDM effective volume = V x (shell + (1 - shell) x infill) x (1 + support)
 *               SLA / MJF effective volume = V x (1 + support)
 *   machine   = FDM: effective volume / deposition rate x layer factor x rate/h
 *               SLA: layers x layer seconds x layer factor x rate/h, shared by the
 *                    parts that fit on one platform (footprint / platform area)
 *               MJF: bounding-box volume x bed cost (powder bed is packed by volume)
 *   post-proc = per part + per cm2 of surface
 *   finish    = per part + per cm2 of surface
 *   setup     = per unique part (file prep, orientation, slicing), spread over qty
 *   QC        = per part
 *
 * Orientation is not optimised automatically; the model assumes the part is
 * printed on its largest face (lowest height), which is stated to the customer.
 */

const vec3 = z.tuple([z.number().positive(), z.number().positive(), z.number().positive()]);

const technology = z.object({
  code: z.enum(['FDM', 'SLA', 'MJF']),
  name: z.string(),
  description: z.string(),
  enabled: z.boolean(),
  machineRatePerHour: z.number().min(0),
  setupFeePerPart: z.number().min(0),
  buildVolumeMm: vec3,
  depositionRateCm3PerHour: z.number().positive().optional(),
  layerSeconds: z.number().positive().optional(),
  platformAreaCm2: z.number().positive().optional(),
  bedCostPerBboxCm3: z.number().min(0).optional(),
  supportFactor: z.number().min(0).max(2),
  wasteFactor: z.number().min(0).max(1),
  postProcessPerPart: z.number().min(0),
  postProcessPerCm2: z.number().min(0),
  minFeatureMm: z.number().positive(),
  modelConfidence: z.number().min(0).max(100),
  layerOptions: z
    .array(z.object({ code: z.string(), name: z.string(), layerHeightMm: z.number().positive(), timeFactor: z.number().positive() }))
    .min(1),
});

export const threeDParams = z
  .object({
    technologies: z.array(technology).min(1),
    materials: z
      .array(
        z.object({
          code: z.string().regex(/^[A-Z0-9_-]+$/),
          name: z.string(),
          technology: z.enum(['FDM', 'SLA', 'MJF']),
          densityGPerCm3: z.number().positive(),
          pricePerKg: z.number().min(0),
          colors: z.array(z.string()).min(1),
          enabled: z.boolean(),
        }),
      )
      .min(1),
    fdmShellFraction: z.number().min(0).max(1),
    infillOptions: z.array(z.object({ code: z.string(), name: z.string(), fraction: z.number().min(0).max(1) })).min(1),
    finishes: z
      .array(
        z.object({
          code: z.string(),
          name: z.string(),
          technologies: z.array(z.enum(['FDM', 'SLA', 'MJF'])),
          perPart: z.number().min(0),
          perCm2: z.number().min(0),
        }),
      )
      .min(1),
    qcPerPart: z.number().min(0),
    ...commonParams,
  })
  .superRefine((p, ctx) => {
    for (const m of p.materials) {
      if (!p.technologies.some((t) => t.code === m.technology))
        ctx.addIssue({ code: 'custom', message: `Material ${m.code} uses an undefined technology` });
    }
    for (const t of p.technologies) {
      if (t.code === 'FDM' && !t.depositionRateCm3PerHour) ctx.addIssue({ code: 'custom', message: 'FDM needs depositionRateCm3PerHour' });
      if (t.code === 'SLA' && (!t.layerSeconds || !t.platformAreaCm2))
        ctx.addIssue({ code: 'custom', message: 'SLA needs layerSeconds and platformAreaCm2' });
      if (t.code === 'MJF' && t.bedCostPerBboxCm3 === undefined) ctx.addIssue({ code: 'custom', message: 'MJF needs bedCostPerBboxCm3' });
    }
  });

export type ThreeDParams = z.infer<typeof threeDParams>;

const UNIT_MM = { mm: 1, cm: 10, in: 25.4 } as const;

export const threeDPrinting: PricingModule<ThreeDParams> = {
  slug: '3d-printing',
  paramsSchema: threeDParams,

  configSchema: (p) =>
    z
      .object({
        technology: z.enum(p.technologies.filter((t) => t.enabled).map((t) => t.code) as [string, ...string[]]),
        material: z.string(),
        color: z.string().max(60).optional(),
        layer: z.string(),
        infill: z.string().optional(),
        finish: z.string(),
        units: z.enum(['mm', 'cm', 'in']).default('mm'),
        unitsConfirmed: z.boolean().default(false),
      })
      .superRefine((c, ctx) => {
        const tech = p.technologies.find((t) => t.code === c.technology);
        const mat = p.materials.find((m) => m.code === c.material && m.enabled);
        if (!mat || mat.technology !== c.technology)
          ctx.addIssue({ code: 'custom', path: ['material'], message: 'Choose a material available for this technology.' });
        if (mat && c.color && !mat.colors.includes(c.color))
          ctx.addIssue({ code: 'custom', path: ['color'], message: 'Colour not available for this material.' });
        if (tech && !tech.layerOptions.some((l) => l.code === c.layer))
          ctx.addIssue({ code: 'custom', path: ['layer'], message: 'Choose a valid quality option.' });
        if (c.technology === 'FDM' && !p.infillOptions.some((i) => i.code === c.infill))
          ctx.addIssue({ code: 'custom', path: ['infill'], message: 'Choose an infill.' });
        const fin = p.finishes.find((f) => f.code === c.finish);
        if (!fin || !fin.technologies.includes(c.technology as 'FDM'))
          ctx.addIssue({ code: 'custom', path: ['finish'], message: 'Choose a finish available for this technology.' });
      }),

  customerOptions: (p) => ({
    technologies: p.technologies
      .filter((t) => t.enabled)
      .map((t) => ({
        code: t.code,
        name: t.name,
        description: t.description,
        buildVolumeMm: t.buildVolumeMm,
        minFeatureMm: t.minFeatureMm,
        quality: t.layerOptions.map((l) => ({ code: l.code, name: l.name, layerHeightMm: l.layerHeightMm })),
        materials: p.materials
          .filter((m) => m.enabled && m.technology === t.code)
          .map((m) => ({ code: m.code, name: m.name, colors: m.colors, densityGPerCm3: m.densityGPerCm3 })),
        finishes: p.finishes.filter((f) => f.technologies.includes(t.code)).map((f) => ({ code: f.code, name: f.name })),
      })),
    // How much of the part is plastic at each infill (walls plus infill), for the part weight.
    infill: p.infillOptions.map((i) => ({
      code: i.code,
      name: i.name,
      solidFraction: Math.round((p.fdmShellFraction + (1 - p.fdmShellFraction) * i.fraction) * 1000) / 1000,
    })),
    units: ['mm', 'cm', 'in'],
  }),

  defaultConfig: (p) => {
    const tech = p.technologies.find((t) => t.enabled)!;
    const mat = p.materials.find((m) => m.enabled && m.technology === tech.code);
    return {
      technology: tech.code,
      material: mat?.code,
      color: mat?.colors[0],
      layer: tech.layerOptions[0]!.code,
      infill: tech.code === 'FDM' ? p.infillOptions[0]?.code : undefined,
      finish: p.finishes.find((f) => f.technologies.includes(tech.code))?.code,
      units: 'mm',
      unitsConfirmed: false,
    };
  },

  priceItem: (p, item): ItemPricing => {
    const c = item.config as Record<string, any>;
    const tech = p.technologies.find((t) => t.code === c.technology)!;
    const mat = p.materials.find((m) => m.code === c.material)!;
    const layer = tech.layerOptions.find((l) => l.code === c.layer)!;
    const finish = p.finishes.find((f) => f.code === c.finish)!;
    const m = item.analysis?.metrics ?? {};
    const reasons: string[] = [];
    let status: ItemPricing['status'] = 'priced';
    let modelConfidence = tech.modelConfidence;
    const f = UNIT_MM[c.units as keyof typeof UNIT_MM] ?? 1;

    const base = { modelConfidence, costLines: [], oneTime: [], specs: {}, inputs: {} };
    if (!item.analysis || item.analysis.readiness === 'UNABLE_TO_PROCESS') {
      return { ...base, status: 'review', reasons: ['We could not read this file automatically, so an engineer will price it.'] };
    }
    const volumeMm3 = typeof m.volumeMm3 === 'number' ? m.volumeMm3 : null;
    if (volumeMm3 === null || volumeMm3 <= 0) {
      return {
        ...base,
        status: 'review',
        reasons: ['The model is not closed (watertight), so its volume cannot be measured. An engineer will repair or price it.'],
      };
    }
    if ((m.partCount ?? 1) > 1) {
      return {
        ...base,
        status: 'review',
        reasons: [
          `This file contains ${m.partCount} parts. Upload parts separately for instant prices, or an engineer will price the assembly.`,
        ],
      };
    }

    const size = (m.bboxMm?.size as number[] | undefined)?.map((v) => v * f) ?? [0, 0, 0];
    const sortedSize = [...size].sort((a, b) => b - a);
    const sortedBuild = [...tech.buildVolumeMm].sort((a, b) => b - a);
    if (sortedSize.some((d, i) => d > sortedBuild[i]!)) {
      return {
        ...base,
        status: 'review',
        reasons: [
          `At ${sortedSize.map((v) => v.toFixed(0)).join(' x ')} mm the part is larger than our ${tech.name} build volume. An engineer will suggest splitting it or another process.`,
        ],
      };
    }

    const volumeCm3 = (volumeMm3 * f ** 3) / 1000;
    const areaCm2 = ((m.surfaceAreaMm2 ?? 0) * f ** 2) / 100;
    const heightMm = sortedSize[2] ?? 0;
    const footprintCm2 = ((sortedSize[0] ?? 0) * (sortedSize[1] ?? 0)) / 100;

    if (item.analysis.readiness === 'REVIEW_RECOMMENDED') {
      status = 'estimate';
      reasons.push('Your file has issues an engineer should check before this price is confirmed.');
      modelConfidence -= 25;
    } else if (item.analysis.readiness === 'READY_WITH_WARNINGS') {
      modelConfidence -= 10;
    }
    if (m.unitsSource === 'assumed' && !c.unitsConfirmed) {
      status = status === 'priced' ? 'estimate' : status;
      reasons.push('Confirm the units of your file to get a firm instant price.');
      modelConfidence -= 10;
    }
    if (m.volumeApproximate) modelConfidence -= 5;
    if (sortedSize[2]! < tech.minFeatureMm * 2) {
      reasons.push(`The part is very thin (${sortedSize[2]!.toFixed(2)} mm); thin features may need a different process.`);
      status = status === 'priced' ? 'estimate' : status;
      modelConfidence -= 15;
    }

    const support = 1 + tech.supportFactor;
    const fill =
      tech.code === 'FDM'
        ? p.fdmShellFraction + (1 - p.fdmShellFraction) * (p.infillOptions.find((i) => i.code === c.infill)?.fraction ?? 1)
        : 1;
    const effectiveCm3 = volumeCm3 * fill * support;
    const massKg = (effectiveCm3 * mat.densityGPerCm3) / 1000;

    const lines: CostLine[] = [];
    lines.push({
      code: 'material',
      label: `${mat.name} material`,
      group: 'material',
      perUnit: dec(massKg)
        .times(mat.pricePerKg)
        .times(1 + tech.wasteFactor),
      basis: `${effectiveCm3.toFixed(2)} cm3 effective (${volumeCm3.toFixed(2)} cm3 part, fill ${fill.toFixed(2)}, support ${support.toFixed(2)}) x ${mat.densityGPerCm3} g/cm3 x ${mat.pricePerKg}/kg x waste ${1 + tech.wasteFactor}`,
    });

    let hours = 0;
    let machineBasis = '';
    if (tech.code === 'FDM') {
      hours = (effectiveCm3 / tech.depositionRateCm3PerHour!) * layer.timeFactor;
      machineBasis = `${effectiveCm3.toFixed(2)} cm3 / ${tech.depositionRateCm3PerHour} cm3/h x quality ${layer.timeFactor}`;
    } else if (tech.code === 'SLA') {
      const layers = Math.ceil(heightMm / layer.layerHeightMm);
      const buildHours = (layers * tech.layerSeconds! * layer.timeFactor) / 3600;
      const share = Math.min(1, Math.max(0.05, footprintCm2 / tech.platformAreaCm2!));
      hours = buildHours * share;
      machineBasis = `${layers} layers x ${tech.layerSeconds}s x quality ${layer.timeFactor}, platform share ${share.toFixed(3)}`;
    }
    if (tech.code === 'MJF') {
      const bboxCm3 = (size[0]! * size[1]! * size[2]!) / 1000;
      lines.push({
        code: 'machine',
        label: 'Machine (bed space)',
        group: 'machine',
        perUnit: dec(bboxCm3).times(tech.bedCostPerBboxCm3!),
        basis: `${bboxCm3.toFixed(2)} cm3 bounding box x ${tech.bedCostPerBboxCm3}/cm3`,
      });
    } else {
      lines.push({
        code: 'machine',
        label: 'Machine time',
        group: 'machine',
        perUnit: dec(hours).times(tech.machineRatePerHour),
        basis: `${hours.toFixed(3)} h (${machineBasis}) x ${tech.machineRatePerHour}/h`,
      });
    }
    lines.push({
      code: 'post',
      label: 'Support removal and post-processing',
      group: 'labour',
      perUnit: dec(tech.postProcessPerPart).plus(dec(areaCm2).times(tech.postProcessPerCm2)),
      basis: `${tech.postProcessPerPart} + ${areaCm2.toFixed(1)} cm2 x ${tech.postProcessPerCm2}`,
    });
    if (finish.perPart > 0 || finish.perCm2 > 0) {
      lines.push({
        code: 'finish',
        label: `${finish.name} finish`,
        group: 'finishing',
        perUnit: dec(finish.perPart).plus(dec(areaCm2).times(finish.perCm2)),
        basis: `${finish.perPart} + ${areaCm2.toFixed(1)} cm2 x ${finish.perCm2}`,
      });
    }
    lines.push({ code: 'qc', label: 'Quality check', group: 'inspection', perUnit: dec(p.qcPerPart), basis: 'per part' });

    return {
      status,
      reasons,
      modelConfidence: Math.max(0, modelConfidence),
      costLines: lines,
      oneTime: [
        {
          code: 'setup',
          label: 'File preparation and setup',
          group: 'setup',
          perUnit: dec(tech.setupFeePerPart),
          basis: 'once per unique part',
        },
      ],
      specs: {
        Process: tech.name,
        Material: mat.name,
        ...(c.color ? { Colour: String(c.color) } : {}),
        Quality: `${layer.name} (${layer.layerHeightMm} mm layers)`,
        ...(tech.code === 'FDM' ? { Infill: p.infillOptions.find((i) => i.code === c.infill)?.name ?? '' } : {}),
        Finish: finish.name,
        Size: `${size.map((v) => v.toFixed(1)).join(' x ')} mm`,
        Volume: `${volumeCm3.toFixed(2)} cm³`,
      },
      inputs: { volumeCm3, areaCm2, size, heightMm, footprintCm2, effectiveCm3, massKg, hours, unitsFactor: f },
    };
  },
};
