import { z } from 'zod';
import type { DbOrTx } from '../db';
import { conflict } from '../http/errors';
import { loadSetting } from '../quotes/manage';
import { loadRates, type Rates } from '../rates/service';

/**
 * Delivered price. The customer answers a few delivery and import questions
 * (terms, country, who imports, the country's import IDs); the engineer then
 * prices packing, export, freight, insurance, the broker and the duty from
 * CADLETE's rate card and the duty table an administrator keeps, each duty
 * rate with the date it was checked. Freight is charged at the card's rates;
 * duty and import tax are passed through and always shown as estimates.
 */

export const TERMS = ['EXW', 'FOB', 'DAP', 'DDP'] as const;
export type Terms = (typeof TERMS)[number];
const yesNo = z.enum(['YES', 'NO', 'NOT_SURE']);
const isoDate = /^\d{4}-\d{2}-\d{2}$/;

/** The customer's answers. Everything but terms and country is optional. */
export const deliveryAnswers = z.object({
  terms: z.enum([...TERMS, 'NOT_SURE']),
  country: z
    .string()
    .trim()
    .length(2)
    .regex(/^[A-Za-z]{2}$/)
    .toUpperCase(),
  city: z.string().trim().max(80).optional(),
  postalCode: z.string().trim().max(20).optional(),
  addressType: z.enum(['BUSINESS', 'RESIDENTIAL']).optional(),
  /** Who is the importer of record. */
  importer: z.enum(['CUSTOMER', 'CADLETE', 'NOT_SURE']).optional(),
  /** United States: a continuous customs bond. */
  customsBond: yesNo.optional(),
  /** The destination's import ID: EIN or CBP number, EORI, BN, ABN or UEN. */
  importId: z.string().trim().max(40).optional(),
  /** Registered for VAT or GST in the destination country. */
  taxRegistered: yesNo.optional(),
  hsCode: z
    .string()
    .trim()
    .regex(/^[0-9.\s]{0,16}$/, 'Use digits only, for example 3926.90')
    .optional(),
  speed: z.enum(['FASTEST', 'BALANCED', 'CHEAPEST', 'NOT_SURE']).default('NOT_SURE'),
  neededBy: z.string().regex(isoDate).optional(),
  notes: z.string().trim().max(1000).optional(),
});
export type DeliveryAnswers = z.infer<typeof deliveryAnswers>;

// ---------------------------------------------------------------- duty table

export const dutyRow = z.object({
  country: z
    .string()
    .trim()
    .length(2)
    .regex(/^[A-Za-z]{2}$/)
    .toUpperCase(),
  /** Leading digits of the HS code this row covers; empty covers every product. */
  hsPrefix: z
    .string()
    .trim()
    .regex(/^\d{0,10}$/)
    .default(''),
  label: z.string().trim().max(80).default(''),
  dutyPct: z.number().min(0).max(500),
  /** Value the duty is charged on: goods at the Indian port (FOB) or with freight and insurance (CIF). */
  dutyBasis: z.enum(['FOB', 'CIF']),
  taxPct: z.number().min(0).max(100).default(0),
  taxLabel: z.string().trim().max(20).default(''),
  /** Value the import tax is charged on, always with the duty added. */
  taxBasis: z.enum(['FOB_DUTY', 'CIF_DUTY']).default('CIF_DUTY'),
  /** When the rate was checked. Duty changes; every estimate shows this date. */
  asOf: z.string().regex(isoDate),
  source: z.string().trim().max(300).default(''),
});
export type DutyRow = z.infer<typeof dutyRow>;
export const dutiesSettingsSchema = z.object({ rows: z.array(dutyRow).max(500).default([]) });
export const DEFAULT_DUTIES: z.infer<typeof dutiesSettingsSchema> = { rows: [] };

/** The row for a country and HS code: the longest matching HS prefix wins. */
export function findDuty(rows: DutyRow[], country: string, hsCode?: string | null): DutyRow | null {
  const hs = (hsCode ?? '').replace(/\D/g, '');
  const matches = rows.filter((r) => r.country === country && hs.startsWith(r.hsPrefix));
  return matches.sort((a, b) => b.hsPrefix.length - a.hsPrefix.length)[0] ?? null;
}

// ---------------------------------------------------------------- destinations

const EU = 'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE'.split(' ');

/** The rate card's destination for a country, or null when the card has none. */
export function destinationFor(country: string): { key: string; label: string } | null {
  if (country === 'US') return { key: 'usa', label: 'USA' };
  if (country === 'CA') return { key: 'canada', label: 'Canada' };
  if (country === 'GB') return { key: 'uk', label: 'UK' };
  if (country === 'AU') return { key: 'australia', label: 'Australia' };
  if (country === 'SG') return { key: 'singapore', label: 'Singapore' };
  if (EU.includes(country)) return { key: 'eu', label: 'EU' };
  return null;
}

export const MODES = ['COURIER', 'AIR', 'LCL', 'FCL20', 'FCL40'] as const;
export type Mode = (typeof MODES)[number];
const MODE_LABEL: Record<Mode, string> = {
  COURIER: 'Courier',
  AIR: 'Air cargo',
  LCL: 'Shared container (LCL)',
  FCL20: 'Full 20 ft container',
  FCL40: 'Full 40 ft container',
};

/** The card's freight row for a mode and destination, if there is one. */
function freightCode(mode: Mode, dest: string, usCoast: 'EAST' | 'WEST'): string | null {
  if (mode === 'COURIER') return `ship.courier.${dest}`;
  if (mode === 'AIR') return `ship.air.${dest}`;
  if (mode === 'LCL') return dest === 'usa' ? `ship.lcl.usa_${usCoast.toLowerCase()}` : `ship.lcl.${dest}`;
  if (mode === 'FCL20') return dest === 'usa' ? 'ship.fcl.20' : null;
  if (mode === 'FCL40') return dest === 'usa' ? 'ship.fcl.40' : dest === 'eu' ? 'ship.fcl.eu_40' : null;
  return null;
}
const BROKER: Record<string, string> = { usa: 'ship.dest.broker_us', eu: 'ship.dest.broker_eu', uk: 'ship.dest.broker_uk' };

const has = (rates: Rates, code: string | null): code is string => !!code && !!rates[code]?.offered && rates[code]?.value !== null;
const val = (rates: Rates, code: string) => rates[code]!.value!;

/** Modes the card has a freight rate for, to this country. */
export function modesFor(rates: Rates, country: string): Mode[] {
  const dest = destinationFor(country);
  if (!dest) return [];
  return MODES.filter((m) => has(rates, freightCode(m, dest.key, 'EAST')));
}

// ---------------------------------------------------------------- packed size

/** Volumetric weight per cubic metre: courier 5,000 cm³/kg, air cargo 6,000 cm³/kg (industry divisors). */
const COURIER_KG_PER_CBM = 200;
const AIR_KG_PER_CBM = 1_000_000 / 6000;
/** Packed volume is taken as the parts' bounding boxes times this, for cartons and padding. */
const PACKING_FACTOR = 1.6;
/** Gross weight adds this share for cartons and padding. */
const PACKAGING_WEIGHT = 0.15;
/** One export carton holds about this much (a 60 x 40 x 25 cm box). */
const CARTON_CBM = 0.06;
/** One pallet carries about this much. */
const PALLET_CBM = 1.2;
/** Sea freight in a shared container is charged for at least one cubic metre. */
const LCL_MIN_CBM = 1;

type ItemForSize = { quantity: number; fileId: string | null };

/** Rough packed weight and volume of a request, from the parts' files. The engineer can change both. */
export async function packedSize(db: DbOrTx, items: ItemForSize[], grams: number | null) {
  const ids = items.map((i) => i.fileId).filter((f): f is string => !!f);
  const analyses = ids.length
    ? await db.fileAnalysis.findMany({ where: { fileId: { in: ids } }, select: { fileId: true, metrics: true } })
    : [];
  const byFile = new Map(analyses.map((a) => [a.fileId, a.metrics as Record<string, any>]));
  let cbm = 0;
  let measured = 0;
  for (const i of items) {
    const size: number[] | undefined = i.fileId ? byFile.get(i.fileId)?.bboxMm?.size : undefined;
    if (!Array.isArray(size) || size.length < 2) continue;
    const [a = 0, b = 0, c = 0] = size.map(Number);
    // Flat patterns (DXF) have no height: allow 5 mm per part.
    cbm += ((a * b * (c || 5)) / 1e9) * i.quantity;
    measured++;
  }
  const packedCbm = cbm * PACKING_FACTOR;
  const grossKg = grams ? (grams / 1000) * (1 + PACKAGING_WEIGHT) : null;
  return {
    grossKg: grossKg !== null ? Math.round(grossKg * 100) / 100 : null,
    cbm: measured ? Math.round(packedCbm * 1000) / 1000 : null,
    cartons: measured ? Math.max(1, Math.ceil(packedCbm / CARTON_CBM)) : 1,
    pallets: measured ? Math.max(1, Math.ceil(packedCbm / PALLET_CBM)) : 1,
    measuredParts: measured,
    parts: items.length,
  };
}

// ---------------------------------------------------------------- calculation

export const deliveredBody = z.object({
  terms: z.enum(TERMS),
  country: z
    .string()
    .trim()
    .length(2)
    .regex(/^[A-Za-z]{2}$/)
    .toUpperCase(),
  mode: z.enum(MODES),
  usCoast: z.enum(['EAST', 'WEST']).default('EAST'),
  grossKg: z.number().min(0).max(1_000_000),
  cbm: z.number().min(0).max(10_000),
  cartons: z.number().int().min(0).max(100_000).default(1),
  pallets: z.number().int().min(0).max(10_000).default(0),
  containers: z.number().int().min(1).max(100).default(1),
  /** Value of the goods in rupees (parts and anything shipped with them). */
  goodsValue: z.number().min(0).max(10_000_000_000),
  doorDelivery: z.boolean().default(true),
  hsCode: z
    .string()
    .trim()
    .regex(/^[0-9.\s]{0,16}$/)
    .optional(),
  /** The engineer's own figures, when the card or the duty table has none. */
  freightOverride: z.number().min(0).max(100_000_000).optional(),
  dutyPctOverride: z.number().min(0).max(500).optional(),
  taxPctOverride: z.number().min(0).max(100).optional(),
});
export type DeliveredBody = z.infer<typeof deliveredBody>;

export type DeliveredLine = {
  code: string;
  label: string;
  group: 'packing' | 'export' | 'freight' | 'insurance' | 'import' | 'duty';
  amount: number;
  basis: string;
};

const money = (n: number) => Math.round(n * 100) / 100;
const inr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export function deliveredPrice(rates: Rates, duties: DutyRow[], b: DeliveredBody) {
  const lines: DeliveredLine[] = [];
  const assumptions: string[] = [];
  const warnings: string[] = [];
  const add = (code: string, label: string, group: DeliveredLine['group'], amount: number, basis: string) =>
    lines.push({ code, label, group, amount: money(amount), basis });
  const card = (code: string, label: string, group: DeliveredLine['group'], times = 1, unit = '') => {
    if (!has(rates, code)) {
      warnings.push(`The rate card has no value for ${rates[code]?.item ?? code}; add it yourself if it applies.`);
      return;
    }
    add(code, label, group, times * val(rates, code), times === 1 ? rates[code]!.unit : `${times}${unit} x ${val(rates, code)}`);
  };
  const dest = destinationFor(b.country);
  const courier = b.mode === 'COURIER';
  const pastPort = b.terms === 'DAP' || b.terms === 'DDP';

  // Packing, every term.
  card('ship.pack.carton', 'Export cartons', 'packing', b.cartons, ' cartons');
  if (!courier && b.pallets) card('ship.pack.pallet', 'Pallets or crates (ISPM-15)', 'packing', b.pallets, ' pallets');
  card('ship.pack.labour', 'Packing', 'packing');

  // Export from India: to the port or airport, export customs and documents (a courier does this itself).
  if (b.terms !== 'EXW' && !courier) {
    card('ship.in.transport', 'Factory to port or airport', 'export');
    card('ship.in.customs', 'Export customs clearance', 'export');
    card('ship.in.docs', 'Export documents', 'export');
  }

  // Main freight and insurance, for terms that deliver in the destination country.
  let freight = 0;
  let insurance = 0;
  if (pastPort) {
    const code = dest ? freightCode(b.mode, dest.key, b.usCoast) : null;
    if (b.freightOverride !== undefined) {
      freight = b.freightOverride;
      add('freight', `${MODE_LABEL[b.mode]} freight`, 'freight', freight, 'entered by the engineer');
    } else if (!dest || !has(rates, code)) {
      warnings.push(
        `The rate card has no ${MODE_LABEL[b.mode].toLowerCase()} rate to ${dest?.label ?? b.country}. Get a forwarder quote and enter the freight yourself.`,
      );
    } else if (courier) {
      const chargeable = Math.max(b.grossKg, b.cbm * COURIER_KG_PER_CBM);
      freight = Math.max(chargeable * val(rates, code), has(rates, 'ship.courier.min') ? val(rates, 'ship.courier.min') : 0);
      add(
        code,
        `Courier to ${dest.label}, door to door`,
        'freight',
        freight,
        `${chargeable.toFixed(1)} kg chargeable x ${val(rates, code)}/kg`,
      );
      assumptions.push(
        'Courier charged on the greater of actual weight and volume weight (5,000 cm³ per kg); the courier clears export and import.',
      );
    } else if (b.mode === 'AIR') {
      const chargeable = Math.max(b.grossKg, b.cbm * AIR_KG_PER_CBM);
      freight = chargeable * val(rates, code);
      add(code, `Air cargo to ${dest.label}`, 'freight', freight, `${chargeable.toFixed(1)} kg chargeable x ${val(rates, code)}/kg`);
      assumptions.push('Air cargo charged on the greater of actual weight and volume weight (6,000 cm³ per kg).');
    } else if (b.mode === 'LCL') {
      const cbm = Math.max(b.cbm, LCL_MIN_CBM);
      freight = cbm * val(rates, code);
      add(code, `Sea freight (LCL) to ${dest.label}`, 'freight', freight, `${cbm.toFixed(2)} m³ x ${val(rates, code)}/m³`);
      assumptions.push(`Shared-container freight charged for at least ${LCL_MIN_CBM} m³.`);
    } else {
      freight = b.containers * val(rates, code);
      add(code, `${MODE_LABEL[b.mode]} to ${dest.label}`, 'freight', freight, `${b.containers} x ${val(rates, code)}`);
    }
    if (has(rates, 'ship.dest.insurance')) {
      insurance = (b.goodsValue * val(rates, 'ship.dest.insurance')) / 100;
      add(
        'ship.dest.insurance',
        'Cargo insurance',
        'insurance',
        insurance,
        `${val(rates, 'ship.dest.insurance')}% of ${inr(b.goodsValue)}`,
      );
    }
    if (!courier && b.doorDelivery) card('ship.dest.delivery', 'Port or airport to your door', 'import');
  }

  // Duty paid: the customs broker, the duty and the import tax.
  let duty = 0;
  let tax = 0;
  let dutyRule: (DutyRow & { manual?: boolean }) | null = null;
  if (b.terms === 'DDP') {
    if (!courier) {
      const broker = dest ? BROKER[dest.key] : undefined;
      if (broker) card(broker, `Customs broker in ${dest!.label}`, 'import');
      else warnings.push(`The rate card has no customs broker fee for ${dest?.label ?? b.country}; add it yourself.`);
    }
    const row = findDuty(duties, b.country, b.hsCode);
    if (b.dutyPctOverride !== undefined) {
      dutyRule = {
        ...(row ?? {
          country: b.country,
          hsPrefix: '',
          label: '',
          dutyBasis: b.country === 'US' || b.country === 'CA' || b.country === 'AU' ? 'FOB' : 'CIF',
          taxPct: 0,
          taxLabel: '',
          taxBasis: 'CIF_DUTY',
          asOf: new Date().toISOString().slice(0, 10),
          source: 'Entered by the engineer',
        }),
        dutyPct: b.dutyPctOverride,
        ...(b.taxPctOverride !== undefined ? { taxPct: b.taxPctOverride } : {}),
        manual: true,
      } as DutyRow & { manual: boolean };
    } else if (row) {
      dutyRule = { ...row, ...(b.taxPctOverride !== undefined ? { taxPct: b.taxPctOverride } : {}) };
    }
    if (!dutyRule) {
      warnings.push(
        `The duty table has no rate for ${b.country}${b.hsCode ? ` and HS ${b.hsCode}` : ''}. Check the rate and enter it, or add it in the admin console.`,
      );
    } else {
      const local = lines.filter((l) => l.group === 'packing' || l.group === 'export').reduce((s, l) => s + l.amount, 0);
      const fob = b.goodsValue + local;
      const cif = fob + freight + insurance;
      const dutyValue = dutyRule.dutyBasis === 'FOB' ? fob : cif;
      duty = (dutyValue * dutyRule.dutyPct) / 100;
      add('duty', 'Import duty (estimated)', 'duty', duty, `${dutyRule.dutyPct}% of ${dutyRule.dutyBasis} value ${inr(dutyValue)}`);
      if (dutyRule.taxPct > 0) {
        const taxValue = (dutyRule.taxBasis === 'FOB_DUTY' ? fob : cif) + duty;
        tax = (taxValue * dutyRule.taxPct) / 100;
        add('import_tax', `${dutyRule.taxLabel || 'Import tax'} (estimated)`, 'duty', tax, `${dutyRule.taxPct}% of ${inr(taxValue)}`);
      }
      assumptions.push(
        `Duty ${dutyRule.dutyPct}%${dutyRule.taxPct ? ` and ${dutyRule.taxLabel || 'import tax'} ${dutyRule.taxPct}%` : ''} as of ${dutyRule.asOf}${dutyRule.source ? ` (${dutyRule.source})` : ''}. Customs decides the final amount.`,
      );
      if ((dutyRule as { manual?: boolean }).manual && !row)
        warnings.push(
          `Duty charged on the ${dutyRule.dutyBasis} value, the usual basis for ${b.country}. Confirm it with the customs broker, and add the rate to the duty table so it is dated and reused.`,
        );
    }
  }
  if (b.terms === 'EXW') assumptions.push('Ex works: the buyer collects packed goods from CADLETE and arranges everything after that.');
  if (b.terms === 'FOB')
    assumptions.push('Free on board: CADLETE delivers to the Indian port or airport, cleared for export; freight onward is the buyer’s.');
  if (b.terms === 'DAP')
    assumptions.push('Delivered at place: CADLETE pays freight to the destination; the buyer clears customs and pays import duty and tax.');
  assumptions.push('Shipping rates are charged as on the rate card; duty and import tax are passed through at cost.');

  const shipping = lines.filter((l) => l.group !== 'duty').reduce((s, l) => s + l.amount, 0);
  return {
    terms: b.terms,
    mode: b.mode,
    modeLabel: MODE_LABEL[b.mode],
    destination: dest?.label ?? b.country,
    lines,
    shipping: money(shipping),
    duties: money(duty + tax),
    total: money(shipping + duty + tax),
    dutyRule: dutyRule
      ? {
          asOf: dutyRule.asOf,
          source: dutyRule.source,
          dutyPct: dutyRule.dutyPct,
          taxPct: dutyRule.taxPct,
          manual: !!(dutyRule as { manual?: boolean }).manual,
        }
      : null,
    assumptions,
    warnings,
  };
}

/** Rates, duty table and the exchange rates the quote builder converts with. */
export async function deliveryContext(db: DbOrTx) {
  const card = await loadRates(db);
  if (!card) throw conflict('No rate card is published yet. An administrator uploads and publishes it in the admin console.');
  const duties = await loadSetting(db, 'duties', DEFAULT_DUTIES);
  return { card, duties: duties.rows };
}
