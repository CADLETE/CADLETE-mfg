import type { Db } from '../db';
import type { ItemInput, ItemPricing, PricingModule, CostLine } from './types';
import { D, dec, fmt, money, sum, ZERO, type Dec } from './money';
import { threeDPrinting } from './services/three-d-printing';
import { laserCutting } from './services/laser-cutting';
import { pcbFabrication } from './services/pcb-fabrication';

export const PRICING_MODULES: Record<string, PricingModule> = {
  [threeDPrinting.slug]: threeDPrinting,
  [laserCutting.slug]: laserCutting,
  [pcbFabrication.slug]: pcbFabrication,
};

export type ActiveRules = {
  versionId: string;
  version: number;
  currency: string;
  isDemo: boolean;
  publishedAt: Date | null;
  params: any;
};

/** Latest published version already in effect. Demo versions are refused
 * unless explicitly allowed (never in production, enforced in config). */
export async function loadActiveRules(db: Db, serviceId: string, allowDemo: boolean): Promise<ActiveRules | null> {
  const v = await db.pricingRuleVersion.findFirst({
    where: { serviceId, status: 'PUBLISHED', effectiveFrom: { lte: new Date() }, ...(allowDemo ? {} : { isDemo: false }) },
    orderBy: [{ effectiveFrom: 'desc' }, { version: 'desc' }],
  });
  if (!v) return null;
  return { versionId: v.id, version: v.version, currency: v.currency, isDemo: v.isDemo, publishedAt: v.publishedAt, params: v.params };
}

export type TaxRule = { country: string; label: string; ratePct: number };
export type CommercialSettings = { taxRules: TaxRule[]; untaxedNote: string };

export const DEFAULT_SETTINGS: CommercialSettings = {
  taxRules: [],
  untaxedNote: 'Taxes and shipping are confirmed on your final quotation.',
};

export async function loadCommercialSettings(db: Db): Promise<CommercialSettings> {
  const row = await db.setting.findUnique({ where: { key: 'commercial' } });
  return { ...DEFAULT_SETTINGS, ...((row?.value as Partial<CommercialSettings>) ?? {}) };
}

export type OutcomeMode = 'INSTANT' | 'PRELIMINARY_ESTIMATE' | 'REVIEW_REQUIRED' | 'INCOMPLETE';
export type ConfidenceLevel = 'HIGH' | 'MEDIUM' | 'LOW';

export interface PricedItemView {
  itemId: string;
  name: string;
  quantity: number;
  status: ItemPricing['status'] | 'incomplete';
  reasons: string[];
  fieldErrors?: { path: string; message: string }[];
  unitPrice: string | null;
  total: string | null;
  leadTimeDays: number | null;
  specs: Record<string, string>;
  quantityBreaks: { quantity: number; unitPrice: string }[];
}

export interface PricingOutcome {
  mode: OutcomeMode;
  currency: string;
  isDemoPricing: boolean;
  items: PricedItemView[];
  subtotal: string | null;
  minimumOrderAdjustment: string | null;
  tax: { label: string; ratePct: number; amount: string } | null;
  total: string | null;
  estimateRange: { low: string; high: string } | null;
  leadTime: { code: string; name: string; days: number } | null;
  leadTimeOptions: { code: string; name: string; days: number }[];
  confidence: ConfidenceLevel;
  reasons: string[];
  validityDays: number;
  pricingRuleVersionId: string;
  pricingVersion: number;
  notes: string[];
}

/** Internal-only trace: cost lines, margins and multipliers. Stored on the
 * quote version for audit; never sent to customers. */
export interface PricingTrace {
  confidenceScore: number;
  marginPct: number;
  items: {
    itemId: string;
    status: string;
    unitCost: string | null;
    costLines: { code: string; label: string; group: string; perUnit: string; basis: string }[];
    oneTime: { code: string; label: string; perUnit: string; basis: string }[];
    discountPct: number;
    /** The discount was held back so the price did not fall below cost. */
    discountCapped?: boolean;
    leadMultiplier: number;
    inputs: Record<string, unknown>;
  }[];
  internalCostTotal: string | null;
}

const lineOut = (l: CostLine) => ({ code: l.code, label: l.label, group: l.group, perUnit: l.perUnit.toFixed(4), basis: l.basis });

function discountFor(params: any, qty: number): number {
  let pct = 0;
  for (const t of params.quantityDiscounts ?? []) if (qty >= t.minQty && t.pct > pct) pct = t.pct;
  return pct;
}

function unitPriceFor(
  params: any,
  r: ItemPricing,
  qty: number,
  leadMul: number,
): { unitCost: Dec; unitPrice: Dec; discountPct: number; discountCapped: boolean } {
  const perUnit = sum(r.costLines.map((l) => l.perUnit));
  const oneTime = sum(r.oneTime.map((l) => l.perUnit));
  const unitCost = perUnit.plus(oneTime.div(qty));
  const discountPct = discountFor(params, qty);
  let unitPrice = money(
    unitCost
      .times(dec(1).plus(dec(params.marginPct).div(100)))
      .times(dec(1).minus(dec(discountPct).div(100)))
      .times(leadMul),
  );
  // A quantity discount larger than the margin allows would sell below cost: it stops at cost.
  const atCost = money(unitCost.times(leadMul));
  const discountCapped = discountPct > 0 && unitPrice.lt(atCost);
  if (discountCapped) unitPrice = atCost;
  if (unitPrice.lt(params.minimumPartPrice)) unitPrice = money(dec(params.minimumPartPrice));
  return { unitCost, unitPrice, discountPct, discountCapped };
}

export function computePricing(
  module: PricingModule,
  rules: ActiveRules,
  items: ItemInput[],
  orderOptions: { leadTime?: string },
  settings: CommercialSettings,
  context: { country?: string | null } = {},
): { outcome: PricingOutcome; trace: PricingTrace } {
  const params = rules.params;
  const leadTimes = params.leadTimes as { code: string; name: string; days: number; multiplier: number }[];
  const lead = leadTimes.find((l) => l.code === orderOptions.leadTime) ?? leadTimes[0]!;
  const views: PricedItemView[] = [];
  const traceItems: PricingTrace['items'] = [];
  let incomplete = false;
  let review = false;
  let estimate = false;
  let score = 100;
  let costTotal: Dec | null = ZERO;
  let maxExtraDays = 0;
  const totals: Dec[] = [];

  for (const item of items) {
    const parsed = module.configSchema(params).safeParse(item.config);
    if (!parsed.success) {
      incomplete = true;
      views.push({
        itemId: item.id,
        name: item.name,
        quantity: item.quantity,
        status: 'incomplete',
        reasons: ['Some options are missing or invalid.'],
        fieldErrors: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        unitPrice: null,
        total: null,
        leadTimeDays: null,
        specs: {},
        quantityBreaks: [],
      });
      traceItems.push({
        itemId: item.id,
        status: 'incomplete',
        unitCost: null,
        costLines: [],
        oneTime: [],
        discountPct: 0,
        leadMultiplier: lead.multiplier,
        inputs: {},
      });
      continue;
    }
    const r = module.priceItem(params, { ...item, config: parsed.data });
    score = Math.min(score, r.modelConfidence);
    if (r.status === 'review') {
      review = true;
      costTotal = null;
      views.push({
        itemId: item.id,
        name: item.name,
        quantity: item.quantity,
        status: 'review',
        reasons: r.reasons,
        unitPrice: null,
        total: null,
        leadTimeDays: null,
        specs: r.specs,
        quantityBreaks: [],
      });
      traceItems.push({
        itemId: item.id,
        status: 'review',
        unitCost: null,
        costLines: [],
        oneTime: [],
        discountPct: 0,
        leadMultiplier: lead.multiplier,
        inputs: r.inputs,
      });
      continue;
    }
    if (r.status === 'estimate') estimate = true;
    const { unitCost, unitPrice, discountPct, discountCapped } = unitPriceFor(params, r, item.quantity, lead.multiplier);
    let total = money(unitPrice.times(item.quantity));
    if (r.minimumItemTotal && total.lt(r.minimumItemTotal)) total = money(dec(r.minimumItemTotal));
    totals.push(total);
    if (costTotal) costTotal = costTotal.plus(unitCost.times(item.quantity));
    maxExtraDays = Math.max(maxExtraDays, r.extraLeadDays ?? 0);

    const tiers = [...new Set([item.quantity, ...(params.quantityDiscounts ?? []).map((t: { minQty: number }) => t.minQty)])]
      .filter((q) => q >= 1)
      .sort((a, b) => a - b)
      .slice(0, 8);
    views.push({
      itemId: item.id,
      name: item.name,
      quantity: item.quantity,
      status: r.status,
      reasons: r.reasons,
      unitPrice: fmt(unitPrice),
      total: fmt(total),
      leadTimeDays: lead.days + (r.extraLeadDays ?? 0),
      specs: r.specs,
      quantityBreaks: tiers.map((q) => ({ quantity: q, unitPrice: fmt(unitPriceFor(params, r, q, lead.multiplier).unitPrice) })),
    });
    traceItems.push({
      itemId: item.id,
      status: r.status,
      unitCost: unitCost.toFixed(4),
      costLines: r.costLines.map(lineOut),
      oneTime: r.oneTime.map(lineOut),
      discountPct,
      ...(discountCapped ? { discountCapped } : {}),
      leadMultiplier: lead.multiplier,
      inputs: r.inputs,
    });
  }

  const reasons: string[] = [];
  const notes: string[] = [];
  if (rules.publishedAt && Date.now() - rules.publishedAt.getTime() > 180 * 86_400_000) score -= 10;
  if (items.length === 0) incomplete = true;

  const priced = totals.length > 0;
  const subtotal = priced ? money(sum(totals)) : null;
  let minimumAdj: Dec | null = null;
  if (subtotal && subtotal.lt(params.minimumOrderValue)) {
    minimumAdj = money(dec(params.minimumOrderValue).minus(subtotal));
    notes.push(
      `Orders have a minimum value of ${new Intl.NumberFormat(rules.currency === 'INR' ? 'en-IN' : 'en-GB', { style: 'currency', currency: rules.currency }).format(params.minimumOrderValue)}.`,
    );
  }
  const preTax = subtotal ? subtotal.plus(minimumAdj ?? ZERO) : null;
  const taxRule = context.country ? settings.taxRules.find((t) => t.country.toUpperCase() === context.country!.toUpperCase()) : undefined;
  const taxAmount = preTax && taxRule ? money(preTax.times(taxRule.ratePct).div(100)) : null;
  const total = preTax ? preTax.plus(taxAmount ?? ZERO) : null;
  if (!taxRule) notes.push(settings.untaxedNote);
  notes.push('Shipping is not included and is confirmed before payment.');

  let mode: OutcomeMode;
  if (incomplete) {
    mode = 'INCOMPLETE';
    reasons.push('Complete the highlighted options to see a price.');
  } else if (review) {
    mode = 'REVIEW_REQUIRED';
    reasons.push('At least one part needs an engineer to price it. You can still submit the request.');
  } else if (estimate || score < params.instantMinConfidence) {
    mode = 'PRELIMINARY_ESTIMATE';
    reasons.push('This is a preliminary estimate. An engineer confirms the final price before you pay.');
  } else if (total && total.gt(params.instantMaxOrderValue)) {
    mode = 'PRELIMINARY_ESTIMATE';
    reasons.push('Larger orders are confirmed by an engineer, who can often improve the price.');
  } else {
    mode = 'INSTANT';
  }
  const r = dec(params.estimateRangePct).div(100);
  const estimateRange =
    mode === 'PRELIMINARY_ESTIMATE' && total ? { low: fmt(total.times(dec(1).minus(r))), high: fmt(total.times(dec(1).plus(r))) } : null;

  const confidence: ConfidenceLevel = score >= 80 ? 'HIGH' : score >= 55 ? 'MEDIUM' : 'LOW';
  const marginPct = Number(params.marginPct);

  return {
    outcome: {
      mode,
      currency: rules.currency,
      isDemoPricing: rules.isDemo,
      items: views,
      subtotal: subtotal ? fmt(subtotal) : null,
      minimumOrderAdjustment: minimumAdj ? fmt(minimumAdj) : null,
      tax: taxRule && taxAmount ? { label: taxRule.label, ratePct: taxRule.ratePct, amount: fmt(taxAmount) } : null,
      total: total && !review ? fmt(total) : null,
      estimateRange,
      leadTime: priced ? { code: lead.code, name: lead.name, days: lead.days + maxExtraDays } : null,
      leadTimeOptions: leadTimes.map((l) => ({ code: l.code, name: l.name, days: l.days })),
      confidence,
      reasons,
      validityDays: params.validityDays,
      pricingRuleVersionId: rules.versionId,
      pricingVersion: rules.version,
      notes,
    },
    trace: {
      confidenceScore: Math.max(0, Math.round(score)),
      marginPct,
      items: traceItems,
      internalCostTotal: costTotal && priced ? money(costTotal).toFixed(2) : null,
    },
  };
}

export { D };
