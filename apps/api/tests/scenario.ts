import type { Express } from 'express';
import { binaryStl, boxTriangles } from './fixtures/make';
import { BASE, browser, createStaff, processJobs, signIn, type TestCtx } from './helpers';
import type { StaffRole } from '../src/generated/prisma/enums';

/**
 * Ready-made situations for the test suites: a customer with a confirmed
 * email, a submitted job, an engineer's quotation, a placed order. Each helper
 * goes through the real API, exactly as the apps do.
 */
const C = BASE.client;
const S = BASE.staff;
export type Tab = ReturnType<typeof browser>;

export const signUp = {
  title: 'Ms',
  firstName: 'Nisha',
  lastName: 'Verma',
  email: 'nisha@example.com',
  password: 'Correct-horse-21',
  companyName: 'Verma Devices',
  country: 'in',
  phone: '+91 98765 43210',
  postalCode: '380058',
};

export const fdm = {
  technology: 'FDM',
  material: 'PLA',
  color: 'Black',
  layer: 'standard',
  infill: '20',
  finish: 'standard',
  units: 'mm',
  unitsConfirmed: true,
};

export function scenario(ctx: TestCtx, app: Express) {
  let staffCount = 0;

  /** A new customer account, signed in. The email is not confirmed yet. */
  async function customer(over: Partial<typeof signUp> = {}) {
    const b = browser(app);
    await b.post(`${C}/auth/register`, { ...signUp, ...over }).expect(201);
    return b;
  }

  /** Confirms the email address through the link in the welcome email. */
  async function confirmEmail(b: Tab, email: string) {
    await processJobs(ctx);
    const mail = ctx.mailer.sent.filter((m) => m.to === email && m.subject.includes('Confirm')).at(-1);
    const token = mail?.text.match(/token=([\w-]+)/)?.[1];
    if (!token) throw new Error(`no confirmation email for ${email}`);
    await b.post(`${C}/auth/verify-email`, { token }).expect(200);
  }

  /** A customer who can approve quotations and place orders. */
  async function verifiedCustomer(over: Partial<typeof signUp> = {}) {
    const b = await customer(over);
    await confirmEmail(b, over.email ?? signUp.email);
    return b;
  }

  /** A staff member signed in to the staff console. */
  async function staff(role: StaffRole) {
    return signIn(app, 'staff', await createStaff(ctx, role, `${role.toLowerCase()}-${++staffCount}@cadlete.test`));
  }

  async function upload(b: Tab, name = 'bracket.stl', size: [number, number, number] = [40, 30, 20]) {
    const up = await b.upload(binaryStl(boxTriangles(...size)), name).expect(201);
    await processJobs(ctx);
    return up.body.file.id as string;
  }

  /** A submitted 3D-printing job with one part. It gets an instant quotation. */
  async function instantJob(b: Tab, opts: { projectId?: string; name?: string } = {}) {
    const id = (
      await b
        .post(`${C}/quote-requests`, { serviceSlug: '3d-printing', ...(opts.projectId ? { projectId: opts.projectId } : {}) })
        .expect(201)
    ).body.request.id as string;
    const fileId = await upload(b);
    await b
      .patch(`${C}/quote-requests/${id}`, { items: [{ fileId, name: opts.name ?? 'Bracket', quantity: 10, configuration: fdm }] })
      .expect(200);
    const sub = await b.post(`${C}/quote-requests/${id}/submit`).expect(200);
    return { id, fileId, itemId: sub.body.request.items[0].id as string, quoteId: sub.body.quoteId as string, request: sub.body.request };
  }

  /** A submitted injection-molding job: reviewed and priced by an engineer, never automatically. */
  async function moldingJob(b: Tab, opts: { projectId?: string; parts?: string[] } = {}) {
    const id = (
      await b
        .post(`${C}/quote-requests`, { serviceSlug: 'injection-molding', ...(opts.projectId ? { projectId: opts.projectId } : {}) })
        .expect(201)
    ).body.request.id as string;
    const names = opts.parts ?? ['Housing'];
    const items = [];
    for (const name of names)
      items.push({ fileId: await upload(b, `${name.toLowerCase()}.stl`, [60, 40, 20]), name, quantity: 2000, configuration: {} });
    await b.patch(`${C}/quote-requests/${id}`, { items, options: { material: 'ABS', annualVolume: 20000 } }).expect(200);
    const sub = await b.post(`${C}/quote-requests/${id}/submit`).expect(200);
    return {
      id,
      fileIds: items.map((i) => i.fileId),
      itemIds: sub.body.request.items.map((i: { id: string }) => i.id) as string[],
      request: sub.body.request,
    };
  }

  /** An engineer drafts a firm quotation for a job. Without tooling it needs no approval. */
  async function firmQuote(requestId: string, opts: { tooling?: boolean; unitPrice?: number } = {}) {
    const eng = await staff('ENGINEER');
    const quoteId = (await eng.post(`${S}/quote-requests/${requestId}/quotes`).expect(201)).body.quoteId as string;
    const detail = (await eng.get(`${S}/quotes/${quoteId}`).expect(200)).body.quote;
    const put = await eng
      .put(`${S}/quotes/${quoteId}/draft`, {
        kind: 'FIRM',
        currency: 'INR',
        validUntil: new Date(Date.now() + 20 * 86_400_000).toISOString(),
        leadTimeDays: 35,
        lineItems: [
          {
            kind: 'PART',
            title: 'Housing, ABS black',
            quantity: 2000,
            unitPrice: opts.unitPrice ?? 42.5,
            unitCost: 30,
            requestItemId: detail.draft.lineItems[0].requestItemId,
          },
          ...(opts.tooling
            ? [{ kind: 'TOOLING', title: 'Single-cavity production mould', quantity: 1, unitPrice: 185000, unitCost: 140000 }]
            : []),
        ],
        tax: { label: 'GST', ratePct: 18 },
        assumptions: ['Mould life 100k shots'],
        exclusions: ['Shipping'],
        terms: 'Advance before production.',
      })
      .expect(200);
    return { eng, quoteId, totals: put.body.totals };
  }

  /** A job with an issued firm quotation, waiting for the customer's decision. */
  async function quotedJob(b: Tab, opts: { projectId?: string; parts?: string[] } = {}) {
    const job = await moldingJob(b, opts);
    const { eng, quoteId } = await firmQuote(job.id);
    await eng.post(`${S}/quotes/${quoteId}/issue`).expect(200);
    return { ...job, eng, quoteId };
  }

  /** A verified customer with one placed order (2,000 housings, 100,300.00 INR with tax). */
  async function placedOrder(over: Partial<typeof signUp> = {}) {
    const b = await verifiedCustomer(over);
    const job = await quotedJob(b);
    const order = (await b.post(`${C}/quotes/${job.quoteId}/accept`, { acceptTerms: true }).expect(201)).body.order;
    return { b, order, orderId: order.id as string, quoteId: job.quoteId, requestId: job.id, job };
  }

  return { customer, confirmEmail, verifiedCustomer, staff, upload, instantJob, moldingJob, firmQuote, quotedJob, placedOrder };
}
