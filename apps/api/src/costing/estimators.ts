import { densityOf } from '@cadlete/shared';
import type { Rates } from '../rates/service';

/**
 * Cost estimators for the processes that are not priced instantly: CNC
 * machining, sheet metal, injection molding, die casting and other casting,
 * vacuum casting, PCB assembly, box build and packaging.
 *
 * They turn a part's geometry (measured from its file) and the engineer's
 * inputs into cost lines, using only CADLETE's published rate card. A few
 * technical constants the card does not hold (material removal rates, cooling
 * time rule, clamp pressure) are written below, named, and repeated in the
 * estimate's assumptions so the engineer can see and challenge them. The
 * engineer reviews every estimate before it becomes a quote: the price is
 * never set by software alone.
 */

export type CostGroup = 'material' | 'machine' | 'setup' | 'finishing' | 'labour' | 'inspection' | 'tooling' | 'engineering' | 'packaging';
export type Line = { code: string; label: string; group: CostGroup; amount: number; basis: string };

export type Geometry = {
  /** Part volume in cm³ (null when the file has no closed solid). */
  volumeCm3: number | null;
  /** Surface area in cm². */
  areaCm2: number | null;
  /** Bounding box in mm, largest first. */
  sizeMm: [number, number, number] | null;
  /** Flat pattern (DXF): total cut length and pierces. */
  cutLengthMm?: number | null;
  pierces?: number | null;
  bendLines?: number | null;
  /** More than one solid in the file. */
  parts?: number | null;
};

export type Field =
  | { key: string; label: string; type: 'number'; unit?: string; min?: number; step?: number; default?: number; help?: string }
  | { key: string; label: string; type: 'select'; options: { value: string; label: string }[]; default?: string; help?: string }
  | { key: string; label: string; type: 'boolean'; default?: boolean; help?: string };

export type Estimate = {
  perPart: Line[];
  oneTime: Line[];
  /** Tools the customer pays for once and owns (molds, dies, patterns). Quoted as their own lines. */
  tooling: Line[];
  assumptions: string[];
  warnings: string[];
  confidence: 'high' | 'medium' | 'low';
  /** Floor on the unit price, from the card. */
  minUnitPrice: number;
  /** Floor on the parts total of one order, from the card. */
  minOrder: number;
  leadTime: string;
  specs: Record<string, string>;
};

export type Estimator = {
  key: string;
  name: string;
  /** Service slugs this estimator suits, first one is the default. */
  services: string[];
  fields: (rates: Rates) => Field[];
  estimate: (rates: Rates, geo: Geometry, input: Record<string, any>, quantity: number) => Estimate;
};

// ---------------------------------------------------------------- helpers

class R {
  constructor(private rates: Rates) {}
  num(code: string): number {
    const r = this.rates[code];
    if (!r || !r.offered || r.value === null) throw new EstimateError(`The rate card has no value for ${r?.item ?? code}.`);
    return r.value;
  }
  opt(code: string, fallback = 0): number {
    const r = this.rates[code];
    return r && r.offered && r.value !== null ? r.value : fallback;
  }
  offered(code: string) {
    const r = this.rates[code];
    return !!r && r.offered && r.value !== null;
  }
  item(code: string) {
    return this.rates[code]?.item ?? code;
  }
}

export class EstimateError extends Error {}

/** Choices from rows of the card that are offered, e.g. every `cnc.mat.*`. */
function optionsFrom(rates: Rates, prefix: string, exclude: string[] = []) {
  return Object.entries(rates)
    .filter(([code, r]) => code.startsWith(prefix) && r.offered && r.value !== null && !exclude.includes(code.slice(prefix.length)))
    .sort(([, a], [, b]) => (a.order ?? 0) - (b.order ?? 0))
    .map(([code, r]) => ({ value: code.slice(prefix.length), label: r.item }));
}

/** Lower-cases the first letter unless the word is an abbreviation (VMC, CNC). */
const lowerFirst = (t: string) => (/^[A-Z]{2}/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1));

const SQCM_PER_SQFT = 929.03;
const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
const line = (code: string, label: string, group: CostGroup, amount: number, basis: string): Line => ({
  code,
  label,
  group,
  amount: round(amount, 4),
  basis,
});

function needSolid(geo: Geometry): { volumeCm3: number; areaCm2: number; size: [number, number, number] } {
  if (!geo.volumeCm3 || !geo.sizeMm) throw new EstimateError('This estimate needs a closed 3D model (STEP or STL) to measure the part.');
  return { volumeCm3: geo.volumeCm3, areaCm2: geo.areaCm2 ?? 0, size: geo.sizeMm };
}

function density(name: string, fallback: number, assumptions: string[]): number {
  const d = densityOf(name);
  if (d) return d.density;
  assumptions.push(`Density of ${name} assumed at ${fallback} g/cm³.`);
  return fallback;
}

function finishOptions(rates: Rates) {
  return [{ value: 'none', label: 'None' }, ...optionsFrom(rates, 'fin.', ['laser_mark', 'silk_print', 'min_batch', 'extra_days'])];
}

/** Surface finishing per part plus the batch minimum as a one-time charge. */
function finishing(r: R, code: string, areaCm2: number, qty: number, sides = 1): { per: Line[]; once: Line[] } {
  if (!code || code === 'none') return { per: [], once: [] };
  const rate = r.num(`fin.${code}`);
  const sqft = (areaCm2 * sides) / SQCM_PER_SQFT;
  const per = rate * sqft;
  const min = r.opt('fin.min_batch');
  return {
    per: [line('finish', r.item(`fin.${code}`), 'finishing', per, `${sqft.toFixed(3)} sq ft x ${rate}/sq ft`)],
    once: per * qty < min ? [line('finish_min', 'Finishing batch minimum', 'finishing', min - per * qty, `batch minimum ${min}`)] : [],
  };
}

function inspectionOnce(r: R, kind: string, cmmHours: number): Line[] {
  if (kind === 'dimension') return [line('dim', 'Dimension report', 'inspection', r.num('gen.qc.dim_report'), 'per part number')];
  if (kind === 'fai') return [line('fai', 'First article inspection (FAI) report', 'inspection', r.num('gen.qc.fai'), 'per part number')];
  if (kind === 'cmm')
    return [line('cmm', 'CMM inspection', 'inspection', cmmHours * r.num('gen.qc.cmm'), `${cmmHours} h x ${r.num('gen.qc.cmm')}/h`)];
  return [];
}
/** Extras most metal parts can carry: marking, a material certificate. */
function commonOnce(r: R, input: Record<string, any>): Line[] {
  return input.materialCert ? [line('cert', 'Material certificate', 'inspection', r.num('gen.qc.material_cert'), 'per order')] : [];
}
function marks(r: R, input: Record<string, any>): Line[] {
  const n = Number(input.laserMarks ?? 0);
  return n ? [line('mark', 'Laser marking', 'finishing', n * r.num('fin.laser_mark'), `${n} x ${r.num('fin.laser_mark')}`)] : [];
}
const MARKS: Field = {
  key: 'laserMarks',
  label: 'Laser marks per part',
  type: 'number',
  min: 0,
  step: 1,
  default: 0,
  help: 'Logo or serial number.',
};
const CERT: Field = { key: 'materialCert', label: 'Material certificate', type: 'boolean', default: false };

const INSPECTION: Field = {
  key: 'inspection',
  label: 'Inspection report',
  type: 'select',
  default: 'none',
  options: [
    { value: 'none', label: 'Standard inspection only' },
    { value: 'dimension', label: 'Dimension report' },
    { value: 'fai', label: 'First article inspection (FAI)' },
    { value: 'cmm', label: 'CMM report' },
  ],
};

const days = (r: R, normal: string, express: string, isExpress: boolean, extra = 0) =>
  `${Math.round((isExpress && r.offered(express) ? r.num(express) : r.num(normal)) + extra)} working days`;

const sizeClass = (maxMm: number) => (maxMm < 100 ? 'small' : maxMm <= 250 ? 'medium' : 'large');
const SIZE_LABEL = { small: 'small (under 100 mm)', medium: 'medium (100 to 250 mm)', large: 'large (over 250 mm)' } as const;

// ---------------------------------------------------------------- CNC machining

/** Typical removal and finishing rates on a 3-axis VMC (cm³/min, cm²/min). Assumptions, not CADLETE data. */
const MRR: { test: RegExp; rough: number; finish: number; label: string }[] = [
  { test: /^al/, rough: 18, finish: 12, label: 'aluminium' },
  { test: /^(brass|copper)/, rough: 10, finish: 8, label: 'brass / copper' },
  { test: /^ss/, rough: 3.5, finish: 3.5, label: 'stainless steel' },
  { test: /^(ms|alloy_steel)/, rough: 6, finish: 5, label: 'steel' },
  { test: /^peek/, rough: 8, finish: 6, label: 'PEEK' },
  { test: /^(pom|nylon|acrylic)/, rough: 20, finish: 12, label: 'plastics' },
];
const STOCK_ALLOWANCE_MM = 3;
const HANDLING_MIN_PER_SETUP = 2.5;

export const cnc: Estimator = {
  key: 'cnc',
  name: 'CNC machining',
  services: ['cnc-machining'],
  fields: (rates) => [
    { key: 'material', label: 'Material', type: 'select', options: optionsFrom(rates, 'cnc.mat.') },
    {
      key: 'machine',
      label: 'Machine',
      type: 'select',
      default: 'vmc3',
      options: optionsFrom(rates, 'cnc.machine.', ['wirecut', 'grinding', 'manual']),
    },
    {
      key: 'setups',
      label: 'Setups (clampings)',
      type: 'number',
      min: 1,
      step: 1,
      default: 2,
      help: 'A part machined from two sides is two setups.',
    },
    {
      key: 'tolerance',
      label: 'Tightest tolerance',
      type: 'select',
      default: 'standard',
      options: [
        { value: 'standard', label: 'Standard (looser than ±0.05 mm)' },
        { value: 'tight', label: '±0.05 mm or tighter' },
        { value: 'very_tight', label: '±0.01 mm or tighter' },
      ],
    },
    {
      key: 'fixture',
      label: 'Holding fixture',
      type: 'select',
      default: 'none',
      options: [
        { value: 'none', label: 'Vice or standard clamps' },
        { value: 'simple', label: 'Simple fixture' },
        { value: 'complex', label: 'Complex fixture' },
      ],
    },
    { key: 'tappedHoles', label: 'Threaded holes', type: 'number', min: 0, step: 1, default: 0 },
    { key: 'inserts', label: 'Thread inserts', type: 'number', min: 0, step: 1, default: 0 },
    { key: 'finish', label: 'Surface finish', type: 'select', default: 'none', options: finishOptions(rates) },
    { key: 'heatTreat', label: 'Heat treatment', type: 'boolean', default: false },
    MARKS,
    CERT,
    INSPECTION,
    { key: 'cmmHours', label: 'CMM hours (if CMM report)', type: 'number', min: 0, step: 0.5, default: 1 },
    { key: 'express', label: 'Express delivery', type: 'boolean', default: false },
  ],
  estimate(rates, geo, input, qty) {
    const r = new R(rates);
    const { volumeCm3, areaCm2, size } = needSolid(geo);
    const assumptions: string[] = [];
    const warnings: string[] = [];
    const mat = String(input.material);
    const matName = r.item(`cnc.mat.${mat}`);
    const kgPrice = r.num(`cnc.mat.${mat}`);
    const rho = density(matName, 7.85, assumptions);
    const machine = String(input.machine ?? 'vmc3');
    const rate = r.num(`cnc.machine.${machine}`);
    const setups = Math.max(1, Math.round(Number(input.setups ?? 2)));
    const mrr = MRR.find((m) => m.test.test(mat)) ?? MRR[3]!;

    // Turned parts start from round bar: length along the longest side, the bar
    // just covering the other two. Milled parts start from a block.
    const turned = machine === 'lathe' || machine === 'turnmill';
    const stock = size.map((d) => d + 2 * STOCK_ALLOWANCE_MM) as [number, number, number];
    const barDia = Math.max(stock[1], stock[2]);
    const stockCm3 = turned ? ((Math.PI / 4) * barDia * barDia * stock[0]) / 1000 : (stock[0] * stock[1] * stock[2]) / 1000;
    const stockLabel = turned
      ? `Ø${barDia.toFixed(0)} x ${stock[0].toFixed(0)} mm bar`
      : `${stock.map((v) => v.toFixed(0)).join(' x ')} mm block`;
    const removedCm3 = Math.max(0, stockCm3 - volumeCm3);
    const stockKg = (stockCm3 * rho) / 1000;
    const partKg = (volumeCm3 * rho) / 1000;
    const roughMin = removedCm3 / mrr.rough;
    const finishMin = areaCm2 / mrr.finish;
    const handleMin = setups * HANDLING_MIN_PER_SETUP;
    const minutes = roughMin + finishMin + handleMin;
    const tolPct =
      input.tolerance === 'very_tight' ? r.num('cnc.extra.tol_very_tight') : input.tolerance === 'tight' ? r.num('cnc.extra.tol_tight') : 0;
    const machining = (minutes / 60) * rate * (1 + tolPct / 100);

    const perPart: Line[] = [
      line(
        'material',
        `${matName} stock`,
        'material',
        stockKg * kgPrice * 1.05,
        `${stockLabel} = ${stockKg.toFixed(3)} kg x ${kgPrice}/kg + 5% saw loss`,
      ),
      line(
        'machining',
        `Machining, ${lowerFirst(r.item(`cnc.machine.${machine}`))}`,
        'machine',
        machining,
        `${minutes.toFixed(1)} min (rough ${removedCm3.toFixed(1)} cm³ / ${mrr.rough} + finish ${areaCm2.toFixed(0)} cm² / ${mrr.finish} + ${setups} x ${HANDLING_MIN_PER_SETUP} handling) x ${rate}/h${tolPct ? ` + ${tolPct}% tolerance` : ''}`,
      ),
      line('deburr', 'Deburring and cleaning', 'labour', r.num('cnc.extra.deburr'), 'per part'),
    ];
    const taps = Number(input.tappedHoles ?? 0);
    if (taps) perPart.push(line('tap', 'Threaded holes', 'labour', taps * r.num('cnc.extra.tap'), `${taps} x ${r.num('cnc.extra.tap')}`));
    const ins = Number(input.inserts ?? 0);
    if (ins)
      perPart.push(
        line('insert', 'Thread inserts fitted', 'labour', ins * r.num('cnc.extra.helicoil'), `${ins} x ${r.num('cnc.extra.helicoil')}`),
      );
    if (input.heatTreat)
      perPart.push(
        line(
          'heat',
          'Heat treatment',
          'finishing',
          partKg * r.num('cnc.extra.heat_treat'),
          `${partKg.toFixed(3)} kg x ${r.num('cnc.extra.heat_treat')}/kg`,
        ),
      );
    const fin = finishing(r, String(input.finish ?? 'none'), areaCm2, qty);
    perPart.push(...fin.per, ...marks(r, input));

    const camHours = 0.5 + 0.5 * setups + areaCm2 / 400;
    const oneTime: Line[] = [
      line('setup', 'Machine setups', 'setup', setups * r.num('cnc.setup.per_setup'), `${setups} x ${r.num('cnc.setup.per_setup')}`),
      line(
        'cam',
        'CAM programming',
        'engineering',
        camHours * r.num('gen.staff.cam'),
        `${camHours.toFixed(1)} h x ${r.num('gen.staff.cam')}/h`,
      ),
      ...(input.fixture === 'simple' || input.fixture === 'complex'
        ? [
            line(
              'fixture',
              `${input.fixture === 'simple' ? 'Simple' : 'Complex'} holding fixture`,
              'tooling',
              r.num(`cnc.setup.fixture_${input.fixture}`),
              'per fixture',
            ),
          ]
        : []),
      ...fin.once,
      ...commonOnce(r, input),
      ...inspectionOnce(r, String(input.inspection ?? 'none'), Number(input.cmmHours ?? 1)),
    ];

    assumptions.push(
      turned
        ? `Round bar ${STOCK_ALLOWANCE_MM} mm over the part on every side, turned along its longest side.`
        : `Block stock with ${STOCK_ALLOWANCE_MM} mm allowance per side.`,
      `Removal ${mrr.rough} cm³/min and finishing ${mrr.finish} cm²/min for ${mrr.label}; ${HANDLING_MIN_PER_SETUP} min handling per setup. Toolpaths are not simulated.`,
      `CAM time 0.5 h + 0.5 h per setup + 1 h per 400 cm² of surface.`,
    );
    if ((geo.parts ?? 1) > 1) warnings.push('The file holds more than one solid; the estimate treats it as one part.');
    if (Math.max(...size) > 600) warnings.push('Large part: check machine travel.');
    return {
      perPart,
      oneTime,
      tooling: [],
      assumptions,
      warnings,
      confidence: (geo.parts ?? 1) > 1 ? 'low' : 'medium',
      minUnitPrice: r.num('cnc.order.min_part'),
      minOrder: r.opt('gen.min_order'),
      leadTime: days(
        r,
        'cnc.order.days_normal',
        'cnc.order.days_express',
        !!input.express,
        input.finish && input.finish !== 'none' ? r.opt('fin.extra_days') : 0,
      ),
      specs: {
        Process: 'CNC machining',
        Material: matName,
        Machine: r.item(`cnc.machine.${machine}`),
        Size: `${size.map((v) => v.toFixed(1)).join(' x ')} mm`,
        'Machining time': `${minutes.toFixed(1)} min per part`,
      },
    };
  },
};

// ---------------------------------------------------------------- sheet metal

/** Sheet grades and the cutting-price row each one uses. Brass and copper have no cutting prices on the card yet. */
const SHEET_FAMILY: Record<string, { cut: string; density: number; label: string }> = {
  ms_crca: { cut: 'ms', density: 7.85, label: 'Mild steel CRCA' },
  ms_hr: { cut: 'ms', density: 7.85, label: 'Mild steel HR' },
  gi: { cut: 'gi', density: 7.85, label: 'Galvanised steel' },
  ss304: { cut: 'ss', density: 8.0, label: 'Stainless steel 304' },
  ss316: { cut: 'ss', density: 8.0, label: 'Stainless steel 316' },
  al5052: { cut: 'al', density: 2.68, label: 'Aluminium 5052' },
  al6061: { cut: 'al', density: 2.7, label: 'Aluminium 6061' },
};

export const sheetMetal: Estimator = {
  key: 'sheet-metal',
  name: 'Sheet metal fabrication',
  services: ['sheet-metal-fabrication', 'laser-cutting'],
  fields: (rates) => [
    {
      key: 'material',
      label: 'Material',
      type: 'select',
      options: Object.keys(SHEET_FAMILY)
        .filter((k) => rates[`laser.mat.${k}`]?.offered)
        .map((k) => ({ value: k, label: rates[`laser.mat.${k}`]!.item })),
    },
    { key: 'thicknessMm', label: 'Thickness', type: 'number', unit: 'mm', min: 0.5, step: 0.5, default: 1.5 },
    { key: 'blankW', label: 'Flat blank width', type: 'number', unit: 'mm', min: 1, help: 'Leave empty to use the drawing.' },
    { key: 'blankH', label: 'Flat blank height', type: 'number', unit: 'mm', min: 1 },
    { key: 'cutM', label: 'Cut length', type: 'number', unit: 'm', min: 0, step: 0.1, help: 'Leave empty to use the drawing.' },
    { key: 'pierces', label: 'Holes and outlines (pierces)', type: 'number', min: 0, step: 1 },
    { key: 'bends', label: 'Bends', type: 'number', min: 0, step: 1, default: 0 },
    { key: 'rolled', label: 'Rolled (curved panel)', type: 'boolean', default: false },
    {
      key: 'weld',
      label: 'Welding',
      type: 'select',
      default: 'none',
      options: [
        { value: 'none', label: 'None' },
        { value: 'mig', label: 'MIG' },
        { value: 'tig', label: 'TIG' },
      ],
    },
    { key: 'weldMinutes', label: 'Welding minutes per part', type: 'number', min: 0, step: 1, default: 0 },
    { key: 'spotWelds', label: 'Spot welds', type: 'number', min: 0, step: 1, default: 0 },
    { key: 'pem', label: 'PEM nuts / studs', type: 'number', min: 0, step: 1, default: 0 },
    { key: 'rivets', label: 'Rivets', type: 'number', min: 0, step: 1, default: 0 },
    { key: 'taps', label: 'Tapped holes', type: 'number', min: 0, step: 1, default: 0 },
    { key: 'countersinks', label: 'Countersunk holes', type: 'number', min: 0, step: 1, default: 0 },
    { key: 'assemblyMinutes', label: 'Assembly minutes per part', type: 'number', min: 0, step: 1, default: 0 },
    { key: 'finish', label: 'Surface finish', type: 'select', default: 'none', options: finishOptions(rates) },
    { key: 'printColours', label: 'Screen printing colours', type: 'number', min: 0, step: 1, default: 0 },
    MARKS,
    CERT,
    INSPECTION,
    { key: 'cmmHours', label: 'CMM hours (if CMM report)', type: 'number', min: 0, step: 0.5, default: 1 },
    { key: 'express', label: 'Express delivery', type: 'boolean', default: false },
  ],
  estimate(rates, geo, input, qty) {
    const r = new R(rates);
    const assumptions: string[] = [];
    const warnings: string[] = [];
    const famKey = String(input.material);
    const fam = SHEET_FAMILY[famKey];
    if (!fam) throw new EstimateError('Choose a sheet material.');
    const t = Number(input.thicknessMm);
    const cutCode = `laser.cut.${fam.cut}.${String(t).replace('.', '_')}`;
    if (!r.offered(cutCode)) throw new EstimateError(`There is no cutting price for ${fam.label} ${t} mm on the rate card.`);
    const w = Number(input.blankW || geo.sizeMm?.[0] || 0);
    const h = Number(input.blankH || geo.sizeMm?.[1] || 0);
    if (!w || !h) throw new EstimateError('Enter the flat blank size, or attach the flat pattern as a DXF.');
    const cutM = Number(input.cutM || (geo.cutLengthMm ? geo.cutLengthMm / 1000 : 0) || (2 * (w + h)) / 1000);
    if (!input.cutM && !geo.cutLengthMm) assumptions.push('Cut length taken as the blank outline; holes are not included.');
    const pierces = Number(input.pierces ?? geo.pierces ?? 1);
    const util = 1 - r.num('laser.mat.scrap') / 100;
    const blankKg = (((w + 10) * (h + 10) * t) / 1e6 / util) * fam.density;
    const bends = Number(input.bends ?? geo.bendLines ?? 0);
    const big = Math.max(w, h) >= 300;
    const perPart: Line[] = [
      line(
        'material',
        `${fam.label} ${t} mm sheet`,
        'material',
        blankKg * r.num(`laser.mat.${famKey}`),
        `${blankKg.toFixed(3)} kg (blank + 5 mm margin / utilisation ${util.toFixed(2)}) x ${r.num(`laser.mat.${famKey}`)}/kg`,
      ),
      line(
        'cutting',
        'Laser cutting',
        'machine',
        cutM * r.num(cutCode) + pierces * (t <= 3 ? r.num('laser.pierce.thin') : r.num('laser.pierce.thick')),
        `${cutM.toFixed(2)} m x ${r.num(cutCode)}/m + ${pierces} pierces`,
      ),
      line('deburr', 'Deburring', 'labour', r.num('laser.handle.deburr'), 'per part'),
    ];
    if (bends)
      perPart.push(
        line(
          'bend',
          'Bending',
          'machine',
          bends * r.num(big ? 'sm.bend.large' : 'sm.bend.small'),
          `${bends} bends x ${r.num(big ? 'sm.bend.large' : 'sm.bend.small')}`,
        ),
      );
    if (input.rolled) perPart.push(line('roll', 'Rolling', 'machine', r.num('sm.roll'), 'per part'));
    const wm = Number(input.weldMinutes ?? 0);
    if (input.weld && input.weld !== 'none' && wm) {
      const rate = r.num(`sm.weld.${input.weld}`);
      perPart.push(line('weld', `${String(input.weld).toUpperCase()} welding`, 'labour', (wm / 60) * rate, `${wm} min x ${rate}/h`));
      perPart.push(
        line('grind', 'Weld grinding', 'labour', (wm / 2 / 60) * r.num('sm.weld.grind'), `${wm / 2} min x ${r.num('sm.weld.grind')}/h`),
      );
      assumptions.push('Weld grinding takes half the welding time.');
    }
    for (const [key, code, label] of [
      ['spotWelds', 'sm.weld.spot', 'Spot welds'],
      ['pem', 'sm.hw.pem', 'PEM hardware fitted'],
      ['rivets', 'sm.hw.rivet', 'Rivets fitted'],
      ['taps', 'sm.hw.tap', 'Tapped holes'],
      ['countersinks', 'sm.hw.countersink', 'Countersunk holes'],
    ] as const) {
      const n = Number(input[key] ?? 0);
      if (n) perPart.push(line(key, label, 'labour', n * r.num(code), `${n} x ${r.num(code)}`));
    }
    const am = Number(input.assemblyMinutes ?? 0);
    if (am)
      perPart.push(line('assembly', 'Assembly', 'labour', (am / 60) * r.num('sm.asm.labour'), `${am} min x ${r.num('sm.asm.labour')}/h`));
    const areaCm2 = (w * h) / 100;
    const fin = finishing(r, String(input.finish ?? 'none'), areaCm2, qty, 2);
    perPart.push(...fin.per, ...marks(r, input));
    const colours = Number(input.printColours ?? 0);
    if (colours)
      perPart.push(
        line(
          'print',
          'Screen printing',
          'finishing',
          colours * r.num('fin.silk_print'),
          `${colours} colour(s) x ${r.num('fin.silk_print')}`,
        ),
      );
    const oneTime: Line[] = [
      line('setup', 'Cutting setup (nesting)', 'setup', r.num('laser.handle.setup'), 'per job'),
      ...(bends ? [line('brake', 'Press brake setup', 'setup', r.num('sm.bend.setup'), 'per job')] : []),
      ...fin.once,
      ...commonOnce(r, input),
      ...inspectionOnce(r, String(input.inspection ?? 'none'), Number(input.cmmHours ?? 1)),
    ];
    if (input.finish && input.finish !== 'none') assumptions.push('Finishing area is both sides of the flat blank.');
    // A flat part with nothing done after cutting is a laser-cutting job: its own minimum and lead time.
    const fabricated = perPart.some((l) => !['material', 'cutting', 'deburr'].includes(l.code));
    const pre = fabricated ? 'sm' : 'laser';
    return {
      perPart,
      oneTime,
      tooling: [],
      assumptions,
      warnings,
      confidence: input.blankW || geo.cutLengthMm ? 'medium' : 'low',
      minUnitPrice: r.num(`${pre}.order.min_part`),
      minOrder: r.opt('gen.min_order'),
      leadTime: days(
        r,
        `${pre}.order.days_normal`,
        `${pre}.order.days_express`,
        !!input.express,
        input.finish && input.finish !== 'none' ? r.opt('fin.extra_days') : 0,
      ),
      specs: {
        Process: 'Sheet metal fabrication',
        Material: `${fam.label} ${t} mm`,
        Blank: `${w.toFixed(0)} x ${h.toFixed(0)} mm`,
        Bends: String(bends),
      },
    };
  },
};

// ---------------------------------------------------------------- injection molding

/** Rule of thumb: cooling time in seconds is about 2 x wall thickness² (mm); 6 s for fill, pack and eject. */
const COOLING_FACTOR = 2;
const CYCLE_OVERHEAD_S = 6;
/** Clamp force per cm² of projected area for common thermoplastics, with 20% margin. */
const CLAMP_T_PER_CM2 = 0.35;
const PROJECTED_FILL = 0.8;
const MASTERBATCH_LETDOWN = 0.02;

function pressFor(r: R, tonnes: number) {
  const classes: [number, string][] = [
    [80, 'im.press.80'],
    [150, 'im.press.150'],
    [250, 'im.press.250'],
    [400, 'im.press.400'],
    [650, 'im.press.650'],
    [Infinity, 'im.press.over650'],
  ];
  const [, code] = classes.find(([max, c]) => tonnes <= max && r.offered(c)) ?? classes[classes.length - 1]!;
  return { code, rate: r.num(code), label: r.item(code) };
}

export const injectionMolding: Estimator = {
  key: 'injection-molding',
  name: 'Injection molding (preliminary)',
  services: ['injection-molding'],
  fields: (rates) => [
    { key: 'material', label: 'Plastic', type: 'select', options: optionsFrom(rates, 'im.mat.', ['masterbatch', 'runner_loss']) },
    {
      key: 'tool',
      label: 'Mold',
      type: 'select',
      default: 'p20',
      options: [
        { value: 'alu', label: 'Prototype (aluminium)' },
        { value: 'p20', label: 'Production (P20 steel)' },
        { value: 'hardened', label: 'Production (hardened steel)' },
      ],
    },
    { key: 'cavities', label: 'Cavities', type: 'number', min: 1, step: 1, default: 1 },
    { key: 'wallMm', label: 'Nominal wall thickness', type: 'number', unit: 'mm', min: 0.5, step: 0.1, default: 2.5 },
    { key: 'slides', label: 'Slides (undercuts)', type: 'number', min: 0, step: 1, default: 0 },
    { key: 'lifters', label: 'Lifters', type: 'number', min: 0, step: 1, default: 0 },
    { key: 'hotRunnerDrops', label: 'Hot runner drops', type: 'number', min: 0, step: 1, default: 0 },
    { key: 'texture', label: 'Textured surface', type: 'boolean', default: false },
    { key: 'polish', label: 'Mirror polish', type: 'boolean', default: false },
    { key: 'colour', label: 'Coloured with masterbatch', type: 'boolean', default: true },
    { key: 'inserts', label: 'Threaded inserts per part', type: 'number', min: 0, step: 1, default: 0 },
    { key: 'padPrintColours', label: 'Pad printing colours', type: 'number', min: 0, step: 1, default: 0 },
    { key: 'ultrasonic', label: 'Ultrasonic welding', type: 'boolean', default: false },
    { key: 'overmold', label: 'Overmolding', type: 'boolean', default: false },
  ],
  estimate(rates, geo, input, qty) {
    const r = new R(rates);
    const { volumeCm3, size } = needSolid(geo);
    const assumptions: string[] = [];
    const warnings: string[] = [];
    const mat = String(input.material);
    const matName = r.item(`im.mat.${mat}`);
    const rho = density(matName, 1.1, assumptions);
    const cavities = Math.max(1, Math.round(Number(input.cavities ?? 1)));
    const cls = sizeClass(size[0]);
    let tool = String(input.tool ?? 'p20');
    if (tool === 'alu' && !r.offered(`im.mold.alu.${cls}`)) {
      warnings.push(`There is no aluminium mold price for a ${SIZE_LABEL[cls]} part; a P20 steel mold is used.`);
      tool = 'p20';
    }
    const baseCode = `im.mold.${tool === 'alu' ? 'alu' : 'p20'}.${cls}`;
    const base = r.num(baseCode) * (tool === 'hardened' ? 1 + r.num('im.mold.hardened') / 100 : 1);
    const tooling: Line[] = [
      line(
        'mold',
        `Mold, ${tool === 'alu' ? 'aluminium' : tool === 'hardened' ? 'hardened steel' : 'P20 steel'}, ${cavities} cavit${cavities === 1 ? 'y' : 'ies'}`,
        'tooling',
        base * (1 + ((cavities - 1) * r.num('im.mold.cavity')) / 100),
        `${r.item(baseCode)}: ${r.num(baseCode)}${tool === 'hardened' ? ` + ${r.num('im.mold.hardened')}%` : ''}${cavities > 1 ? ` + ${cavities - 1} x ${r.num('im.mold.cavity')}%` : ''}`,
      ),
    ];
    for (const [key, code, label] of [
      ['slides', 'im.mold.slide', 'Slides'],
      ['lifters', 'im.mold.lifter', 'Lifters'],
      ['hotRunnerDrops', 'im.mold.hot_runner', 'Hot runner drops'],
    ] as const) {
      const n = Number(input[key] ?? 0);
      if (n) tooling.push(line(key, label, 'tooling', n * r.num(code), `${n} x ${r.num(code)}`));
    }
    if (input.texture) tooling.push(line('texture', 'Texture', 'tooling', r.num('im.mold.texture'), 'per mold'));
    if (input.polish) tooling.push(line('polish', 'Mirror polish', 'tooling', r.num('im.mold.polish'), 'per mold'));
    tooling.push(line('design', 'Mold design and flow check', 'engineering', r.num('im.mold.design'), 'per mold'));
    tooling.push(line('trial', 'T1 trial and first samples', 'tooling', r.num('im.mold.trial'), 'per trial'));

    const wall = Number(input.wallMm ?? 2.5);
    const partKg = (volumeCm3 * rho) / 1000;
    const shotKg = partKg * (1 + r.num('im.mat.runner_loss') / 100);
    const cycle = COOLING_FACTOR * wall * wall + CYCLE_OVERHEAD_S;
    const projectedCm2 = ((size[0] * size[1]) / 100) * PROJECTED_FILL;
    const tonnes = projectedCm2 * cavities * CLAMP_T_PER_CM2;
    const press = pressFor(r, tonnes);
    const perPart: Line[] = [
      line(
        'material',
        matName,
        'material',
        shotKg * r.num(`im.mat.${mat}`),
        `${(partKg * 1000).toFixed(1)} g + ${r.num('im.mat.runner_loss')}% runner and start-up x ${r.num(`im.mat.${mat}`)}/kg`,
      ),
      line(
        'molding',
        `Molding, ${lowerFirst(press.label)}`,
        'machine',
        ((cycle / 3600) * press.rate) / cavities,
        `${cycle.toFixed(1)} s cycle / ${cavities} cavit${cavities === 1 ? 'y' : 'ies'} x ${press.rate}/h`,
      ),
    ];
    if (input.colour !== false)
      perPart.push(
        line(
          'colour',
          'Colour masterbatch',
          'material',
          shotKg * MASTERBATCH_LETDOWN * r.num('im.mat.masterbatch'),
          `${MASTERBATCH_LETDOWN * 100}% let-down x ${r.num('im.mat.masterbatch')}/kg`,
        ),
      );
    const ins = Number(input.inserts ?? 0);
    if (ins)
      perPart.push(line('insert', 'Threaded inserts', 'labour', ins * r.num('im.extra.insert'), `${ins} x ${r.num('im.extra.insert')}`));
    const pad = Number(input.padPrintColours ?? 0);
    if (pad)
      perPart.push(
        line('pad', 'Pad printing', 'finishing', pad * r.num('im.extra.pad_print'), `${pad} colour(s) x ${r.num('im.extra.pad_print')}`),
      );
    if (input.ultrasonic) perPart.push(line('ultrasonic', 'Ultrasonic welding', 'labour', r.num('im.extra.ultrasonic'), 'per part'));
    if (input.overmold) {
      const sub = perPart.reduce((a, l) => a + l.amount, 0);
      perPart.push(
        line(
          'overmold',
          'Overmolding',
          'machine',
          (sub * r.num('im.extra.overmold')) / 100,
          `${r.num('im.extra.overmold')}% of the part cost`,
        ),
      );
    }
    const oneTime: Line[] = [line('press_setup', 'Mold loading and setup', 'setup', r.num('im.press.setup'), 'per production run')];
    const moq = r.opt('im.order.moq');
    if (moq && qty < moq)
      warnings.push(`${qty} parts is below CADLETE’s usual minimum run of ${moq}. The engineer confirms whether to accept it.`);
    if (tonnes > 650) warnings.push(`About ${Math.round(tonnes)} t clamp force: check press availability.`);
    assumptions.push(
      `Cooling time ${COOLING_FACTOR} x wall² (${wall} mm) + ${CYCLE_OVERHEAD_S} s for fill, pack and eject.`,
      `Projected area ${PROJECTED_FILL * 100}% of the part footprint; clamp ${CLAMP_T_PER_CM2} t/cm² → about ${Math.round(tonnes)} t.`,
      ...(input.colour !== false ? [`Masterbatch let-down ${MASTERBATCH_LETDOWN * 100}%.`] : []),
      'Mold price from the rate card for the part’s size class; slides, lifters and hot runner as entered.',
    );
    const weeks = r.num(tool === 'alu' ? 'im.order.weeks_alu' : 'im.order.weeks_steel');
    return {
      perPart,
      oneTime,
      tooling,
      assumptions,
      warnings,
      confidence: 'low',
      minUnitPrice: 0,
      minOrder: r.opt('gen.min_order'),
      leadTime: `Mold ${weeks} weeks, then parts in ${r.num('im.order.days_parts')} working days after sample approval`,
      specs: {
        Process: 'Injection molding',
        Material: matName,
        'Part weight': `${(partKg * 1000).toFixed(1)} g`,
        Cycle: `${cycle.toFixed(1)} s`,
        Press: press.label,
        Size: `${size.map((v) => v.toFixed(1)).join(' x ')} mm (${SIZE_LABEL[cls]})`,
      },
    };
  },
};

// ---------------------------------------------------------------- die casting

const DIE_CLAMP_T_PER_CM2 = 0.8;
const DIE_CYCLE_S = { zinc: 15, aluminium: 40 };

export const dieCasting: Estimator = {
  key: 'die-casting',
  name: 'Die casting (preliminary)',
  services: ['die-casting'],
  fields: (rates) => [
    { key: 'alloy', label: 'Alloy', type: 'select', options: optionsFrom(rates, 'dc.mat.', ['melt_loss']) },
    { key: 'cavities', label: 'Cavities', type: 'number', min: 1, step: 1, default: 1 },
    { key: 'slides', label: 'Side cores / slides', type: 'number', min: 0, step: 1, default: 0 },
    { key: 'trimTool', label: 'Trimming tool', type: 'boolean', default: true },
    { key: 'shotBlast', label: 'Shot blasting', type: 'boolean', default: true },
    { key: 'impregnation', label: 'Impregnation (sealing porosity)', type: 'boolean', default: false },
    { key: 'finish', label: 'Surface finish', type: 'select', default: 'none', options: finishOptions(rates) },
  ],
  estimate(rates, geo, input, qty) {
    const r = new R(rates);
    const { volumeCm3, areaCm2, size } = needSolid(geo);
    const assumptions: string[] = [];
    const warnings: string[] = [];
    const alloy = String(input.alloy);
    const name = r.item(`dc.mat.${alloy}`);
    const zinc = alloy.startsWith('zamak');
    const rho = density(name, zinc ? 6.6 : 2.7, assumptions);
    const cavities = Math.max(1, Math.round(Number(input.cavities ?? 1)));
    const cls = sizeClass(size[0]);
    const die = r.num(`dc.die.${cls}`);
    const tooling: Line[] = [
      line(
        'die',
        `Die, ${cavities} cavit${cavities === 1 ? 'y' : 'ies'}`,
        'tooling',
        die * (1 + ((cavities - 1) * r.num('dc.die.cavity')) / 100),
        `${r.item(`dc.die.${cls}`)}: ${die}${cavities > 1 ? ` + ${cavities - 1} x ${r.num('dc.die.cavity')}%` : ''}`,
      ),
    ];
    const slides = Number(input.slides ?? 0);
    if (slides)
      tooling.push(
        line('slides', 'Side cores / slides', 'tooling', slides * r.num('dc.die.slide'), `${slides} x ${r.num('dc.die.slide')}`),
      );
    if (input.trimTool !== false) tooling.push(line('trim_tool', 'Trimming tool', 'tooling', r.num('dc.die.trim_tool'), 'per tool'));
    tooling.push(line('trial', 'T1 trial and first samples', 'tooling', r.num('dc.die.trial'), 'per trial'));

    const partKg = (volumeCm3 * rho) / 1000;
    const tonnes = ((size[0] * size[1]) / 100) * PROJECTED_FILL * cavities * DIE_CLAMP_T_PER_CM2;
    const machineCode = zinc
      ? 'dc.press.zinc'
      : (
          [
            [160, 'dc.press.160'],
            [400, 'dc.press.400'],
            [800, 'dc.press.800'],
            [Infinity, 'dc.press.over800'],
          ] as const
        ).find(([max]) => tonnes <= max)![1];
    const cycle = zinc ? DIE_CYCLE_S.zinc : DIE_CYCLE_S.aluminium;
    const perPart: Line[] = [
      line(
        'material',
        name,
        'material',
        partKg * (1 + r.num('dc.mat.melt_loss') / 100) * r.num(`dc.mat.${alloy}`),
        `${(partKg * 1000).toFixed(1)} g + ${r.num('dc.mat.melt_loss')}% melt and runner loss x ${r.num(`dc.mat.${alloy}`)}/kg`,
      ),
      line(
        'casting',
        `Casting, ${lowerFirst(r.item(machineCode))}`,
        'machine',
        ((cycle / 3600) * r.num(machineCode)) / cavities,
        `${cycle} s cycle / ${cavities} x ${r.num(machineCode)}/h`,
      ),
      line('trim', 'Trimming and fettling', 'labour', r.num('dc.post.trim'), 'per part'),
    ];
    if (input.shotBlast !== false)
      perPart.push(
        line(
          'blast',
          'Shot blasting',
          'finishing',
          partKg * r.num('dc.post.shot_blast'),
          `${partKg.toFixed(3)} kg x ${r.num('dc.post.shot_blast')}/kg`,
        ),
      );
    if (input.impregnation) perPart.push(line('impregnation', 'Impregnation', 'finishing', r.num('dc.post.impregnation'), 'per part'));
    const fin = finishing(r, String(input.finish ?? 'none'), areaCm2, qty);
    perPart.push(...fin.per);
    const moq = r.opt('dc.order.moq');
    if (moq && qty < moq)
      warnings.push(`${qty} parts is below CADLETE’s usual minimum run of ${moq}. The engineer confirms whether to accept it.`);
    assumptions.push(
      `Cycle ${cycle} s for ${zinc ? 'zinc (hot chamber)' : 'aluminium'}; clamp ${DIE_CLAMP_T_PER_CM2} t/cm² on ${PROJECTED_FILL * 100}% of the footprint → about ${Math.round(tonnes)} t.`,
      'Die price from the rate card for the part’s size class.',
    );
    return {
      perPart,
      oneTime: [line('setup', 'Die loading and setup', 'setup', r.num('dc.press.setup'), 'per production run'), ...fin.once],
      tooling,
      assumptions,
      warnings,
      confidence: 'low',
      minUnitPrice: 0,
      minOrder: r.opt('gen.min_order'),
      leadTime: `Die ${r.num('dc.order.weeks_die')} weeks, then parts in ${r.num('dc.order.days_parts')} working days after sample approval`,
      specs: { Process: 'Die casting', Alloy: name, 'Part weight': `${(partKg * 1000).toFixed(1)} g`, Machine: r.item(machineCode) },
    };
  },
};

export const otherCasting: Estimator = {
  key: 'casting',
  name: 'Investment, sand or gravity casting',
  services: ['die-casting'],
  fields: (rates) => [
    { key: 'method', label: 'Method and material', type: 'select', options: optionsFrom(rates, 'cast.', ['pattern']) },
    { key: 'pattern', label: 'New pattern or wax die', type: 'boolean', default: true },
    {
      key: 'machiningPerPart',
      label: 'Machining after casting (per part)',
      type: 'number',
      unit: '₹',
      min: 0,
      default: 0,
      help: 'From a CNC estimate, if needed.',
    },
  ],
  estimate(rates, geo, input) {
    const r = new R(rates);
    const { volumeCm3 } = needSolid(geo);
    const assumptions: string[] = [];
    const method = String(input.method);
    const label = r.item(`cast.${method}`);
    const rho = density(
      /stainless/i.test(label)
        ? 'Stainless steel 304'
        : /iron/i.test(label)
          ? 'Cast iron'
          : /alumin/i.test(label)
            ? 'Aluminium A380'
            : 'Carbon steel',
      7.85,
      assumptions,
    );
    const kg = (volumeCm3 * rho) / 1000;
    const perPart: Line[] = [
      line('casting', label, 'material', kg * r.num(`cast.${method}`), `${kg.toFixed(3)} kg x ${r.num(`cast.${method}`)}/kg`),
    ];
    const mach = Number(input.machiningPerPart ?? 0);
    if (mach) perPart.push(line('machining', 'Machining after casting', 'machine', mach, 'entered by the engineer'));
    assumptions.push('Priced per kg of finished casting, as the rate card states.');
    return {
      perPart,
      oneTime: [],
      tooling: input.pattern !== false ? [line('pattern', 'Pattern or wax die', 'tooling', r.num('cast.pattern'), 'per pattern')] : [],
      assumptions,
      warnings: [],
      confidence: 'low',
      minUnitPrice: 0,
      minOrder: r.opt('gen.min_order'),
      leadTime: 'Confirmed by the engineer with the foundry plan',
      specs: { Process: label, 'Casting weight': `${kg.toFixed(3)} kg` },
    };
  },
};

// ---------------------------------------------------------------- vacuum casting

const PU_POUR_LOSS = 0.25;

export const vacuumCasting: Estimator = {
  key: 'vacuum-casting',
  name: 'Vacuum casting',
  services: ['vacuum-casting'],
  fields: (rates) => [
    { key: 'material', label: 'Material', type: 'select', options: optionsFrom(rates, 'vc.mat.') },
    { key: 'finish', label: 'Painted finish', type: 'boolean', default: false },
    { key: 'express', label: 'Express delivery', type: 'boolean', default: false },
  ],
  estimate(rates, geo, input, qty) {
    const r = new R(rates);
    const { volumeCm3, areaCm2, size } = needSolid(geo);
    const assumptions: string[] = [];
    const mat = String(input.material);
    const name = r.item(`vc.mat.${mat}`);
    const rho = density(name, 1.1, assumptions);
    const cls = sizeClass(size[0]);
    const life = Math.max(1, r.num('vc.mold.life'));
    const molds = Math.ceil(qty / life);
    const kg = (volumeCm3 * rho) / 1000;
    const perPart: Line[] = [
      line(
        'material',
        name,
        'material',
        kg * (1 + PU_POUR_LOSS) * r.num(`vc.mat.${mat}`),
        `${(kg * 1000).toFixed(1)} g + ${PU_POUR_LOSS * 100}% pour loss x ${r.num(`vc.mat.${mat}`)}/kg`,
      ),
      line('casting', 'Casting', 'labour', r.num(`vc.cast.${cls}`), `${SIZE_LABEL[cls]} part`),
    ];
    if (input.finish)
      perPart.push(
        line(
          'paint',
          'Primer and paint',
          'finishing',
          (areaCm2 / SQCM_PER_SQFT) * r.num('fin.wet_paint'),
          `${(areaCm2 / SQCM_PER_SQFT).toFixed(3)} sq ft x ${r.num('fin.wet_paint')}`,
        ),
      );
    assumptions.push(
      `One silicone mold makes ${life} parts. The SLA master pattern is quoted separately with a 3D printing estimate.`,
      `${PU_POUR_LOSS * 100}% resin lost in pouring.`,
    );
    return {
      perPart,
      oneTime: [
        line('molds', `Silicone molds (${molds})`, 'tooling', molds * r.num(`vc.mold.${cls}`), `${molds} x ${r.num(`vc.mold.${cls}`)}`),
      ],
      tooling: [],
      assumptions,
      warnings: [],
      confidence: 'medium',
      minUnitPrice: r.num('vc.order.min_part'),
      minOrder: r.opt('gen.min_order'),
      leadTime: days(r, 'vc.order.days_normal', 'vc.order.days_express', !!input.express),
      specs: { Process: 'Vacuum casting', Material: name, 'Part weight': `${(kg * 1000).toFixed(1)} g`, Molds: String(molds) },
    };
  },
};

// ---------------------------------------------------------------- PCB assembly

export const pcbAssembly: Estimator = {
  key: 'pcb-assembly',
  name: 'PCB assembly',
  services: ['pcb-assembly'],
  fields: () => [
    {
      key: 'sides',
      label: 'Assembly sides',
      type: 'select',
      default: '1',
      options: [
        { value: '1', label: 'Top only' },
        { value: '2', label: 'Top and bottom' },
      ],
    },
    { key: 'smtPoints', label: 'SMT solder points per board', type: 'number', min: 0, step: 1, default: 0 },
    { key: 'finePoints', label: 'Of which fine pitch / QFN', type: 'number', min: 0, step: 1, default: 0 },
    { key: 'bga', label: 'BGA chips per board', type: 'number', min: 0, step: 1, default: 0 },
    { key: 'thtPoints', label: 'Through-hole solder points per board', type: 'number', min: 0, step: 1, default: 0 },
    { key: 'handPoints', label: 'Hand-soldered points per board', type: 'number', min: 0, step: 1, default: 0 },
    { key: 'uniqueParts', label: 'Different part types (BOM lines)', type: 'number', min: 0, step: 1, default: 0 },
    {
      key: 'partsCost',
      label: 'Parts bought by CADLETE, per board',
      type: 'number',
      unit: '₹',
      min: 0,
      default: 0,
      help: 'From the priced BOM. 0 when the customer supplies parts.',
    },
    { key: 'aoi', label: 'AOI inspection', type: 'boolean', default: true },
    { key: 'firmware', label: 'Firmware loading', type: 'boolean', default: false },
    { key: 'testMinutes', label: 'Functional test minutes per board', type: 'number', min: 0, step: 0.5, default: 0 },
    { key: 'coating', label: 'Conformal coating', type: 'boolean', default: false },
    { key: 'wash', label: 'Board washing', type: 'boolean', default: false },
    { key: 'depanel', label: 'Depanelling', type: 'boolean', default: true },
    { key: 'express', label: 'Express delivery', type: 'boolean', default: false },
  ],
  estimate(rates, _geo, input) {
    const r = new R(rates);
    const n = (k: string) => Number(input[k] ?? 0);
    const perPart: Line[] = [];
    const add = (code: string, label: string, group: CostGroup, count: number, rate: string, unit: string) => {
      if (count) perPart.push(line(code, label, group, count * r.num(rate), `${count} ${unit} x ${r.num(rate)}`));
    };
    add('smt', 'SMT placement', 'machine', n('smtPoints'), 'pcba.solder.smt', 'points');
    add('fine', 'Fine pitch / QFN extra', 'machine', n('finePoints'), 'pcba.solder.fine', 'points');
    add('bga', 'BGA placement', 'machine', n('bga'), 'pcba.solder.bga', 'chips');
    add('tht', 'Through-hole soldering', 'machine', n('thtPoints'), 'pcba.solder.tht', 'points');
    add('hand', 'Hand soldering', 'labour', n('handPoints'), 'pcba.solder.hand', 'points');
    const parts = n('partsCost');
    if (parts)
      perPart.push(
        line(
          'parts',
          'Components',
          'material',
          parts * (1 + r.num('pcba.parts.handling') / 100) * (1 + r.num('pcba.parts.extra') / 100),
          `${parts} + ${r.num('pcba.parts.handling')}% handling + ${r.num('pcba.parts.extra')}% spares`,
        ),
      );
    if (input.aoi !== false) perPart.push(line('aoi', 'AOI inspection', 'inspection', r.num('pcba.test.aoi'), 'per board'));
    if (n('bga')) perPart.push(line('xray', 'X-ray inspection', 'inspection', r.num('pcba.test.xray'), 'per board (BGA)'));
    if (input.firmware) perPart.push(line('flash', 'Firmware loading', 'labour', r.num('pcba.test.flash'), 'per board'));
    add('test', 'Functional test', 'inspection', n('testMinutes'), 'pcba.test.functional', 'min');
    if (input.coating) perPart.push(line('coat', 'Conformal coating', 'finishing', r.num('pcba.ex.coating'), 'per board'));
    if (input.wash) perPart.push(line('wash', 'Board washing', 'labour', r.num('pcba.ex.wash'), 'per board'));
    if (input.depanel !== false) perPart.push(line('depanel', 'Depanelling', 'labour', r.num('pcba.ex.depanel'), 'per board'));
    const sides = input.sides === '2' ? 2 : 1;
    const oneTime: Line[] = [
      line(
        'stencil',
        `Stencil${sides === 2 ? 's' : ''}`,
        'setup',
        sides * r.num('pcba.setup.stencil'),
        `${sides} x ${r.num('pcba.setup.stencil')}`,
      ),
      line('program', 'Programming and line setup', 'setup', r.num('pcba.setup.program'), 'per design'),
      line('first', 'First board check', 'inspection', r.num('pcba.setup.first_article'), 'per design'),
    ];
    if (n('uniqueParts'))
      oneTime.push(
        line(
          'feeders',
          'Feeder setup',
          'setup',
          n('uniqueParts') * r.num('pcba.parts.feeder'),
          `${n('uniqueParts')} part types x ${r.num('pcba.parts.feeder')}`,
        ),
      );
    const warnings =
      n('smtPoints') + n('thtPoints') + n('handPoints') === 0
        ? ['Enter the solder points per board (from the BOM and centroid file).']
        : [];
    return {
      perPart,
      oneTime,
      tooling: [],
      assumptions: ['Bare boards are priced separately (PCB fabrication).'],
      warnings,
      confidence: warnings.length ? 'low' : 'medium',
      minUnitPrice: 0,
      minOrder: r.opt('pcba.order.min', r.opt('gen.min_order')),
      leadTime: `${days(r, 'pcba.order.days_normal', 'pcba.order.days_express', !!input.express)} after all parts arrive`,
      specs: { Process: 'PCB assembly', Sides: sides === 2 ? 'Top and bottom' : 'Top only' },
    };
  },
};

// ---------------------------------------------------------------- box build

const TASKS: [string, string][] = [
  ['screw', 'Screws'],
  ['snap', 'Snap-fit clips / covers'],
  ['connector', 'Connectors'],
  ['cable', 'Cables routed and tied'],
  ['crimp', 'Wire ends crimped'],
  ['solder_wire', 'Wires soldered'],
  ['heatshrink', 'Heat-shrink sleeves'],
  ['label', 'Labels'],
  ['gasket', 'Gaskets or seals'],
  ['glue', 'Glue / thread lock points'],
];

export const boxBuild: Estimator = {
  key: 'box-build',
  name: 'Box build assembly',
  services: ['box-build'],
  fields: () => [
    ...TASKS.map(([k, label]) => ({ key: k, label: `${label} per unit`, type: 'number' as const, min: 0, step: 1, default: 0 })),
    { key: 'firmware', label: 'Firmware loading', type: 'boolean', default: true },
    { key: 'test', label: 'Functional test', type: 'boolean', default: true },
    { key: 'extraTestMinutes', label: 'Extra test minutes per unit', type: 'number', min: 0, step: 0.5, default: 0 },
    { key: 'pack', label: 'Pack in its box', type: 'boolean', default: true },
    { key: 'esd', label: 'ESD-safe line', type: 'boolean', default: true },
    { key: 'instructions', label: 'Write work instructions', type: 'boolean', default: true },
    {
      key: 'jig',
      label: 'Jig or fixture',
      type: 'select',
      default: 'none',
      options: [
        { value: 'none', label: 'None' },
        { value: 'simple', label: 'Simple jig' },
        { value: 'complex', label: 'Complex test fixture' },
      ],
    },
  ],
  estimate(rates, _geo, input, qty) {
    const r = new R(rates);
    let minutes = 0;
    const parts: string[] = [];
    for (const [k, label] of TASKS) {
      const c = Number(input[k] ?? 0);
      if (!c) continue;
      const t = r.num(`bb.time.${k}`);
      minutes += c * t;
      parts.push(`${c} ${label.toLowerCase()} x ${t}`);
    }
    if (input.firmware !== false) {
      minutes += r.num('bb.time.firmware');
      parts.push(`firmware ${r.num('bb.time.firmware')}`);
    }
    minutes += r.num('bb.time.qc');
    parts.push(`final check ${r.num('bb.time.qc')}`);
    if (input.pack !== false) {
      minutes += r.num('bb.time.pack');
      parts.push(`packing ${r.num('bb.time.pack')}`);
    }
    const esd = input.esd !== false ? 1 + r.num('bb.rate.esd') / 100 : 1;
    const perPart: Line[] = [
      line(
        'assembly',
        'Assembly labour',
        'labour',
        minutes * r.num('bb.rate.assembly') * esd,
        `${minutes.toFixed(2)} min (${parts.join(', ')}) x ${r.num('bb.rate.assembly')}/min${esd > 1 ? ` + ${r.num('bb.rate.esd')}% ESD` : ''}`,
      ),
    ];
    const testMin = (input.test !== false ? r.num('bb.time.test') : 0) + Number(input.extraTestMinutes ?? 0);
    if (testMin)
      perPart.push(
        line('test', 'Functional test', 'inspection', testMin * r.num('bb.rate.tester'), `${testMin} min x ${r.num('bb.rate.tester')}/min`),
      );
    const oneTime: Line[] = [line('line', 'Line setup', 'setup', r.num('bb.once.line_setup'), 'per batch')];
    if (input.instructions !== false)
      oneTime.push(line('wi', 'Work instructions', 'engineering', r.num('bb.once.instructions'), 'per product'));
    if (input.jig === 'simple') oneTime.push(line('jig', 'Assembly or test jig', 'tooling', r.num('bb.once.jig_simple'), 'per jig'));
    if (input.jig === 'complex') oneTime.push(line('fixture', 'Test fixture', 'tooling', r.num('bb.once.jig_complex'), 'per fixture'));
    const warnings: string[] = [];
    const min = r.opt('bb.order.min_batch');
    if (min && qty < min)
      warnings.push(`${qty} units is below CADLETE’s usual minimum batch of ${min}. The engineer confirms whether to accept it.`);
    return {
      perPart,
      oneTime,
      tooling: [],
      assumptions: [
        'Standard minutes per task from the rate card. The PCB assembly, enclosure and cables are priced in their own estimates.',
      ],
      warnings,
      confidence: 'medium',
      minUnitPrice: 0,
      minOrder: r.opt('gen.min_order'),
      leadTime: `${r.num('bb.order.days')} working days after all parts arrive`,
      specs: { Process: 'Box build assembly', 'Labour per unit': `${minutes.toFixed(1)} min` },
    };
  },
};

// ---------------------------------------------------------------- packaging

export const packaging: Estimator = {
  key: 'packaging',
  name: 'Product packaging',
  services: ['packaging'],
  fields: (rates) => [
    {
      key: 'style',
      label: 'Box style',
      type: 'select',
      default: 'tuck',
      options: [
        { value: 'tuck', label: 'Folding carton (tuck end)' },
        { value: 'mailer', label: 'Mailer box' },
        { value: 'rigid', label: 'Rigid two-piece box' },
        { value: 'sleeve', label: 'Sleeve' },
      ],
    },
    { key: 'board', label: 'Board', type: 'select', options: optionsFrom(rates, 'pk.mat.') },
    { key: 'l', label: 'Inner length', type: 'number', unit: 'mm', min: 10 },
    { key: 'w', label: 'Inner width', type: 'number', unit: 'mm', min: 10 },
    { key: 'h', label: 'Inner height', type: 'number', unit: 'mm', min: 5 },
    {
      key: 'print',
      label: 'Printing',
      type: 'select',
      default: 'offset',
      options: [
        { value: 'none', label: 'Unprinted' },
        { value: 'offset', label: 'Offset' },
        { value: 'digital', label: 'Digital (short runs)' },
      ],
    },
    { key: 'colours', label: 'Offset colours', type: 'number', min: 0, step: 1, default: 4 },
    { key: 'inside', label: 'Print inside too', type: 'boolean', default: false },
    { key: 'lamination', label: 'Lamination', type: 'boolean', default: false },
    { key: 'foil', label: 'Foil stamping', type: 'boolean', default: false },
    { key: 'emboss', label: 'Embossing', type: 'boolean', default: false },
    { key: 'spotUv', label: 'Spot UV', type: 'boolean', default: false },
    { key: 'window', label: 'Window patch', type: 'boolean', default: false },
    {
      key: 'insert',
      label: 'Insert',
      type: 'select',
      default: 'none',
      options: [
        { value: 'none', label: 'None' },
        { value: 'card', label: 'Cardboard' },
        { value: 'foam', label: 'Foam' },
        { value: 'pulp', label: 'Molded pulp' },
      ],
    },
  ],
  estimate(rates, _geo, input, qty) {
    const r = new R(rates);
    const assumptions: string[] = [];
    const warnings: string[] = [];
    const l = Number(input.l);
    const w = Number(input.w);
    const h = Number(input.h);
    if (!l || !w || !h) throw new EstimateError('Enter the inner size of the box.');
    const style = String(input.style ?? 'tuck');
    // Flat blank sizes (mm) by style, including glue flaps and tucks.
    const blank =
      style === 'mailer'
        ? (l + 4 * h + 30) * (w + 3 * h + 30)
        : style === 'rigid'
          ? (l + 2 * h + 40) * (w + 2 * h + 40) * 2
          : style === 'sleeve'
            ? (2 * w + 2 * h + 15) * l
            : (2 * l + 2 * w + 15) * (h + 2 * w + 30);
    const m2 = (blank / 1e6) * 1.1;
    assumptions.push(`Flat blank worked out from the inner size for a ${style} style, plus 10% for sheet layout.`);
    const board = String(input.board);
    const perPart: Line[] = [
      line(
        'board',
        r.item(`pk.mat.${board}`),
        'material',
        m2 * r.num(`pk.mat.${board}`),
        `${m2.toFixed(4)} m² x ${r.num(`pk.mat.${board}`)}/m²`,
      ),
    ];
    const oneTime: Line[] = [
      line('die', 'Cutting die', 'tooling', r.num(Math.max(l, w) > 250 ? 'pk.once.die_large' : 'pk.once.die_small'), 'per design'),
    ];
    const inside = input.inside ? 1 + r.num('pk.print.inside') / 100 : 1;
    if (input.print === 'offset') {
      const c = Math.max(1, Number(input.colours ?? 4));
      perPart.push(
        line(
          'print',
          `Offset printing, ${c} colour${c === 1 ? '' : 's'}`,
          'finishing',
          c * r.num('pk.print.offset') * inside,
          `${c} x ${r.num('pk.print.offset')}${inside > 1 ? ` + ${r.num('pk.print.inside')}% inside` : ''}`,
        ),
      );
      oneTime.push(line('plates', 'Printing plates', 'setup', c * r.num('pk.once.plate'), `${c} x ${r.num('pk.once.plate')}`));
    } else if (input.print === 'digital') {
      perPart.push(
        line(
          'print',
          'Digital printing',
          'finishing',
          r.num('pk.print.digital') * inside,
          `per box${inside > 1 ? ` + ${r.num('pk.print.inside')}% inside` : ''}`,
        ),
      );
    }
    if (input.lamination)
      perPart.push(
        line('lam', 'Lamination', 'finishing', m2 * r.num('pk.fin.lamination'), `${m2.toFixed(4)} m² x ${r.num('pk.fin.lamination')}`),
      );
    if (input.foil) {
      perPart.push(line('foil', 'Foil stamping', 'finishing', r.num('pk.fin.foil'), 'per box'));
      oneTime.push(line('foil_block', 'Foil block', 'setup', r.num('pk.once.foil_block'), 'per block'));
    }
    if (input.emboss) {
      perPart.push(line('emboss', 'Embossing', 'finishing', r.num('pk.fin.emboss'), 'per box'));
      oneTime.push(line('emboss_block', 'Emboss block', 'setup', r.num('pk.once.foil_block'), 'per block'));
    }
    if (input.spotUv) perPart.push(line('uv', 'Spot UV', 'finishing', r.num('pk.fin.spot_uv'), 'per box'));
    if (input.window) perPart.push(line('window', 'Window patch', 'finishing', r.num('pk.fin.window'), 'per box'));
    if (style === 'rigid') perPart.push(line('make', 'Rigid box making', 'labour', r.num('pk.make.rigid'), 'per box'));
    else {
      perPart.push(line('diecut', 'Die cutting and creasing', 'machine', r.num('pk.make.diecut'), 'per box'));
      perPart.push(line('glue', 'Gluing', 'labour', r.num('pk.make.glue'), 'per box'));
    }
    if (input.insert && input.insert !== 'none') {
      perPart.push(line('insert', 'Insert', 'packaging', r.num(`pk.insert.${input.insert}`), 'per piece'));
      if (input.insert === 'pulp')
        oneTime.push(line('pulp_tool', 'Molded pulp tool', 'tooling', r.num('pk.insert.pulp_tool'), 'per design'));
    }
    const moq = r.opt('pk.order.moq');
    if (moq && qty < moq)
      warnings.push(`${qty} boxes is below CADLETE’s usual minimum of ${moq}. The engineer confirms whether to accept it.`);
    return {
      perPart,
      oneTime,
      tooling: [],
      assumptions,
      warnings,
      confidence: 'medium',
      minUnitPrice: 0,
      minOrder: r.opt('gen.min_order'),
      leadTime: `${r.num('pk.order.days')} working days`,
      specs: { Process: 'Packaging', Style: style, 'Inner size': `${l} x ${w} x ${h} mm`, Board: r.item(`pk.mat.${board}`) },
    };
  },
};

export const ESTIMATORS: Estimator[] = [
  cnc,
  sheetMetal,
  injectionMolding,
  dieCasting,
  otherCasting,
  vacuumCasting,
  pcbAssembly,
  boxBuild,
  packaging,
];
export const estimatorFor = (key: string) => ESTIMATORS.find((e) => e.key === key);

// ---------------------------------------------------------------- totals

export type Priced = Estimate & {
  quantity: number;
  unitCost: number;
  marginPct: number;
  discountPct: number;
  expressPct: number;
  unitPrice: number;
  /** Set when the unit price was raised to the card's minimum per part or per order. */
  raisedTo: 'part' | 'order' | null;
  /** The quantity discount was held back so the price does not fall below cost. */
  discountCapped: boolean;
  partsTotal: number;
  toolingCost: number;
  toolingPrice: number;
  total: number;
  breaks: { quantity: number; unitPrice: number }[];
};

/** Applies the card's margin, quantity discount and express charge. Tooling carries the margin and no discount. */
export function priceEstimate(rates: Rates, est: Estimate, quantity: number, express: boolean): Priced {
  const r = new R(rates);
  const margin = r.num('gen.margin');
  const tiers = ([10, 50, 100, 500, 1000] as const).map((q) => ({ q, pct: r.opt(`gen.disc.${q}`) }));
  const discountFor = (q: number) => tiers.filter((t) => q >= t.q).reduce((a, t) => Math.max(a, t.pct), 0);
  const expressPct = express ? r.num('gen.rush') : 0;
  const perPart = est.perPart.reduce((a, l) => a + l.amount, 0);
  const once = est.oneTime.reduce((a, l) => a + l.amount, 0);
  const unit = (q: number) => {
    const cost = perPart + once / Math.max(1, q);
    let price = round(cost * (1 + margin / 100) * (1 - discountFor(q) / 100) * (1 + expressPct / 100));
    // A discount larger than the margin allows would sell below cost: it stops at cost.
    const atCost = Math.ceil(cost * (1 + expressPct / 100) * 100) / 100;
    const capped = discountFor(q) > 0 && price < atCost;
    if (capped) price = atCost;
    // The order minimum is spread over the parts, so the quote lines add up to it.
    const floor = Math.max(est.minUnitPrice, est.minOrder ? Math.ceil((est.minOrder / Math.max(1, q)) * 100) / 100 : 0);
    return {
      cost,
      capped,
      price: Math.max(price, floor),
      raised: floor > price ? (floor === est.minUnitPrice ? 'part' : 'order') : null,
    };
  };
  const u = unit(quantity);
  const toolingCost = est.tooling.reduce((a, l) => a + l.amount, 0);
  const toolingPrice = round(toolingCost * (1 + margin / 100));
  const partsTotal = round(u.price * quantity);
  return {
    ...est,
    quantity,
    unitCost: round(u.cost, 4),
    marginPct: margin,
    discountPct: discountFor(quantity),
    expressPct,
    unitPrice: u.price,
    raisedTo: u.raised as Priced['raisedTo'],
    discountCapped: u.capped,
    partsTotal,
    toolingCost: round(toolingCost),
    toolingPrice,
    total: round(partsTotal + toolingPrice),
    breaks: [...new Set([quantity, ...tiers.map((t) => t.q)])]
      .sort((a, b) => a - b)
      .slice(0, 8)
      .map((q) => ({ quantity: q, unitPrice: unit(q).price })),
  };
}
