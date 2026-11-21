import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { BASE, createStaff, makeApp, resetDb, signIn, testContext, type TestCtx } from './helpers';
import { scenario, signUp } from './scenario';

/**
 * Payment terms agreed with one company (advance and days to pay the
 * balance) and the bank account shown for an order's currency.
 */
let ctx: TestCtx;
let app: Express;
let s: ReturnType<typeof scenario>;
const C = BASE.client;
const S = BASE.staff;
const A = BASE.admin;

beforeAll(() => {
  ctx = testContext({ ALLOW_GUEST_QUOTES: 'false' });
  app = makeApp(ctx);
  s = scenario(ctx, app);
});
afterAll(() => ctx.db.$disconnect());
beforeEach(async () => {
  await resetDb(ctx);
  ctx.mailer.sent.length = 0;
});

const companyOf = (email: string) => ctx.db.company.findFirstOrThrow({ where: { memberships: { some: { user: { email } } } } });

describe('payment terms', () => {
  it('uses the terms finance agreed with a company for its next order', async () => {
    const b = await s.verifiedCustomer();
    const job = await s.quotedJob(b);
    const company = await companyOf(signUp.email);
    const finance = await s.staff('FINANCE');

    const std = (await finance.get(`${S}/customers/${company.id}`).expect(200)).body.terms;
    expect(std).toMatchObject({ agreed: false, advancePct: null, paymentDays: null });

    await finance.put(`${S}/customers/${company.id}/terms`, { advancePct: 120, paymentDays: 30 }).expect(400);
    const set = (await finance.put(`${S}/customers/${company.id}/terms`, { advancePct: 30, paymentDays: 30 }).expect(200)).body.terms;
    expect(set.summary).toBe('30% before production starts, the balance within 30 days of the invoice.');

    // The customer sees the agreed terms before confirming, and the order keeps them.
    const checkout = (await b.get(`${C}/quotes/${job.quoteId}`).expect(200)).body.checkout;
    expect(checkout).toMatchObject({ advancePct: 30, paymentDays: 30, agreedTerms: true });
    const order = (await b.post(`${C}/quotes/${job.quoteId}/accept`, { acceptTerms: true }).expect(201)).body.order;
    const placed = (await b.get(`${C}/orders/${order.id}`).expect(200)).body.order;
    expect(Number(placed.amountDueNow)).toBeCloseTo(Number(placed.grandTotal) * 0.3, 2);
    expect(placed.paymentDays).toBe(30);

    // Back to the standard terms: placed orders keep theirs.
    await finance.put(`${S}/customers/${company.id}/terms`, { advancePct: null, paymentDays: null }).expect(200);
    expect((await finance.get(`${S}/customers/${company.id}`).expect(200)).body.terms.agreed).toBe(false);
    expect((await b.get(`${C}/orders/${order.id}`).expect(200)).body.order.paymentDays).toBe(30);
  });

  it('only finance and administrators change terms', async () => {
    const b = await s.verifiedCustomer();
    await s.moldingJob(b);
    const company = await companyOf(signUp.email);
    for (const role of ['SALES', 'ENGINEER'] as const) {
      const tab = await s.staff(role);
      await tab.put(`${S}/customers/${company.id}/terms`, { advancePct: 0, paymentDays: 30 }).expect(403);
    }
  });

  it('shows the bank account for the order’s currency, else the general one', async () => {
    const admin = await signIn(app, 'admin', await createStaff(ctx, 'ADMIN', 'admin-terms@cadlete.test'));
    await admin
      .put(`${A}/settings/payments`, {
        advancePct: 100,
        termsNote: 'Production starts after the advance payment is received.',
        bankDetails: 'General test account',
        bankAccounts: { USD: 'US test account' },
      })
      .expect(200);
    const { b, orderId } = await s.placedOrder();
    // The scenario's order is in rupees, which has no account of its own here.
    expect((await b.get(`${C}/orders/${orderId}`).expect(200)).body.bankDetails).toBe('General test account');
    await admin
      .put(`${A}/settings/payments`, {
        advancePct: 100,
        termsNote: 'x',
        bankDetails: 'General test account',
        bankAccounts: { INR: 'INR test account' },
      })
      .expect(200);
    expect((await b.get(`${C}/orders/${orderId}`).expect(200)).body.bankDetails).toBe('INR test account');
  });
});
