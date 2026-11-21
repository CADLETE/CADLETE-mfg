import { z } from 'zod';
import type { DbOrTx } from '../db';
import { DEFAULT_PAYMENTS, loadSetting, type PaymentSettings } from '../quotes/manage';

/**
 * Payment terms. The admin settings hold CADLETE's standard terms (advance
 * before production) and the bank account for each currency a quote can be in.
 * Finance can agree terms with one company, for example 30% advance and the
 * balance within 30 days of the invoice; new orders from that company use
 * them. Nothing here is filled in by the platform: accounts and terms stay
 * empty until finance enters them.
 */

export const QUOTE_CURRENCIES = ['INR', 'USD', 'EUR', 'GBP'] as const;

export const companyTermsBody = z.object({
  /** Share of the order due before production. Null uses the standard terms. */
  advancePct: z.number().int().min(0).max(100).nullable(),
  /** Days after the invoice to pay the balance. Null means the balance is due before dispatch. */
  paymentDays: z.number().int().min(1).max(180).nullable(),
  note: z.string().trim().max(300).nullable().optional(),
});

/** The terms in the customer's words. */
export function describeTerms(advancePct: number, paymentDays: number | null): string {
  if (advancePct >= 100) return 'Full payment before production starts.';
  if (advancePct === 0)
    return paymentDays ? `No advance. Pay within ${paymentDays} days of the invoice.` : 'No advance. Pay before dispatch.';
  return `${advancePct}% before production starts, the balance ${paymentDays ? `within ${paymentDays} days of the invoice` : 'before dispatch'}.`;
}

export type Terms = { advancePct: number; paymentDays: number | null; termsNote: string; agreed: boolean; settings: PaymentSettings };

/** The terms for a company: its agreed terms, else the standard ones. */
export async function paymentTermsFor(db: DbOrTx, companyId: string | null | undefined): Promise<Terms> {
  const settings = await loadSetting(db, 'payments', DEFAULT_PAYMENTS);
  const c = companyId
    ? await db.company.findUnique({ where: { id: companyId }, select: { advancePct: true, paymentDays: true, paymentNote: true } })
    : null;
  const agreed = !!c && (c.advancePct !== null || c.paymentDays !== null);
  const advancePct = c?.advancePct ?? settings.advancePct;
  const paymentDays = c?.paymentDays ?? null;
  return {
    advancePct,
    paymentDays,
    termsNote: agreed ? c?.paymentNote || describeTerms(advancePct, paymentDays) : settings.termsNote,
    agreed,
    settings,
  };
}

/** Where to send a bank transfer for an order in this currency. Empty until finance enters the account. */
export function bankDetailsFor(settings: PaymentSettings, currency: string): string {
  return settings.bankAccounts?.[currency as (typeof QUOTE_CURRENCIES)[number]]?.trim() || settings.bankDetails;
}
