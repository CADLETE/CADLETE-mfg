/**
 * Part weight: the volume measured from the part's file times the density of
 * the material it will be made in.
 *
 * Used for shipping estimates, injection-moulding shot weight and 3D-printing
 * material use. The quote flow, the job page and the staff console all call
 * `weighPart`, so they always show the same number.
 *
 * Densities are typical published values for each material, in g/cm³. A real
 * grade can differ by a few percent; materials whose density depends on the
 * grade or resin (casting resins, TPE / TPU) are flagged `varies`. Nothing
 * here is a CADLETE price or capability claim.
 */

export interface MaterialDensity {
  /** The name customers see, exactly as the service lists it. */
  name: string;
  /** Typical density in g/cm³. */
  density: number;
  /** The density depends on the grade or resin, so the weight is a rougher estimate. */
  varies?: boolean;
  /** Other names or codes the same material is listed under. */
  aliases?: string[];
}

export const MATERIAL_DENSITIES: MaterialDensity[] = [
  // Aluminium
  { name: 'Aluminium 6061', density: 2.7, aliases: ['AL6061'] },
  { name: 'Aluminium 7075', density: 2.81, aliases: ['AL7075'] },
  { name: 'Aluminium 5052', density: 2.68, aliases: ['AL5052'] },
  { name: 'Aluminium ADC12', density: 2.7 },
  { name: 'Aluminium A380', density: 2.71 },
  // Steels
  { name: 'Mild steel', density: 7.85 },
  { name: 'Mild steel (CRCA)', density: 7.85, aliases: ['MS_CRCA', 'CRCA'] },
  { name: 'Galvanised steel', density: 7.85, aliases: ['GI'] },
  { name: 'Stainless steel 304', density: 8.0, aliases: ['SS304', 'SS_304'] },
  { name: 'Stainless steel 316', density: 8.0, aliases: ['SS316', 'SS_316'] },
  // Copper alloys and zinc
  { name: 'Brass', density: 8.5 },
  { name: 'Zinc Zamak 3', density: 6.6 },
  { name: 'Zinc Zamak 5', density: 6.7 },
  // Engineering plastics
  { name: 'ABS', density: 1.04 },
  { name: 'PP', density: 0.9 },
  { name: 'PC', density: 1.2 },
  { name: 'PC/ABS', density: 1.15, varies: true },
  { name: 'POM', density: 1.41, aliases: ['POM (Delrin)', 'Delrin', 'Acetal'] },
  { name: 'Nylon', density: 1.14, aliases: ['Nylon (PA6 / PA66)', 'PA6', 'PA66'] },
  { name: 'TPE / TPU', density: 1.15, varies: true, aliases: ['TPU', 'TPE'] },
  // 3D printing
  { name: 'PLA', density: 1.24 },
  { name: 'PETG', density: 1.27 },
  { name: 'Standard resin', density: 1.15, varies: true, aliases: ['RESIN_STD'] },
  { name: 'Tough resin', density: 1.18, varies: true, aliases: ['RESIN_TOUGH'] },
  { name: 'Nylon PA12', density: 1.01, aliases: ['PA12'] },
  // Vacuum casting (polyurethane resins)
  { name: 'ABS-like PU', density: 1.1, varies: true },
  { name: 'PP-like PU', density: 1.05, varies: true },
  { name: 'Rubber-like PU (Shore A)', density: 1.1, varies: true },
  { name: 'Clear PU', density: 1.06, varies: true },
  // More rate-sheet materials (cost estimates)
  { name: 'Alloy steel (EN24 / EN31)', density: 7.85, aliases: ['Alloy steel', 'EN24', 'EN31'] },
  { name: 'Mild steel (EN8 / MS)', density: 7.85, aliases: ['EN8'] },
  { name: 'Carbon steel', density: 7.85 },
  { name: 'Cast iron', density: 7.2 },
  { name: 'Copper', density: 8.96 },
  { name: 'Acrylic', density: 1.18, aliases: ['Acrylic (PMMA)', 'PMMA'] },
  { name: 'PEEK', density: 1.31 },
  { name: 'HDPE', density: 0.95 },
  { name: 'HIPS', density: 1.04 },
  { name: 'Nylon PA66 glass filled', density: 1.36, varies: true, aliases: ['PA66 GF'] },
  { name: 'Nylon PA6', density: 1.13 },
];

const norm = (s: string) => s.trim().toLowerCase();
const BY_NAME = new Map<string, MaterialDensity>();
for (const m of MATERIAL_DENSITIES) {
  BY_NAME.set(norm(m.name), m);
  for (const a of m.aliases ?? []) BY_NAME.set(norm(a), m);
}

/** The density entry for a material name or code, if we know it. */
export function densityOf(name: string | null | undefined): MaterialDensity | undefined {
  return name ? BY_NAME.get(norm(name)) : undefined;
}

/** Answers that mean "an engineer chooses the material". */
const UNDECIDED = /not sure|other/i;

type WeighedService = {
  /** Where the material comes from: a question of the service, or the part's own options. */
  material: 'answer' | 'part-options';
  /** The question that holds the material, for services that ask one. */
  answerKey?: string;
  /** What the weight leaves out, in the customer's words. */
  notes: string[];
};

/** Services whose parts are weighed. Electronics, packaging and design work are not. */
export const WEIGHED_SERVICES: Record<string, WeighedService> = {
  '3d-printing': { material: 'part-options', notes: ['Support material is removed after printing and is not included.'] },
  'laser-cutting': { material: 'part-options', notes: [] },
  'cnc-machining': {
    material: 'answer',
    answerKey: 'material',
    notes: ['This is the finished part. The stock it is machined from weighs more.'],
  },
  'sheet-metal-fabrication': { material: 'answer', answerKey: 'material', notes: ['Welds, inserts and coating are not included.'] },
  'injection-molding': {
    material: 'answer',
    answerKey: 'material',
    notes: ['This is the moulded part. The runner and sprue are not included.'],
  },
  'vacuum-casting': { material: 'answer', answerKey: 'material', notes: [] },
  'die-casting': {
    material: 'answer',
    answerKey: 'alloy',
    notes: ['This is the cast part. Overflows and the runner are not included.'],
  },
};

export const isWeighedService = (slug: string) => slug in WEIGHED_SERVICES;

const UNIT_MM: Record<string, number> = { mm: 1, cm: 10, in: 25.4 };

/** The part's own options, as the 3D printing and laser cutting services list them. */
type PartOptionsShape = {
  technologies?: { code: string; materials: { code: string; name: string; densityGPerCm3?: number }[] }[];
  infill?: { code: string; name: string; solidFraction?: number }[];
  materials?: { code: string; name: string; densityGPerCm3?: number }[];
};

export interface WeighInput {
  service: string;
  /** The file's measurements (analysis metrics), if it has been measured. */
  metrics: Record<string, any> | null | undefined;
  /** The file's analysis is still running. */
  measuring?: boolean;
  /** The part's own options (3D printing, laser cutting). */
  config: Record<string, any> | null | undefined;
  /** The answers to the service's questions. */
  answers: Record<string, any> | null | undefined;
  quantity: number;
  /** The service's questions, for the list of materials to compare. */
  requirements?: { key: string; type: string; options?: string[] }[];
  /** The service's part options (3D printing, laser cutting), for material names, densities and infill. */
  options?: PartOptionsShape | Record<string, any> | null;
}

export interface WeighedMaterial {
  material: string;
  density: number;
  varies: boolean;
  /** Weight of one part in grams. */
  gramsEach: number;
}

export type PartWeight =
  | {
      ok: true;
      material: string;
      density: number;
      varies: boolean;
      /** One part, as made (for FDM, at the chosen infill). */
      gramsEach: number;
      /** One part if it were solid, when that differs (FDM). */
      solidGramsEach: number | null;
      /** The infill the weight assumes (FDM), for example 20%. */
      infill: string | null;
      /** Every part on this line. */
      totalGrams: number;
      quantity: number;
      /** How it was worked out: from the file's volume, or from a flat outline times the sheet thickness. */
      basis: 'volume' | 'area';
      /** The volume or area is an approximation (CAD tessellation), or the units are assumed. */
      approximate: boolean;
      notes: string[];
      /** The same part in the other materials the service offers. */
      compare: WeighedMaterial[];
    }
  | {
      ok: false;
      reason: 'measuring' | 'no-geometry' | 'no-thickness' | 'no-material' | 'unknown-material';
      quantity: number;
      message: string;
      /** The part in each material, when the size is known but the material is not chosen yet. */
      compare: WeighedMaterial[];
    };

/** Grams for a volume in mm³ at a density in g/cm³. */
export const grams = (volumeMm3: number, density: number) => (volumeMm3 / 1000) * density;

const round = (g: number) => (g >= 100 ? Math.round(g * 10) / 10 : Math.round(g * 1000) / 1000);

/** 0.85 g, 24.96 g, 486 g, 1.25 kg, 62.4 kg, 125 kg. */
export function formatWeight(g: number): string {
  if (!Number.isFinite(g)) return '';
  if (g < 1000) {
    const dp = g < 100 ? 2 : 0;
    return `${g.toLocaleString('en-GB', { minimumFractionDigits: dp, maximumFractionDigits: dp })} g`;
  }
  const kg = g / 1000;
  const dp = kg < 10 ? 2 : kg < 100 ? 1 : 0;
  return `${kg.toLocaleString('en-GB', { minimumFractionDigits: dp, maximumFractionDigits: dp })} kg`;
}

/** The materials a service lets the customer choose, with what we know about each. */
function materialList(def: WeighedService, input: WeighInput): { name: string; code?: string; density?: number }[] {
  const opts = (input.options ?? {}) as PartOptionsShape;
  if (input.service === '3d-printing') {
    const tech = opts.technologies?.find((t) => t.code === input.config?.technology) ?? opts.technologies?.[0];
    return (tech?.materials ?? []).map((m) => ({ name: m.name, code: m.code, density: m.densityGPerCm3 }));
  }
  if (input.service === 'laser-cutting')
    return (opts.materials ?? []).map((m) => ({ name: m.name, code: m.code, density: m.densityGPerCm3 }));
  const field = input.requirements?.find((f) => f.key === def.answerKey);
  return (field?.options ?? []).filter((o) => !UNDECIDED.test(o)).map((name) => ({ name }));
}

function resolve(m: { name: string; code?: string; density?: number }): WeighedMaterial | null {
  const known = densityOf(m.name) ?? (m.code ? densityOf(m.code) : undefined);
  const density = m.density ?? known?.density;
  if (!density) return null;
  return { material: m.name, density, varies: !!known?.varies, gramsEach: 0 };
}

/**
 * The weight of one part line: one part, and all of them.
 * Pure: the same inputs always give the same answer, on the server and in the browser.
 */
export function weighPart(input: WeighInput): PartWeight | null {
  const def = WEIGHED_SERVICES[input.service];
  if (!def) return null;
  const m = input.metrics ?? null;
  const cfg = input.config ?? {};
  const answers = input.answers ?? {};
  const quantity = Math.max(1, Math.round(input.quantity || 1));

  if (input.measuring)
    return { ok: false, quantity, reason: 'measuring', message: 'The weight appears once the file is measured.', compare: [] };

  // What the part is made of: its volume in mm³ (3D files), or its flat area times a thickness (DXF outlines).
  const unitFactor = input.service === '3d-printing' ? (UNIT_MM[cfg.units as string] ?? 1) : 1;
  let volumeMm3: number | null = null;
  let basis: 'volume' | 'area' = 'volume';
  const notes: string[] = [];
  if (m && typeof m.volumeMm3 === 'number' && m.volumeMm3 > 0) {
    volumeMm3 = m.volumeMm3 * unitFactor ** 3;
  } else if (m && typeof m.netAreaMm2 === 'number' && m.netAreaMm2 > 0) {
    basis = 'area';
    const thickness = Number(cfg.thicknessMm ?? answers.thicknessMm);
    if (!thickness || thickness <= 0) {
      return { ok: false, quantity, reason: 'no-thickness', message: 'Enter the sheet thickness to see the weight.', compare: [] };
    }
    volumeMm3 = m.netAreaMm2 * thickness;
    notes.push(`Worked out from the flat outline at ${thickness} mm thick.`);
  }
  if (volumeMm3 === null) {
    const open = m && m.watertight === false;
    return {
      ok: false,
      quantity,
      reason: 'no-geometry',
      message: open
        ? 'The model is not closed, so its volume and weight cannot be measured. An engineer will check it.'
        : 'This file does not give a volume, so the weight cannot be worked out.',
      compare: [],
    };
  }

  const approximate = !!m?.volumeApproximate || (m?.unitsSource === 'assumed' && !cfg.unitsConfirmed);
  if (m?.unitsSource === 'assumed' && !cfg.unitsConfirmed) {
    notes.push(
      input.service === '3d-printing'
        ? `Assumes the file is in ${cfg.units ?? 'mm'}. Confirm the units above.`
        : 'Assumes the file is in millimetres.',
    );
  }
  if ((m?.partCount ?? 1) > 1) notes.push(`The file holds ${m!.partCount} parts. The weight covers all of them together.`);

  // FDM prints are not solid: walls plus a partial infill.
  let fill = 1;
  let infillName: string | null = null;
  if (input.service === '3d-printing' && cfg.technology === 'FDM') {
    const infill = (input.options as PartOptionsShape | null)?.infill?.find((i) => i.code === cfg.infill);
    if (infill?.solidFraction && infill.solidFraction < 1) {
      fill = infill.solidFraction;
      infillName = infill.name.replace(/\s*\(.*\)$/, '');
    } else if (!infill) {
      notes.unshift('Shown as a solid part. With infill the print weighs less.');
    }
  }

  const list = materialList(def, input);
  const compare = list
    .map(resolve)
    .filter((x): x is WeighedMaterial => !!x)
    .map((x) => ({ ...x, gramsEach: round(grams(volumeMm3!, x.density) * fill) }));

  // The chosen material.
  let chosen: { name: string; code?: string; density?: number } | undefined;
  if (def.material === 'answer') {
    const v = answers[def.answerKey!];
    if (typeof v === 'string' && v && !UNDECIDED.test(v)) chosen = { name: v };
  } else if (cfg.material) {
    chosen = list.find((x) => x.code === cfg.material) ?? { name: String(cfg.material), code: String(cfg.material) };
  }
  if (!chosen) {
    return { ok: false, quantity, reason: 'no-material', message: 'Choose a material to see the weight.', compare };
  }
  const mat = resolve(chosen);
  if (!mat) {
    return {
      ok: false,
      quantity,
      reason: 'unknown-material',
      message: `We do not have a density on file for ${chosen.name}. An engineer will confirm the weight.`,
      compare,
    };
  }

  const solid = grams(volumeMm3, mat.density);
  const gramsEach = solid * fill;
  const solidGramsEach = fill < 1 ? round(solid) : null;
  if (solidGramsEach !== null) {
    notes.unshift(`Printed with ${infillName} infill. A solid part would weigh ${formatWeight(solidGramsEach)}.`);
  }
  if (mat.varies) notes.push(`The density of ${mat.material} depends on the grade, so this is a rougher estimate.`);
  notes.push(...def.notes);

  return {
    ok: true,
    material: mat.material,
    density: mat.density,
    varies: mat.varies,
    gramsEach: round(gramsEach),
    solidGramsEach,
    infill: infillName,
    totalGrams: round(gramsEach * quantity),
    quantity,
    basis,
    approximate,
    notes,
    compare,
  };
}

export interface JobWeight {
  /** Net weight of every part that could be weighed. */
  totalGrams: number;
  /** Part lines with a weight. */
  weighed: number;
  /** Part lines without one (no material yet, no volume, still measuring). */
  missing: number;
}

/** Adds up the part lines. Null when the service's parts are not weighed. */
export function weighJob(weights: (PartWeight | null)[]): JobWeight | null {
  const relevant = weights.filter((w): w is PartWeight => w !== null);
  if (!relevant.length) return null;
  const ok = relevant.filter((w): w is Extract<PartWeight, { ok: true }> => w.ok);
  return {
    totalGrams: round(ok.reduce((s, w) => s + w.totalGrams, 0)),
    weighed: ok.length,
    missing: relevant.length - ok.length,
  };
}
