import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { BASE, createStaff, makeApp, processJobs, resetDb, signIn, testContext, type TestCtx } from './helpers';
import { scenario } from './scenario';

/**
 * Production transparency (stage updates with photos, report types) and the
 * mold passport (tools the customer owns, their log, shot counter, PDF and
 * the right to ask for the tool to be moved).
 */
let ctx: TestCtx;
let app: Express;
let s: ReturnType<typeof scenario>;
const C = BASE.client;
const S = BASE.staff;
const A = BASE.admin;

// A 1 x 1 pixel PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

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

async function production() {
  return signIn(app, 'staff', await createStaff(ctx, 'PRODUCTION_MANAGER', `pm-${Date.now()}@cadlete.test`));
}

async function photoFor(tab: Awaited<ReturnType<typeof production>>, fields: Record<string, string>) {
  return (await tab.uploadTo(`${S}/files`, PNG, 'shot.png', fields).expect(201)).body.file.id as string;
}

describe('stage updates', () => {
  it('shows production photos and a video link on the customer’s order and emails them', async () => {
    const { b, orderId } = await s.placedOrder();
    const pm = await production();
    const fileId = await photoFor(pm, { orderId });
    await pm.post(`${S}/orders/${orderId}/updates`, { title: 'Nothing' }).expect(400);
    await pm
      .post(`${S}/orders/${orderId}/updates`, {
        title: 'Mold T1 shots',
        note: 'First shots from the new mold.',
        videoUrl: 'https://example.com/t1.mp4',
        fileIds: [fileId],
      })
      .expect(201);

    const o = (await b.get(`${C}/orders/${orderId}`).expect(200)).body;
    const update = o.order.timeline.find((e: { title: string }) => e.title === 'Mold T1 shots');
    expect(update).toMatchObject({ note: 'First shots from the new mold.', videoUrl: 'https://example.com/t1.mp4' });
    expect(update.media).toHaveLength(1);
    expect(update.media[0]).toMatchObject({ kind: 'PRODUCTION_MEDIA', fileId });
    // Stage photos are not repeated in the documents list.
    expect(o.documents.some((d: { fileId: string }) => d.fileId === fileId)).toBe(false);

    const photo = await b.get(`${C}/files/${fileId}/photo`).expect(200);
    expect(photo.headers['content-type']).toBe('image/png');
    expect(photo.headers['content-disposition']).toBeUndefined();
    const stranger = await s.customer({ email: 'stranger@example.com' });
    await stranger.get(`${C}/files/${fileId}/photo`).expect(404);

    await processJobs(ctx);
    expect(ctx.mailer.sent.some((m) => m.subject.includes('New update on your order') || m.text.includes('Mold T1 shots'))).toBe(true);
  });

  it('accepts FAI, CMM and dimension reports as order documents', async () => {
    const { b, orderId } = await s.placedOrder();
    const pm = await production();
    const fileId = await photoFor(pm, { orderId });
    await pm
      .post(`${S}/orders/${orderId}/documents`, { fileId, kind: 'FIRST_ARTICLE_INSPECTION', title: 'FAI, housing rev A' })
      .expect(201);
    const docs = (await b.get(`${C}/orders/${orderId}`).expect(200)).body.documents;
    expect(docs[0]).toMatchObject({ kind: 'FIRST_ARTICLE_INSPECTION', label: 'First article inspection (FAI) report' });
  });
});

describe('mold passport', () => {
  async function passport() {
    const placed = await s.placedOrder();
    const pm = await production();
    const id = (
      await pm
        .post(`${S}/tools`, {
          orderId: placed.orderId,
          kind: 'INJECTION_MOLD',
          name: 'Housing mold',
          partNames: ['Housing'],
          material: 'P20',
          cavities: 2,
          expectedLifeShots: 100000,
          storageLocation: 'Rajkot, rack B2',
          internalNotes: 'Ejector pin 4 is tight.',
        })
        .expect(201)
    ).body.id as string;
    return { ...placed, pm, id };
  }

  it('gives the customer a passport that stays up to date, without internal notes', async () => {
    const { b, pm, id } = await passport();
    await pm.post(`${S}/tools/${id}/events`, { kind: 'PRODUCTION_RUN', title: 'Batch 1' }).expect(400);
    await pm.post(`${S}/tools/${id}/events`, { kind: 'PRODUCTION_RUN', title: 'Batch 1', shots: 1200 }).expect(201);
    await pm.post(`${S}/tools/${id}/events`, { kind: 'NOTE', title: 'Check the slide', isInternal: true }).expect(201);
    const photo = await photoFor(pm, { toolId: id });
    await pm.post(`${S}/tools/${id}/photos`, { fileId: photo, caption: 'Moving half' }).expect(201);

    const list = (await b.get(`${C}/tools`).expect(200)).body.tools;
    expect(list).toHaveLength(1);
    const t = (await b.get(`${C}/tools/${id}`).expect(200)).body.tool;
    expect(t).toMatchObject({
      name: 'Housing mold',
      material: 'P20',
      cavities: 2,
      shotCount: 1200,
      lifeUsedPct: 1.2,
      status: 'STORED',
      storageLocation: 'Rajkot, rack B2',
      owner: 'Verma Devices',
    });
    expect(t.reference).toMatch(/^TL-\d{4}-\d{6}$/);
    expect(t.statement).toContain('Verma Devices');
    expect(t.photos).toEqual([expect.objectContaining({ fileId: photo, caption: 'Moving half' })]);
    expect(JSON.stringify(t)).not.toContain('Ejector pin');
    expect(t.log.map((e: { title: string }) => e.title)).not.toContain('Check the slide');

    const pdf = await b.get(`${C}/tools/${id}/passport.pdf`).expect(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(Buffer.from(pdf.body).subarray(0, 4).toString()).toBe('%PDF');

    // Another company never sees it.
    const stranger = await s.customer({ email: 'stranger@example.com' });
    await stranger.get(`${C}/tools/${id}`).expect(404);
    expect((await stranger.get(`${C}/tools`).expect(200)).body.tools).toEqual([]);
  });

  it('lets the owner ask for the tool to be moved, once, and tells the team', async () => {
    const { b, id } = await passport();
    await b.post(`${C}/tools/${id}/transfer-request`, { destination: 'x' }).expect(400);
    await b.post(`${C}/tools/${id}/transfer-request`, { destination: 'Our plant in Pune, Maharashtra', note: 'Ship by road.' }).expect(200);
    await b.post(`${C}/tools/${id}/transfer-request`, { destination: 'Somewhere else entirely' }).expect(409);
    const t = (await b.get(`${C}/tools/${id}`).expect(200)).body.tool;
    expect(t.status).toBe('TRANSFER_REQUESTED');
    expect(t.log[0]).toMatchObject({ kind: 'TRANSFER_REQUESTED' });
    await processJobs(ctx);
    expect(ctx.mailer.sent.some((m) => m.to === ctx.config.STAFF_NOTIFY_EMAIL && m.subject.includes('move requested'))).toBe(true);
  });

  it('only staff with order rights write passports, and an administrator sets the ownership wording', async () => {
    const { id, orderId } = await passport();
    const sales = await s.staff('SALES');
    await sales.post(`${S}/tools`, { orderId, kind: 'OTHER', name: 'Fixture' }).expect(403);
    await sales.patch(`${S}/tools/${id}`, { condition: 'Good' }).expect(403);

    const admin = await signIn(app, 'admin', await createStaff(ctx, 'SUPER_ADMIN', 'boss@cadlete.test'));
    await admin.put(`${A}/settings/tooling`, { ownershipStatement: 'too short' }).expect(400);
    await admin
      .put(`${A}/settings/tooling`, {
        ownershipStatement: '{tool} is the property of {company}. It may be moved anywhere on written request.',
      })
      .expect(200);
    const pm = await production();
    const t = (await pm.get(`${S}/tools/${id}`).expect(200)).body.tool;
    expect(t.statement).toMatch(/^Housing mold \(TL-\d{4}-\d{6}\) is the property of Verma Devices\./);
  });
});
