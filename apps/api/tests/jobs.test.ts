import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { TRACK_STOPS, inView, trackOf } from '@cadlete/shared';
import { BASE, browser, makeApp, resetDb, testContext, type TestCtx } from './helpers';
import { scenario } from './scenario';

/**
 * The job track: one request, its quotation and its order shown as one job
 * that is either the customer's move or with CADLETE.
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

describe('the track rule', () => {
  const order = (status: string, due = '0', paid = '0') => ({ status, amountDueNow: due, amountPaid: paid });

  it('walks a job through the seven stops in order', () => {
    const path = [
      trackOf({ requestStatus: 'DRAFT' }),
      trackOf({ requestStatus: 'UNDER_ENGINEERING_REVIEW' }),
      trackOf({ requestStatus: 'QUOTE_SENT' }),
      trackOf({ requestStatus: 'CONVERTED', order: order('CONFIRMED') }),
      trackOf({ requestStatus: 'CONVERTED', order: order('IN_PRODUCTION') }),
      trackOf({ requestStatus: 'CONVERTED', order: order('QUALITY_INSPECTION') }),
      trackOf({ requestStatus: 'CONVERTED', order: order('SHIPPED') }),
    ];
    expect(path.map((t) => t.stop)).toEqual([...TRACK_STOPS]);
    expect(path.map((t) => t.index)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('says whose move it is', () => {
    expect(trackOf({ requestStatus: 'DRAFT' })).toMatchObject({ turn: 'you', move: 'finish_brief' });
    expect(trackOf({ requestStatus: 'NEEDS_INFO' })).toMatchObject({ turn: 'you', move: 'answer' });
    expect(trackOf({ requestStatus: 'NEEDS_INFO', openMustFix: 2 })).toMatchObject({ turn: 'you', move: 'revise' });
    expect(trackOf({ requestStatus: 'COSTING' })).toMatchObject({ stop: 'quotation', turn: 'cadlete', move: null });
    expect(trackOf({ requestStatus: 'QUOTE_SENT' })).toMatchObject({ turn: 'you', move: 'decide' });
    expect(trackOf({ requestStatus: 'REJECTED' })).toMatchObject({ turn: 'closed' });
    expect(trackOf({ requestStatus: 'EXPIRED' })).toMatchObject({ turn: 'closed' });
  });

  it('holds an unpaid order at the order stop until the advance is paid, but never once production has started', () => {
    expect(trackOf({ requestStatus: 'CONVERTED', order: order('CONFIRMED', '500.00', '0.00') })).toMatchObject({
      stop: 'order',
      turn: 'you',
      move: 'pay',
    });
    expect(trackOf({ requestStatus: 'CONVERTED', order: order('CONFIRMED', '500.00', '500.00') })).toMatchObject({ turn: 'cadlete' });
    expect(trackOf({ requestStatus: 'CONVERTED', order: order('IN_PRODUCTION', '500.00', '0.00') })).toMatchObject({
      stop: 'production',
      turn: 'cadlete',
    });
  });

  it('finishes on delivery and marks a cancelled order closed', () => {
    expect(trackOf({ requestStatus: 'CONVERTED', order: order('DELIVERED') })).toMatchObject({ stop: 'delivery', turn: 'done' });
    expect(trackOf({ requestStatus: 'CONVERTED', order: order('COMPLETED') })).toMatchObject({ turn: 'done' });
    expect(trackOf({ requestStatus: 'CONVERTED', order: order('CANCELLED') })).toMatchObject({ turn: 'closed' });
  });

  it('keeps an order on hold at the stop where it paused', () => {
    expect(trackOf({ requestStatus: 'CONVERTED', order: { ...order('ON_HOLD'), heldFrom: 'IN_PRODUCTION' } })).toMatchObject({
      stop: 'production',
      turn: 'cadlete',
      paused: true,
    });
  });

  it('puts every job in exactly one of your move, with CADLETE, drafts or finished', () => {
    const statuses = [
      'DRAFT',
      'NEW',
      'NEEDS_INFO',
      'UNDER_ENGINEERING_REVIEW',
      'COSTING',
      'QUOTE_SENT',
      'NEGOTIATION',
      'REJECTED',
      'EXPIRED',
    ];
    for (const st of statuses) {
      const t = trackOf({ requestStatus: st });
      const homes = (['you', 'cadlete', 'draft', 'finished'] as const).filter((v) => inView(t, st, v));
      expect(homes, st).toHaveLength(1);
    }
  });
});

describe('jobs list', () => {
  it('follows one job from brief to delivery, moving between the views', async () => {
    const b = await s.verifiedCustomer();
    const view = async (v: string) => (await b.get(`${C}/jobs?view=${v}`).expect(200)).body;

    // 1. An unsent brief.
    const draft = (await b.post(`${C}/quote-requests`, { serviceSlug: 'injection-molding' }).expect(201)).body.request;
    expect(draft.track).toMatchObject({ stop: 'brief', turn: 'you' });
    expect((await view('draft')).jobs.map((j: any) => j.id)).toEqual([draft.id]);
    await ctx.db.quoteRequest.delete({ where: { id: draft.id } });

    // 2. Sent: with the engineer.
    const job = await s.moldingJob(b, { parts: ['Housing', 'Lid'] });
    let list = await view('cadlete');
    expect(list.jobs).toHaveLength(1);
    expect(list.jobs[0]).toMatchObject({ id: job.id, title: 'Housing and 1 more', itemCount: 2, order: null, track: { stop: 'review' } });
    expect(list.counts).toEqual({ all: 1, you: 0, cadlete: 1, draft: 0, finished: 0 });

    // 3. Quotation issued: the customer's move.
    const { eng, quoteId } = await s.firmQuote(job.id);
    await eng.post(`${S}/quotes/${quoteId}/issue`).expect(200);
    list = await view('you');
    expect(list.jobs[0]).toMatchObject({ id: job.id, quote: { kind: 'FIRM', grandTotal: '100300.00' }, track: { move: 'decide' } });
    expect((await view('cadlete')).total).toBe(0);

    // 4. Order placed with an advance due: still the customer's move, now to pay.
    const order = (await b.post(`${C}/quotes/${quoteId}/accept`, { acceptTerms: true }).expect(201)).body.order;
    list = await view('you');
    expect(list.jobs[0]).toMatchObject({
      id: job.id,
      order: { id: order.id, reference: order.reference, amountDueNow: '100300.00', amountPaid: '0.00' },
      track: { stop: 'order', move: 'pay' },
    });

    // 5. Paid: with CADLETE, then through production to delivery.
    const fin = await s.staff('FINANCE');
    await fin.post(`${S}/orders/${order.id}/payments`, { amount: 100300, method: 'bank_transfer', reference: 'UTR1' }).expect(201);
    expect((await view('cadlete')).jobs[0].track).toMatchObject({ stop: 'order', turn: 'cadlete' });
    const pm = await s.staff('PRODUCTION_MANAGER');
    await pm.patch(`${S}/orders/${order.id}/status`, { status: 'IN_PRODUCTION' }).expect(200);
    expect((await view('cadlete')).jobs[0].track).toMatchObject({ stop: 'production', headline: 'In production' });
    await pm.patch(`${S}/orders/${order.id}/status`, { status: 'ON_HOLD', note: 'Waiting for resin' }).expect(200);
    expect((await view('cadlete')).jobs[0].track).toMatchObject({ stop: 'production', paused: true });
    await pm.patch(`${S}/orders/${order.id}/status`, { status: 'DELIVERED' }).expect(200);
    expect((await view('cadlete')).total).toBe(0);
    list = await view('finished');
    expect(list.jobs[0]).toMatchObject({ id: job.id, track: { stop: 'delivery', turn: 'done' } });

    // The request itself carries the same order and track, so the job page needs one call.
    const request = (await b.get(`${C}/quote-requests/${job.id}`).expect(200)).body.request;
    expect(request.order).toMatchObject({ id: order.id, status: 'DELIVERED', paymentStatus: 'PAID' });
    expect(request.track).toMatchObject({ stop: 'delivery', turn: 'done' });
  });

  it('searches by part, project, order reference and PO number, and never shows another company’s jobs', async () => {
    const { b, order, requestId } = await s.placedOrder();
    await ctx.db.order.update({ where: { id: order.id }, data: { poNumber: 'PO-7781' } });
    const project = (await b.post(`${C}/projects`, { name: 'Feeder' }).expect(201)).body.project;
    const second = await s.instantJob(b, { projectId: project.id, name: 'Gear cover' });

    const find = async (q: string) =>
      (await b.get(`${C}/jobs?search=${encodeURIComponent(q)}`).expect(200)).body.jobs.map((j: any) => j.id);
    expect(await find('gear')).toEqual([second.id]);
    expect(await find('feeder')).toEqual([second.id]);
    expect(await find(order.reference)).toEqual([requestId]);
    expect(await find('po-7781')).toEqual([requestId]);
    expect((await b.get(`${C}/jobs?projectId=${project.id}`)).body.total).toBe(1);
    expect(JSON.stringify((await b.get(`${C}/jobs`)).body)).not.toMatch(/unitCost|internalCost|marginPct/);

    const other = await s.customer({ email: 'other@example.com', companyName: 'Other Co' });
    expect((await other.get(`${C}/jobs`).expect(200)).body).toMatchObject({ total: 0, jobs: [] });
    await browser(app).get(`${C}/jobs`).expect(401);
    await b.get(`${C}/jobs?view=everything`).expect(400);
  });
});

describe('parts sheet', () => {
  it('keeps a note per part, lets one file be used for two parts, and copies the note when quoting again', async () => {
    const b = await s.customer();
    const id = (await b.post(`${C}/quote-requests`, { serviceSlug: 'cnc-machining' }).expect(201)).body.request.id;
    const fileId = await s.upload(b, 'shaft.stl');
    const saved = (
      await b
        .patch(`${C}/quote-requests/${id}`, {
          items: [
            { fileId, name: 'Shaft, steel', quantity: 50, configuration: {}, note: 'Mild steel, zinc plated' },
            { fileId, name: 'Shaft, stainless', quantity: 20, configuration: {}, note: '  ' },
          ],
          options: { material: 'Other / not sure' },
        })
        .expect(200)
    ).body.request;
    expect(saved.items.map((i: any) => [i.name, i.note, i.revision, i.file.id])).toEqual([
      ['Shaft, steel', 'Mild steel, zinc plated', 1, fileId],
      ['Shaft, stainless', null, 1, fileId],
    ]);
    await b
      .patch(`${C}/quote-requests/${id}`, { items: [{ fileId, name: 'X', quantity: 1, configuration: {}, note: 'n'.repeat(1001) }] })
      .expect(400);

    const sent = (await b.post(`${C}/quote-requests/${id}/submit`).expect(200)).body.request;
    const again = (await b.post(`${C}/quote-requests`, { serviceSlug: 'cnc-machining', copyItemId: sent.items[0].id }).expect(201)).body
      .request;
    expect(again.items[0]).toMatchObject({ name: 'Shaft, steel', quantity: 50, note: 'Mild steel, zinc plated' });

    // Staff see the note next to the part.
    const eng = await s.staff('ENGINEER');
    const seen = (await eng.get(`${S}/quote-requests/${id}`).expect(200)).body.request;
    expect(seen.items[0]).toMatchObject({ name: 'Shaft, steel', note: 'Mild steel, zinc plated' });
  });
});
