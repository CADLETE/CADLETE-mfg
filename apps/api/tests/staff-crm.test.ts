import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { BASE, browser, createStaff, makeApp, processJobs, resetDb, signIn, testContext, type TestCtx } from './helpers';
import { scenario } from './scenario';
import { base32Decode, base32Encode, codeAt, hashRecoveryCode, openSecret, sealSecret, timeStep, verifyTotp } from '../src/auth/totp';

/** The staff side: lead pipeline, customers, staff accounts and two-step sign-in. */
let ctx: TestCtx;
let app: Express;
let s: ReturnType<typeof scenario>;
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

describe('lead pipeline', () => {
  it('lists leads by stage with follow-ups due, and keeps notes and stage changes on the lead', async () => {
    const b = await s.verifiedCustomer();
    await s.instantJob(b);
    const sales = await s.staff('SALES');
    let p = (await sales.get(`${S}/pipeline`).expect(200)).body;
    expect(p.counts).toEqual({ NEW: 1, CONTACTED: 0, QUALIFIED: 0, CUSTOMER: 0, LOST: 0 });
    const lead = p.leads[0];
    expect(lead).toMatchObject({ name: 'Nisha Verma', companyName: 'Verma Devices', stage: 'NEW', requestCount: 1 });

    const yesterday = new Date(Date.now() - 86_400_000).toISOString();
    await sales.patch(`${S}/leads/${lead.id}`, { status: 'CONTACTED', nextFollowUpAt: yesterday }).expect(200);
    await sales.post(`${S}/leads/${lead.id}/notes`, { summary: 'Called. Wants 5,000 more in March.' }).expect(201);
    p = (await sales.get(`${S}/pipeline?followUp=due`)).body;
    expect(p.followUpsDue).toBe(1);
    expect(p.leads.map((l: any) => l.id)).toEqual([lead.id]);
    expect((await sales.get(`${S}/pipeline?stage=NEW`)).body.leads).toEqual([]);

    const detail = (await sales.get(`${S}/leads/${lead.id}`).expect(200)).body;
    expect(detail.lead).toMatchObject({ stage: 'CONTACTED', company: { name: 'Verma Devices' } });
    expect(detail.jobs).toHaveLength(1);
    expect(detail.activities.find((a: any) => a.type === 'note')).toMatchObject({
      summary: 'Called. Wants 5,000 more in March.',
      by: 'SALES',
    });

    const pm = await s.staff('PRODUCTION_MANAGER');
    await pm.get(`${S}/pipeline`).expect(403);
  });
});

describe('customers', () => {
  it('shows each company with its people, jobs, orders and support, totals kept per currency', async () => {
    const { b } = await s.placedOrder();
    await b.post(`${BASE.client}/support/threads`, { topic: 'OTHER', subject: 'Hello there', body: 'A question.' }).expect(201);
    const eng = await s.staff('ENGINEER');
    const list = (await eng.get(`${S}/customers?search=verma`).expect(200)).body;
    expect(list.total).toBe(1);
    expect(list.customers[0]).toMatchObject({
      name: 'Verma Devices',
      members: 1,
      jobs: 1,
      orders: 1,
      ordered: [{ currency: 'INR', total: '100300', paid: '0' }],
    });
    const detail = (await eng.get(`${S}/customers/${list.customers[0].id}`).expect(200)).body;
    expect(detail.members).toEqual([expect.objectContaining({ email: 'nisha@example.com', role: 'OWNER', emailVerified: true })]);
    expect(detail.jobs[0].order).toMatchObject({ grandTotal: '100300.00' });
    expect(detail.support).toEqual([expect.objectContaining({ subject: 'Hello there', status: 'OPEN' })]);
    expect(JSON.stringify(detail)).not.toMatch(/passwordHash|totpSecret/);
  });
});

describe('staff accounts', () => {
  it('lets a super administrator add staff, who choose their own password from an emailed link', async () => {
    const root = await signIn(app, 'admin', await createStaff(ctx, 'SUPER_ADMIN'));
    const admin = await signIn(app, 'admin', await createStaff(ctx, 'ADMIN'));
    await admin.post(`${A}/staff-users`, { name: 'Kiran Patel', email: 'kiran@cadlete.test', role: 'ENGINEER' }).expect(403);
    const id = (await root.post(`${A}/staff-users`, { name: 'Kiran Patel', email: 'kiran@cadlete.test', role: 'ENGINEER' }).expect(201))
      .body.id;
    await root.post(`${A}/staff-users`, { name: 'Again', email: 'kiran@cadlete.test', role: 'SALES' }).expect(409);

    const list = (await admin.get(`${A}/staff-users`).expect(200)).body.users;
    expect(list.find((u: any) => u.id === id)).toMatchObject({
      staffRole: 'ENGINEER',
      passwordSet: false,
      mfaEnabled: false,
      isActive: true,
    });
    expect(JSON.stringify(list)).not.toMatch(/passwordHash|\$argon2/);

    await processJobs(ctx);
    const token = ctx.mailer.sent.find((m) => m.to === 'kiran@cadlete.test')!.text.match(/reset-password\/\?token=([\w-]+)/)![1]!;
    await browser(app, 'staff').post(`${S}/auth/password-reset/confirm`, { token, password: 'Kiran-staff-2026' }).expect(200);
    const kiran = await signIn(app, 'staff', { email: 'kiran@cadlete.test', password: 'Kiran-staff-2026' });
    await kiran.get(`${S}/quote-requests`).expect(200);

    // Switching the account off signs it out at once.
    await root.patch(`${A}/staff-users/${id}`, { isActive: false }).expect(200);
    await kiran.get(`${S}/quote-requests`).expect(401);
  });

  it('always keeps one active super administrator, and nobody changes their own role', async () => {
    const creds = await createStaff(ctx, 'SUPER_ADMIN');
    const root = await signIn(app, 'admin', creds);
    const me = (await root.get(`${A}/staff-users`)).body.users[0];
    await root.patch(`${A}/staff-users/${me.id}`, { role: 'ADMIN' }).expect(400);
    const other = await createStaff(ctx, 'ADMIN', 'second@cadlete.test');
    const second = (await root.get(`${A}/staff-users`)).body.users.find((u: any) => u.email === other.email);
    await root.patch(`${A}/staff-users/${second.id}`, { role: 'SUPER_ADMIN' }).expect(200);
    await root.patch(`${A}/staff-users/${second.id}`, { role: 'SALES' }).expect(200);
  });
});

describe('two-step codes', () => {
  it('matches the RFC 6238 reference codes and encodes base32 both ways', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890'));
    expect(secret).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(base32Decode(secret).toString()).toBe('12345678901234567890');
    expect(codeAt(secret, Math.floor(59 / 30), 8)).toBe('94287082');
    expect(codeAt(secret, Math.floor(1111111109 / 30), 8)).toBe('07081804');
    expect(codeAt(secret, Math.floor(59 / 30))).toBe('287082');
  });

  it('accepts a code once, within one step of drift, and keeps secrets sealed', () => {
    const secret = base32Encode(Buffer.from('another-secret-12345'));
    const now = Date.now();
    const step = timeStep(now);
    expect(verifyTotp(secret, codeAt(secret, step), null, now)).toBe(step);
    expect(verifyTotp(secret, codeAt(secret, step - 1), null, now)).toBe(step - 1);
    expect(verifyTotp(secret, codeAt(secret, step - 3), null, now)).toBeNull();
    expect(verifyTotp(secret, codeAt(secret, step), step, now)).toBeNull(); // replay
    expect(verifyTotp(secret, 'abcdef', null, now)).toBeNull();
    const sealed = sealSecret(secret, 'k'.repeat(40));
    expect(sealed).not.toContain(secret);
    expect(openSecret(sealed, 'k'.repeat(40))).toBe(secret);
    expect(() => openSecret(sealed, 'x'.repeat(40))).toThrow();
    expect(hashRecoveryCode('abcd-efgh', 'k')).toBe(hashRecoveryCode('ABCDEFGH', 'k'));
  });
});

describe('two-step sign-in', () => {
  const code = (secret: string, offset = 0) => codeAt(secret, timeStep() + offset);

  it('is set up from the console, then asked for at every sign-in, with recovery codes as a way back in', async () => {
    const creds = await createStaff(ctx, 'ENGINEER');
    const eng = await signIn(app, 'staff', creds);
    expect((await eng.get(`${S}/auth/mfa`).expect(200)).body).toMatchObject({ enabled: false, required: false });
    const { secret, otpauthUrl } = (await eng.post(`${S}/auth/mfa/setup`).expect(200)).body;
    expect(otpauthUrl).toContain(`secret=${secret}`);
    await eng.post(`${S}/auth/mfa/enable`, { code: '000000' }).expect(400);
    const { recoveryCodes } = (await eng.post(`${S}/auth/mfa/enable`, { code: code(secret) }).expect(200)).body;
    expect(recoveryCodes).toHaveLength(10);
    const stored = await ctx.db.user.findUniqueOrThrow({ where: { email: creds.email } });
    expect(stored.totpSecret).not.toContain(secret);

    // The password alone is no longer enough.
    const tab = browser(app, 'staff');
    const step1 = (await tab.post(`${S}/auth/login`, creds).expect(200)).body;
    expect(step1).toMatchObject({ ok: false, mfa: 'code' });
    await tab.get(`${S}/quote-requests`).expect(401);
    await tab.post(`${S}/auth/login/mfa`, { challenge: step1.challenge, code: '123456' }).expect(401);
    // The code already used to turn it on cannot be replayed; the next one works.
    await tab.post(`${S}/auth/login/mfa`, { challenge: step1.challenge, code: code(secret, 1) }).expect(200);
    await tab.get(`${S}/quote-requests`).expect(200);
    await tab.post(`${S}/auth/login/mfa`, { challenge: step1.challenge, code: code(secret, 1) }).expect(401); // challenge used up

    // A recovery code works once.
    const tab2 = browser(app, 'staff');
    const c2 = (await tab2.post(`${S}/auth/login`, creds)).body.challenge;
    await tab2.post(`${S}/auth/login/mfa`, { challenge: c2, code: recoveryCodes[0] }).expect(200);
    const tab3 = browser(app, 'staff');
    const c3 = (await tab3.post(`${S}/auth/login`, creds)).body.challenge;
    await tab3.post(`${S}/auth/login/mfa`, { challenge: c3, code: recoveryCodes[0] }).expect(401);
    expect((await tab2.get(`${S}/auth/mfa`)).body.recoveryCodesLeft).toBe(9);

    // Turning it off needs the password.
    await tab2.post(`${S}/auth/mfa/disable`, { password: 'wrong' }).expect(400);
    await tab2.post(`${S}/auth/mfa/disable`, { password: creds.password }).expect(200);
    expect((await browser(app, 'staff').post(`${S}/auth/login`, creds).expect(200)).body).toEqual({ ok: true });
  });

  it('walks staff through setup at sign-in when an administrator requires it, and never asks customers', async () => {
    const root = await signIn(app, 'admin', await createStaff(ctx, 'SUPER_ADMIN'));
    await root.put(`${A}/settings/security`, { requireStaffMfa: true }).expect(200);

    const creds = await createStaff(ctx, 'SALES');
    const tab = browser(app, 'staff');
    const step1 = (await tab.post(`${S}/auth/login`, creds).expect(200)).body;
    expect(step1).toMatchObject({
      ok: false,
      mfa: 'setup',
      secret: expect.any(String),
      otpauthUrl: expect.stringContaining('otpauth://totp/'),
    });
    const done = (await tab.post(`${S}/auth/login/mfa`, { challenge: step1.challenge, code: code(step1.secret) }).expect(200)).body;
    expect(done.recoveryCodes).toHaveLength(10);
    await tab.get(`${S}/quote-requests`).expect(200);
    await tab.post(`${S}/auth/mfa/disable`, { password: creds.password }).expect(409); // required, so it stays on

    // An administrator can clear it for someone who lost their phone; their sessions end.
    const id = (await root.get(`${A}/staff-users`)).body.users.find((u: any) => u.email === creds.email).id;
    await root.post(`${A}/staff-users/${id}/reset-mfa`).expect(200);
    await tab.get(`${S}/quote-requests`).expect(401);

    // Customers are unaffected.
    const customer = await s.customer();
    await customer.get(`${BASE.client}/auth/me`).expect(200);
    expect(
      (await browser(app).post(`${BASE.client}/auth/login`, { email: 'nisha@example.com', password: 'Correct-horse-21' }).expect(200)).body,
    ).toEqual({
      ok: true,
    });
  });

  it('locks the account after repeated wrong codes', async () => {
    const creds = await createStaff(ctx, 'ENGINEER');
    const eng = await signIn(app, 'staff', creds);
    const { secret } = (await eng.post(`${S}/auth/mfa/setup`)).body;
    await eng.post(`${S}/auth/mfa/enable`, { code: code(secret) }).expect(200);
    const tab = browser(app, 'staff');
    const c = (await tab.post(`${S}/auth/login`, creds)).body.challenge;
    for (let i = 0; i < 5; i++) await tab.post(`${S}/auth/login/mfa`, { challenge: c, code: '000000' }).expect(401);
    const locked = await tab.post(`${S}/auth/login/mfa`, { challenge: c, code: code(secret, 1) }).expect(429);
    expect(locked.body.error.code).toBe('account_locked');
  });
});
