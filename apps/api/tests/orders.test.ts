import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import supertest from 'supertest';
import { binaryStl, boxTriangles } from './fixtures/make';
import { browser, createStaff, makeApp, processJobs, resetDb, signIn, testContext, type TestCtx } from './helpers';
import { razorpaySignature, toMinor, type PaymentProvider, type ProviderPayment } from '../src/payments/provider';
import { expireQuotes } from '../src/quotes/manage';

const SECRET = 'rzp_test_secret';
const WEBHOOK_SECRET = 'whsec_test';

/** Real HMAC checks, scripted provider-side state (no network). */
class FakeProvider implements PaymentProvider {
  readonly name = 'razorpay';
  readonly publicKey = 'rzp_test_key';
  orders = new Map<string, { amountMinor: number; currency: string }>();
  payments = new Map<string, ProviderPayment>();
  private n = 0;
  async createOrder(i: { amountMinor: number; currency: string }) {
    const id = `order_${++this.n}`;
    this.orders.set(id, { amountMinor: i.amountMinor, currency: i.currency });
    return { providerOrderId: id };
  }
  verifyCheckoutSignature(i: { providerOrderId: string; providerPaymentId: string; signature: string }) {
    return razorpaySignature(SECRET, `${i.providerOrderId}|${i.providerPaymentId}`) === i.signature;
  }
  async fetchPayment(id: string) {
    const p = this.payments.get(id);
    if (!p) throw new Error('unknown payment');
    return p;
  }
  verifyWebhook(raw: Buffer, sig: string | undefined) {
    return !!sig && razorpaySignature(WEBHOOK_SECRET, raw) === sig;
  }
}

let ctx: TestCtx;
let app: Express;
let provider: FakeProvider;

beforeAll(() => {
  ctx = testContext();
  provider = new FakeProvider();
  ctx.payments = provider;
  app = makeApp(ctx);
});
afterAll(() => ctx.db.$disconnect());
beforeEach(async () => {
  await resetDb(ctx);
  ctx.mailer.sent.length = 0;
});

const contact = { name: 'Meera Rao', email: 'meera@example.com', country: 'IN', company: 'Rao Devices' };
const fdm = {
  technology: 'FDM',
  material: 'PLA',
  color: 'Black',
  layer: 'standard',
  infill: '20',
  finish: 'standard',
  units: 'mm',
  unitsConfirmed: true,
};

/** A staff member signed in to the staff console. */
async function staff(role: Parameters<typeof createStaff>[1], email?: string) {
  return signIn(app, 'staff', await createStaff(ctx, role, email));
}

async function verifiedCustomer(b: ReturnType<typeof browser>, email = 'meera@example.com') {
  await b.post('/api/v1/auth/register', { name: 'Meera Rao', email, password: 'Correct-horse-9', companyName: 'Rao Devices' }).expect(201);
  await processJobs(ctx);
  const token = ctx.mailer.sent
    .filter((m) => m.to === email && m.subject.includes('Confirm'))
    .at(-1)!
    .text.match(/token=([\w-]+)/)![1]!;
  await b.post('/api/v1/auth/verify-email', { token }).expect(200);
}

/** A submitted injection-molding request (engineer-reviewed, no automatic price). */
async function moldingRequest(b: ReturnType<typeof browser>) {
  const id = (await b.post('/api/v1/quote-requests', { serviceSlug: 'injection-molding' })).body.request.id as string;
  const up = await b.upload(binaryStl(boxTriangles(60, 40, 20)), 'housing.stl').expect(201);
  await processJobs(ctx);
  await b.patch(`/api/v1/quote-requests/${id}`, {
    items: [{ fileId: up.body.file.id, name: 'Housing', quantity: 2000, configuration: {} }],
    options: { material: 'ABS', annualVolume: 20000 },
  });
  await b.post(`/api/v1/quote-requests/${id}/submit`, { contact, consent: true }).expect(200);
  return { id, fileId: up.body.file.id as string };
}

/** Engineer builds and issues a firm quote with a tooling line (needs approval). */
async function firmQuote(requestId: string, opts: { tooling?: boolean } = {}) {
  const eng = await staff('ENGINEER', `eng-${Math.random().toString(36).slice(2)}@cadlete.test`);
  const created = await eng.post(`/api/v1/staff/quote-requests/${requestId}/quotes`).expect(201);
  const quoteId = created.body.quoteId as string;
  const detail = (await eng.get(`/api/v1/staff/quotes/${quoteId}`).expect(200)).body.quote;
  const lines = [
    {
      kind: 'PART',
      title: 'Housing, ABS black',
      quantity: 2000,
      unitPrice: 42.5,
      unitCost: 30,
      requestItemId: detail.draft.lineItems[0].requestItemId,
    },
    ...(opts.tooling === false
      ? []
      : [{ kind: 'TOOLING', title: 'Single-cavity production mould (P20 steel)', quantity: 1, unitPrice: 185000, unitCost: 140000 }]),
  ];
  const put = await eng
    .put(`/api/v1/staff/quotes/${quoteId}/draft`, {
      kind: 'FIRM',
      currency: 'INR',
      validUntil: new Date(Date.now() + 20 * 86_400_000).toISOString(),
      leadTimeDays: 35,
      lineItems: lines,
      tax: { label: 'GST', ratePct: 18 },
      assumptions: ['Mould life 100k shots'],
      exclusions: ['Shipping'],
      terms: '50% advance.',
    })
    .expect(200);
  return { eng, quoteId, totals: put.body.totals };
}

describe('manual quotation builder and approvals', () => {
  it('computes totals in decimals and requires approval for tooling, with separation of duties', async () => {
    const g = browser(app);
    const { id } = await moldingRequest(g);
    const { eng, quoteId, totals } = await firmQuote(id);
    // 2000 x 42.50 + 185,000 = 270,000; GST 18% = 48,600; total 318,600
    expect(totals).toMatchObject({ subtotal: '270000.00', taxTotal: '48600.00', grandTotal: '318600.00', internalCost: '200000.00' });
    expect(totals.marginPct).toBeCloseTo(25.93, 1);

    const issued = await eng.post(`/api/v1/staff/quotes/${quoteId}/issue`).expect(200);
    expect(issued.body).toMatchObject({ status: 'pending_approval' });
    expect(issued.body.reasons.join(' ')).toMatch(/tooling/i);

    // The customer cannot see a quote that has not been issued.
    expect((await g.get(`/api/v1/quote-requests/${id}`)).body.request.quotes).toHaveLength(0);

    const approval = (await (await staff('FINANCE')).get('/api/v1/staff/approvals').expect(200)).body.approvals[0];
    await eng.post(`/api/v1/staff/approvals/${approval.id}/decide`, { decision: 'approve' }).expect(403); // ENGINEER lacks quotes:approve
    const fin = await staff('FINANCE', 'fin2@cadlete.test');
    await fin.post(`/api/v1/staff/approvals/${approval.id}/decide`, { decision: 'approve', note: 'Tooling price checked' }).expect(200);

    const req = (await g.get(`/api/v1/quote-requests/${id}`)).body.request;
    expect(req.status).toBe('QUOTE_SENT');
    expect(req.quotes[0].version).toMatchObject({ kind: 'FIRM', grandTotal: '318600.00' });
    expect(JSON.stringify(req)).not.toMatch(/unitCost|internalCost|marginPct/);
    expect(await ctx.db.job.count({ where: { type: 'quote.followup' } })).toBe(2);
  });

  it('blocks self-approval and flags manual overrides below the automatic price', async () => {
    const g = browser(app);
    const id = (await g.post('/api/v1/quote-requests', { serviceSlug: '3d-printing' })).body.request.id;
    const up = await g.upload(binaryStl(boxTriangles(40, 30, 20)), 'b.stl');
    await processJobs(ctx);
    await g.patch(`/api/v1/quote-requests/${id}`, {
      items: [{ fileId: up.body.file.id, name: 'B', quantity: 10, configuration: { ...fdm, unitsConfirmed: false } }],
    });
    await g.post(`/api/v1/quote-requests/${id}/submit`, { contact, consent: true }); // preliminary estimate
    const admin = await staff('ADMIN');
    const q = await admin.post(`/api/v1/staff/quote-requests/${id}/quotes`).expect(201);
    const draft = (await admin.get(`/api/v1/staff/quotes/${q.body.quoteId}`)).body.quote.draft;
    const lowered = draft.lineItems.map((l: any) => ({ ...l, unitPrice: l.unitPrice * 0.5 }));
    await admin
      .put(`/api/v1/staff/quotes/${q.body.quoteId}/draft`, {
        ...draft,
        validUntil: new Date(Date.now() + 864e5 * 10).toISOString(),
        lineItems: lowered,
      })
      .expect(200);
    const issue = await admin.post(`/api/v1/staff/quotes/${q.body.quoteId}/issue`).expect(200);
    expect(issue.body.reasons.join(' ')).toMatch(/manual override/);
    const approval = (await admin.get('/api/v1/staff/approvals')).body.approvals[0];
    await admin.post(`/api/v1/staff/approvals/${approval.id}/decide`, { decision: 'approve' }).expect(403);
  });

  it('keeps showing the issued version while a revision is being drafted', async () => {
    const g = browser(app);
    const { id } = await moldingRequest(g);
    const { eng, quoteId } = await firmQuote(id, { tooling: false });
    await eng.post(`/api/v1/staff/quotes/${quoteId}/issue`).expect(200);
    await eng.post(`/api/v1/staff/quotes/${quoteId}/revise`).expect(200);
    const draft = (await eng.get(`/api/v1/staff/quotes/${quoteId}`)).body.quote.draft;
    await eng
      .put(`/api/v1/staff/quotes/${quoteId}/draft`, {
        ...draft,
        validUntil: new Date(Date.now() + 864e5 * 10).toISOString(),
        lineItems: [{ ...draft.lineItems[0], unitPrice: 50 }],
      })
      .expect(200);
    const seen = (await g.get(`/api/v1/quotes/${quoteId}`).expect(200)).body.quote;
    expect(seen.version).toMatchObject({ version: 1, grandTotal: '100300.00' }); // 2000 x 42.5 x 1.18
    expect(seen.status).toBe('SENT');
  });
});

describe('accepting a quotation creates exactly one order', () => {
  it('requires a verified account, then creates an order once', async () => {
    const g = browser(app);
    const { id } = await moldingRequest(g);
    const { eng, quoteId } = await firmQuote(id, { tooling: false });
    await eng.post(`/api/v1/staff/quotes/${quoteId}/issue`).expect(200);
    await g.post(`/api/v1/quotes/${quoteId}/accept`, { acceptTerms: true }).expect(401);

    await g.post('/api/v1/auth/register', { name: 'Meera Rao', email: 'meera@example.com', password: 'Correct-horse-9' }).expect(201);
    const unverified = await g.post(`/api/v1/quotes/${quoteId}/accept`, { acceptTerms: true }).expect(403);
    expect(unverified.body.error.code).toBe('email_not_verified');
    await processJobs(ctx);
    const token = ctx.mailer.sent.find((m) => m.subject.includes('Confirm'))!.text.match(/token=([\w-]+)/)![1]!;
    await g.post('/api/v1/auth/verify-email', { token }).expect(200);

    const first = await g.post(`/api/v1/quotes/${quoteId}/accept`, { acceptTerms: true, poNumber: 'PO-7781' }).expect(201);
    const second = await g.post(`/api/v1/quotes/${quoteId}/accept`, { acceptTerms: true }).expect(201);
    expect(second.body.order.id).toBe(first.body.order.id);
    expect(await ctx.db.order.count()).toBe(1);
    expect(first.body.order).toMatchObject({
      grandTotal: '100300.00',
      amountDueNow: '100300.00',
      paymentStatus: 'UNPAID',
      poNumber: 'PO-7781',
    });
    expect((await ctx.db.quoteRequest.findUniqueOrThrow({ where: { id } })).status).toBe('CONVERTED');
    expect((await ctx.db.lead.findUniqueOrThrow({ where: { email: 'meera@example.com' } })).status).toBe('CUSTOMER');
  });

  it('applies configured advance-payment terms', async () => {
    const admin = await signIn(app, 'admin', await createStaff(ctx, 'ADMIN'));
    await admin.put('/api/v1/admin/settings/payments', { advancePct: 50, termsNote: '50% advance, balance before dispatch.' }).expect(200);
    const g = browser(app);
    await verifiedCustomer(g);
    const { id } = await moldingRequest(g);
    const { eng, quoteId } = await firmQuote(id, { tooling: false });
    await eng.post(`/api/v1/staff/quotes/${quoteId}/issue`);
    const order = (await g.post(`/api/v1/quotes/${quoteId}/accept`, { acceptTerms: true }).expect(201)).body.order;
    expect(order.amountDueNow).toBe('50150.00');
  });

  it('refuses preliminary estimates and expired quotations', async () => {
    const g = browser(app);
    await verifiedCustomer(g);
    const id = (await g.post('/api/v1/quote-requests', { serviceSlug: '3d-printing' })).body.request.id;
    const up = await g.upload(binaryStl(boxTriangles(40, 30, 20)), 'b.stl');
    await processJobs(ctx);
    await g.patch(`/api/v1/quote-requests/${id}`, {
      items: [{ fileId: up.body.file.id, name: 'B', quantity: 10, configuration: { ...fdm, unitsConfirmed: false } }],
    });
    const sub = await g.post(`/api/v1/quote-requests/${id}/submit`, { contact, consent: true });
    const estimateId = sub.body.request.quotes[0].id;
    await g.post(`/api/v1/quotes/${estimateId}/accept`, { acceptTerms: true }).expect(409);

    const { id: rid } = await moldingRequest(g);
    const { eng, quoteId } = await firmQuote(rid, { tooling: false });
    await eng.post(`/api/v1/staff/quotes/${quoteId}/issue`);
    await ctx.db.quoteVersion.updateMany({ where: { quoteId }, data: { validUntil: new Date(Date.now() - 1000) } });
    expect(await expireQuotes(ctx.db)).toBeGreaterThanOrEqual(1);
    await g.post(`/api/v1/quotes/${quoteId}/accept`, { acceptTerms: true }).expect(409);
  });
});

async function placedOrder() {
  const g = browser(app);
  await verifiedCustomer(g);
  const { id } = await moldingRequest(g);
  const { eng, quoteId } = await firmQuote(id, { tooling: false });
  await eng.post(`/api/v1/staff/quotes/${quoteId}/issue`);
  const order = (await g.post(`/api/v1/quotes/${quoteId}/accept`, { acceptTerms: true }).expect(201)).body.order;
  return { g, order, quoteId, requestId: id };
}

describe('payments', () => {
  it('captures a verified checkout exactly once', async () => {
    const { g, order } = await placedOrder();
    const intent = (await g.post(`/api/v1/orders/${order.id}/payments`).expect(200)).body;
    expect(intent).toMatchObject({ provider: 'razorpay', keyId: 'rzp_test_key', amountMinor: toMinor('100300.00'), currency: 'INR' });
    // A second click reuses the same provider order.
    expect((await g.post(`/api/v1/orders/${order.id}/payments`)).body.providerOrderId).toBe(intent.providerOrderId);

    provider.payments.set('pay_1', {
      id: 'pay_1',
      orderId: intent.providerOrderId,
      status: 'captured',
      amountMinor: intent.amountMinor,
      currency: 'INR',
      method: 'upi',
    });
    await g
      .post(`/api/v1/orders/${order.id}/payments/verify`, {
        razorpay_order_id: intent.providerOrderId,
        razorpay_payment_id: 'pay_1',
        razorpay_signature: 'forged',
      })
      .expect(400);
    const sig = razorpaySignature(SECRET, `${intent.providerOrderId}|pay_1`);
    const ok = await g
      .post(`/api/v1/orders/${order.id}/payments/verify`, {
        razorpay_order_id: intent.providerOrderId,
        razorpay_payment_id: 'pay_1',
        razorpay_signature: sig,
      })
      .expect(200);
    expect(ok.body.status).toBe('captured');
    await g
      .post(`/api/v1/orders/${order.id}/payments/verify`, {
        razorpay_order_id: intent.providerOrderId,
        razorpay_payment_id: 'pay_1',
        razorpay_signature: sig,
      })
      .expect(200);

    // The webhook for the same payment arrives later and is a no-op.
    const raw = Buffer.from(
      JSON.stringify({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: { id: 'pay_1', order_id: intent.providerOrderId, amount: intent.amountMinor, currency: 'INR', method: 'upi' },
          },
        },
      }),
    );
    const hook = (body: Buffer, sig: string, eventId: string) =>
      supertest(app)
        .post('/api/v1/payments/webhooks/razorpay')
        .set('Content-Type', 'application/json')
        .set('X-Razorpay-Signature', sig)
        .set('X-Razorpay-Event-Id', eventId)
        .send(body.toString('utf8'));
    const h1 = await hook(raw, razorpaySignature(WEBHOOK_SECRET, raw), 'evt_1').expect(200);
    expect(h1.body.outcome).toBe('already_captured');
    expect((await hook(raw, razorpaySignature(WEBHOOK_SECRET, raw), 'evt_1').expect(200)).body.duplicate).toBe(true);
    await hook(raw, 'bad', 'evt_2').expect(400);

    const o = await ctx.db.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(o.amountPaid.toFixed(2)).toBe('100300.00');
    expect(o.paymentStatus).toBe('PAID');
    expect(await ctx.db.payment.count({ where: { status: 'CAPTURED' } })).toBe(1);
  });

  it('rejects a captured amount that does not match the order', async () => {
    const { g, order } = await placedOrder();
    const intent = (await g.post(`/api/v1/orders/${order.id}/payments`)).body;
    const raw = Buffer.from(
      JSON.stringify({
        event: 'payment.captured',
        payload: { payment: { entity: { id: 'pay_x', order_id: intent.providerOrderId, amount: 100, currency: 'INR' } } },
      }),
    );
    const res = await supertest(app)
      .post('/api/v1/payments/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', razorpaySignature(WEBHOOK_SECRET, raw))
      .set('X-Razorpay-Event-Id', 'evt_m')
      .send(raw.toString('utf8'))
      .expect(200);
    expect(res.body.outcome).toMatch(/error/);
    expect((await ctx.db.order.findUniqueOrThrow({ where: { id: order.id } })).paymentStatus).toBe('UNPAID');
    expect(await ctx.db.auditLog.count({ where: { action: 'payment.amount_mismatch' } })).toBe(1);
  });

  it('says plainly when online payment is not configured', async () => {
    const { g, order } = await placedOrder();
    ctx.payments = null;
    try {
      const res = await g.post(`/api/v1/orders/${order.id}/payments`).expect(503);
      expect(res.body.error.code).toBe('payments_unavailable');
    } finally {
      ctx.payments = provider;
    }
  });

  it('lets finance record an offline payment', async () => {
    const { order } = await placedOrder();
    const fin = await staff('FINANCE');
    await fin
      .post(`/api/v1/staff/orders/${order.id}/payments`, { amount: 30000, method: 'bank_transfer', reference: 'UTR123' })
      .expect(201);
    await fin.post(`/api/v1/staff/orders/${order.id}/payments`, { amount: 999999, method: 'bank_transfer' }).expect(400);
    expect((await ctx.db.order.findUniqueOrThrow({ where: { id: order.id } })).paymentStatus).toBe('PARTIALLY_PAID');
    await (await staff('SALES')).post(`/api/v1/staff/orders/${order.id}/payments`, { amount: 1, method: 'upi' }).expect(403);
  });
});

describe('order tracking, PDFs, follow-ups and messages', () => {
  it('shows customer-visible status updates and hides internal ones', async () => {
    const { g, order } = await placedOrder();
    const pm = await staff('PRODUCTION_MANAGER');
    await pm.patch(`/api/v1/staff/orders/${order.id}/status`, { status: 'IN_PRODUCTION', note: 'Mould trial passed.' }).expect(200);
    await pm
      .patch(`/api/v1/staff/orders/${order.id}/status`, {
        status: 'IN_PRODUCTION',
        note: 'Supplier delayed resin, recovering.',
        internal: true,
      })
      .expect(200);
    await (await staff('SALES')).patch(`/api/v1/staff/orders/${order.id}/status`, { status: 'SHIPPED' }).expect(403);
    const seen = (await g.get(`/api/v1/orders/${order.id}`).expect(200)).body.order;
    expect(seen.status).toBe('IN_PRODUCTION');
    expect(seen.timeline.map((e: any) => e.title)).toEqual(['Order confirmed', 'In production']);
    expect(JSON.stringify(seen)).not.toContain('Supplier delayed');
    await browser(app).get(`/api/v1/orders/${order.id}`).expect(401);
  });

  it('renders branded PDFs for customers and staff', async () => {
    const { g, quoteId } = await placedOrder();
    const pdf = await g
      .get(`/api/v1/quotes/${quoteId}/pdf`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    await browser(app).get(`/api/v1/quotes/${quoteId}/pdf`).expect(404);
  });

  it('sends follow-ups only while the quote is open', async () => {
    const g = browser(app);
    const { id } = await moldingRequest(g);
    const { eng, quoteId } = await firmQuote(id, { tooling: false });
    await eng.post(`/api/v1/staff/quotes/${quoteId}/issue`);
    await processJobs(ctx);
    ctx.mailer.sent.length = 0;
    await ctx.db.job.updateMany({ where: { type: 'quote.followup' }, data: { runAfter: new Date() } });
    await processJobs(ctx);
    expect(ctx.mailer.sent.filter((m) => m.subject.includes('any questions')).length).toBe(2);

    // After the customer declines, pending reminders do nothing.
    const { id: rid2 } = await moldingRequest(g);
    const { eng: e2, quoteId: q2 } = await firmQuote(rid2, { tooling: false });
    await e2.post(`/api/v1/staff/quotes/${q2}/issue`);
    await g.post(`/api/v1/quotes/${q2}/reject`, { reason: 'Budget' }).expect(200);
    await processJobs(ctx);
    ctx.mailer.sent.length = 0;
    await ctx.db.job.updateMany({ where: { type: 'quote.followup', status: 'QUEUED' }, data: { runAfter: new Date() } });
    await processJobs(ctx);
    expect(ctx.mailer.sent.filter((m) => m.subject.includes('any questions'))).toHaveLength(0);
  });

  it('keeps a customer-visible message thread separate from internal notes', async () => {
    const g = browser(app);
    const { id } = await moldingRequest(g);
    const eng = await staff('ENGINEER');
    await eng.post(`/api/v1/staff/quote-requests/${id}/notes`, { summary: 'Customer budget is tight, internal only.' }).expect(201);
    await eng.post(`/api/v1/staff/quote-requests/${id}/messages`, { body: 'Can the wall thickness go to 2.5 mm?' }).expect(201);
    await g.post(`/api/v1/quote-requests/${id}/messages`, { body: 'Yes, 2.5 mm is fine.' }).expect(201);
    const msgs = (await g.get(`/api/v1/quote-requests/${id}`)).body.request.messages;
    expect(msgs.map((m: any) => m.from)).toEqual(['cadlete', 'customer']);
    expect(JSON.stringify(msgs)).not.toContain('budget is tight');
  });
});
