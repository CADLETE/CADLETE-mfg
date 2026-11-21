import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { BASE, browser, makeApp, processJobs, resetDb, testContext, type TestCtx } from './helpers';
import { scenario, type Tab } from './scenario';

/** Team accounts: invitations, roles, who may place orders, and handing a quotation to a buyer. */
let ctx: TestCtx;
let app: Express;
let s: ReturnType<typeof scenario>;
const C = BASE.client;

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

/** Sends an invitation and returns the token from the email. */
async function inviteToken(owner: Tab, email: string, role = 'MEMBER') {
  await owner.post(`${C}/team/invitations`, { email, name: 'Ravi', role }).expect(201);
  await processJobs(ctx);
  const mail = ctx.mailer.sent.filter((m) => m.to === email).at(-1);
  const token = mail?.text.match(/\/join\/\?token=([\w-]+)/)?.[1];
  if (!token) throw new Error(`no invitation email for ${email}`);
  return { token, mail: mail! };
}

async function join(token: string, password = 'Correct-horse-77') {
  const b = browser(app);
  await b.post(`${C}/auth/invitation/accept`, { token, firstName: 'Ravi', lastName: 'Shah', password }).expect(201);
  return b;
}

describe('inviting colleagues', () => {
  it('sends an invitation, shows it as pending, and turns it into an account on the same company', async () => {
    const owner = await s.verifiedCustomer();
    const { token, mail } = await inviteToken(owner, 'ravi@verma.example', 'BUYER');
    expect(mail.subject).toBe('Nisha Verma invited you to Verma Devices on CADLETE');

    let team = (await owner.get(`${C}/team`).expect(200)).body;
    expect(team.members).toHaveLength(1);
    expect(team.invitations).toEqual([expect.objectContaining({ email: 'ravi@verma.example', role: 'BUYER', invitedBy: 'Nisha Verma' })]);

    const info = (await browser(app).post(`${C}/auth/invitation/lookup`, { token }).expect(200)).body.invitation;
    expect(info).toMatchObject({ email: 'ravi@verma.example', company: 'Verma Devices', role: 'BUYER', invitedBy: 'Nisha Verma' });

    const ravi = await join(token);
    const me = (await ravi.get(`${C}/auth/me`).expect(200)).body;
    expect(me.user).toMatchObject({ email: 'ravi@verma.example', name: 'Ravi Shah', emailVerified: true });
    expect(me.companies).toEqual([expect.objectContaining({ name: 'Verma Devices', role: 'BUYER' })]);

    // The link works once.
    await browser(app)
      .post(`${C}/auth/invitation/accept`, { token, firstName: 'X', lastName: 'Y', password: 'Correct-horse-77' })
      .expect(400);
    team = (await owner.get(`${C}/team`)).body;
    expect(team.members.map((m: any) => [m.name, m.role])).toEqual([
      ['Nisha Verma', 'OWNER'],
      ['Ravi Shah', 'BUYER'],
    ]);
    expect(team.invitations).toEqual([]);

    // Colleagues see the same jobs.
    const job = await s.instantJob(owner);
    expect((await ravi.get(`${C}/jobs`)).body.jobs.map((j: any) => j.id)).toEqual([job.id]);
  });

  it('refuses invitations from members, into a personal workspace, or for an email that already has an account', async () => {
    const owner = await s.verifiedCustomer();
    const { token } = await inviteToken(owner, 'm@verma.example', 'MEMBER');
    const member = await join(token);
    await member.post(`${C}/team/invitations`, { email: 'x@verma.example' }).expect(403);

    const solo = await s.customer({ email: 'solo@example.com', companyName: undefined });
    const personal = await solo.post(`${C}/team/invitations`, { email: 'x@example.com' }).expect(400);
    expect(personal.body.error.message).toMatch(/company name/);

    await s.customer({ email: 'taken@example.com', companyName: 'Other Co' });
    const taken = await owner.post(`${C}/team/invitations`, { email: 'taken@example.com' }).expect(409);
    expect(taken.body.error.message).toMatch(/already has a CADLETE account/);
    await owner.post(`${C}/team/invitations`, { email: 'm@verma.example' }).expect(409);
  });

  it('can be withdrawn, and a newer invitation replaces an older one', async () => {
    const owner = await s.verifiedCustomer();
    const first = await inviteToken(owner, 'p@verma.example');
    const second = await inviteToken(owner, 'p@verma.example');
    await browser(app).post(`${C}/auth/invitation/lookup`, { token: first.token }).expect(400);
    const id = (await owner.get(`${C}/team`)).body.invitations[0].id;
    await owner.del(`${C}/team/invitations/${id}`).expect(200);
    await browser(app).post(`${C}/auth/invitation/lookup`, { token: second.token }).expect(400);
  });
});

describe('roles', () => {
  it('lets only owners make owners, and always keeps one owner', async () => {
    const owner = await s.verifiedCustomer();
    const admin = await join((await inviteToken(owner, 'a@verma.example', 'ADMIN')).token);
    await join((await inviteToken(owner, 'b@verma.example', 'MEMBER')).token);
    const team = (await owner.get(`${C}/team`)).body;
    const id = (email: string) => team.members.find((m: any) => m.email === email).userId;

    await admin.patch(`${C}/team/members/${id('b@verma.example')}`, { role: 'OWNER' }).expect(403);
    await admin.patch(`${C}/team/members/${id('b@verma.example')}`, { role: 'BUYER' }).expect(200);
    await admin.patch(`${C}/team/members/${id('nisha@example.com')}`, { role: 'MEMBER' }).expect(403);
    const last = await owner.patch(`${C}/team/members/${id('nisha@example.com')}`, { role: 'ADMIN' }).expect(409);
    expect(last.body.error.message).toMatch(/at least one owner/);
    await owner.del(`${C}/team/members/${id('nisha@example.com')}`).expect(409);
  });

  it('removes a person from the company at once and leaves them an empty workspace', async () => {
    const owner = await s.verifiedCustomer();
    const ravi = await join((await inviteToken(owner, 'r@verma.example', 'BUYER')).token);
    await s.instantJob(owner);
    expect((await ravi.get(`${C}/jobs`)).body.total).toBe(1);
    const id = (await owner.get(`${C}/team`)).body.members.find((m: any) => m.email === 'r@verma.example').userId;
    await owner.del(`${C}/team/members/${id}`).expect(200);
    expect((await ravi.get(`${C}/jobs`)).body.total).toBe(0);
    expect((await ravi.get(`${C}/auth/me`)).body.companies).toEqual([expect.objectContaining({ isPersonal: true, role: 'OWNER' })]);
  });

  it('keeps company details and addresses with owners and admins', async () => {
    const owner = await s.verifiedCustomer();
    const buyer = await join((await inviteToken(owner, 'b@verma.example', 'BUYER')).token);
    expect((await buyer.get(`${C}/account`)).body).toMatchObject({ role: 'BUYER', canManageCompany: false });
    await buyer.post(`${C}/account/addresses`, { line1: '1 Road', city: 'Pune', country: 'IN' }).expect(403);
  });
});

describe('who places orders', () => {
  it('stops a member from confirming an order and lets them hand it to the buyers instead', async () => {
    const owner = await s.verifiedCustomer();
    const member = await join((await inviteToken(owner, 'eng@verma.example', 'MEMBER')).token);
    await s.confirmEmail(member, 'eng@verma.example').catch(() => undefined);
    const job = await s.quotedJob(member);

    const refused = await member.post(`${C}/quotes/${job.quoteId}/accept`, { acceptTerms: true }).expect(403);
    expect(refused.body.error.code).toBe('role_cannot_order');

    ctx.mailer.sent.length = 0;
    const handed = (await member.post(`${C}/quotes/${job.quoteId}/handoff`, { note: 'Please order before Friday' }).expect(200)).body;
    expect(handed).toEqual({ notified: 1 });
    await processJobs(ctx);
    const mail = ctx.mailer.sent.find((m) => m.to === 'nisha@example.com');
    expect(mail?.subject).toContain('Ravi Shah asks you to confirm an order');
    expect(mail?.text).toContain('Please order before Friday');

    const quote = (await owner.get(`${C}/quote-requests/${job.id}`)).body.request.quotes[0];
    expect(quote.handoff).toMatchObject({ by: 'Ravi Shah', note: 'Please order before Friday' });
    await owner.post(`${C}/quotes/${job.quoteId}/accept`, { acceptTerms: true }).expect(201);
  });

  it('says so when nobody else on the team can order', async () => {
    const owner = await s.verifiedCustomer();
    const job = await s.quotedJob(owner);
    const res = await owner.post(`${C}/quotes/${job.quoteId}/handoff`, {}).expect(409);
    expect(res.body.error.message).toMatch(/Nobody on your team can place orders/);
    const other = await s.customer({ email: 'other@example.com', companyName: 'Other Co' });
    await other.post(`${C}/quotes/${job.quoteId}/handoff`, {}).expect(404);
  });
});
