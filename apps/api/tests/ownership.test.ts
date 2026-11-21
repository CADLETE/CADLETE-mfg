import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { BASE, createStaff, makeApp, processJobs, resetDb, signIn, testContext, type TestCtx } from './helpers';
import { scenario } from './scenario';
import { escalateMissedDeadlines } from '../src/ownership/service';

/**
 * Job ownership: one named DFM engineer owns each job from request to
 * delivery. Automatic assignment, continuity for returning customers, cover
 * during leave, reply and quote deadlines, and their escalation.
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

/** An engineer with an owner profile, signed in to the staff console. */
async function engineer(name: string, profile: Partial<{ services: string[]; maxOpenJobs: number; autoAssign: boolean }> = {}) {
  const email = `${name.toLowerCase()}@cadlete.test`;
  const creds = await createStaff(ctx, 'ENGINEER', email);
  const u = await ctx.db.user.update({ where: { email }, data: { name } });
  await ctx.db.engineerProfile.create({ data: { userId: u.id, ...profile } });
  return { id: u.id, email, tab: await signIn(app, 'staff', creds) };
}

const job = async (id: string) => ctx.db.quoteRequest.findUniqueOrThrow({ where: { id } });

describe('automatic assignment', () => {
  it('gives a new job to the least busy engineer who takes the service and tells the customer who it is', async () => {
    const asha = await engineer('Asha', { services: ['injection-molding'] });
    const ravi = await engineer('Ravi');
    await engineer('Meera', { services: ['pcb-assembly'] });
    // Asha already has a job; Ravi has none.
    const busy = await s.moldingJob(await s.customer({ email: 'first@example.com' }));
    await ctx.db.quoteRequest.update({ where: { id: busy.id }, data: { assignedToId: asha.id } });

    const b = await s.customer({ email: 'second@example.com' });
    const j = await s.moldingJob(b);
    const row = await job(j.id);
    expect(row.assignedToId).toBe(ravi.id);
    expect(row.assignedAt).not.toBeNull();
    expect(row.replyDueAt!.getTime() - row.submittedAt!.getTime()).toBeCloseTo(2 * 3_600_000, -4);
    expect(row.quoteDueAt!.getTime() - row.submittedAt!.getTime()).toBeCloseTo(24 * 3_600_000, -4);

    const view = (await b.get(`${C}/quote-requests/${j.id}`).expect(200)).body.request;
    expect(view.engineer).toMatchObject({ name: 'Ravi', title: 'DFM Engineer', email: ravi.email, covering: false });

    await processJobs(ctx);
    const received = ctx.mailer.sent.find((m) => m.to === 'second@example.com' && m.subject.startsWith('We received'));
    expect(received?.text).toContain('Your engineer for this job is Ravi, DFM Engineer');
    expect(ctx.mailer.sent.some((m) => m.to === ravi.email && m.subject.includes(`You own ${row.reference}`))).toBe(true);
  });

  it('keeps a returning customer with their engineer, and hands the job to the cover person during leave', async () => {
    const asha = await engineer('Asha');
    const ravi = await engineer('Ravi');
    const b = await s.customer();
    const first = await s.moldingJob(b);
    const owner = (await job(first.id)).assignedToId!;
    const other = owner === asha.id ? ravi : asha;

    // The owner is now the busier engineer, yet the customer's next job stays with them.
    const second = await s.moldingJob(b);
    expect((await job(second.id)).assignedToId).toBe(owner);

    // Owner goes on leave with the other engineer covering.
    await ctx.db.engineerProfile.update({
      where: { userId: owner },
      data: { awayFrom: new Date(Date.now() - 3_600_000), awayUntil: new Date(Date.now() + 86_400_000), coverUserId: other.id },
    });
    const third = await s.moldingJob(b);
    expect((await job(third.id)).assignedToId).toBe(other.id);
    // The customer sees the cover person on the older jobs while the owner is away.
    const view = (await b.get(`${C}/quote-requests/${second.id}`).expect(200)).body.request;
    expect(view.engineer).toMatchObject({ name: other === asha ? 'Asha' : 'Ravi', covering: true });
  });

  it('leaves the job unassigned when nobody qualifies and tells the team', async () => {
    await engineer('Full', { maxOpenJobs: 1 });
    await engineer('Manual', { autoAssign: false });
    const b1 = await s.customer({ email: 'one@example.com' });
    const j1 = await s.moldingJob(b1);
    expect((await job(j1.id)).assignedToId).not.toBeNull();

    const b2 = await s.customer({ email: 'two@example.com' });
    const j2 = await s.moldingJob(b2);
    expect((await job(j2.id)).assignedToId).toBeNull();
    expect((await b2.get(`${C}/quote-requests/${j2.id}`).expect(200)).body.request.engineer).toBeNull();
    await processJobs(ctx);
    expect(ctx.mailer.sent.some((m) => m.to === ctx.config.STAFF_NOTIFY_EMAIL && m.subject.includes('needs an owner'))).toBe(true);

    const lead = await s.staff('SALES');
    const w = (await lead.get(`${S}/workload`).expect(200)).body;
    expect(w.unassigned.map((x: { id: string }) => x.id)).toEqual([j2.id]);
    expect(w.engineers.find((e: { name: string }) => e.name === 'Full')).toMatchObject({ open: 1, theirMove: 1, away: false });
  });

  it('assigns nobody automatically when the setting is off', async () => {
    await engineer('Asha');
    await ctx.db.setting.create({ data: { key: 'ownership', value: { autoAssign: false } } });
    const j = await s.moldingJob(await s.customer());
    expect((await job(j.id)).assignedToId).toBeNull();
  });
});

describe('deadlines', () => {
  it('counts an instant quote as the reply and the quote', async () => {
    await engineer('Asha');
    const j = await s.instantJob(await s.customer());
    const row = await job(j.id);
    expect(row.firstReplyAt).not.toBeNull();
    expect(row.firstQuoteAt).not.toBeNull();
  });

  it('marks the reply when the review is shared and the quote when it is issued', async () => {
    const asha = await engineer('Asha');
    const j = await s.moldingJob(await s.customer());
    await asha.tab
      .post(`${S}/quote-requests/${j.id}/findings`, { severity: 'SUGGESTION', title: 'Add draft', detail: 'Add 1 degree.' })
      .expect(201);
    await asha.tab.post(`${S}/quote-requests/${j.id}/findings/share`).expect(200);
    let row = await job(j.id);
    expect(row.firstReplyAt).not.toBeNull();
    expect(row.firstQuoteAt).toBeNull();

    const { eng, quoteId } = await s.firmQuote(j.id);
    await eng.post(`${S}/quotes/${quoteId}/issue`).expect(200);
    row = await job(j.id);
    expect(row.firstQuoteAt).not.toBeNull();
    // The engineer who drafted the quote did not take the job from its owner.
    expect(row.assignedToId).toBe(asha.id);
  });

  it('escalates a missed deadline once, to the owner and the team inbox, and lists it as overdue', async () => {
    const asha = await engineer('Asha');
    const j = await s.moldingJob(await s.customer());
    await processJobs(ctx);
    ctx.mailer.sent.length = 0;

    expect(await escalateMissedDeadlines(ctx, new Date(Date.now() + 60_000))).toBe(0);
    const later = new Date(Date.now() + 3 * 3_600_000);
    expect(await escalateMissedDeadlines(ctx, later)).toBe(1);
    expect(await escalateMissedDeadlines(ctx, later)).toBe(0);
    await processJobs(ctx);
    const to = ctx.mailer.sent.filter((m) => m.subject.includes('first reply overdue')).map((m) => m.to);
    expect(to.sort()).toEqual([asha.email, ctx.config.STAFF_NOTIFY_EMAIL].sort());

    // Overdue in the queue as soon as the deadline passes.
    await ctx.db.quoteRequest.update({ where: { id: j.id }, data: { replyDueAt: new Date(Date.now() - 1000) } });
    const list = (await asha.tab.get(`${S}/quote-requests?overdue=1`).expect(200)).body;
    expect(list.requests.map((x: { id: string }) => x.id)).toEqual([j.id]);
    expect(list.requests[0].reply.state).toBe('overdue');
    const detail = (await asha.tab.get(`${S}/quote-requests/${j.id}`).expect(200)).body.request;
    expect(detail.ownership.reply.state).toBe('overdue');
  });
});

describe('managing owners', () => {
  it('lets staff hand a job to a colleague, who is told', async () => {
    const asha = await engineer('Asha');
    const ravi = await engineer('Ravi', { autoAssign: false });
    const j = await s.moldingJob(await s.customer());
    expect((await job(j.id)).assignedToId).toBe(asha.id);
    await asha.tab.patch(`${S}/quote-requests/${j.id}`, { assignedToId: ravi.id }).expect(200);
    expect((await job(j.id)).assignedToId).toBe(ravi.id);
    await processJobs(ctx);
    expect(ctx.mailer.sent.some((m) => m.to === ravi.email && m.subject.includes('You own'))).toBe(true);
  });

  it('lets anyone on staff set their own leave and cover', async () => {
    const asha = await engineer('Asha');
    const ravi = await engineer('Ravi');
    const awayFrom = new Date(Date.now() - 1000).toISOString();
    const awayUntil = new Date(Date.now() + 86_400_000).toISOString();
    await asha.tab.put(`${S}/me/availability`, { awayFrom, awayUntil, coverUserId: asha.id }).expect(400);
    await asha.tab.put(`${S}/me/availability`, { awayFrom: awayUntil, awayUntil: awayFrom, coverUserId: null }).expect(400);
    await asha.tab.put(`${S}/me/availability`, { awayFrom, awayUntil, coverUserId: ravi.id }).expect(200);
    expect((await asha.tab.get(`${S}/me/availability`).expect(200)).body.availability).toMatchObject({ away: true, coverUserId: ravi.id });
    // Away people get no new jobs.
    const j = await s.moldingJob(await s.customer());
    expect((await job(j.id)).assignedToId).toBe(ravi.id);
  });

  it('lets a super administrator set up an engineer profile and the deadline settings', async () => {
    const admin = await signIn(app, 'admin', await createStaff(ctx, 'SUPER_ADMIN', 'boss@cadlete.test'));
    const u = await ctx.db.user.create({ data: { email: 'new@cadlete.test', name: 'Neel', kind: 'STAFF', staffRole: 'ENGINEER' } });
    const profile = {
      enabled: true,
      title: 'Senior DFM Engineer',
      services: ['injection-molding', 'cnc-machining'],
      maxOpenJobs: 8,
      autoAssign: true,
      awayFrom: null,
      awayUntil: null,
      coverUserId: null,
      customerPhone: '+91 90000 00000',
    };
    await admin.put(`${A}/staff-users/${u.id}/engineer-profile`, { ...profile, services: ['made-up'] }).expect(400);
    await admin.put(`${A}/staff-users/${u.id}/engineer-profile`, profile).expect(200);
    const list = (await admin.get(`${A}/staff-users`).expect(200)).body;
    expect(list.services.length).toBeGreaterThan(5);
    expect(list.users.find((x: { id: string }) => x.id === u.id).engineerProfile).toMatchObject({
      title: 'Senior DFM Engineer',
      maxOpenJobs: 8,
    });

    await admin
      .put(`${A}/settings/ownership`, { autoAssign: true, keepCustomerEngineer: false, replyHours: 4, quoteHours: 48 })
      .expect(200);
    expect((await admin.get(`${A}/settings/ownership`).expect(200)).body.settings).toMatchObject({ replyHours: 4, quoteHours: 48 });

    const j = await s.moldingJob(await s.customer());
    const row = await job(j.id);
    expect(row.assignedToId).toBe(u.id);
    expect(row.quoteDueAt!.getTime() - row.submittedAt!.getTime()).toBeCloseTo(48 * 3_600_000, -4);
    const view = (await (await s.customer({ email: 'x@example.com' })).get(`${C}/quote-requests/${j.id}`)).status;
    expect(view).toBe(404);

    // An engineer cannot manage profiles.
    const eng = await signIn(app, 'staff', await createStaff(ctx, 'ENGINEER', 'eng@cadlete.test'));
    await eng.put(`${S}/me/availability`, { awayFrom: null, awayUntil: null, coverUserId: null }).expect(200);
    await admin.put(`${A}/staff-users/${u.id}/engineer-profile`, { enabled: false }).expect(200);
    expect(await ctx.db.engineerProfile.findUnique({ where: { userId: u.id } })).toBeNull();
  });
});
