import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { binaryStl, boxTriangles, dxfPlate, gerberSet, zipOf } from './fixtures/make';
import { browser, createStaff, makeApp, processJobs, resetDb, sessionToken, signIn, testContext, type TestCtx } from './helpers';

let ctx: TestCtx;
let app: Express;

beforeAll(async () => {
  ctx = testContext();
  app = makeApp(ctx);
});
afterAll(async () => {
  await ctx.db.$disconnect();
});
beforeEach(async () => {
  await resetDb(ctx);
  ctx.mailer.sent.length = 0;
});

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
const contact = { name: 'Asha Patel', email: 'Asha@Example.com', country: 'IN', company: 'Acme Robotics' };

async function pricedGuestRequest(b: ReturnType<typeof browser>, qty = 10) {
  const created = await b.post('/api/v1/quote-requests', { serviceSlug: '3d-printing' }).expect(201);
  const id = created.body.request.id as string;
  const up = await b.upload(binaryStl(boxTriangles(40, 30, 20)), 'bracket.stl').expect(201);
  await processJobs(ctx);
  await b
    .patch(`/api/v1/quote-requests/${id}`, { items: [{ fileId: up.body.file.id, name: 'Bracket', quantity: qty, configuration: fdm }] })
    .expect(200);
  return { id, fileId: up.body.file.id as string };
}

describe('guest instant quote journey (3D printing)', () => {
  it('uploads, analyses, prices and submits without an account', async () => {
    const b = browser(app);
    const { id, fileId } = await pricedGuestRequest(b);

    const file = await b.get(`/api/v1/files/${fileId}`).expect(200);
    expect(file.body.file.status).toBe('READY');
    expect(file.body.file.analysis.metrics.volumeMm3).toBe(24000);
    expect(file.body.file).not.toHaveProperty('storageKey');

    const preview = await b.get(`/api/v1/files/${fileId}/preview/mesh`).expect(200);
    expect(preview.headers['cache-control']).toContain('no-store');
    expect(preview.body.subarray(0, 4).toString()).toBe('CDM1');

    const price = await b.post(`/api/v1/quote-requests/${id}/price`, { country: 'IN' }).expect(200);
    expect(price.body.state).toBe('priced');
    expect(price.body.outcome).toMatchObject({ mode: 'INSTANT', total: '4907.74', isDemoPricing: true });
    expect(JSON.stringify(price.body)).not.toMatch(/unitCost|marginPct|costLines|internalCost/);

    const sub = await b.post(`/api/v1/quote-requests/${id}/submit`, { contact, consent: true }).expect(200);
    expect(sub.body.request.status).toBe('QUOTE_SENT');
    expect(sub.body.request.quotes[0].version).toMatchObject({ kind: 'INSTANT', grandTotal: '4907.74', taxTotal: '748.64' });
    expect(JSON.stringify(sub.body)).not.toMatch(/unitCost|internalCost|calculation|confidenceScore/);

    const lead = await ctx.db.lead.findUniqueOrThrow({ where: { email: 'asha@example.com' } });
    expect(lead).toMatchObject({ name: 'Asha Patel', companyName: 'Acme Robotics', country: 'IN' });
    const version = await ctx.db.quoteVersion.findFirstOrThrow({ include: { lineItems: true } });
    expect(version.pricingRuleVersionIds).toHaveLength(1);
    expect(version.internalCostTotal?.toFixed(2)).toBe('3242.99');
    expect(version.lineItems[0]!.unitCost?.toFixed(4)).toBe('324.2987');

    await processJobs(ctx);
    expect(ctx.mailer.sent.map((m) => m.subject)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('We received your request'),
        expect.stringContaining('[Portal] New 3D Printing request'),
      ]),
    );
  });

  it('cannot resubmit or edit a submitted request', async () => {
    const b = browser(app);
    const { id } = await pricedGuestRequest(b);
    await b.post(`/api/v1/quote-requests/${id}/submit`, { contact, consent: true }).expect(200);
    await b.post(`/api/v1/quote-requests/${id}/submit`, { contact, consent: true }).expect(409);
    await b.patch(`/api/v1/quote-requests/${id}`, { description: 'changed' }).expect(409);
  });

  it('routes an open mesh to engineering review and creates no quote', async () => {
    const b = browser(app);
    const id = (await b.post('/api/v1/quote-requests', { serviceSlug: '3d-printing' })).body.request.id;
    const up = await b.upload(binaryStl(boxTriangles(20, 20, 20, [0, 0, 0], true)), 'open.stl').expect(201);
    await processJobs(ctx);
    await b.patch(`/api/v1/quote-requests/${id}`, { items: [{ fileId: up.body.file.id, name: 'Open', quantity: 1, configuration: fdm }] });
    const sub = await b.post(`/api/v1/quote-requests/${id}/submit`, { contact, consent: true }).expect(200);
    expect(sub.body.request.status).toBe('UNDER_ENGINEERING_REVIEW');
    expect(sub.body.request.quotes).toHaveLength(0);
    const activity = await ctx.db.crmActivity.findFirstOrThrow({ where: { quoteRequestId: id } });
    expect(activity.data).toBeTruthy(); // the automatic attempt is kept for the engineer
  });

  it('waits for analysis before submitting', async () => {
    const b = browser(app);
    const id = (await b.post('/api/v1/quote-requests', { serviceSlug: '3d-printing' })).body.request.id;
    const up = await b.upload(binaryStl(boxTriangles(20, 20, 20)), 'p.stl').expect(201);
    await b.patch(`/api/v1/quote-requests/${id}`, { items: [{ fileId: up.body.file.id, name: 'P', quantity: 1, configuration: fdm }] });
    expect((await b.post(`/api/v1/quote-requests/${id}/price`)).body.state).toBe('files_processing');
    await b.post(`/api/v1/quote-requests/${id}/submit`, { contact, consent: true }).expect(409);
  });
});

describe('laser cutting and PCB journeys', () => {
  it('prices a DXF laser-cut part', async () => {
    const b = browser(app);
    const id = (await b.post('/api/v1/quote-requests', { serviceSlug: 'laser-cutting' })).body.request.id;
    const up = await b.upload(dxfPlate(), 'plate.dxf').expect(201);
    await processJobs(ctx);
    const defaults = (await b.get(`/api/v1/quote-requests/${id}/item-defaults?fileId=${up.body.file.id}`)).body.defaults;
    expect(defaults.unitsConfirmed).toBe(true); // DXF declared millimetres
    await b.patch(`/api/v1/quote-requests/${id}`, {
      items: [{ fileId: up.body.file.id, name: 'Plate', quantity: 10, configuration: defaults }],
    });
    const price = await b.post(`/api/v1/quote-requests/${id}/price`).expect(200);
    expect(price.body.outcome.mode).toBe('INSTANT');
  });

  it('pre-fills PCB options from the Gerbers and prices the board', async () => {
    const b = browser(app);
    const id = (await b.post('/api/v1/quote-requests', { serviceSlug: 'pcb-fabrication' })).body.request.id;
    const up = await b.upload(await zipOf(gerberSet()), 'board.zip').expect(201);
    expect(up.body.file.format.key).toBe('gerber-zip');
    await processJobs(ctx);
    const defaults = (await b.get(`/api/v1/quote-requests/${id}/item-defaults?fileId=${up.body.file.id}`)).body.defaults;
    expect(defaults).toMatchObject({ layers: 2, widthMm: 50, heightMm: 30 });
    await b.patch(`/api/v1/quote-requests/${id}`, {
      items: [{ fileId: up.body.file.id, name: 'Board', quantity: 50, configuration: defaults }],
    });
    const price = await b.post(`/api/v1/quote-requests/${id}/price`).expect(200);
    expect(price.body.outcome.mode).toBe('INSTANT');
    expect((await b.get(`/api/v1/files/${up.body.file.id}/preview/pcb-top`)).headers['content-security-policy']).toContain(
      "default-src 'none'",
    );
  });
});

describe('engineer-reviewed and manual services', () => {
  it('validates required answers and routes to review with no price', async () => {
    const b = browser(app);
    const id = (await b.post('/api/v1/quote-requests', { serviceSlug: 'injection-molding' })).body.request.id;
    const up = await b.upload(binaryStl(boxTriangles(30, 30, 10)), 'housing.stl').expect(201);
    await processJobs(ctx);
    await b.patch(`/api/v1/quote-requests/${id}`, {
      items: [{ fileId: up.body.file.id, name: 'Housing', quantity: 1000, configuration: {} }],
      options: { material: 'ABS' },
    });
    const missing = await b.post(`/api/v1/quote-requests/${id}/submit`, { contact, consent: true }).expect(400);
    expect(JSON.stringify(missing.body)).toContain('annualVolume');
    await b.patch(`/api/v1/quote-requests/${id}`, { options: { material: 'ABS', annualVolume: 20000, cavities: '2' } });
    const ok = await b.post(`/api/v1/quote-requests/${id}/submit`, { contact, consent: true }).expect(200);
    expect(ok.body.request).toMatchObject({ status: 'UNDER_ENGINEERING_REVIEW', mode: 'ESTIMATE_REVIEW' });
  });

  it('accepts a project with no file at all for product development', async () => {
    const b = browser(app);
    const id = (await b.post('/api/v1/quote-requests', { serviceSlug: 'product-development' })).body.request.id;
    await b.patch(`/api/v1/quote-requests/${id}`, { options: { stage: 'Just an idea', disciplines: ['Mechanical design', 'PCB design'] } });
    const ok = await b
      .post(`/api/v1/quote-requests/${id}/submit`, { contact, consent: true, description: 'A smart pet feeder with an app.' })
      .expect(200);
    expect(ok.body.request).toMatchObject({ status: 'NEW', mode: 'MANUAL' });
  });

  it('falls back to engineering review when no allowed pricing exists', async () => {
    const strict = testContext({ ALLOW_DEMO_PRICING: 'false' });
    const strictApp = makeApp(strict);
    const b = browser(strictApp);
    const svc = await b.get('/api/v1/services/3d-printing').expect(200);
    expect(svc.body.service.instantAvailable).toBe(false);
    const { id } = await pricedGuestRequest(b);
    const price = await b.post(`/api/v1/quote-requests/${id}/price`).expect(200);
    expect(price.body.state).toBe('review_only');
    await strict.db.$disconnect();
  });
});

describe('upload validation', () => {
  it('rejects unsupported extensions and renamed files', async () => {
    const b = browser(app);
    await b.upload(Buffer.from('MZ fake exe'), 'tool.exe').expect(415);
    const renamed = await b.upload(Buffer.from('%PDF-1.7 not an stl'), 'part.stl').expect(415);
    expect(renamed.body.error.code).toBe('content_mismatch');
    await b.upload(Buffer.alloc(0), 'empty.stl').expect(422);
  });

  it('enforces the size limit while streaming', async () => {
    const small = testContext({ MAX_UPLOAD_MB: '0.001' });
    const b = browser(makeApp(small));
    const res = await b.upload(binaryStl(boxTriangles(10, 10, 10, [0, 0, 0]).concat(boxTriangles(5, 5, 5))), 'p.stl');
    expect(res.status).toBe(413);
    await small.db.$disconnect();
  });

  it('classifies a non-Gerber ZIP as a plain archive', async () => {
    const b = browser(app);
    const up = await b.upload(await zipOf({ 'notes.txt': 'hello' }), 'docs.zip').expect(201);
    expect(up.body.file).toMatchObject({ status: 'STORED', format: { key: 'archive' } });
  });
});

describe('security', () => {
  it('blocks state-changing requests without the CSRF header or from a foreign origin', async () => {
    const supertest = (await import('supertest')).default;
    await supertest(app).post('/api/v1/quote-requests').send({ serviceSlug: '3d-printing' }).expect(403);
    await supertest(app)
      .post('/api/v1/quote-requests')
      .set('X-Requested-With', 'cadlete-portal')
      .set('Origin', 'https://evil.example')
      .send({ serviceSlug: '3d-printing' })
      .expect(403);
  });

  it('isolates guests from each other (IDOR on requests, files, previews, downloads, quotes)', async () => {
    const owner = browser(app);
    const { id, fileId } = await pricedGuestRequest(owner);
    const sub = await owner.post(`/api/v1/quote-requests/${id}/submit`, { contact, consent: true });
    const quoteId = sub.body.request.quotes[0].id;
    const attacker = browser(app);
    await attacker.post('/api/v1/quote-requests', { serviceSlug: '3d-printing' }); // attacker has their own guest workspace
    for (const url of [
      `/api/v1/quote-requests/${id}`,
      `/api/v1/files/${fileId}`,
      `/api/v1/files/${fileId}/content`,
      `/api/v1/files/${fileId}/preview/mesh`,
      `/api/v1/quotes/${quoteId}`,
    ]) {
      await attacker.get(url).expect(404);
    }
    // ...and cannot attach someone else's file to their own request.
    const own = (await attacker.post('/api/v1/quote-requests', { serviceSlug: '3d-printing' })).body.request.id;
    await attacker
      .patch(`/api/v1/quote-requests/${own}`, { items: [{ fileId, name: 'stolen', quantity: 1, configuration: {} }] })
      .expect(404);
    expect((await attacker.get('/api/v1/quotes')).body.quotes).toHaveLength(0);
  });

  it('isolates registered customers from each other', async () => {
    const alice = browser(app);
    await alice.post('/api/v1/auth/register', { name: 'Alice', email: 'alice@example.com', password: 'Correct-horse-1' }).expect(201);
    const { id, fileId } = await pricedGuestRequest(alice);
    const bob = browser(app);
    await bob.post('/api/v1/auth/register', { name: 'Bob', email: 'bob@example.com', password: 'Correct-horse-2' }).expect(201);
    await bob.get(`/api/v1/quote-requests/${id}`).expect(404);
    await bob.get(`/api/v1/files/${fileId}/content`).expect(404);
    expect((await bob.get('/api/v1/quote-requests')).body.requests).toHaveLength(0);
  });

  it('keeps customers out of the staff and admin routes, and staff out of what their role does not allow', async () => {
    const customer = browser(app);
    await customer.post('/api/v1/auth/register', { name: 'Cee', email: 'c@example.com', password: 'Correct-horse-3' });
    // Not signed in to the staff console at all: anonymous there.
    await browser(app, 'staff').get('/api/v1/staff/quote-requests').expect(401);
    await browser(app, 'admin').get('/api/v1/admin/pricing').expect(401);

    const sales = await signIn(app, 'staff', await createStaff(ctx, 'SALES'));
    await sales.get('/api/v1/staff/quote-requests').expect(200);
    await sales.get('/api/v1/staff/approvals').expect(403); // SALES lacks quotes:approve
    // Pricing and settings do not exist in the staff slice of the API.
    await sales.get('/api/v1/staff/pricing').expect(404);
    await sales.put('/api/v1/staff/settings/commercial', { taxRules: [], untaxedNote: 'x' }).expect(404);
  });

  it('shows internal costs only to roles allowed to see them', async () => {
    const g = browser(app);
    const { id } = await pricedGuestRequest(g);
    await g.post(`/api/v1/quote-requests/${id}/submit`, { contact, consent: true });
    const sales = await createStaff(ctx, 'SALES');
    const eng = await createStaff(ctx, 'ENGINEER');
    const s = await signIn(app, 'staff', sales);
    const e = await signIn(app, 'staff', eng);
    const asSales = await s.get(`/api/v1/staff/quote-requests/${id}`).expect(200);
    const asEng = await e.get(`/api/v1/staff/quote-requests/${id}`).expect(200);
    expect(JSON.stringify(asSales.body)).not.toMatch(/internalCostTotal|costLines/);
    expect(asEng.body.request.quotes[0].versions[0].internalCostTotal).toBe('3242.99');
  });

  it('locks an account after repeated failed logins without revealing which emails exist', async () => {
    const b = browser(app);
    await b.post('/api/v1/auth/register', { name: 'Lee', email: 'lock@example.com', password: 'Correct-horse-4' });
    const unknown = await browser(app).post('/api/v1/auth/login', { email: 'nobody@example.com', password: 'x' });
    const wrong = await browser(app).post('/api/v1/auth/login', { email: 'lock@example.com', password: 'x' });
    expect(unknown.status).toBe(401);
    expect(wrong.body.error.code).toBe(unknown.body.error.code);
    for (let i = 0; i < 8; i++) await browser(app).post('/api/v1/auth/login', { email: 'lock@example.com', password: 'wrong' });
    const locked = await browser(app).post('/api/v1/auth/login', { email: 'lock@example.com', password: 'Correct-horse-4' });
    expect(locked.status).toBe(429);
  });

  it('stores only hashed session tokens and revokes them on logout', async () => {
    const b = browser(app);
    const reg = await b.post('/api/v1/auth/register', { name: 'Hal', email: 'h@example.com', password: 'Correct-horse-5' });
    const cookie = sessionToken(reg, 'client');
    expect(await ctx.db.session.count({ where: { id: cookie } })).toBe(0);
    expect(String(reg.headers['set-cookie'])).toMatch(/HttpOnly/i);
    await b.post('/api/v1/auth/logout').expect(200);
    expect((await b.get('/api/v1/auth/me')).body.authenticated).toBe(false);
  });
});

describe('accounts', () => {
  it('claims guest uploads and requests when the visitor registers', async () => {
    const b = browser(app);
    const { id, fileId } = await pricedGuestRequest(b);
    await b
      .post('/api/v1/auth/register', { name: 'Ravi', email: 'ravi@example.com', password: 'Correct-horse-6', companyName: 'Ravi Labs' })
      .expect(201);
    const company = await ctx.db.company.findFirstOrThrow({ where: { name: 'Ravi Labs' } });
    expect(await ctx.db.quoteRequest.findUniqueOrThrow({ where: { id } })).toMatchObject({ companyId: company.id, guestId: null });
    expect(await ctx.db.fileAsset.findUniqueOrThrow({ where: { id: fileId } })).toMatchObject({ companyId: company.id, guestId: null });
    await b.get(`/api/v1/quote-requests/${id}`).expect(200);
  });

  it('verifies email and resets passwords with single-use tokens', async () => {
    const b = browser(app);
    await b.post('/api/v1/auth/register', { name: 'Vic', email: 'v@example.com', password: 'Correct-horse-7' });
    await processJobs(ctx);
    const verifyLink = ctx.mailer.sent.find((m) => m.subject.includes('Confirm'))!.text.match(/token=([\w-]+)/)![1]!;
    await b.post('/api/v1/auth/verify-email', { token: verifyLink }).expect(200);
    await b.post('/api/v1/auth/verify-email', { token: verifyLink }).expect(400);
    expect((await b.get('/api/v1/auth/me')).body.user.emailVerified).toBe(true);

    await browser(app).post('/api/v1/auth/password-reset/request', { email: 'v@example.com' }).expect(200);
    await browser(app).post('/api/v1/auth/password-reset/request', { email: 'ghost@example.com' }).expect(200);
    await processJobs(ctx);
    const reset = ctx.mailer.sent.find((m) => m.subject.includes('Reset'))!.text.match(/token=([\w-]+)/)![1]!;
    await browser(app).post('/api/v1/auth/password-reset/confirm', { token: reset, password: 'New-password-77' }).expect(200);
    expect((await b.get('/api/v1/auth/me')).body.authenticated).toBe(false); // old session revoked
    await browser(app).post('/api/v1/auth/login', { email: 'v@example.com', password: 'New-password-77' }).expect(200);
  });
});

describe('pricing console', () => {
  it('versions pricing, keeps published versions immutable and keeps issued quotes unchanged', async () => {
    const g = browser(app);
    const { id } = await pricedGuestRequest(g);
    await g.post(`/api/v1/quote-requests/${id}/submit`, { contact, consent: true });
    const quoteBefore = await ctx.db.quoteVersion.findFirstOrThrow();

    const a = await signIn(app, 'admin', await createStaff(ctx, 'ADMIN'));
    const list = await a.get('/api/v1/admin/pricing').expect(200);
    const v1 = list.body.services.find((s: any) => s.slug === '3d-printing').versions[0];
    await a.put(`/api/v1/admin/pricing/3d-printing/versions/${v1.id}`, { params: {} }).expect(409);

    const draft = await a.post('/api/v1/admin/pricing/3d-printing/versions', { basedOnVersionId: v1.id }).expect(201);
    const params = (await a.get(`/api/v1/admin/pricing/3d-printing/versions/${draft.body.version.id}`)).body.version.params;
    await a
      .put(`/api/v1/admin/pricing/3d-printing/versions/${draft.body.version.id}`, { params: { ...params, marginPct: -5 } })
      .expect(400);
    await a
      .put(`/api/v1/admin/pricing/3d-printing/versions/${draft.body.version.id}`, { params: { ...params, marginPct: 50 } })
      .expect(200);
    const pub = await a
      .post(`/api/v1/admin/pricing/3d-printing/versions/${draft.body.version.id}/publish`, { confirmRealRates: true })
      .expect(200);
    expect(pub.body.version).toMatchObject({ status: 'PUBLISHED', isDemo: false, version: 2 });

    const quoteAfter = await ctx.db.quoteVersion.findFirstOrThrow({ where: { id: quoteBefore.id } });
    expect(quoteAfter.grandTotal.toFixed(2)).toBe(quoteBefore.grandTotal.toFixed(2));

    const g2 = browser(app);
    const second = await pricedGuestRequest(g2);
    const price = await g2.post(`/api/v1/quote-requests/${second.id}/price`).expect(200);
    expect(price.body.outcome).toMatchObject({ pricingVersion: 2, isDemoPricing: false });
    expect(await ctx.db.auditLog.count({ where: { action: 'pricing.version_published' } })).toBe(1);
  });
});
