import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import supertest from 'supertest';
import { CSRF_HEADER, CSRF_VALUE } from '@cadlete/shared';
import {
  BASE,
  ORIGINS,
  browser,
  createStaff,
  makeApp,
  processJobs,
  resetDb,
  sessionToken,
  signIn,
  testContext,
  type TestCtx,
} from './helpers';
import { loadConfig } from '../src/config';

/**
 * The client app, the staff console and the admin console are separate
 * entities. These tests pin down what "separate" means at the API: each app
 * has its own origin, its own sign-in and its own session, and nothing held
 * by one app works in another.
 */
let ctx: TestCtx;
let app: Express;

beforeAll(() => {
  ctx = testContext();
  app = makeApp(ctx);
});
afterAll(() => ctx.db.$disconnect());
beforeEach(() => resetDb(ctx, { demoPricing: false }));

const customer = { name: 'Dana Customer', email: 'dana@example.com', password: 'Correct-horse-11' };

describe('each app can only use its own slice of the API', () => {
  it('refuses requests whose Origin is another app, the website or an unknown site', async () => {
    const foreign = [ORIGINS.client, 'http://localhost:4321', 'https://evil.example', 'null'];
    for (const origin of foreign) {
      const read = await supertest(app).get(`${BASE.staff}/auth/me`).set('Origin', origin);
      expect(read.status, `GET from ${origin}`).toBe(403);
      expect(read.body.error.code).toBe('origin_not_allowed');
      expect(read.headers['access-control-allow-origin']).toBeUndefined();

      const write = await supertest(app)
        .post(`${BASE.admin}/auth/login`)
        .set('Origin', origin)
        .set(CSRF_HEADER, CSRF_VALUE)
        .send({ email: 'a@b.co', password: 'x' });
      expect(write.status, `POST from ${origin}`).toBe(403);
    }
    // The staff console is equally shut out of the customer routes and the admin routes.
    await supertest(app).get(`${BASE.client}/auth/me`).set('Origin', ORIGINS.staff).expect(403);
    await supertest(app).get(`${BASE.admin}/auth/me`).set('Origin', ORIGINS.staff).expect(403);
  });

  it('answers CORS for the matching app only', async () => {
    const ok = await supertest(app).get(`${BASE.staff}/auth/me`).set('Origin', ORIGINS.staff).expect(200);
    expect(ok.headers['access-control-allow-origin']).toBe(ORIGINS.staff);
    expect(ok.headers['access-control-allow-credentials']).toBe('true');

    const preflight = await supertest(app)
      .options(`${BASE.admin}/pricing`)
      .set('Origin', ORIGINS.client)
      .set('Access-Control-Request-Method', 'GET');
    expect(preflight.status).toBe(403);
    expect(preflight.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('checks the Referer on reads that carry no Origin (images, downloads, PDFs)', async () => {
    await supertest(app).get(`${BASE.staff}/auth/me`).set('Referer', `${ORIGINS.client}/request/?id=1`).expect(403);
    await supertest(app).get(`${BASE.staff}/auth/me`).set('Referer', 'not a url').expect(403);
    await supertest(app).get(`${BASE.staff}/auth/me`).set('Referer', `${ORIGINS.staff}/orders/`).expect(200);
    // No Origin and no Referer (address bar, curl, monitoring): allowed to read, and anonymous.
    const bare = await supertest(app).get(`${BASE.staff}/auth/me`).expect(200);
    expect(bare.body.authenticated).toBe(false);
  });

  it('still requires the CSRF header on writes from the right origin', async () => {
    await supertest(app).post(`${BASE.staff}/auth/logout`).set('Origin', ORIGINS.staff).expect(403);
    await supertest(app).post(`${BASE.staff}/auth/logout`).set('Origin', ORIGINS.staff).set(CSRF_HEADER, CSRF_VALUE).expect(200);
  });

  it('never lets a staff or admin path fall through to the customer routes', async () => {
    const res = await browser(app, 'staff').get(`${BASE.staff}/services`);
    expect(res.status).toBe(404);
    await browser(app, 'admin').get(`${BASE.admin}/quote-requests`).expect(404);
  });
});

describe('each app has its own sign-in', () => {
  it('lets customers in to the client app only', async () => {
    await browser(app).post(`${BASE.client}/auth/register`, customer).expect(201);
    const creds = { email: customer.email, password: customer.password };
    await browser(app).post(`${BASE.client}/auth/login`, creds).expect(200);

    const unknown = await browser(app, 'staff').post(`${BASE.staff}/auth/login`, {
      email: 'nobody@example.com',
      password: customer.password,
    });
    for (const audience of ['staff', 'admin'] as const) {
      const res = await browser(app, audience).post(`${BASE[audience]}/auth/login`, creds);
      // Same answer as an unknown email: the consoles do not reveal that a customer account exists.
      expect(res.status).toBe(401);
      expect(res.body).toEqual(unknown.body);
      expect(res.headers['set-cookie']).toBeUndefined();
    }
  });

  it('lets staff in to the staff console, and only ADMIN and SUPER_ADMIN in to the admin console', async () => {
    const sales = await createStaff(ctx, 'SALES');
    const admin = await createStaff(ctx, 'ADMIN');
    const superAdmin = await createStaff(ctx, 'SUPER_ADMIN');

    await browser(app, 'staff').post(`${BASE.staff}/auth/login`, sales).expect(200);
    await browser(app, 'admin').post(`${BASE.admin}/auth/login`, sales).expect(401);
    await browser(app, 'client').post(`${BASE.client}/auth/login`, sales).expect(401);

    for (const creds of [admin, superAdmin]) {
      await browser(app, 'admin').post(`${BASE.admin}/auth/login`, creds).expect(200);
      await browser(app, 'staff').post(`${BASE.staff}/auth/login`, creds).expect(200);
      await browser(app, 'client').post(`${BASE.client}/auth/login`, creds).expect(401);
    }
  });

  it('does not let wrong-app sign-in attempts lock an account', async () => {
    const sales = await createStaff(ctx, 'SALES');
    for (let i = 0; i < 10; i++) await browser(app, 'client').post(`${BASE.client}/auth/login`, { email: sales.email, password: 'wrong' });
    for (let i = 0; i < 10; i++) await browser(app, 'admin').post(`${BASE.admin}/auth/login`, { email: sales.email, password: 'wrong' });
    const user = await ctx.db.user.findUniqueOrThrow({ where: { email: sales.email } });
    expect(user).toMatchObject({ failedLoginCount: 0, lockedUntil: null });
    await browser(app, 'staff').post(`${BASE.staff}/auth/login`, sales).expect(200);
  });

  it('has no self sign-up in the consoles', async () => {
    await browser(app, 'staff').post(`${BASE.staff}/auth/register`, customer).expect(404);
    await browser(app, 'admin').post(`${BASE.admin}/auth/register`, customer).expect(404);
    expect(await ctx.db.user.count()).toBe(0);
  });

  it('sends password-reset links to the app that asked, and only for accounts that belong there', async () => {
    const sales = await createStaff(ctx, 'SALES');
    await browser(app).post(`${BASE.client}/auth/register`, customer).expect(201);
    ctx.mailer.sent.length = 0;

    await browser(app, 'client').post(`${BASE.client}/auth/password-reset/request`, { email: sales.email }).expect(200);
    await browser(app, 'admin').post(`${BASE.admin}/auth/password-reset/request`, { email: sales.email }).expect(200);
    await browser(app, 'staff').post(`${BASE.staff}/auth/password-reset/request`, { email: customer.email }).expect(200);
    await processJobs(ctx);
    expect(ctx.mailer.sent.filter((m) => m.subject.includes('Reset'))).toHaveLength(0);

    await browser(app, 'staff').post(`${BASE.staff}/auth/password-reset/request`, { email: sales.email }).expect(200);
    await processJobs(ctx);
    const mail = ctx.mailer.sent.find((m) => m.subject.includes('Reset'))!;
    expect(mail.to).toBe(sales.email);
    expect(mail.text).toContain(`${ORIGINS.staff}/reset-password/?token=`);

    const token = mail.text.match(/token=([\w-]+)/)![1]!;
    // The token cannot be redeemed through another app...
    await browser(app, 'client').post(`${BASE.client}/auth/password-reset/confirm`, { token, password: 'Another-password-5' }).expect(400);
    // ...and still works where it belongs.
    await browser(app, 'staff').post(`${BASE.staff}/auth/password-reset/confirm`, { token, password: 'Another-password-5' }).expect(200);
    await browser(app, 'staff').post(`${BASE.staff}/auth/login`, { email: sales.email, password: 'Another-password-5' }).expect(200);
  });
});

describe('a session belongs to one app', () => {
  it('rejects a session token replayed under another app’s cookie name', async () => {
    const creds = await createStaff(ctx, 'SUPER_ADMIN');
    const login = await browser(app, 'staff').post(`${BASE.staff}/auth/login`, creds).expect(200);
    const token = sessionToken(login, 'staff');

    const asStaff = await supertest(app).get(`${BASE.staff}/auth/me`).set('Origin', ORIGINS.staff).set('Cookie', `cad_staff_sid=${token}`);
    expect(asStaff.body.authenticated).toBe(true);

    // The same person is entitled to an admin session, but this token was not issued by the admin console.
    const asAdmin = await supertest(app).get(`${BASE.admin}/auth/me`).set('Origin', ORIGINS.admin).set('Cookie', `cad_admin_sid=${token}`);
    expect(asAdmin.body.authenticated).toBe(false);
    await supertest(app).get(`${BASE.admin}/pricing`).set('Origin', ORIGINS.admin).set('Cookie', `cad_admin_sid=${token}`).expect(401);

    const asClient = await supertest(app)
      .get(`${BASE.client}/auth/me`)
      .set('Origin', ORIGINS.client)
      .set('Cookie', `cad_client_sid=${token}`);
    expect(asClient.body.authenticated).toBe(false);
  });

  it('ignores another app’s cookie even when the browser sends every cookie it has', async () => {
    await browser(app).post(`${BASE.client}/auth/register`, customer).expect(201);
    const clientLogin = await browser(app).post(`${BASE.client}/auth/login`, { email: customer.email, password: customer.password });
    const staffLogin = await browser(app, 'staff').post(`${BASE.staff}/auth/login`, await createStaff(ctx, 'ENGINEER'));
    const jar = `cad_client_sid=${sessionToken(clientLogin, 'client')}; cad_staff_sid=${sessionToken(staffLogin, 'staff')}`;

    const me = await supertest(app).get(`${BASE.client}/auth/me`).set('Origin', ORIGINS.client).set('Cookie', jar);
    expect(me.body).toMatchObject({ authenticated: true, user: { email: customer.email } });
    expect(me.body.user).not.toHaveProperty('staffRole');

    const staffMe = await supertest(app).get(`${BASE.staff}/auth/me`).set('Origin', ORIGINS.staff).set('Cookie', jar);
    expect(staffMe.body).toMatchObject({ authenticated: true, user: { staffRole: 'ENGINEER' } });

    // Script in the client app holding the whole jar still cannot read staff data.
    await supertest(app).get(`${BASE.staff}/quote-requests`).set('Origin', ORIGINS.client).set('Cookie', jar).expect(403);
  });

  it('signs out of one app without touching the others', async () => {
    const creds = await createStaff(ctx, 'ADMIN');
    const staff = await signIn(app, 'staff', creds);
    const admin = await signIn(app, 'admin', creds);
    await admin.post(`${BASE.admin}/auth/logout`).expect(200);
    expect((await admin.get(`${BASE.admin}/auth/me`)).body.authenticated).toBe(false);
    expect((await staff.get(`${BASE.staff}/auth/me`)).body.authenticated).toBe(true);
  });

  it('ends an admin session at once when the role no longer allows it', async () => {
    const creds = await createStaff(ctx, 'ADMIN');
    const admin = await signIn(app, 'admin', creds);
    const staff = await signIn(app, 'staff', creds);
    await admin.get(`${BASE.admin}/pricing`).expect(200);
    await ctx.db.user.update({ where: { email: creds.email }, data: { staffRole: 'SALES' } });
    await admin.get(`${BASE.admin}/pricing`).expect(401);
    // Still a member of staff, so the staff console session carries on...
    expect((await staff.get(`${BASE.staff}/auth/me`)).body.user.staffRole).toBe('SALES');
    // ...until the account is switched off.
    await ctx.db.user.update({ where: { email: creds.email }, data: { isActive: false } });
    expect((await staff.get(`${BASE.staff}/auth/me`)).body.authenticated).toBe(false);
  });

  it('gives shorter lifetimes to more powerful sessions', async () => {
    const creds = await createStaff(ctx, 'SUPER_ADMIN');
    await signIn(app, 'staff', creds);
    await signIn(app, 'admin', creds);
    const sessions = await ctx.db.session.findMany({ orderBy: { expiresAt: 'asc' } });
    expect(sessions.map((s) => s.audience)).toEqual(['ADMIN', 'STAFF']);
    const hours = sessions.map((s) => Math.round((s.expiresAt.getTime() - s.createdAt.getTime()) / 3_600_000));
    expect(hours).toEqual([4, 12]);
  });
});

describe('session cookies', () => {
  it('are host-only, HttpOnly and SameSite=Strict, with one name per app', async () => {
    const creds = await createStaff(ctx, 'ADMIN');
    for (const audience of ['staff', 'admin'] as const) {
      const res = await browser(app, audience).post(`${BASE[audience]}/auth/login`, creds).expect(200);
      const cookie = String(res.headers['set-cookie']);
      expect(cookie).toContain(`cad_${audience}_sid=`);
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Strict/i);
      expect(cookie).toMatch(/Path=\//i);
      expect(cookie).not.toMatch(/Domain=/i);
    }
  });

  it('use the __Host- prefix and Secure in production', async () => {
    const prod = testContext({
      NODE_ENV: 'production',
      ALLOW_DEMO_PRICING: 'false',
      CLIENT_APP_URL: 'https://app.crm.test',
      STAFF_APP_URL: 'https://staff.crm.test',
      ADMIN_APP_URL: 'https://admin.crm.test',
      WEBSITE_URL: 'https://www.website.test',
    });
    const prodApp = makeApp(prod);
    const creds = await createStaff(ctx, 'ADMIN');
    const res = await supertest(prodApp)
      .post(`${BASE.admin}/auth/login`)
      .set('Origin', 'https://admin.crm.test')
      .set(CSRF_HEADER, CSRF_VALUE)
      .send(creds)
      .expect(200);
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toContain('__Host-cad_admin_sid=');
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).not.toMatch(/Domain=/i);
    // The development cookie name is not accepted in production.
    const plain = await supertest(prodApp)
      .get(`${BASE.admin}/auth/me`)
      .set('Origin', 'https://admin.crm.test')
      .set('Cookie', `cad_admin_sid=${sessionToken(res, 'admin')}`);
    expect(plain.body.authenticated).toBe(false);
    await prod.db.$disconnect();
  });
});

describe('configuration refuses unsafe layouts', () => {
  const base = {
    NODE_ENV: 'development',
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
    SESSION_SECRET: 'x'.repeat(40),
    CLIENT_APP_URL: 'http://localhost:4400',
    STAFF_APP_URL: 'http://localhost:4500',
    ADMIN_APP_URL: 'http://localhost:4600',
    WEBSITE_URL: 'http://localhost:4321',
  };

  it('accepts three distinct app origins and normalises them', () => {
    const c = loadConfig({ ...base, CLIENT_APP_URL: 'http://localhost:4400/some/path/' });
    expect(c.origins).toEqual({ client: 'http://localhost:4400', staff: 'http://localhost:4500', admin: 'http://localhost:4600' });
  });

  it('refuses two apps on one origin', () => {
    expect(() => loadConfig({ ...base, ADMIN_APP_URL: base.STAFF_APP_URL })).toThrow(/three different origins/);
  });

  it('refuses any app on the marketing website’s origin', () => {
    expect(() => loadConfig({ ...base, WEBSITE_URL: base.CLIENT_APP_URL })).toThrow(/must not share an origin with the marketing website/);
  });

  it('refuses plain http app URLs in production', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(/https in production/);
  });

  it('requires all three app URLs', () => {
    const { STAFF_APP_URL: _omitted, ...rest } = base;
    expect(() => loadConfig(rest)).toThrow(/STAFF_APP_URL/);
  });
});

describe('audit log (admin console)', () => {
  it('lists entries with the people involved, to administrators only', async () => {
    const creds = await createStaff(ctx, 'ADMIN', 'auditor@cadlete.test');
    const admin = await signIn(app, 'admin', creds);
    await admin.put(`${BASE.admin}/settings/payments`, { advancePct: 40, termsNote: '40% advance.' }).expect(200);

    const res = await admin.get(`${BASE.admin}/audit-logs`).expect(200);
    expect(res.body).toMatchObject({ page: 1, pageSize: 50 });
    expect(res.body.total).toBe(res.body.logs.length);

    // A sign-in happens before anyone is signed in, so it carries a subject instead of an actor.
    const signInEntry = res.body.logs.find((l: any) => l.action === 'auth.login');
    expect(signInEntry).toMatchObject({ actor: null, subject: { email: creds.email, kind: 'STAFF' }, data: { audience: 'admin' } });

    const change = res.body.logs.find((l: any) => l.action === 'settings.payments_updated');
    expect(change).toMatchObject({ actor: { email: creds.email }, subject: null, entityType: 'Setting' });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash/);

    const filtered = await admin.get(`${BASE.admin}/audit-logs?entityType=Setting`).expect(200);
    expect(filtered.body.logs.map((l: any) => l.entityType)).toEqual(['Setting']);

    // Staff who are not administrators have no way in: no admin session, and no such route in the staff slice.
    const sales = await signIn(app, 'staff', await createStaff(ctx, 'SALES'));
    await sales.get(`${BASE.staff}/audit-logs`).expect(404);
    await browser(app, 'admin').get(`${BASE.admin}/audit-logs`).expect(401);
  });
});
