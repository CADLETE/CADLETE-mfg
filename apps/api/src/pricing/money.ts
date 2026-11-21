import Decimal from 'decimal.js';

/** Decimal arithmetic for every monetary value. Floats never touch money. */
export const D = Decimal.clone({ precision: 34, rounding: Decimal.ROUND_HALF_UP });
export type Dec = InstanceType<typeof D>;

export const dec = (v: Decimal.Value) => new D(v);
export const ZERO = new D(0);

/** Customer-facing amounts: 2 decimals, half-up. */
export const money = (v: Dec) => v.toDecimalPlaces(2, D.ROUND_HALF_UP);
export const fmt = (v: Dec) => money(v).toFixed(2);
export const sum = (vals: Dec[]) => vals.reduce((a, b) => a.plus(b), ZERO);
