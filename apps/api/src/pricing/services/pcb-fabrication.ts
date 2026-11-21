import { z } from 'zod';
import type { CostLine, ItemPricing, PricingModule } from '../types';
import { commonParams } from '../types';
import { dec } from '../money';

/**
 * Bare PCB cost model (per board):
 *
 *   board    = area cm2 x rate per cm2 (by layer count)
 *              x thickness multiplier x copper multiplier x mask colour multiplier
 *   finish   = area cm2 x finish rate per cm2
 *   e-test   = per board (flying probe), optional
 *   setup    = engineering / CAM fee per design (by layer count) + finish setup,
 *              spread over quantity
 *   min fab  = each design is charged at least minimumFabPerDesign
 *
 * Size and layer count come from the Gerber analysis. A customer value that
 * contradicts the detected value sends the item to an engineer instead of
 * silently pricing the wrong board.
 */

export const pcbParams = z.object({
  layerOptions: z
    .array(
      z.object({
        layers: z.number().int().positive(),
        pricePerCm2: z.number().min(0),
        setupFee: z.number().min(0),
        extraDays: z.number().int().min(0),
        enabled: z.boolean(),
      }),
    )
    .min(1),
  thicknesses: z
    .array(z.object({ mm: z.number().positive(), multiplier: z.number().positive(), layers: z.array(z.number().int().positive()) }))
    .min(1),
  copperWeights: z.array(z.object({ oz: z.number().positive(), multiplier: z.number().positive() })).min(1),
  surfaceFinishes: z.array(z.object({ code: z.string(), name: z.string(), perCm2: z.number().min(0), setupFee: z.number().min(0) })).min(1),
  solderMaskColors: z.array(z.object({ code: z.string(), name: z.string(), multiplier: z.number().positive() })).min(1),
  silkscreenColors: z.array(z.object({ code: z.string(), name: z.string() })).min(1),
  electricalTestPerBoard: z.number().min(0),
  minBoardMm: z.number().positive(),
  maxBoardMm: z.tuple([z.number().positive(), z.number().positive()]),
  minimumFabPerDesign: z.number().min(0),
  modelConfidence: z.number().min(0).max(100),
  ...commonParams,
});
export type PcbParams = z.infer<typeof pcbParams>;

export const pcbFabrication: PricingModule<PcbParams> = {
  slug: 'pcb-fabrication',
  paramsSchema: pcbParams,

  configSchema: (p) =>
    z
      .object({
        layers: z.number().int().positive(),
        widthMm: z.number().positive().max(2000),
        heightMm: z.number().positive().max(2000),
        thicknessMm: z.number().positive(),
        copperOz: z.number().positive(),
        surfaceFinish: z.string(),
        solderMask: z.string(),
        silkscreen: z.string(),
        electricalTest: z.boolean().default(true),
      })
      .superRefine((c, ctx) => {
        if (!p.layerOptions.some((l) => l.enabled && l.layers === c.layers))
          ctx.addIssue({ code: 'custom', path: ['layers'], message: 'Choose an available layer count.' });
        if (!p.thicknesses.some((t) => t.mm === c.thicknessMm && t.layers.includes(c.layers)))
          ctx.addIssue({ code: 'custom', path: ['thicknessMm'], message: 'Thickness not available for this layer count.' });
        if (!p.copperWeights.some((w) => w.oz === c.copperOz))
          ctx.addIssue({ code: 'custom', path: ['copperOz'], message: 'Choose a copper weight.' });
        if (!p.surfaceFinishes.some((f) => f.code === c.surfaceFinish))
          ctx.addIssue({ code: 'custom', path: ['surfaceFinish'], message: 'Choose a surface finish.' });
        if (!p.solderMaskColors.some((f) => f.code === c.solderMask))
          ctx.addIssue({ code: 'custom', path: ['solderMask'], message: 'Choose a solder mask colour.' });
        if (!p.silkscreenColors.some((f) => f.code === c.silkscreen))
          ctx.addIssue({ code: 'custom', path: ['silkscreen'], message: 'Choose a silkscreen colour.' });
      }),

  customerOptions: (p) => ({
    layers: p.layerOptions.filter((l) => l.enabled).map((l) => l.layers),
    thicknesses: p.thicknesses.map((t) => ({ mm: t.mm, layers: t.layers })),
    copperWeights: p.copperWeights.map((w) => w.oz),
    surfaceFinishes: p.surfaceFinishes.map((f) => ({ code: f.code, name: f.name })),
    solderMaskColors: p.solderMaskColors.map((c) => ({ code: c.code, name: c.name })),
    silkscreenColors: p.silkscreenColors.map((c) => ({ code: c.code, name: c.name })),
    boardLimitsMm: { min: p.minBoardMm, max: p.maxBoardMm },
  }),

  defaultConfig: (p, analysis) => {
    const m = analysis?.metrics ?? {};
    const detected = p.layerOptions.find((l) => l.enabled && l.layers === m.layerCount);
    const layers = detected?.layers ?? p.layerOptions.find((l) => l.enabled)!.layers;
    return {
      layers,
      widthMm: m.boardWidthMm ?? undefined,
      heightMm: m.boardHeightMm ?? undefined,
      thicknessMm: (
        p.thicknesses.find((t) => t.mm === 1.6 && t.layers.includes(layers)) ?? p.thicknesses.find((t) => t.layers.includes(layers))
      )?.mm,
      copperOz: p.copperWeights[0]!.oz,
      surfaceFinish: p.surfaceFinishes[0]!.code,
      solderMask: p.solderMaskColors[0]!.code,
      silkscreen: p.silkscreenColors[0]!.code,
      electricalTest: true,
    };
  },

  priceItem: (p, item): ItemPricing => {
    const c = item.config as Record<string, any>;
    const m = item.analysis?.metrics ?? {};
    const reasons: string[] = [];
    let status: ItemPricing['status'] = 'priced';
    let modelConfidence = p.modelConfidence;
    const base = { modelConfidence, costLines: [], oneTime: [], specs: {}, inputs: {} };

    const specOnly = !!item.specOnly;
    if (specOnly) {
      // Typed specifications and no Gerber yet: an estimate the Gerber check confirms.
      status = 'estimate';
      reasons.push('Estimated from the specifications you entered. The price is confirmed once we check your Gerber files.');
    } else if (!item.analysis || item.analysis.readiness === 'UNABLE_TO_PROCESS' || item.analysis.formatKey !== 'gerber-zip') {
      return {
        ...base,
        status: 'review',
        reasons: ['Instant PCB prices need a Gerber ZIP we can read. An engineer will price this request.'],
      };
    }
    if (!specOnly && typeof m.layerCount === 'number' && m.layerCount > 0 && m.layerCount !== c.layers) {
      return {
        ...base,
        status: 'review',
        reasons: [
          `You selected ${c.layers} layers but your Gerbers contain ${m.layerCount} copper layers. An engineer will confirm the stack-up.`,
        ],
      };
    }
    const dw = m.boardWidthMm;
    const dh = m.boardHeightMm;
    if (specOnly) {
      // The size is the customer's own figure; there is no outline to compare it with yet.
    } else if (m.sizeFromOutline && typeof dw === 'number' && typeof dh === 'number') {
      const same = (a: number, b: number) => Math.abs(a - b) <= 1;
      if (!((same(c.widthMm, dw) && same(c.heightMm, dh)) || (same(c.widthMm, dh) && same(c.heightMm, dw)))) {
        return {
          ...base,
          status: 'review',
          reasons: [`The size you entered differs from the board outline in your files (${dw} x ${dh} mm). An engineer will confirm it.`],
        };
      }
    } else {
      status = 'estimate';
      reasons.push('Board size is not defined by an outline layer, so it will be confirmed by an engineer.');
      modelConfidence -= 20;
    }
    const [big, small] = c.widthMm >= c.heightMm ? [c.widthMm, c.heightMm] : [c.heightMm, c.widthMm];
    const [maxA, maxB] = [...p.maxBoardMm].sort((a, b) => b - a) as [number, number];
    if (big > maxA || small > maxB || small < p.minBoardMm) {
      return {
        ...base,
        status: 'review',
        reasons: [`A ${big} x ${small} mm board is outside our standard size range. An engineer will check it.`],
      };
    }
    if (item.analysis?.readiness === 'REVIEW_RECOMMENDED') {
      status = 'estimate';
      reasons.push('Your Gerber set has issues an engineer should check before this price is confirmed.');
      modelConfidence -= 20;
    } else if (item.analysis?.readiness === 'READY_WITH_WARNINGS') {
      modelConfidence -= 5;
    }

    const layer = p.layerOptions.find((l) => l.layers === c.layers)!;
    const th = p.thicknesses.find((t) => t.mm === c.thicknessMm)!;
    const cu = p.copperWeights.find((w) => w.oz === c.copperOz)!;
    const fin = p.surfaceFinishes.find((f) => f.code === c.surfaceFinish)!;
    const mask = p.solderMaskColors.find((x) => x.code === c.solderMask)!;
    const silk = p.silkscreenColors.find((x) => x.code === c.silkscreen)!;
    const areaCm2 = (c.widthMm * c.heightMm) / 100;
    const mult = th.multiplier * cu.multiplier * mask.multiplier;

    const lines: CostLine[] = [
      {
        code: 'board',
        label: `${c.layers}-layer board`,
        group: 'material',
        perUnit: dec(areaCm2).times(layer.pricePerCm2).times(mult),
        basis: `${areaCm2.toFixed(2)} cm2 x ${layer.pricePerCm2}/cm2 x thickness ${th.multiplier} x copper ${cu.multiplier} x mask ${mask.multiplier}`,
      },
      {
        code: 'finish',
        label: `${fin.name} surface finish`,
        group: 'finishing',
        perUnit: dec(areaCm2).times(fin.perCm2),
        basis: `${areaCm2.toFixed(2)} cm2 x ${fin.perCm2}/cm2`,
      },
    ];
    if (c.electricalTest)
      lines.push({
        code: 'etest',
        label: 'Electrical test',
        group: 'inspection',
        perUnit: dec(p.electricalTestPerBoard),
        basis: 'per board',
      });

    return {
      status,
      reasons,
      modelConfidence: Math.max(0, modelConfidence),
      costLines: lines,
      oneTime: [
        {
          code: 'cam',
          label: 'Engineering / CAM setup',
          group: 'engineering',
          perUnit: dec(layer.setupFee),
          basis: `${c.layers}-layer design`,
        },
        ...(fin.setupFee > 0
          ? [{ code: 'finish_setup', label: `${fin.name} setup`, group: 'setup' as const, perUnit: dec(fin.setupFee), basis: 'per design' }]
          : []),
      ],
      specs: {
        Layers: String(c.layers),
        Size: `${c.widthMm} x ${c.heightMm} mm`,
        Thickness: `${c.thicknessMm} mm`,
        Copper: `${c.copperOz} oz`,
        'Surface finish': fin.name,
        'Solder mask': mask.name,
        Silkscreen: silk.name,
        'Electrical test': c.electricalTest ? 'Yes' : 'No',
      },
      inputs: { areaCm2, multiplier: mult, detectedLayers: m.layerCount, detectedSize: [dw, dh] },
      minimumItemTotal: p.minimumFabPerDesign,
      extraLeadDays: layer.extraDays,
    };
  },
};
