import { z } from 'zod';
import type { Dec } from './money';
import type { Issue } from '../files/analyzers/types';

export type CostGroup = 'material' | 'machine' | 'setup' | 'finishing' | 'labour' | 'inspection' | 'packaging' | 'engineering';

/** One internal cost component for one unit. Kept in the calculation trace,
 * never shown to customers (cost and margin are commercially sensitive). */
export interface CostLine {
  code: string;
  label: string;
  group: CostGroup;
  perUnit: Dec;
  basis: string;
}

export interface ItemAnalysis {
  formatKey: string;
  readiness: 'READY' | 'READY_WITH_WARNINGS' | 'REVIEW_RECOMMENDED' | 'UNABLE_TO_PROCESS';
  metrics: Record<string, any>;
  issues: Issue[];
}

export interface ItemInput {
  id: string;
  name: string;
  quantity: number;
  config: Record<string, unknown>;
  analysis: ItemAnalysis | null;
  /** Priced from typed specifications only, with no file (the public estimate
   * widget). A module that supports it never returns a clean "priced" status
   * for such an item: without a file it is always an estimate. */
  specOnly?: boolean;
}

/** priced = clean automatic price; estimate = a number we can compute but an
 * engineer must confirm; review = cannot be priced automatically. */
export type ItemStatus = 'priced' | 'estimate' | 'review';

export interface ItemPricing {
  status: ItemStatus;
  /** Customer-facing reasons for estimate/review. */
  reasons: string[];
  /** 0-100, how well the cost model covers this case. */
  modelConfidence: number;
  costLines: CostLine[];
  /** One-time cost for this item (setup, programming), spread over the quantity. */
  oneTime: CostLine[];
  specs: Record<string, string>;
  /** Inputs the formula used, for the audit trail. */
  inputs: Record<string, unknown>;
  /** Customer-price floor for this item (e.g. minimum fabrication charge per PCB design). */
  minimumItemTotal?: number;
  /** Extra working days this configuration adds (e.g. layer count, special colours). */
  extraLeadDays?: number;
}

export interface LeadTimeOption {
  code: string;
  name: string;
  days: number;
  multiplier: number;
}

/** Common commercial parameters every service module carries. */
export const commonParams = {
  marginPct: z.number().min(0).max(500),
  minimumPartPrice: z.number().min(0),
  minimumOrderValue: z.number().min(0),
  quantityDiscounts: z.array(z.object({ minQty: z.number().int().positive(), pct: z.number().min(0).max(80) })).max(20),
  leadTimes: z
    .array(
      z.object({
        code: z.string().regex(/^[a-z0-9_-]+$/),
        name: z.string(),
        days: z.number().int().positive(),
        multiplier: z.number().positive().max(5),
      }),
    )
    .min(1),
  /** Above this order value an engineer confirms the price even if everything else is clean. */
  instantMaxOrderValue: z.number().positive(),
  /** Minimum internal confidence score (0-100) for an instant, unreviewed price. */
  instantMinConfidence: z.number().min(0).max(100),
  /** ± range shown with preliminary estimates. */
  estimateRangePct: z.number().min(0).max(100),
  validityDays: z.number().int().min(1).max(180),
};

export interface PricingModule<P = any, C = any> {
  slug: string;
  paramsSchema: z.ZodType<P>;
  configSchema: (params: P) => z.ZodType<C>;
  /** Choices for the configurator. Must never include costs or margins. */
  customerOptions: (params: P) => Record<string, unknown>;
  /** Defaults for a newly added item, given its file analysis. */
  defaultConfig: (params: P, analysis: ItemAnalysis | null) => Partial<C>;
  priceItem: (params: P, item: ItemInput & { config: C }) => ItemPricing;
}
