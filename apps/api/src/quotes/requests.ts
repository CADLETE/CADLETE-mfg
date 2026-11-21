import { z } from 'zod';
import type { Request, Response } from 'express';
import type { AppContext } from '../context';
import { appUrl } from '../config';
import type { Prisma } from '../generated/prisma/client';
import type { Tx } from '../db';
import { AppError, badRequest, conflict, notFound } from '../http/errors';
import { ownerScope, resolveOwner } from '../auth/actor';
import { nextReference } from '../references';
import { audit } from '../audit';
import { enqueue } from '../jobs/queue';
import { serviceDefinition, validateRequirements } from '../catalog/services';
import {
  PRICING_MODULES,
  computePricing,
  loadActiveRules,
  loadCommercialSettings,
  type PricingOutcome,
  type PricingTrace,
} from '../pricing/engine';
import type { ItemInput } from '../pricing/types';
import { fileInclude } from '../files/service';
import { normalizeEmail } from '../auth/service';
import { requestCustomerDto, type RequestForDto } from './dto';
import { dec, money, ZERO } from '../pricing/money';
import { jobInclude } from '../home/rows';
import { customerFindingInclude } from '../review/service';
import { weighItems } from './weight';
import { assignOnSubmit, customerEngineer } from '../ownership/service';

const uuid = z.string().uuid();

export const requestInclude = {
  service: true,
  project: { select: { id: true, name: true } },
  items: { orderBy: { sortOrder: 'asc' } },
  attachments: true,
  quotes: {
    // Customers only ever see issued versions; staff drafts and revisions stay internal.
    where: { versions: { some: { issuedAt: { not: null } } } },
    orderBy: { createdAt: 'desc' },
    include: {
      versions: {
        where: { issuedAt: { not: null } },
        orderBy: { version: 'desc' },
        take: 1,
        include: { lineItems: { orderBy: { sortOrder: 'asc' } } },
      },
    },
  },
  activities: { where: { isInternal: false }, orderBy: { createdAt: 'asc' } },
  orders: jobInclude.orders,
  // Only findings the engineer has shared; drafts stay internal.
  findings: customerFindingInclude,
} as const satisfies Prisma.QuoteRequestInclude;

async function filesFor(ctx: AppContext, r: { items: { fileId: string | null }[]; attachments: { fileId: string }[] }) {
  const ids = [...new Set([...r.items.map((i) => i.fileId).filter((x): x is string => !!x), ...r.attachments.map((a) => a.fileId)])];
  const files = ids.length ? await ctx.db.fileAsset.findMany({ where: { id: { in: ids }, deletedAt: null }, include: fileInclude }) : [];
  return new Map(files.map((f) => [f.id, f]));
}

export async function toCustomerDto(ctx: AppContext, r: RequestForDto) {
  const dto = requestCustomerDto(r, await filesFor(ctx, r));
  const weight = await weighItems(ctx, r.service.slug, r.options, dto.items);
  // The customer's named engineer (or the colleague covering while they are away).
  const engineer = r.submittedAt ? await customerEngineer(ctx.db, r.assignedToId) : null;
  return { ...dto, items: dto.items.map((i, n) => ({ ...i, weight: weight.items[n] ?? null })), weight: weight.job, engineer };
}

export async function loadOwnedRequest(ctx: AppContext, req: Request, id: string) {
  const scope = ownerScope(req);
  if (!scope || !uuid.safeParse(id).success) throw notFound('Quote request');
  const r = await ctx.db.quoteRequest.findFirst({ where: { id, ...scope }, include: requestInclude });
  if (!r) throw notFound('Quote request');
  return r;
}

/** A project the caller's company owns, or a 404 that does not reveal whether it exists. */
export async function ownedProject(ctx: AppContext, companyId: string | null, projectId: string) {
  const project = companyId ? await ctx.db.project.findFirst({ where: { id: projectId, companyId } }) : null;
  if (!project) throw notFound('Project');
  return project;
}

// ---------------------------------------------------------------- create

/** Answers that belong to one order and are never carried over when a part is quoted again. */
const ORDER_SPECIFIC_ANSWERS = ['neededBy', 'customerRef', 'targetPrice'];

export const createBody = z.object({
  serviceSlug: z.string().max(60),
  source: z.string().max(120).optional(),
  attribution: z.record(z.string(), z.string().max(300)).optional(),
  /** Project to file the request under. Must belong to the caller's company. */
  projectId: uuid.optional(),
  /** Start from a part already in the caller's library (reorder / quote again). */
  copyItemId: uuid.optional(),
});

export async function createRequest(ctx: AppContext, req: Request, res: Response, body: z.infer<typeof createBody>) {
  const def = serviceDefinition(body.serviceSlug);
  const service = await ctx.db.service.findUnique({ where: { slug: body.serviceSlug } });
  if (!def || !service?.isActive) throw badRequest('Unknown or inactive service.');
  const owner = await resolveOwner(ctx.db, ctx.config, req, res);
  if (body.projectId) await ownedProject(ctx, owner.companyId, body.projectId);
  // A part can only be copied from the caller's own submitted work, and only into the same service.
  const copy = body.copyItemId
    ? await ctx.db.quoteRequestItem.findFirst({
        where: {
          id: body.copyItemId,
          quoteRequest: { companyId: owner.companyId ?? '00000000-0000-0000-0000-000000000000', serviceId: service.id },
        },
        include: { quoteRequest: { select: { options: true } } },
      })
    : null;
  if (body.copyItemId && (!copy || !owner.companyId)) throw notFound('Part');
  // Quoting a part again keeps the specification it was quoted with (material, tooling,
  // finish, documents) and drops what belongs to that one order: its date, PO and target price.
  const copiedOptions = copy
    ? Object.fromEntries(
        Object.entries((copy.quoteRequest.options ?? {}) as Record<string, unknown>).filter(([k]) => !ORDER_SPECIFIC_ANSWERS.includes(k)),
      )
    : null;
  const created = await ctx.db.$transaction(async (tx) => {
    const r = await tx.quoteRequest.create({
      data: {
        reference: await nextReference(tx, 'QR'),
        serviceId: service.id,
        mode: def.defaultMode,
        status: 'DRAFT',
        companyId: owner.companyId,
        projectId: body.projectId ?? null,
        guestId: owner.guestId,
        createdById: owner.userId,
        source: body.source ?? 'quote-portal',
        attribution: body.attribution as Prisma.InputJsonValue | undefined,
        ...(copiedOptions ? { options: copiedOptions as Prisma.InputJsonValue } : {}),
      },
    });
    if (copy) {
      await tx.quoteRequestItem.create({
        data: {
          quoteRequestId: r.id,
          fileId: copy.fileId,
          name: copy.name,
          quantity: copy.quantity,
          configuration: (copy.configuration ?? {}) as Prisma.InputJsonValue,
          note: copy.note,
        },
      });
    }
    await audit(tx, req, 'request.created', 'QuoteRequest', r.id, { service: def.slug, ...(copy ? { copiedFromItem: copy.id } : {}) });
    return r;
  });
  return ctx.db.quoteRequest.findUniqueOrThrow({ where: { id: created.id }, include: requestInclude });
}

// ---------------------------------------------------------------- update draft

const jsonObject = z.record(z.string(), z.unknown()).refine((o) => JSON.stringify(o).length <= 10_000, 'Too much data.');

export const updateBody = z.object({
  /** Move the draft to another project, or to none. */
  projectId: uuid.nullable().optional(),
  description: z.string().trim().max(8000).optional(),
  options: jsonObject.optional(),
  items: z
    .array(
      z.object({
        fileId: uuid.nullable().optional(),
        name: z.string().trim().min(1).max(200),
        quantity: z.number().int().min(1).max(1_000_000),
        configuration: jsonObject.default({}),
        /** What is different about this part (material, finish, tolerance). */
        note: z.string().trim().max(1000).nullable().optional(),
      }),
    )
    .max(50)
    .optional(),
  attachments: z
    .array(z.object({ fileId: uuid, role: z.enum(['drawing', 'bom', 'pick-and-place', 'artwork', 'photo', 'specification', 'other']) }))
    .max(30)
    .optional(),
});

export async function updateDraft(ctx: AppContext, req: Request, id: string, body: z.infer<typeof updateBody>) {
  const r = await loadOwnedRequest(ctx, req, id);
  if (r.status !== 'DRAFT') throw conflict('This request has already been submitted and can no longer be edited here.');

  const fileIds = [
    ...(body.items ?? []).map((i) => i.fileId).filter((x): x is string => !!x),
    ...(body.attachments ?? []).map((a) => a.fileId),
  ];
  if (fileIds.length) {
    // Every referenced file must belong to the same owner as the request.
    const owned = await ctx.db.fileAsset.count({
      where: { id: { in: [...new Set(fileIds)] }, deletedAt: null, companyId: r.companyId, guestId: r.guestId },
    });
    if (owned !== new Set(fileIds).size) throw notFound('File');
  }
  if (body.projectId) await ownedProject(ctx, r.companyId, body.projectId);

  await ctx.db.$transaction(async (tx) => {
    await tx.quoteRequest.update({
      where: { id: r.id },
      data: {
        ...(body.projectId !== undefined ? { projectId: body.projectId } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.options !== undefined ? { options: body.options as Prisma.InputJsonValue } : {}),
      },
    });
    if (body.items) {
      await tx.quoteRequestItem.deleteMany({ where: { quoteRequestId: r.id } });
      if (body.items.length) {
        await tx.quoteRequestItem.createMany({
          data: body.items.map((it, i) => ({
            quoteRequestId: r.id,
            fileId: it.fileId ?? null,
            name: it.name,
            quantity: it.quantity,
            configuration: it.configuration as Prisma.InputJsonValue,
            note: it.note || null,
            sortOrder: i,
          })),
        });
      }
    }
    if (body.attachments) {
      await tx.quoteRequestFile.deleteMany({ where: { quoteRequestId: r.id } });
      if (body.attachments.length) {
        const unique = [...new Map(body.attachments.map((a) => [a.fileId, a])).values()];
        await tx.quoteRequestFile.createMany({ data: unique.map((a) => ({ quoteRequestId: r.id, fileId: a.fileId, role: a.role })) });
      }
    }
  });
  return loadOwnedRequest(ctx, req, id);
}

// ---------------------------------------------------------------- pricing

export type PriceResult =
  | { state: 'files_processing'; pendingFiles: string[] }
  | { state: 'review_only'; reason: string }
  | { state: 'priced'; outcome: PricingOutcome; trace: PricingTrace };

export async function priceRequest(ctx: AppContext, r: RequestForDto, country?: string | null): Promise<PriceResult> {
  const module = PRICING_MODULES[r.service.slug];
  const def = serviceDefinition(r.service.slug);
  if (!module || def?.defaultMode !== 'INSTANT') {
    return { state: 'review_only', reason: 'This service is priced by an engineer after reviewing your files and requirements.' };
  }
  const files = await filesFor(ctx, r);
  const pending = r.items
    .map((i) => (i.fileId ? files.get(i.fileId) : undefined))
    .filter((f) => f && (f.status === 'QUEUED' || f.status === 'PROCESSING'));
  if (pending.length) return { state: 'files_processing', pendingFiles: pending.map((f) => f!.id) };

  const rules = await loadActiveRules(ctx.db, r.serviceId, ctx.config.ALLOW_DEMO_PRICING);
  const params = rules ? module.paramsSchema.safeParse(rules.params) : null;
  if (!rules || !params?.success) {
    return {
      state: 'review_only',
      reason: 'Instant pricing is not available for this service right now, so an engineer will price your request.',
    };
  }
  const items: ItemInput[] = r.items.map((i) => {
    const f = i.fileId ? files.get(i.fileId) : undefined;
    return {
      id: i.id,
      name: i.name,
      quantity: i.quantity,
      config: (i.configuration ?? {}) as Record<string, unknown>,
      analysis: f?.analysis
        ? {
            formatKey: f.formatKey,
            readiness: f.analysis.readiness,
            metrics: f.analysis.metrics as Record<string, any>,
            issues: f.analysis.issues as any,
          }
        : null,
    };
  });
  const settings = await loadCommercialSettings(ctx.db);
  const options = (r.options ?? {}) as { leadTime?: string };
  const { outcome, trace } = computePricing(module, { ...rules, params: params.data }, items, { leadTime: options.leadTime }, settings, {
    country,
  });
  return { state: 'priced', outcome, trace };
}

/** Defaults for a new item, from the active rules and the file's analysis. */
export async function itemDefaults(ctx: AppContext, r: RequestForDto, fileId: string | null) {
  const module = PRICING_MODULES[r.service.slug];
  if (!module) return {};
  const rules = await loadActiveRules(ctx.db, r.serviceId, ctx.config.ALLOW_DEMO_PRICING);
  const params = rules ? module.paramsSchema.safeParse(rules.params) : null;
  if (!params?.success) return {};
  const f = fileId
    ? await ctx.db.fileAsset.findFirst({ where: { id: fileId, companyId: r.companyId, guestId: r.guestId }, include: { analysis: true } })
    : null;
  const analysis = f?.analysis
    ? {
        formatKey: f.formatKey,
        readiness: f.analysis.readiness,
        metrics: f.analysis.metrics as Record<string, any>,
        issues: f.analysis.issues as any,
      }
    : null;
  return module.defaultConfig(params.data, analysis);
}

// ---------------------------------------------------------------- submit

const contactSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().max(40).optional(),
  company: z.string().trim().max(160).optional(),
  country: z.string().trim().length(2).toUpperCase().optional(),
});
type Contact = z.infer<typeof contactSchema>;

/**
 * Signed-in customers send nothing but the request: their contact details come
 * from the account, and they accepted the privacy policy when they created it.
 * A guest (when guest workspaces are switched on) must send both.
 */
export const submitBody = z.object({
  contact: contactSchema.optional(),
  description: z.string().trim().max(8000).optional(),
  consent: z.literal(true, { message: 'Please accept the privacy notice to submit.' }).optional(),
});

/** Contact details for a request: the account's own when signed in, the form's otherwise. */
async function resolveContact(ctx: AppContext, req: Request, body: z.infer<typeof submitBody>): Promise<Contact> {
  const a = req.actor;
  if (a.kind !== 'user') {
    const missing = [
      ...(body.contact ? [] : [{ path: 'contact', message: 'Please enter your contact details.' }]),
      ...(body.consent ? [] : [{ path: 'consent', message: 'Please accept the privacy notice to submit.' }]),
    ];
    if (missing.length || !body.contact) throw new AppError(400, 'validation_failed', 'Some fields are missing or invalid.', missing);
    return body.contact;
  }
  const [user, company] = await Promise.all([
    ctx.db.user.findUniqueOrThrow({ where: { id: a.userId } }),
    a.primaryCompanyId ? ctx.db.company.findUnique({ where: { id: a.primaryCompanyId } }) : null,
  ]);
  return {
    name: user.name,
    // The account's own address always wins: a request cannot be filed under someone else's email.
    email: user.email,
    phone: body.contact?.phone ?? user.phone ?? undefined,
    company: company && !company.isPersonal ? company.name : undefined,
    country: body.contact?.country ?? (company?.country?.length === 2 ? company.country : undefined),
  };
}

const ASSUMPTIONS: Record<string, string[]> = {
  '3d-printing': [
    'Prices are based on the 3D model as uploaded, measured in the units you confirmed.',
    'Print orientation is chosen by our engineers to balance strength, surface finish and cost.',
  ],
  'laser-cutting': [
    'Prices are based on the DXF as uploaded. Parts are cut flat; bending is not included.',
    'Material is nested with other parts to reduce waste.',
  ],
  'pcb-fabrication': [
    'Boards are built from the Gerber files as supplied. Any DFM issues found during CAM review are raised before production.',
  ],
};

function statusFor(result: PriceResult, defaultMode: string) {
  if (defaultMode === 'MANUAL') return { status: 'NEW' as const, mode: 'MANUAL' as const };
  if (result.state === 'priced' && result.outcome.mode === 'INSTANT') return { status: 'QUOTE_SENT' as const, mode: 'INSTANT' as const };
  return { status: 'UNDER_ENGINEERING_REVIEW' as const, mode: 'ESTIMATE_REVIEW' as const };
}

async function createAutomaticQuote(tx: Tx, r: RequestForDto, outcome: PricingOutcome, trace: PricingTrace) {
  const kind = outcome.mode === 'INSTANT' ? 'INSTANT' : 'PRELIMINARY_ESTIMATE';
  const validUntil = new Date(Date.now() + outcome.validityDays * 86_400_000);
  const lines: Prisma.QuoteLineItemCreateManyQuoteVersionInput[] = [];
  outcome.items.forEach((it, i) => {
    if (!it.total) return;
    const t = trace.items.find((x) => x.itemId === it.itemId);
    const item = r.items.find((x) => x.id === it.itemId);
    lines.push({
      sortOrder: i,
      kind: 'PART',
      title: it.name,
      description: Object.entries(it.specs)
        .map(([k, v]) => `${k}: ${v}`)
        .join(' · '),
      quantity: it.quantity,
      unitPrice: it.unitPrice!,
      total: it.total,
      unitCost: t?.unitCost ?? null,
      fileId: item?.fileId ?? null,
      requestItemId: it.itemId,
      specs: it.specs,
      pricingRuleVersionId: outcome.pricingRuleVersionId,
    });
  });
  if (outcome.minimumOrderAdjustment) {
    lines.push({
      sortOrder: lines.length,
      kind: 'CUSTOM',
      title: 'Minimum order adjustment',
      quantity: 1,
      unitPrice: outcome.minimumOrderAdjustment,
      total: outcome.minimumOrderAdjustment,
    });
  }
  const subtotal = money(lines.reduce((s, l) => s.plus(dec(String(l.total))), ZERO));
  const quote = await tx.quote.create({
    data: {
      reference: await nextReference(tx, 'Q'),
      quoteRequestId: r.id,
      companyId: r.companyId,
      guestId: r.guestId,
      status: 'SENT',
      currentVersion: 1,
      versions: {
        create: {
          version: 1,
          kind,
          currency: outcome.currency,
          subtotal: subtotal.toFixed(2),
          taxTotal: outcome.tax?.amount ?? '0',
          shippingTotal: '0',
          grandTotal: outcome.total ?? subtotal.toFixed(2),
          internalCostTotal: trace.internalCostTotal,
          validUntil,
          leadTimeDays: outcome.leadTime?.days ?? null,
          confidence: outcome.confidence,
          confidenceScore: trace.confidenceScore,
          assumptions: ASSUMPTIONS[r.service.slug] ?? [],
          exclusions: [
            'Shipping and insurance',
            ...(outcome.tax ? [] : ['Taxes (confirmed on the final quotation)']),
            'Customs duties for international deliveries',
          ],
          terms:
            kind === 'INSTANT'
              ? `Valid until ${validUntil.toISOString().slice(0, 10)}. Production starts after order confirmation and payment.`
              : 'Preliminary estimate, not a binding offer. An engineer will review your files and issue a confirmed quotation.',
          calculation: { outcome, trace } as unknown as Prisma.InputJsonValue,
          pricingRuleVersionIds: [outcome.pricingRuleVersionId],
          issuedAt: new Date(),
          lineItems: { createMany: { data: lines } },
        },
      },
    },
  });
  return quote;
}

export async function submitRequest(ctx: AppContext, req: Request, id: string, body: z.infer<typeof submitBody>) {
  const r = await loadOwnedRequest(ctx, req, id);
  if (r.status !== 'DRAFT') throw conflict('This request has already been submitted.');
  const def = serviceDefinition(r.service.slug)!;

  const files = await filesFor(ctx, r);
  if (def.fileRequired && !r.items.some((i) => i.fileId && files.has(i.fileId))) {
    throw badRequest('Please upload at least one file for this service.');
  }
  if (!def.fileRequired && r.items.length === 0 && !(body.description ?? r.description)) {
    throw badRequest('Please describe your project or upload a file.');
  }
  if (def.requirements.length) {
    const parsed = validateRequirements(def, (r.options ?? {}) as Record<string, unknown>);
    if (!parsed.success) {
      throw new AppError(
        400,
        'validation_failed',
        'Some required details are missing.',
        parsed.error.issues.map((i) => ({ path: `options.${i.path.join('.')}`, message: i.message })),
      );
    }
  }

  const contact = await resolveContact(ctx, req, body);
  const result = await priceRequest(ctx, r, contact.country);
  if (result.state === 'files_processing') throw conflict('Your files are still being analysed. Please wait a moment and try again.');
  if (result.state === 'priced' && result.outcome.mode === 'INCOMPLETE') {
    throw new AppError(
      400,
      'validation_failed',
      'Some part options are missing.',
      result.outcome.items.flatMap((i) => (i.fieldErrors ?? []).map((e) => ({ path: `items.${i.itemId}.${e.path}`, message: e.message }))),
    );
  }
  const { status, mode } = statusFor(result, def.defaultMode);
  const email = normalizeEmail(contact.email);
  const actor = req.actor;

  const out = await ctx.db.$transaction(async (tx) => {
    const lead = await tx.lead.upsert({
      where: { email },
      create: {
        email,
        name: contact.name,
        phone: contact.phone ?? null,
        companyName: contact.company ?? null,
        country: contact.country ?? null,
        source: r.source ?? 'quote-portal',
        attribution: r.attribution ?? undefined,
        userId: actor.kind === 'user' ? actor.userId : null,
        companyId: r.companyId,
      },
      update: {
        name: contact.name,
        ...(contact.phone ? { phone: contact.phone } : {}),
        ...(contact.company ? { companyName: contact.company } : {}),
        ...(contact.country ? { country: contact.country } : {}),
        ...(actor.kind === 'user' ? { userId: actor.userId } : {}),
        ...(r.companyId ? { companyId: r.companyId } : {}),
      },
    });
    const routingReason =
      result.state === 'priced'
        ? result.outcome.mode === 'INSTANT'
          ? 'Instant quote issued automatically.'
          : result.outcome.reasons.concat(result.outcome.items.flatMap((i) => i.reasons)).join(' ')
        : result.state === 'review_only'
          ? result.reason
          : '';
    await tx.quoteRequest.update({
      where: { id: r.id },
      data: {
        status,
        mode,
        leadId: lead.id,
        contact: { ...contact, email } as Prisma.InputJsonValue,
        description: body.description ?? r.description,
        submittedAt: new Date(),
        routingReason: routingReason.slice(0, 2000),
      },
    });
    let quoteId: string | null = null;
    if (result.state === 'priced' && (result.outcome.mode === 'INSTANT' || result.outcome.mode === 'PRELIMINARY_ESTIMATE')) {
      quoteId = (await createAutomaticQuote(tx, r, result.outcome, result.trace)).id;
    }
    await tx.crmActivity.create({
      data: {
        leadId: lead.id,
        quoteRequestId: r.id,
        quoteId,
        actorUserId: actor.kind === 'user' ? actor.userId : null,
        type: 'request.submitted',
        summary: `${def.name} request ${r.reference} submitted (${mode === 'INSTANT' ? 'instant quote' : mode === 'MANUAL' ? 'manual quotation' : 'engineering review'}).`,
        // Keep the full automatic pricing attempt for the engineer, even when it ended in review.
        data:
          result.state === 'priced' ? ({ outcome: result.outcome, trace: result.trace } as unknown as Prisma.InputJsonValue) : undefined,
      },
    });
    // One named DFM engineer owns the job from here to delivery.
    const owner = await assignOnSubmit(
      ctx,
      tx,
      { id: r.id, reference: r.reference, companyId: r.companyId, leadId: lead.id, assignedToId: r.assignedToId },
      {
        serviceSlug: def.slug,
        serviceName: def.name,
        quoted: status === 'QUOTE_SENT',
        replied: result.state === 'priced' && result.outcome.mode === 'PRELIMINARY_ESTIMATE',
        customer: contact.company ? `${contact.name} (${contact.company})` : contact.name,
      },
    );
    const outcomeKind =
      mode === 'INSTANT' ? 'instant' : result.state === 'priced' && result.outcome.mode === 'PRELIMINARY_ESTIMATE' ? 'estimate' : 'review';
    await enqueue(tx, 'email.send', {
      template: 'request-received',
      to: email,
      data: {
        name: contact.name,
        reference: r.reference,
        service: def.name,
        outcome: outcomeKind,
        engineer: owner.ownerName ? `${owner.ownerName}, ${owner.ownerTitle}` : undefined,
        link: appUrl(ctx.config, 'client', `/request/?id=${r.id}`),
      },
    });
    await enqueue(tx, 'email.send', {
      template: 'staff-new-request',
      to: ctx.config.STAFF_NOTIFY_EMAIL,
      data: {
        reference: r.reference,
        service: def.name,
        mode,
        customer: contact.name,
        company: contact.company ?? '-',
        link: appUrl(ctx.config, 'staff', `/request/?id=${r.id}`),
      },
    });
    await audit(tx, req, 'request.submitted', 'QuoteRequest', r.id, { mode, status, quoteId });
    return { quoteId };
  });

  const fresh = await loadOwnedRequest(ctx, req, id);
  return { request: fresh, quoteId: out.quoteId, pricing: result };
}
