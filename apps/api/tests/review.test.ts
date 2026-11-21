import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { BASE, makeApp, processJobs, resetDb, testContext, type TestCtx } from './helpers';
import { scenario } from './scenario';

/**
 * Engineer review: findings an engineer raises on a job, the customer's
 * answers, revised files, and the hold on firm quotations.
 */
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

const thinWall = {
  severity: 'MUST_FIX',
  title: 'Wall too thin to fill',
  detail: 'The 0.4 mm rib will not fill in ABS. Make it at least 1 mm.',
};
const gate = { severity: 'SUGGESTION', title: 'Move the logo off the gate side', detail: 'A gate mark will show next to the logo.' };

async function reviewedJob() {
  const b = await s.customer();
  const job = await s.moldingJob(b, { parts: ['Housing', 'Lid'] });
  const eng = await s.staff('ENGINEER');
  const [housing, lid] = job.itemIds as [string, string];
  const must = (await eng.post(`${S}/quote-requests/${job.id}/findings`, { ...thinWall, itemId: housing }).expect(201)).body.id as string;
  const tip = (await eng.post(`${S}/quote-requests/${job.id}/findings`, { ...gate, itemId: lid }).expect(201)).body.id as string;
  return { b, job, eng, housing, lid, must, tip };
}
const view = async (b: Awaited<ReturnType<typeof s.customer>>, id: string) =>
  (await b.get(`${C}/quote-requests/${id}`).expect(200)).body.request;

describe('writing and sharing findings', () => {
  it('keeps findings private until the engineer shares them, then puts the job in the customer’s hands', async () => {
    const { b, job, eng, must } = await reviewedJob();

    // Drafts: the customer sees nothing and the job is still with CADLETE.
    let r = await view(b, job.id);
    expect(r.review).toEqual([]);
    expect(r.track).toMatchObject({ stop: 'review', turn: 'cadlete' });
    await b.post(`${C}/quote-requests/${job.id}/findings/${must}/reply`, { reply: 'QUESTION', note: 'Which rib?' }).expect(404);

    // A draft can still be edited or deleted.
    await eng.patch(`${S}/findings/${must}`, { title: 'Rib too thin to fill' }).expect(200);

    const shared = (await eng.post(`${S}/quote-requests/${job.id}/findings/share`).expect(200)).body;
    expect(shared).toEqual({ shared: 2, mustFix: 1 });
    await eng.post(`${S}/quote-requests/${job.id}/findings/share`).expect(409);
    // Shared findings are frozen: the customer has read them.
    await eng.patch(`${S}/findings/${must}`, { title: 'Changed my mind' }).expect(409);
    await eng.del(`${S}/findings/${must}`).expect(409);

    r = await view(b, job.id);
    expect(r.status).toBe('NEEDS_INFO');
    expect(r.track).toMatchObject({ stop: 'review', turn: 'you', move: 'revise' });
    expect(r.review).toHaveLength(2);
    expect(r.review[0]).toMatchObject({
      severity: 'MUST_FIX',
      title: 'Rib too thin to fill',
      status: 'OPEN',
      awaitsYou: true,
      needsFile: false,
    });
    expect(JSON.stringify(r.review)).not.toMatch(/createdBy|closedBy|createdById/);
    expect((await b.get(`${C}/jobs?view=you`)).body.jobs[0]).toMatchObject({ id: job.id, track: { move: 'revise' } });

    await processJobs(ctx);
    const mail = ctx.mailer.sent.find((m) => m.subject.includes('asks for a change'));
    expect(mail?.to).toBe('nisha@example.com');
    expect(mail?.text).toContain(`/request/?id=${job.id}`);
  });

  it('only lets staff who may manage requests write findings, and only on real parts of the job', async () => {
    const { job, eng } = await reviewedJob();
    const fin = await s.staff('FINANCE');
    await fin.get(`${S}/quote-requests/${job.id}/findings`).expect(200);
    await fin.post(`${S}/quote-requests/${job.id}/findings`, thinWall).expect(403);
    await eng.post(`${S}/quote-requests/${job.id}/findings`, { ...thinWall, itemId: '11111111-1111-4111-8111-111111111111' }).expect(400);
    await eng.post(`${S}/quote-requests/${job.id}/findings`, { severity: 'MUST_FIX', title: 'x', detail: '' }).expect(400);
    const list = (await eng.get(`${S}/quote-requests/${job.id}/findings`).expect(200)).body.findings;
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ createdBy: 'ENGINEER', sharedAt: null, raisedOnRevision: 1 });
  });
});

describe('the customer answers', () => {
  it('may keep a design against a suggestion but never against a must-change point', async () => {
    const { b, job, eng, must, tip } = await reviewedJob();
    await eng.post(`${S}/quote-requests/${job.id}/findings/share`).expect(200);

    const refused = await b.post(`${C}/quote-requests/${job.id}/findings/${must}/reply`, { reply: 'KEEP_AS_IS' }).expect(400);
    expect(refused.body.error.message).toMatch(/must change/);
    await b.post(`${C}/quote-requests/${job.id}/findings/${tip}/reply`, { reply: 'KEEP_AS_IS', note: 'Logo stays' }).expect(200);
    await b.post(`${C}/quote-requests/${job.id}/findings/${must}/reply`, { reply: 'QUESTION' }).expect(400);

    const other = await s.customer({ email: 'other@example.com', companyName: 'Other Co' });
    await other.post(`${C}/quote-requests/${job.id}/findings/${tip}/reply`, { reply: 'KEEP_AS_IS' }).expect(404);

    const r = await view(b, job.id);
    expect(r.review.find((f: any) => f.id === tip)).toMatchObject({
      status: 'ANSWERED',
      reply: 'KEEP_AS_IS',
      replyNote: 'Logo stays',
      awaitsYou: false,
    });
    // The must-change point is still unanswered, so it is still the customer's move.
    expect(r.track).toMatchObject({ turn: 'you', move: 'revise' });
  });

  it('a question goes to the engineer and into the conversation, and hands the job back', async () => {
    const { b, job, eng, must } = await reviewedJob();
    await eng.post(`${S}/quote-requests/${job.id}/findings/share`).expect(200);
    await b
      .post(`${C}/quote-requests/${job.id}/findings/${must}/reply`, { reply: 'QUESTION', note: 'Can the rib be 0.8 mm in PP?' })
      .expect(200);

    const r = await view(b, job.id);
    expect(r.status).toBe('UNDER_ENGINEERING_REVIEW');
    expect(r.track).toMatchObject({ turn: 'cadlete' });
    expect(r.messages.at(-1)).toMatchObject({ from: 'customer', body: 'About "Wall too thin to fill": Can the rib be 0.8 mm in PP?' });
    await processJobs(ctx);
    expect(ctx.mailer.sent.some((m) => m.subject.includes('customer replied to the review'))).toBe(true);
  });

  it('replaces a part’s file with a revision and keeps the old file on record', async () => {
    const { b, job, eng, housing, lid, must } = await reviewedJob();
    await eng.post(`${S}/quote-requests/${job.id}/findings/share`).expect(200);
    const newFile = await s.upload(b, 'housing-v2.stl', [60, 40, 22]);

    // No review point is open on the lid's file itself beyond a suggestion; the housing has the must-change.
    await b.post(`${C}/quote-requests/${job.id}/findings/${must}/reply`, { reply: 'WILL_REVISE' }).expect(200);
    let r = await view(b, job.id);
    expect(r.review[0]).toMatchObject({ status: 'ANSWERED', reply: 'WILL_REVISE', awaitsYou: true, needsFile: true });
    expect(r.track).toMatchObject({ turn: 'you', move: 'revise' }); // still waiting for the file

    await b.post(`${C}/quote-requests/${job.id}/items/${housing}/revision`, { fileId: job.fileIds[0] }).expect(400); // same file
    await b.post(`${C}/quote-requests/${job.id}/items/${housing}/revision`, { fileId: newFile }).expect(201);

    r = await view(b, job.id);
    const part = r.items.find((i: any) => i.id === housing);
    expect(part).toMatchObject({ revision: 2, quantity: 2000, file: { id: newFile, name: 'housing-v2.stl' } });
    expect(r.items.find((i: any) => i.id === lid).revision).toBe(1);
    expect(r.attachments).toEqual([expect.objectContaining({ role: 'superseded', file: expect.objectContaining({ id: job.fileIds[0] }) })]);
    expect(r.review[0]).toMatchObject({ awaitsYou: false, needsFile: false });
    expect(r.status).toBe('UNDER_ENGINEERING_REVIEW');
    expect(r.messages.at(-1).body).toBe('Revised file for Housing (revision 2): housing-v2.stl');

    // The engineer sees the new revision next to the revision the point was raised on.
    const seen = (await eng.get(`${S}/quote-requests/${job.id}/findings`)).body.findings[0];
    expect(seen).toMatchObject({ raisedOnRevision: 1, partRevision: 2, status: 'ANSWERED' });
  });

  it('refuses a revision from another company’s file, for a part with no open point, or once the job is closed', async () => {
    const { b, job, eng, housing, must, tip } = await reviewedJob();
    const stranger = await s.customer({ email: 'other@example.com', companyName: 'Other Co' });
    const theirs = await s.upload(stranger, 'theirs.stl');
    const mine = await s.upload(b, 'mine.stl');

    // Nothing is shared yet, so there is no open point on any part.
    await b.post(`${C}/quote-requests/${job.id}/items/${housing}/revision`, { fileId: mine }).expect(409);
    await eng.post(`${S}/quote-requests/${job.id}/findings/share`).expect(200);
    await b.post(`${C}/quote-requests/${job.id}/items/${housing}/revision`, { fileId: theirs }).expect(404);
    await stranger.post(`${C}/quote-requests/${job.id}/items/${housing}/revision`, { fileId: theirs }).expect(404);

    await eng.post(`${S}/findings/${must}/close`, { outcome: 'WAIVED', note: 'Acceptable in PP' }).expect(200);
    await eng.post(`${S}/findings/${tip}/close`, { outcome: 'RESOLVED' }).expect(200);
    await b.post(`${C}/quote-requests/${job.id}/items/${housing}/revision`, { fileId: mine }).expect(409);
    await b.post(`${C}/quote-requests/${job.id}/findings/${must}/reply`, { reply: 'QUESTION', note: 'Still there?' }).expect(409);
  });
});

describe('the hold on firm quotations', () => {
  it('blocks a firm quotation until every must-change point is resolved or waived', async () => {
    const { b, job, eng, must } = await reviewedJob();
    await eng.post(`${S}/quote-requests/${job.id}/findings/share`).expect(200);
    const { eng: quoter, quoteId } = await s.firmQuote(job.id);

    const blocked = await quoter.post(`${S}/quotes/${quoteId}/issue`).expect(409);
    expect(blocked.body.error.message).toMatch(/1 "must change" finding is still open/);

    // The customer answering is not enough: the engineer has to close the point.
    await b.post(`${C}/quote-requests/${job.id}/findings/${must}/reply`, { reply: 'QUESTION', note: 'Is 0.8 mm fine?' }).expect(200);
    await quoter.post(`${S}/quotes/${quoteId}/issue`).expect(409);

    await eng.post(`${S}/findings/${must}/close`, { outcome: 'WAIVED', note: '0.8 mm is fine in PP.' }).expect(200);
    await eng.post(`${S}/findings/${must}/close`, { outcome: 'RESOLVED' }).expect(409);
    // The open suggestion never blocks.
    expect((await quoter.post(`${S}/quotes/${quoteId}/issue`).expect(200)).body.status).toBe('issued');

    const r = await view(b, job.id);
    expect(r.status).toBe('QUOTE_SENT');
    expect(r.review[0]).toMatchObject({ status: 'WAIVED', closeNote: '0.8 mm is fine in PP.' });
    expect(r.track).toMatchObject({ stop: 'quotation', move: 'decide' });
  });
});

describe('inspection needs', () => {
  it('asks every parts service how the parts should be inspected, as an optional answer', async () => {
    const b = await s.customer();
    const svc = (await b.get(`${C}/services/cnc-machining`).expect(200)).body.service;
    const q = svc.requirements.find((f: any) => f.key === 'inspection');
    expect(q).toMatchObject({ type: 'select', section: 'quality' });
    expect(q.required).toBeFalsy();
    expect(q.options).toContain('Not sure');
    const design = (await b.get(`${C}/services/pcb-design`).expect(200)).body.service;
    expect(design.requirements.some((f: any) => f.key === 'inspection')).toBe(false);
  });
});
