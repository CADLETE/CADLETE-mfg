import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { BASE, makeApp, processJobs, resetDb, testContext, type TestCtx } from './helpers';
import { scenario, type Tab } from './scenario';

/**
 * From quotation to delivery: confirming an order (address, billing, payment
 * route, purchase order), its documents, the first-sample sign-off, shipments,
 * payment terms and the billing page.
 */
let ctx: TestCtx;
let app: Express;
let s: ReturnType<typeof scenario>;
const C = BASE.client;
const S = BASE.staff;

const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const address = {
  label: 'Factory',
  line1: '12 Mill Road',
  city: 'Pune',
  region: 'MH',
  postalCode: '411001',
  country: 'IN',
  isDefault: true,
};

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

const order = async (b: Tab, id: string) => (await b.get(`${C}/orders/${id}`).expect(200)).body;
const clientUpload = async (b: Tab, buf: Buffer, name: string) => (await b.upload(buf, name).expect(201)).body.file.id as string;
async function staffUpload(staff: Tab, orderId: string, buf: Buffer, name: string) {
  return (await staff.uploadTo(`${S}/files`, buf, name, { orderId }).expect(201)).body.file.id as string;
}

describe('confirming an order', () => {
  it('records where it ships, who is billed, how it is paid and the purchase order', async () => {
    const b = await s.verifiedCustomer();
    const job = await s.quotedJob(b);
    const addressId = (await b.post(`${C}/account/addresses`, address).expect(201)).body.address.id as string;
    const poFile = await clientUpload(b, PDF, 'PO-7781.pdf');

    // A purchase order needs its number.
    await b.post(`${C}/quotes/${job.quoteId}/accept`, { acceptTerms: true, paymentRoute: 'PURCHASE_ORDER' }).expect(400);
    // Online payment is refused while no payment provider is connected.
    const online = await b.post(`${C}/quotes/${job.quoteId}/accept`, { acceptTerms: true, paymentRoute: 'ONLINE' }).expect(400);
    expect(online.body.error.message).toMatch(/not available yet/);
    expect(await ctx.db.order.count()).toBe(0);

    const placed = (
      await b
        .post(`${C}/quotes/${job.quoteId}/accept`, {
          acceptTerms: true,
          paymentRoute: 'PURCHASE_ORDER',
          poNumber: 'PO-7781',
          poFileId: poFile,
          shippingAddressId: addressId,
          deliveryNote: 'Gate 2, weekdays 9 to 5',
          billing: { companyName: 'Verma Devices Pvt Ltd', taxId: '27ABCDE1234F1Z5', email: 'accounts@verma.example' },
        })
        .expect(201)
    ).body.order;
    expect(placed).toMatchObject({
      paymentRoute: 'PURCHASE_ORDER',
      poNumber: 'PO-7781',
      deliveryNote: 'Gate 2, weekdays 9 to 5',
      shippingAddress: {
        name: 'Nisha Verma',
        line1: '12 Mill Road',
        city: 'Pune',
        country: 'IN',
        phone: '+91 98765 43210',
        label: 'Factory',
      },
      billing: { companyName: 'Verma Devices Pvt Ltd', taxId: '27ABCDE1234F1Z5', email: 'accounts@verma.example', country: 'IN' },
    });

    const full = await order(b, placed.id);
    expect(full.documents).toEqual([
      expect.objectContaining({ kind: 'PURCHASE_ORDER', title: 'Purchase order PO-7781', fileName: 'PO-7781.pdf', fromCustomer: true }),
    ]);
    expect(full.deliveryEditable).toBe(true);
    expect(full.bankDetails).toBe('');

    // The address was copied: editing the address book later does not rewrite the order.
    await b.patch(`${C}/account/addresses/${addressId}`, { ...address, line1: '99 New Street' }).expect(200);
    expect((await order(b, placed.id)).order.shippingAddress.line1).toBe('12 Mill Road');
  });

  it('fills in billing from the account, and refuses another company’s address or file', async () => {
    const b = await s.verifiedCustomer();
    const job = await s.quotedJob(b);
    const other = await s.customer({ email: 'other@example.com', companyName: 'Other Co' });
    const theirAddress = (await other.post(`${C}/account/addresses`, address).expect(201)).body.address.id;
    const theirFile = await clientUpload(other, PDF, 'their-po.pdf');

    await b.post(`${C}/quotes/${job.quoteId}/accept`, { acceptTerms: true, shippingAddressId: theirAddress }).expect(404);
    await b.post(`${C}/quotes/${job.quoteId}/accept`, { acceptTerms: true, poFileId: theirFile }).expect(404);
    expect(await ctx.db.order.count()).toBe(0);

    const placed = (await b.post(`${C}/quotes/${job.quoteId}/accept`, { acceptTerms: true }).expect(201)).body.order;
    expect(placed.billing).toMatchObject({ companyName: 'Verma Devices', email: 'nisha@example.com', country: 'IN' });
    expect(placed.shippingAddress).toBeNull();
    expect(placed.paymentRoute).toBeNull();
  });

  it('lets the customer set the delivery address later, until the goods are packed', async () => {
    const { b, orderId } = await s.placedOrder();
    const typed = { name: 'Stores, Verma Devices', line1: 'Plot 4, MIDC', city: 'Pune', country: 'in', phone: '+91 20 5555 0100' };
    await b.patch(`${C}/orders/${orderId}/delivery`, {}).expect(400);
    await b.patch(`${C}/orders/${orderId}/delivery`, { shippingAddress: typed, deliveryNote: 'Call before delivery' }).expect(200);
    expect((await order(b, orderId)).order).toMatchObject({
      shippingAddress: { line1: 'Plot 4, MIDC', country: 'IN' },
      deliveryNote: 'Call before delivery',
    });

    const pm = await s.staff('PRODUCTION_MANAGER');
    await pm.patch(`${S}/orders/${orderId}/status`, { status: 'READY_TO_DISPATCH' }).expect(200);
    expect((await order(b, orderId)).deliveryEditable).toBe(false);
    await b.patch(`${C}/orders/${orderId}/delivery`, { deliveryNote: 'Too late' }).expect(409);

    const stranger = await s.customer({ email: 'other@example.com', companyName: 'Other Co' });
    await stranger.patch(`${C}/orders/${orderId}/delivery`, { deliveryNote: 'x' }).expect(404);
  });
});

describe('order documents', () => {
  it('stores a staff upload under the customer’s company so only they can open it', async () => {
    const { b, orderId } = await s.placedOrder();
    const pm = await s.staff('PRODUCTION_MANAGER');
    await pm.uploadTo(`${S}/files`, PDF, 'invoice.pdf', {}).expect(400); // no order named
    const invoice = await staffUpload(pm, orderId, PDF, 'INV-0042.pdf');
    const costing = await staffUpload(pm, orderId, PDF, 'costing.pdf');
    await pm.post(`${S}/orders/${orderId}/documents`, { fileId: invoice, kind: 'INVOICE', title: 'Invoice INV-0042' }).expect(201);
    await pm
      .post(`${S}/orders/${orderId}/documents`, { fileId: costing, kind: 'OTHER', title: 'Internal costing', visibleToCustomer: false })
      .expect(201);

    const mine = await order(b, orderId);
    expect(mine.documents.map((d: any) => d.title)).toEqual(['Invoice INV-0042']);
    expect(mine.order.timeline.at(-1)).toMatchObject({ title: 'Invoice added', note: 'Invoice INV-0042' });
    await b.get(`${C}/files/${invoice}/content`).expect(200);
    const staffView = (await pm.get(`${S}/orders/${orderId}`).expect(200)).body;
    expect(staffView.documents).toHaveLength(2);
    expect(staffView.company.name).toBe('Verma Devices');

    const stranger = await s.customer({ email: 'other@example.com', companyName: 'Other Co' });
    await stranger.get(`${C}/files/${invoice}/content`).expect(404);
    await stranger.get(`${C}/orders/${orderId}`).expect(404);

    // A file from another company cannot be attached to this order.
    const theirs = await clientUpload(stranger, PDF, 'theirs.pdf');
    await pm.post(`${S}/orders/${orderId}/documents`, { fileId: theirs, kind: 'INVOICE', title: 'Wrong file' }).expect(404);
    // Roles without order management cannot add documents.
    const sales = await s.staff('SALES');
    await sales.post(`${S}/orders/${orderId}/documents`, { fileId: invoice, kind: 'INVOICE', title: 'Nope' }).expect(403);
  });

  it('lets the customer add their purchase order later, and keeps it', async () => {
    const { b, orderId } = await s.placedOrder();
    const po = await clientUpload(b, PDF, 'po.pdf');
    const docId = (await b.post(`${C}/orders/${orderId}/documents`, { fileId: po, kind: 'PURCHASE_ORDER' }).expect(201)).body.id;
    await b.post(`${C}/orders/${orderId}/documents`, { fileId: po, kind: 'INVOICE' }).expect(400); // customers do not issue invoices
    expect((await order(b, orderId)).documents[0]).toMatchObject({ kind: 'PURCHASE_ORDER', fromCustomer: true });

    const pm = await s.staff('PRODUCTION_MANAGER');
    await pm.del(`${S}/documents/${docId}`).expect(409);
    // A file that is part of an order can no longer be deleted from the account.
    await b.del(`${C}/files/${po}`).expect(409);
  });
});

describe('first-sample sign-off', () => {
  it('hands the order to the customer, takes a request for changes, and releases production on approval', async () => {
    const { b, orderId, requestId } = await s.placedOrder();
    const fin = await s.staff('FINANCE');
    await fin.post(`${S}/orders/${orderId}/payments`, { amount: 100300, method: 'bank_transfer' }).expect(201);
    const pm = await s.staff('PRODUCTION_MANAGER');

    await pm.post(`${S}/orders/${orderId}/samples`, { note: 'Check the snap fit and the surface.' }).expect(400); // nothing to look at
    await pm.post(`${S}/orders/${orderId}/samples`, { note: 'Look', videoUrl: 'http://example.com/v' }).expect(400); // not https
    const photo = await staffUpload(pm, orderId, PNG, 'sample-1.png');
    const first = (
      await pm
        .post(`${S}/orders/${orderId}/samples`, {
          note: 'Check the snap fit and the surface.',
          videoUrl: 'https://video.example.com/sample-1',
          fileIds: [photo],
        })
        .expect(201)
    ).body;
    expect(first.round).toBe(1);
    await pm.post(`${S}/orders/${orderId}/samples`, { note: 'Again', videoUrl: 'https://video.example.com/x' }).expect(409); // still waiting

    let o = await order(b, orderId);
    expect(o.order.status).toBe('SAMPLE_APPROVAL');
    expect(o.track).toMatchObject({ stop: 'production', turn: 'you', move: 'approve_sample' });
    expect(o.samples).toHaveLength(1);
    expect(o.samples[0]).toMatchObject({ round: 1, status: 'WAITING', videoUrl: 'https://video.example.com/sample-1' });
    expect(o.samples[0].media).toEqual([expect.objectContaining({ fileName: 'sample-1.png', kind: 'SAMPLE_MEDIA' })]);
    expect(o.documents).toEqual([]); // sample media is shown with the sample, not in the document list
    await b.get(`${C}/files/${photo}/content`).expect(200);
    expect((await b.get(`${C}/jobs?view=you`)).body.jobs[0]).toMatchObject({ id: requestId, track: { move: 'approve_sample' } });
    await processJobs(ctx);
    expect(ctx.mailer.sent.some((m) => m.to === 'nisha@example.com' && m.subject.includes('first sample is ready'))).toBe(true);

    // Changes need a reason; the order then waits on CADLETE, not on the customer.
    await b.post(`${C}/orders/${orderId}/samples/${first.id}/decision`, { decision: 'changes' }).expect(400);
    await b
      .post(`${C}/orders/${orderId}/samples/${first.id}/decision`, { decision: 'changes', note: 'Snap fit is too loose.' })
      .expect(200);
    await b.post(`${C}/orders/${orderId}/samples/${first.id}/decision`, { decision: 'approve' }).expect(409);
    o = await order(b, orderId);
    expect(o.order.status).toBe('SAMPLE_APPROVAL');
    expect(o.track).toMatchObject({ stop: 'production', turn: 'cadlete' });
    expect(o.samples[0]).toMatchObject({ status: 'CHANGES_REQUESTED', customerNote: 'Snap fit is too loose.' });

    const second = (
      await pm
        .post(`${S}/orders/${orderId}/samples`, { note: 'Tighter snap fit.', videoUrl: 'https://video.example.com/sample-2' })
        .expect(201)
    ).body;
    expect(second.round).toBe(2);
    await b.post(`${C}/orders/${orderId}/samples/${second.id}/decision`, { decision: 'approve' }).expect(200);
    o = await order(b, orderId);
    expect(o.order.status).toBe('PRODUCTION_SCHEDULED');
    expect(o.track).toMatchObject({ stop: 'order', turn: 'cadlete' });
    expect(o.order.timeline.map((e: any) => e.title)).toEqual(
      expect.arrayContaining([
        'First sample ready for your approval',
        'Changes requested on sample 1',
        'Sample 2 ready for your approval',
        'Sample 2 approved',
      ]),
    );
    await processJobs(ctx);
    expect(ctx.mailer.sent.some((m) => m.subject.includes('sample 2 approved'))).toBe(true);
  });

  it('is decided only by the customer who owns the order', async () => {
    const { orderId } = await s.placedOrder();
    const pm = await s.staff('PRODUCTION_MANAGER');
    const sample = (
      await pm.post(`${S}/orders/${orderId}/samples`, { note: 'Please check.', videoUrl: 'https://video.example.com/1' }).expect(201)
    ).body;
    const stranger = await s.verifiedCustomer({ email: 'other@example.com', companyName: 'Other Co' });
    await stranger.post(`${C}/orders/${orderId}/samples/${sample.id}/decision`, { decision: 'approve' }).expect(404);
    expect((await ctx.db.orderSample.findUniqueOrThrow({ where: { id: sample.id } })).status).toBe('WAITING');
  });
});

describe('shipments', () => {
  it('records the carrier and tracking, marks the order shipped and tells the customer', async () => {
    const { b, orderId } = await s.placedOrder();
    const pm = await s.staff('PRODUCTION_MANAGER');
    await pm.post(`${S}/orders/${orderId}/shipments`, { carrier: 'DHL', trackingUrl: 'javascript:alert(1)' }).expect(400);
    const id = (
      await pm
        .post(`${S}/orders/${orderId}/shipments`, {
          carrier: 'DHL Express',
          trackingNumber: '1234567890',
          trackingUrl: 'https://www.dhl.com/track?id=1234567890',
          note: '2 cartons',
        })
        .expect(201)
    ).body.id;

    let o = await order(b, orderId);
    expect(o.order.status).toBe('SHIPPED');
    expect(o.track).toMatchObject({ stop: 'delivery', turn: 'cadlete', headline: 'On its way to you' });
    expect(o.shipments).toEqual([expect.objectContaining({ carrier: 'DHL Express', trackingNumber: '1234567890', deliveredAt: null })]);
    expect(o.order.timeline.at(-1)).toMatchObject({
      title: 'Shipped',
      note: 'Sent with DHL Express, tracking number 1234567890. 2 cartons',
    });
    await processJobs(ctx);
    const mail = ctx.mailer.sent.find((m) => m.subject.includes('on its way'));
    expect(mail?.text).toContain('https://www.dhl.com/track?id=1234567890');

    await pm.patch(`${S}/shipments/${id}`, { deliveredAt: '2020-01-01T00:00:00Z' }).expect(400); // before dispatch
    await pm.patch(`${S}/shipments/${id}`, { deliveredAt: new Date(Date.now() + 1000).toISOString() }).expect(200);
    o = await order(b, orderId);
    expect(o.shipments[0].deliveredAt).not.toBeNull();
  });
});

describe('payment terms and billing', () => {
  it('lets finance waive the advance for one order, which hands the job back to CADLETE', async () => {
    const { b, orderId } = await s.placedOrder();
    expect((await order(b, orderId)).track).toMatchObject({ turn: 'you', move: 'pay' });

    const eng = await s.staff('ENGINEER');
    await eng.patch(`${S}/orders/${orderId}/terms`, { amountDueNow: 0, note: 'Credit terms agreed' }).expect(403);
    const fin = await s.staff('FINANCE');
    await fin.patch(`${S}/orders/${orderId}/terms`, { amountDueNow: 999999999, note: 'Too much' }).expect(400);
    await fin.patch(`${S}/orders/${orderId}/terms`, { amountDueNow: 0, note: 'Net 30 against PO, agreed with the customer.' }).expect(200);

    const o = await order(b, orderId);
    expect(o.order.amountDueNow).toBe('0.00');
    expect(o.track).toMatchObject({ stop: 'order', turn: 'cadlete' });
    expect(o.order.timeline.at(-1)).toMatchObject({ title: 'Payment terms updated', note: 'Net 30 against PO, agreed with the customer.' });
    const log = await ctx.db.auditLog.findFirst({ where: { action: 'order.terms_changed' } });
    expect(log?.data).toMatchObject({ from: '100300', to: '0.00' });
  });

  it('shows the company what it ordered, paid and owes, with its payments and invoices', async () => {
    const { b, orderId, order: placed } = await s.placedOrder();
    const fin = await s.staff('FINANCE');
    await fin.post(`${S}/orders/${orderId}/payments`, { amount: 40000, method: 'bank_transfer', reference: 'UTR-77' }).expect(201);
    const pm = await s.staff('PRODUCTION_MANAGER');
    const invoice = await staffUpload(pm, orderId, PDF, 'INV-0042.pdf');
    await pm.post(`${S}/orders/${orderId}/documents`, { fileId: invoice, kind: 'INVOICE', title: 'Invoice INV-0042' }).expect(201);
    const report = await staffUpload(pm, orderId, PDF, 'report.pdf');
    await pm
      .post(`${S}/orders/${orderId}/documents`, { fileId: report, kind: 'INSPECTION_REPORT', title: 'Inspection report' })
      .expect(201);

    const bill = (await b.get(`${C}/billing`).expect(200)).body;
    expect(bill.totals).toEqual([{ currency: 'INR', ordered: '100300.00', paid: '40000.00', dueNow: '60300.00', balance: '60300.00' }]);
    expect(bill.orders).toEqual([
      expect.objectContaining({ reference: placed.reference, paymentStatus: 'PARTIALLY_PAID', dueNow: '60300.00' }),
    ]);
    expect(bill.payments).toEqual([
      expect.objectContaining({
        amount: '40000.00',
        method: 'bank_transfer',
        reference: 'UTR-77',
        order: { id: orderId, reference: placed.reference },
      }),
    ]);
    // Only commercial documents belong on the billing page.
    expect(bill.documents.map((d: any) => d.kind)).toEqual(['INVOICE']);

    const stranger = await s.customer({ email: 'other@example.com', companyName: 'Other Co' });
    expect((await stranger.get(`${C}/billing`).expect(200)).body).toEqual({ totals: [], orders: [], payments: [], documents: [] });
  });
});
