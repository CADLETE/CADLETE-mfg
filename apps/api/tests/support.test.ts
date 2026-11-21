import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { BASE, makeApp, processJobs, resetDb, testContext, type TestCtx } from './helpers';
import { scenario } from './scenario';

/** Support centre: conversations about orders, invoices, delivery and anything else. */
let ctx: TestCtx;
let app: Express;
let s: ReturnType<typeof scenario>;
const C = BASE.client;
const S = BASE.staff;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');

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

describe('support conversations', () => {
  it('runs a conversation from question to answer to close, waiting on one side at a time', async () => {
    const { b, orderId, order } = await s.placedOrder();
    const file = (await b.upload(PDF, 'photo-of-damage.pdf').expect(201)).body.file.id;
    await b.post(`${C}/support/threads`, { topic: 'QUALITY', subject: 'x', body: 'Hi' }).expect(400);

    const id = (
      await b
        .post(`${C}/support/threads`, {
          topic: 'QUALITY',
          subject: 'Two housings arrived scratched',
          body: 'Two of the 2,000 housings have a scratch on the front face. Photos attached.',
          orderId,
          fileIds: [file],
        })
        .expect(201)
    ).body.id;
    let t = (await b.get(`${C}/support/threads/${id}`).expect(200)).body.thread;
    expect(t).toMatchObject({
      reference: expect.stringMatching(/^SUP-\d{4}-\d{6}$/),
      status: 'OPEN',
      order: { id: orderId, reference: order.reference },
    });
    expect(t.messages[0]).toMatchObject({ fromStaff: false, author: 'Nisha Verma', files: [{ name: 'photo-of-damage.pdf' }] });
    await processJobs(ctx);
    expect(ctx.mailer.sent.some((m) => m.subject.includes('Two housings arrived scratched'))).toBe(true);

    // Staff answer, and leave a note only colleagues see.
    const qc = await s.staff('QUALITY_CONTROL');
    await qc.post(`${S}/support/${id}/messages`, { body: 'Reply' }).expect(403); // reading, not answering
    const eng = await s.staff('ENGINEER');
    const inbox = (await eng.get(`${S}/support`).expect(200)).body;
    expect(inbox.threads[0]).toMatchObject({ id, company: 'Verma Devices', customer: 'Nisha Verma', status: 'OPEN' });
    await eng.post(`${S}/support/${id}/messages`, { body: 'Checked the batch photos; likely transit.', internal: true }).expect(201);
    await eng.post(`${S}/support/${id}/messages`, { body: 'Sorry about that. We will send two replacements with tracking.' }).expect(201);
    await eng.get(`${S}/files/${file}/content`).expect(200);

    t = (await b.get(`${C}/support/threads/${id}`)).body.thread;
    expect(t.status).toBe('WAITING_CUSTOMER');
    expect(t.messages.map((m: any) => m.body)).toEqual([
      'Two of the 2,000 housings have a scratch on the front face. Photos attached.',
      'Sorry about that. We will send two replacements with tracking.',
    ]);
    expect(JSON.stringify(t)).not.toContain('likely transit');
    expect((await b.get(`${C}/home`)).body.support).toEqual([expect.objectContaining({ id, subject: 'Two housings arrived scratched' })]);
    await processJobs(ctx);
    expect(ctx.mailer.sent.some((m) => m.to === 'nisha@example.com' && m.text.includes('two replacements'))).toBe(true);

    // The customer replies (back to CADLETE), then closes it; a later reply reopens it.
    await b.post(`${C}/support/threads/${id}/messages`, { body: 'Thank you.' }).expect(201);
    expect((await b.get(`${C}/support/threads/${id}`)).body.thread.status).toBe('OPEN');
    await b.post(`${C}/support/threads/${id}/close`).expect(200);
    expect((await b.get(`${C}/support/threads?status=closed`)).body.threads).toHaveLength(1);
    expect((await b.get(`${C}/support/threads?status=open`)).body.threads).toHaveLength(0);
    await b.post(`${C}/support/threads/${id}/messages`, { body: 'One more thing.' }).expect(201);
    expect((await b.get(`${C}/support/threads/${id}`)).body.thread.status).toBe('OPEN');

    const staffView = (await eng.get(`${S}/support/${id}`).expect(200)).body.thread;
    expect(staffView.messages.find((m: any) => m.internal)?.body).toBe('Checked the batch photos; likely transit.');
    expect(staffView.assignedTo?.name).toBe('ENGINEER');
  });

  it('keeps every company’s conversations, jobs, orders and files to itself', async () => {
    const { b, orderId } = await s.placedOrder();
    const id = (
      await b.post(`${C}/support/threads`, { topic: 'BILLING', subject: 'Invoice address', body: 'Please change it.' }).expect(201)
    ).body.id;
    const other = await s.customer({ email: 'other@example.com', companyName: 'Other Co' });
    expect((await other.get(`${C}/support/threads`)).body.threads).toEqual([]);
    await other.get(`${C}/support/threads/${id}`).expect(404);
    await other.post(`${C}/support/threads/${id}/messages`, { body: 'Hello' }).expect(404);
    await other.post(`${C}/support/threads`, { topic: 'ORDER', subject: 'Their order', body: 'Where is it?', orderId }).expect(404);
    const theirs = (await b.upload(PDF, 'mine.pdf').expect(201)).body.file.id;
    await other.post(`${C}/support/threads`, { topic: 'OTHER', subject: 'Files', body: 'See file', fileIds: [theirs] }).expect(404);
  });
});
