import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { BASE, makeApp, resetDb, testContext, type TestCtx } from './helpers';
import { scenario } from './scenario';

/** Supplier routing: partner workshops and where each order is made. Internal only. */
let ctx: TestCtx;
let app: Express;
let s: ReturnType<typeof scenario>;
const C = BASE.client;
const S = BASE.staff;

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

const partner = {
  name: 'Shree Precision Works',
  city: 'Rajkot',
  country: 'in',
  services: ['cnc-machining', 'injection-molding'],
  contactName: 'Test Contact',
  email: 'works@example.com',
  ndaSigned: true,
  ndaUntil: '2027-12-31',
  rating: 4,
};

describe('suppliers', () => {
  it('production managers keep the supplier list; other roles only read it', async () => {
    const pm = await s.staff('PRODUCTION_MANAGER');
    const created = (await pm.post(`${S}/suppliers`, partner).expect(201)).body.supplier;
    expect(created).toMatchObject({ name: 'Shree Precision Works', country: 'IN', ndaSigned: true, ndaExpired: false });
    await pm.post(`${S}/suppliers`, { name: 'X' }).expect(400);
    await pm.put(`${S}/suppliers/${created.id}`, { ...partner, rating: 5, active: false }).expect(200);

    const sales = await s.staff('SALES');
    await sales.post(`${S}/suppliers`, { ...partner, name: 'Another' }).expect(403);
    expect((await sales.get(`${S}/suppliers?all=1`).expect(200)).body.suppliers).toHaveLength(1);
    // Inactive partners drop out of the default list and the service filter works.
    expect((await sales.get(`${S}/suppliers`).expect(200)).body.suppliers).toHaveLength(0);
    await pm.put(`${S}/suppliers/${created.id}`, { ...partner, active: true }).expect(200);
    expect((await sales.get(`${S}/suppliers?service=pcb-assembly`).expect(200)).body.suppliers).toHaveLength(0);
    expect((await sales.get(`${S}/suppliers?service=cnc-machining`).expect(200)).body.suppliers).toHaveLength(1);
  });

  it('routes an order to a partner without the customer ever seeing it', async () => {
    const { b, orderId } = await s.placedOrder();
    const pm = await s.staff('PRODUCTION_MANAGER');
    const sup = (await pm.post(`${S}/suppliers`, partner).expect(201)).body.supplier;

    // Production managers route work but do not see or record what a partner charges.
    await pm.put(`${S}/orders/${orderId}/routing`, { supplierId: sup.id, supplierCost: 50000 }).expect(403);
    const routed = (
      await pm
        .put(`${S}/orders/${orderId}/routing`, { supplierId: sup.id, supplierPo: 'CAD-PO-0001', supplierDueAt: '2026-11-20' })
        .expect(200)
    ).body.routing;
    expect(routed).toMatchObject({ madeBy: 'SUPPLIER', supplierPo: 'CAD-PO-0001', supplierDueAt: '2026-11-20' });
    expect(routed).not.toHaveProperty('supplierCost');

    const admin = await s.staff('ADMIN');
    await admin.put(`${S}/orders/${orderId}/routing`, { supplierId: sup.id, supplierCost: 50000, supplierCurrency: 'INR' }).expect(200);
    const staffView = (await admin.get(`${S}/orders/${orderId}`).expect(200)).body.routing;
    expect(staffView).toMatchObject({ supplierCost: '50000.00', supplierPo: 'CAD-PO-0001', supplier: { name: 'Shree Precision Works' } });
    expect((await pm.get(`${S}/orders/${orderId}`).expect(200)).body.routing).not.toHaveProperty('supplierCost');

    // Nothing about the partner reaches the customer.
    const mine = JSON.stringify((await b.get(`${C}/orders/${orderId}`).expect(200)).body);
    for (const leak of ['Shree', 'CAD-PO-0001', 'supplier', '50000']) expect(mine).not.toContain(leak);
    const list = JSON.stringify((await b.get(`${C}/orders`).expect(200)).body);
    expect(list).not.toContain('supplier');

    // Back to the factory clears the partner details.
    const back = (await pm.put(`${S}/orders/${orderId}/routing`, { supplierId: null }).expect(200)).body.routing;
    expect(back).toMatchObject({ madeBy: 'CADLETE', supplier: null, supplierPo: null, supplierDueAt: null });
  });

  it('refuses a partner that is not taking work', async () => {
    const { orderId } = await s.placedOrder();
    const pm = await s.staff('PRODUCTION_MANAGER');
    const sup = (await pm.post(`${S}/suppliers`, { ...partner, active: false }).expect(201)).body.supplier;
    await pm.put(`${S}/orders/${orderId}/routing`, { supplierId: sup.id }).expect(404);
  });
});
