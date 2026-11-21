import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { binaryStl, boxTriangles } from './fixtures/make';
import { BASE, browser, createStaff, makeApp, processJobs, resetDb, signIn, testContext, type TestCtx } from './helpers';
import { SERVICES, serviceDefinition, validateRequirements } from '../src/catalog/services';

/**
 * The client app as customers use it: an account first, then projects,
 * service-specific requests, a parts library and account settings.
 * Guest workspaces are off here, exactly as in production.
 */
let ctx: TestCtx;
let app: Express;
const C = BASE.client;

beforeAll(() => {
  ctx = testContext({ ALLOW_GUEST_QUOTES: 'false' });
  app = makeApp(ctx);
});
afterAll(() => ctx.db.$disconnect());
beforeEach(async () => {
  await resetDb(ctx);
  ctx.mailer.sent.length = 0;
});

const signUp = {
  title: 'Ms',
  firstName: 'Nisha',
  lastName: 'Verma',
  email: 'nisha@example.com',
  password: 'Correct-horse-21',
  companyName: 'Verma Devices',
  country: 'in',
  phone: '+91 98765 43210',
  postalCode: '380058',
};

async function customer(over: Partial<typeof signUp> = {}) {
  const b = browser(app);
  await b.post(`${C}/auth/register`, { ...signUp, ...over }).expect(201);
  return b;
}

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

/** A submitted 3D-printing request with one part, optionally inside a project. */
async function submittedPart(b: ReturnType<typeof browser>, projectId?: string, name = 'Bracket') {
  const id = (await b.post(`${C}/quote-requests`, { serviceSlug: '3d-printing', ...(projectId ? { projectId } : {}) }).expect(201)).body
    .request.id as string;
  const up = await b.upload(binaryStl(boxTriangles(40, 30, 20)), 'bracket.stl').expect(201);
  await processJobs(ctx);
  await b.patch(`${C}/quote-requests/${id}`, { items: [{ fileId: up.body.file.id, name, quantity: 10, configuration: fdm }] }).expect(200);
  const sub = await b.post(`${C}/quote-requests/${id}/submit`).expect(200);
  return { id, fileId: up.body.file.id as string, itemId: sub.body.request.items[0].id as string, request: sub.body.request };
}

describe('an account is required', () => {
  it('refuses uploads and new requests from visitors without an account', async () => {
    const visitor = browser(app);
    const upload = await visitor.upload(binaryStl(boxTriangles(10, 10, 10)), 'cube.stl');
    expect(upload.status).toBe(401);
    await visitor.post(`${C}/quote-requests`, { serviceSlug: '3d-printing' }).expect(401);
    expect(await ctx.db.fileAsset.count()).toBe(0);
    expect(await ctx.db.guest.count()).toBe(0);
    // Browsing the catalogue stays open.
    await visitor.get(`${C}/services`).expect(200);
  });
});

describe('sign-up', () => {
  it('stores the title, name, company, country, phone and postal code, and when the terms were accepted', async () => {
    const b = await customer();
    const account = (await b.get(`${C}/account`).expect(200)).body;
    expect(account.user).toMatchObject({
      title: 'Ms',
      name: 'Nisha Verma',
      email: 'nisha@example.com',
      phone: '+91 98765 43210',
      emailVerified: false,
    });
    expect(account.company).toMatchObject({ name: 'Verma Devices', isPersonal: false, country: 'IN', postalCode: '380058' });
    expect(account.role).toBe('OWNER');
    const user = await ctx.db.user.findUniqueOrThrow({ where: { email: 'nisha@example.com' } });
    expect(user.termsAcceptedAt).toBeInstanceOf(Date);
  });

  it('rejects a missing name, an unknown country and a phone number that is not one', async () => {
    const bad = await browser(app).post(`${C}/auth/register`, {
      email: 'x@example.com',
      password: 'Correct-horse-21',
      firstName: 'Only',
      country: 'XX',
      phone: 'call me',
    });
    expect(bad.status).toBe(400);
    const paths = bad.body.error.details.map((d: any) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['lastName', 'country', 'phone']));
    expect(await ctx.db.user.count()).toBe(0);
  });

  it('creates a personal workspace when no company is given', async () => {
    const b = await customer({ companyName: undefined, email: 'solo@example.com' });
    expect((await b.get(`${C}/account`)).body.company).toMatchObject({ isPersonal: true, name: 'Nisha Verma (personal)' });
  });
});

describe('projects', () => {
  it('creates, lists, renames and archives a project', async () => {
    const b = await customer();
    await b.post(`${C}/projects`, { name: 'X' }).expect(400);
    const created = (
      await b.post(`${C}/projects`, { name: 'Smart feeder', description: 'Enclosure and PCB', customerReference: 'PO-118' }).expect(201)
    ).body.project;
    expect(created).toMatchObject({ name: 'Smart feeder', status: 'ACTIVE', customerReference: 'PO-118' });

    await submittedPart(b, created.id);
    const list = (await b.get(`${C}/projects`).expect(200)).body.projects;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: created.id, requestCount: 1, quotesReady: 1, orderCount: 0 });

    const detail = (await b.get(`${C}/projects/${created.id}`).expect(200)).body;
    expect(detail.jobs).toHaveLength(1);
    expect(detail.jobs[0]).toMatchObject({
      title: 'Bracket',
      status: 'QUOTE_SENT',
      project: { id: created.id, name: 'Smart feeder' },
      quote: { kind: 'INSTANT' },
      order: null,
      track: { stop: 'quotation', turn: 'you', move: 'decide' },
    });

    await b.patch(`${C}/projects/${created.id}`, { name: 'Smart feeder v2', status: 'ARCHIVED' }).expect(200);
    expect((await b.get(`${C}/projects`)).body.projects).toHaveLength(0);
    expect((await b.get(`${C}/projects?status=archived`)).body.projects[0].name).toBe('Smart feeder v2');
  });

  it('keeps one company’s projects away from another', async () => {
    const alice = await customer();
    const project = (await alice.post(`${C}/projects`, { name: 'Private job' })).body.project;
    const bob = await customer({ email: 'bob@example.com', companyName: 'Bob Works' });
    await bob.get(`${C}/projects/${project.id}`).expect(404);
    await bob.patch(`${C}/projects/${project.id}`, { name: 'Mine now' }).expect(404);
    // Bob cannot file his own request under Alice's project either.
    await bob.post(`${C}/quote-requests`, { serviceSlug: '3d-printing', projectId: project.id }).expect(404);
    const own = (await bob.post(`${C}/quote-requests`, { serviceSlug: '3d-printing' })).body.request.id;
    await bob.patch(`${C}/quote-requests/${own}`, { projectId: project.id }).expect(404);
    expect((await bob.get(`${C}/projects`)).body.projects).toHaveLength(0);
  });

  it('moves a draft between projects and filters the quote list by project', async () => {
    const b = await customer();
    const p1 = (await b.post(`${C}/projects`, { name: 'Project one' })).body.project;
    const p2 = (await b.post(`${C}/projects`, { name: 'Project two' })).body.project;
    const draft = (await b.post(`${C}/quote-requests`, { serviceSlug: 'cnc-machining', projectId: p1.id })).body.request;
    expect(draft.project).toEqual({ id: p1.id, name: 'Project one' });
    await b.patch(`${C}/quote-requests/${draft.id}`, { projectId: p2.id }).expect(200);
    expect((await b.get(`${C}/quote-requests?projectId=${p2.id}`)).body).toMatchObject({ total: 1 });
    expect((await b.get(`${C}/quote-requests?projectId=${p1.id}`)).body.total).toBe(0);
    expect((await b.get(`${C}/quote-requests?status=draft`)).body.requests[0].reference).toBe(draft.reference);
    expect((await b.get(`${C}/quote-requests?status=quoted`)).body.total).toBe(0);
  });
});

describe('submitting a request', () => {
  it('uses the account’s contact details, with no contact form and no second consent', async () => {
    const b = await customer();
    const { request } = await submittedPart(b);
    expect(request.contact).toMatchObject({
      name: 'Nisha Verma',
      email: 'nisha@example.com',
      phone: '+91 98765 43210',
      company: 'Verma Devices',
      country: 'IN',
    });
    // The billing country from the account drives tax: GST for India in the test settings.
    expect(request.quotes[0].version.taxLabel).toMatch(/^GST/);
    const lead = await ctx.db.lead.findUniqueOrThrow({ where: { email: 'nisha@example.com' } });
    expect(lead).toMatchObject({ name: 'Nisha Verma', companyName: 'Verma Devices', country: 'IN' });
  });

  it('cannot file a request under another email address', async () => {
    const b = await customer();
    const id = (await b.post(`${C}/quote-requests`, { serviceSlug: 'product-development' })).body.request.id;
    await b.patch(`${C}/quote-requests/${id}`, { options: { stage: 'Just an idea' } });
    const sub = await b
      .post(`${C}/quote-requests/${id}/submit`, {
        contact: { name: 'Someone Else', email: 'victim@example.com' },
        description: 'A connected pet feeder with an app.',
      })
      .expect(200);
    expect(sub.body.request.contact.email).toBe('nisha@example.com');
    expect(await ctx.db.lead.count({ where: { email: 'victim@example.com' } })).toBe(0);
  });
});

describe('service intake (catalogue)', () => {
  it('offers every service line with its own questions, and the shared closing questions', async () => {
    const list = (await browser(app).get(`${C}/services`).expect(200)).body.services;
    const slugs = list.map((s: any) => s.slug);
    expect(slugs).toEqual(
      expect.arrayContaining([
        'injection-molding',
        'pcb-design',
        'mechanical-design',
        'firmware-software',
        'product-development',
        'pcb-assembly',
      ]),
    );

    const molding = (await browser(app).get(`${C}/services/injection-molding`).expect(200)).body.service;
    expect(molding.quantityLabel).toBe('First order quantity');
    const keys = molding.requirements.map((f: any) => f.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'scope',
        'material',
        'annualVolume',
        'toolingType',
        'cavities',
        'productLife',
        'documents',
        'neededBy',
        'nda',
      ]),
    );
    expect(molding.requirements.find((f: any) => f.key === 'toolingType').section).toBe('tooling');
    expect(molding.requirements.filter((f: any) => f.required).map((f: any) => f.key)).toEqual(['material', 'annualVolume']);
  });

  it('has unique question keys per service and a section on every non-essential question', () => {
    for (const s of SERVICES) {
      const keys = s.requirements.map((f) => f.key);
      expect(new Set(keys).size, `${s.slug} has duplicate keys`).toBe(keys.length);
      for (const f of s.requirements) {
        if (f.type === 'select' || f.type === 'multiselect') expect(f.options?.length, `${s.slug}.${f.key} options`).toBeGreaterThan(1);
        for (const rule of [f.showIf, f.hideIf])
          if (rule) expect(keys, `${s.slug}.${f.key} depends on a missing question`).toContain(rule.key);
      }
    }
  });

  it('ignores answers to hidden questions and validates dates', () => {
    const molding = serviceDefinition('injection-molding')!;
    const base = { material: 'ABS', annualVolume: 20000 };
    expect(validateRequirements(molding, base).success).toBe(true);
    expect(validateRequirements(molding, { material: 'ABS' }).success).toBe(false);
    // Tooling questions are hidden when the customer already has a mould: a stale answer is dropped, not rejected.
    const existing = validateRequirements(molding, {
      ...base,
      scope: 'Parts from a mould I already have',
      cavities: 'not-an-option',
      existingMould: 'Two cavity P20 tool',
    });
    expect(existing.success).toBe(true);
    expect(validateRequirements(molding, { ...base, cavities: 'not-an-option' }).success).toBe(false);
    expect(validateRequirements(molding, { ...base, neededBy: '2027-01-15' }).success).toBe(true);
    expect(validateRequirements(molding, { ...base, neededBy: 'next month' }).success).toBe(false);
    expect(validateRequirements(molding, { ...base, documents: ['Material certificate', 'Certificate of conformance'] }).success).toBe(
      true,
    );
  });

  it('routes an injection-molding request to engineering review with its answers', async () => {
    const b = await customer();
    const id = (await b.post(`${C}/quote-requests`, { serviceSlug: 'injection-molding' })).body.request.id;
    const up = await b.upload(binaryStl(boxTriangles(60, 40, 20)), 'housing.stl').expect(201);
    await processJobs(ctx);
    await b.patch(`${C}/quote-requests/${id}`, {
      items: [{ fileId: up.body.file.id, name: 'Housing', quantity: 2000, configuration: {} }],
      options: { material: 'ABS' },
    });
    const missing = await b.post(`${C}/quote-requests/${id}/submit`).expect(400);
    expect(missing.body.error.details.map((d: any) => d.path)).toContain('options.annualVolume');
    await b.patch(`${C}/quote-requests/${id}`, {
      options: {
        scope: 'A new mould and parts',
        material: 'ABS',
        annualVolume: 20000,
        toolingType: 'Production tooling (steel)',
        documents: ['Material certificate'],
        nda: true,
      },
    });
    const ok = (await b.post(`${C}/quote-requests/${id}/submit`).expect(200)).body.request;
    expect(ok).toMatchObject({
      status: 'UNDER_ENGINEERING_REVIEW',
      mode: 'ESTIMATE_REVIEW',
      options: { toolingType: 'Production tooling (steel)', nda: true },
    });
    expect(ok.quotes).toHaveLength(0);
  });
});

describe('parts library and quoting again', () => {
  it('lists submitted parts with their last price, never drafts, never another company’s', async () => {
    const b = await customer();
    const project = (await b.post(`${C}/projects`, { name: 'Brackets' })).body.project;
    const { itemId } = await submittedPart(b, project.id, 'Wall bracket');
    await b.post(`${C}/quote-requests`, { serviceSlug: '3d-printing' }); // an empty draft

    const parts = (await b.get(`${C}/parts`).expect(200)).body;
    expect(parts.total).toBe(1);
    expect(parts.parts[0]).toMatchObject({
      id: itemId,
      name: 'Wall bracket',
      quantity: 10,
      service: { slug: '3d-printing' },
      project: { name: 'Brackets' },
      file: { name: 'bracket.stl', sizeMm: [40, 30, 20] },
    });
    expect(parts.parts[0].lastPrice).toMatchObject({ currency: 'INR', quantity: '10' });
    expect(JSON.stringify(parts)).not.toMatch(/unitCost|storageKey|internalCost/);
    expect((await b.get(`${C}/parts?search=wall`)).body.total).toBe(1);
    expect((await b.get(`${C}/parts?search=gearbox`)).body.total).toBe(0);

    const other = await customer({ email: 'other@example.com', companyName: 'Other Co' });
    expect((await other.get(`${C}/parts`)).body.total).toBe(0);
  });

  it('starts a new request from a part in the library, and only from the caller’s own parts', async () => {
    const b = await customer();
    const { id, itemId, fileId } = await submittedPart(b);
    await ctx.db.quoteRequest.update({
      where: { id },
      data: { options: { documents: ['Material certificate'], neededBy: '2027-01-15', customerRef: 'PO-1', targetPrice: '100' } },
    });
    const again = (await b.post(`${C}/quote-requests`, { serviceSlug: '3d-printing', copyItemId: itemId }).expect(201)).body.request;
    expect(again.status).toBe('DRAFT');
    // The specification comes along; the date, PO and target price of the earlier order do not.
    expect(again.options).toEqual({ documents: ['Material certificate'] });
    expect(again.items).toHaveLength(1);
    expect(again.items[0]).toMatchObject({ name: 'Bracket', quantity: 10, configuration: { material: 'PLA' }, file: { id: fileId } });
    // The copied draft prices and submits like any other.
    await b.post(`${C}/quote-requests/${again.id}/submit`).expect(200);

    // A part belongs to one service: it cannot be copied into another.
    await b.post(`${C}/quote-requests`, { serviceSlug: 'cnc-machining', copyItemId: itemId }).expect(404);
    const other = await customer({ email: 'other@example.com', companyName: 'Other Co' });
    await other.post(`${C}/quote-requests`, { serviceSlug: '3d-printing', copyItemId: itemId }).expect(404);
  });
});

describe('home', () => {
  it('splits the customer’s jobs into "your move" and "with CADLETE"', async () => {
    const b = await customer();
    const empty = (await b.get(`${C}/home`).expect(200)).body;
    expect(empty).toEqual({
      confirmEmail: true,
      yourMove: [],
      withCadlete: [],
      drafts: { count: 0, latest: null },
      support: [],
      counts: { yourMove: 0, withCadlete: 0, finished: 0, projects: 0 },
    });

    const project = (await b.post(`${C}/projects`, { name: 'Launch batch' })).body.project;
    const { id } = await submittedPart(b, project.id); // instant quotation: the customer decides
    const draft = (await b.post(`${C}/quote-requests`, { serviceSlug: 'cnc-machining' })).body.request;

    // Staff ask a question: this job now waits on the customer too.
    const second = await submittedPart(b, project.id, 'Cover');
    await ctx.db.quoteRequest.update({ where: { id: second.id }, data: { status: 'NEEDS_INFO' } });
    // A third job is with the engineer.
    const third = await submittedPart(b, undefined, 'Hinge');
    await ctx.db.quoteRequest.update({ where: { id: third.id }, data: { status: 'UNDER_ENGINEERING_REVIEW' } });

    const home = (await b.get(`${C}/home`).expect(200)).body;
    expect(home.counts).toEqual({ yourMove: 2, withCadlete: 1, finished: 0, projects: 1 });
    expect(home.yourMove.map((j: any) => j.track.move).sort()).toEqual(['answer', 'decide']);
    expect(home.yourMove.find((j: any) => j.id === id)).toMatchObject({ title: 'Bracket', project: { name: 'Launch batch' } });
    expect(home.withCadlete).toHaveLength(1);
    expect(home.withCadlete[0]).toMatchObject({ id: third.id, track: { stop: 'review', turn: 'cadlete' } });
    // An unsent brief is neither lane: it is offered separately.
    expect(home.drafts).toMatchObject({ count: 1, latest: { id: draft.id, track: { stop: 'brief', move: 'finish_brief' } } });
    expect(JSON.stringify(home)).not.toMatch(/unitCost|internalCost|marginPct/);

    const stranger = await customer({ email: 'stranger@example.com', companyName: 'Stranger Ltd' });
    expect((await stranger.get(`${C}/home`)).body.counts.yourMove).toBe(0);
    await browser(app).get(`${C}/home`).expect(401);
  });
});

describe('account settings', () => {
  it('updates the profile and the company', async () => {
    const b = await customer();
    await b.patch(`${C}/account/profile`, { title: 'Dr', name: 'Nisha R. Verma', phone: '' }).expect(200);
    await b
      .patch(`${C}/account/company`, {
        name: 'Verma Devices Pvt Ltd',
        country: 'IN',
        postalCode: '380015',
        taxId: '24ABCDE1234F1Z5',
        website: 'vermadevices.example',
      })
      .expect(200);
    const a = (await b.get(`${C}/account`)).body;
    expect(a.user).toMatchObject({ title: 'Dr', name: 'Nisha R. Verma', phone: null });
    expect(a.company).toMatchObject({
      name: 'Verma Devices Pvt Ltd',
      postalCode: '380015',
      taxId: '24ABCDE1234F1Z5',
      website: 'vermadevices.example',
    });
    await b.patch(`${C}/account/company`, { name: 'V', website: 'not a site' }).expect(400);
  });

  it('keeps exactly one default address', async () => {
    const b = await customer();
    const addr = { line1: '12 Industrial Estate', city: 'Ahmedabad', region: 'Gujarat', postalCode: '380058', country: 'IN' };
    const first = (await b.post(`${C}/account/addresses`, { ...addr, label: 'Factory' }).expect(201)).body.address;
    expect(first.isDefault).toBe(true);
    const second = (await b.post(`${C}/account/addresses`, { ...addr, label: 'Office', line1: '4 Ring Road', isDefault: true }).expect(201))
      .body.address;
    let list = (await b.get(`${C}/account`)).body.addresses;
    expect(list.map((a: any) => [a.label, a.isDefault])).toEqual([
      ['Office', true],
      ['Factory', false],
    ]);

    await b.patch(`${C}/account/addresses/${first.id}`, { ...addr, label: 'Factory gate 2', isDefault: false }).expect(200);
    await b.del(`${C}/account/addresses/${second.id}`).expect(200);
    list = (await b.get(`${C}/account`)).body.addresses;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ label: 'Factory gate 2', isDefault: true });

    const other = await customer({ email: 'other@example.com', companyName: 'Other Co' });
    await other.patch(`${C}/account/addresses/${first.id}`, addr).expect(404);
    await other.del(`${C}/account/addresses/${first.id}`).expect(404);
    await b.post(`${C}/account/addresses`, { ...addr, country: 'Atlantis' }).expect(400);
  });

  it('changes the password only with the current one, and signs out other sessions', async () => {
    const here = await customer();
    const elsewhere = browser(app);
    await elsewhere.post(`${C}/auth/login`, { email: signUp.email, password: signUp.password }).expect(200);

    const wrong = await here.post(`${C}/account/password`, { currentPassword: 'guess-guess-1', newPassword: 'Another-horse-22' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.details[0].path).toBe('currentPassword');
    await here.post(`${C}/account/password`, { currentPassword: signUp.password, newPassword: 'short' }).expect(400);

    await here.post(`${C}/account/password`, { currentPassword: signUp.password, newPassword: 'Another-horse-22' }).expect(200);
    expect((await here.get(`${C}/auth/me`)).body.authenticated).toBe(true);
    expect((await elsewhere.get(`${C}/auth/me`)).body.authenticated).toBe(false);
    await browser(app).post(`${C}/auth/login`, { email: signUp.email, password: signUp.password }).expect(401);
    await browser(app).post(`${C}/auth/login`, { email: signUp.email, password: 'Another-horse-22' }).expect(200);
  });

  it('is not reachable from the staff console or without signing in', async () => {
    await browser(app).get(`${C}/account`).expect(401);
    await browser(app).get(`${C}/projects`).expect(401);
    await browser(app).get(`${C}/parts`).expect(401);
    const staff = await signIn(app, 'staff', await createStaff(ctx, 'ADMIN'));
    await staff.get(`${BASE.staff}/account`).expect(404);
    await staff.get(`${BASE.staff}/projects`).expect(404);
  });
});
