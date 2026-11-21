import { z } from 'zod';
import type { Request } from 'express';
import type { AppContext } from '../context';
import type { Db, Tx } from '../db';
import type { Prisma, ToolEventKind, ToolStatus } from '../generated/prisma/client';
import type { UserActor } from '../auth/actor';
import { appUrl } from '../config';
import { AppError, badRequest, conflict, notFound } from '../http/errors';
import { audit } from '../audit';
import { enqueue } from '../jobs/queue';
import { nextReference } from '../references';
import { loadSetting } from '../quotes/manage';
import { ORDER_ROLES } from '../team/service';
import { activeHandler } from '../ownership/service';

/**
 * Tooling and the mold passport (VJ, 2026-10-13). A mold or die built for a
 * customer is theirs from the day it is created. The passport records what
 * the tool is, where it is, how many shots it has made, its maintenance and
 * photos, and gives the owner a written right to move it. Staff keep it up to
 * date; customers read it and can ask for the tool to be moved.
 */

const uuid = z.string().uuid();

export const TOOL_KIND_LABEL = { INJECTION_MOLD: 'Injection mold', DIE_CASTING_DIE: 'Die casting die', OTHER: 'Tool' } as const;
export const TOOL_STATUS_LABEL: Record<ToolStatus, string> = {
  IN_MANUFACTURE: 'Being made',
  TRIAL: 'Trial and sample approval',
  ACTIVE: 'In production',
  MAINTENANCE: 'In maintenance',
  STORED: 'Stored, ready for the next run',
  TRANSFER_REQUESTED: 'Move requested',
  TRANSFERRED: 'Moved to the owner’s chosen location',
  RETIRED: 'Retired',
};

export const toolingSettingsSchema = z.object({
  /** The ownership statement printed on every passport. {company} and {tool} are filled in. */
  ownershipStatement: z.string().trim().min(40).max(1500),
});
export type ToolingSettings = z.infer<typeof toolingSettingsSchema>;
/** Default wording, from the ownership terms VJ approved on 2026-10-13. Have it checked by a lawyer before relying on it. */
export const DEFAULT_TOOLING: ToolingSettings = {
  ownershipStatement:
    '{tool} belongs to {company} from the day it was made. CADLETE Designs uses it only to make {company}’s parts and will never sell it, lend it or run it for anyone else. {company} may ask at any time, in writing, for the tool to be moved to a location of their choice, and CADLETE will prepare it for shipment.',
};

export const statementFor = (s: ToolingSettings, tool: { reference: string; name: string }, company: string) =>
  s.ownershipStatement.replaceAll('{tool}', `${tool.name} (${tool.reference})`).replaceAll('{company}', company);

const toolInclude = {
  company: { select: { id: true, name: true } },
  events: { orderBy: { createdAt: 'desc' } },
  photos: { orderBy: { createdAt: 'asc' } },
} as const satisfies Prisma.ToolInclude;
type ToolFull = Prisma.ToolGetPayload<{ include: typeof toolInclude }>;

function lifeUsed(t: { shotCount: number; expectedLifeShots: number | null }) {
  return t.expectedLifeShots ? Math.min(100, Math.round((t.shotCount / t.expectedLifeShots) * 1000) / 10) : null;
}

/** The passport as the customer sees it. Internal notes and events stay out. */
export function toolCustomerDto(t: ToolFull, statement: string) {
  return {
    id: t.id,
    reference: t.reference,
    kind: t.kind,
    kindLabel: TOOL_KIND_LABEL[t.kind],
    name: t.name,
    partNames: t.partNames,
    material: t.material,
    cavities: t.cavities,
    size: t.size,
    weightKg: t.weightKg ? t.weightKg.toFixed(2) : null,
    pressTonnage: t.pressTonnage,
    runner: t.runner,
    expectedLifeShots: t.expectedLifeShots,
    shotCount: t.shotCount,
    lifeUsedPct: lifeUsed(t),
    status: t.status,
    statusLabel: TOOL_STATUS_LABEL[t.status],
    storageLocation: t.storageLocation,
    condition: t.condition,
    ownedSince: t.ownedSince,
    owner: t.company.name,
    orderId: t.orderId,
    statement,
    photos: t.photos.map((p) => ({ fileId: p.fileId, caption: p.caption, createdAt: p.createdAt })),
    log: t.events
      .filter((e) => !e.isInternal)
      .map((e) => ({ id: e.id, kind: e.kind, title: e.title, note: e.note, shots: e.shots, createdAt: e.createdAt })),
    updatedAt: t.updatedAt,
  };
}

export function toolStaffDto(t: ToolFull, statement: string) {
  return {
    ...toolCustomerDto(t, statement),
    companyId: t.companyId,
    quoteRequestId: t.quoteRequestId,
    internalNotes: t.internalNotes,
    log: t.events.map((e) => ({
      id: e.id,
      kind: e.kind,
      title: e.title,
      note: e.note,
      shots: e.shots,
      isInternal: e.isInternal,
      createdAt: e.createdAt,
    })),
  };
}

async function settings(db: Db | Tx) {
  return loadSetting(db, 'tooling', DEFAULT_TOOLING);
}

// ---------------------------------------------------------------- customers

export async function listCustomerTools(ctx: AppContext, me: UserActor) {
  const s = await settings(ctx.db);
  const tools = await ctx.db.tool.findMany({
    where: { companyId: { in: me.companyIds } },
    include: toolInclude,
    orderBy: { createdAt: 'desc' },
  });
  return tools.map((t) => toolCustomerDto(t, statementFor(s, t, t.company.name)));
}

export async function customerTool(ctx: AppContext, me: UserActor, id: string) {
  if (!uuid.safeParse(id).success) throw notFound('Tool');
  const t = await ctx.db.tool.findFirst({ where: { id, companyId: { in: me.companyIds } }, include: toolInclude });
  if (!t) throw notFound('Tool');
  return t;
}

export async function customerToolDto(ctx: AppContext, me: UserActor, id: string) {
  const t = await customerTool(ctx, me, id);
  return toolCustomerDto(t, statementFor(await settings(ctx.db), t, t.company.name));
}

export const transferRequestBody = z.object({
  /** Where the tool should go: an address, a factory, or "collect from Rajkot". */
  destination: z.string().trim().min(5).max(500),
  note: z.string().trim().max(2000).optional(),
});

/** The owner asks for their tool to be moved. Only people who may place orders can ask. */
export async function requestTransfer(ctx: AppContext, req: Request, me: UserActor, id: string, body: z.infer<typeof transferRequestBody>) {
  const t = await customerTool(ctx, me, id);
  const m = await ctx.db.companyMembership.findUnique({ where: { userId_companyId: { userId: me.userId, companyId: t.companyId } } });
  if (!m || !ORDER_ROLES.includes(m.role)) {
    throw new AppError(403, 'role_cannot_order', 'Ask an owner, admin or buyer on your company account to request the move.');
  }
  if (t.status === 'TRANSFERRED' || t.status === 'RETIRED') throw conflict('This tool has already left CADLETE.');
  if (t.status === 'TRANSFER_REQUESTED') throw conflict('A move is already requested for this tool.');
  await ctx.db.$transaction(async (tx) => {
    await tx.tool.update({ where: { id: t.id }, data: { status: 'TRANSFER_REQUESTED' } });
    await tx.toolEvent.create({
      data: {
        toolId: t.id,
        kind: 'TRANSFER_REQUESTED',
        title: 'Move requested by the owner',
        note: `Destination: ${body.destination}${body.note ? `\n${body.note}` : ''}`,
        actorUserId: me.userId,
      },
    });
    // The engineer who owns the job behind the tool, or the team inbox.
    const request = t.quoteRequestId
      ? await tx.quoteRequest.findUnique({ where: { id: t.quoteRequestId }, select: { assignedToId: true } })
      : null;
    const handler = request?.assignedToId ? await activeHandler(tx, request.assignedToId) : null;
    const engineer = handler ? await tx.user.findUnique({ where: { id: handler.userId }, select: { email: true } }) : null;
    const lines = [
      `${t.company.name} asked to move ${t.name} (${t.reference}).`,
      `Destination: ${body.destination}`,
      ...(body.note ? [`Note: ${body.note}`] : []),
      'Confirm the move with the customer and record it in the passport when the tool leaves.',
    ];
    for (const to of new Set([ctx.config.STAFF_NOTIFY_EMAIL, ...(engineer ? [engineer.email] : [])])) {
      await enqueue(tx, 'email.send', {
        template: 'staff-notice',
        to,
        data: { subject: `${t.reference}: move requested`, lines, link: appUrl(ctx.config, 'staff', `/tool/?id=${t.id}`) },
      });
    }
    await audit(tx, req, 'tool.transfer_requested', 'Tool', t.id, body);
  });
}

// ---------------------------------------------------------------- staff

const nullableText = (max: number) => z.string().trim().max(max).nullable().optional();
export const toolBody = z.object({
  kind: z.enum(['INJECTION_MOLD', 'DIE_CASTING_DIE', 'OTHER']),
  name: z.string().trim().min(2).max(160),
  partNames: z.array(z.string().trim().min(1).max(160)).max(40).default([]),
  material: nullableText(80),
  cavities: z.number().int().min(1).max(256).nullable().optional(),
  size: nullableText(80),
  weightKg: z.number().min(0).max(100_000).nullable().optional(),
  pressTonnage: z.number().int().min(1).max(10_000).nullable().optional(),
  runner: nullableText(120),
  expectedLifeShots: z.number().int().min(1).max(100_000_000).nullable().optional(),
  storageLocation: nullableText(200),
  condition: nullableText(200),
  internalNotes: nullableText(4000),
});
export const createToolBody = toolBody.extend({
  /** The order that paid for the tool. The tool belongs to that order's company. */
  orderId: uuid.optional(),
  /** Or the company directly, for a tool that came from elsewhere (a transfer in). */
  companyId: uuid.optional(),
});
export const updateToolBody = toolBody.partial().extend({
  status: z.enum(['IN_MANUFACTURE', 'TRIAL', 'ACTIVE', 'MAINTENANCE', 'STORED', 'TRANSFER_REQUESTED', 'TRANSFERRED', 'RETIRED']).optional(),
});
export const toolEventBody = z.object({
  kind: z.enum(['TRIAL', 'SAMPLES_APPROVED', 'PRODUCTION_RUN', 'MAINTENANCE', 'REPAIR', 'MOVED', 'NOTE', 'TRANSFERRED', 'RETIRED']),
  title: z.string().trim().min(2).max(160),
  note: z.string().trim().max(2000).optional(),
  /** Shots in a production run; added to the shot counter. */
  shots: z.number().int().min(1).max(10_000_000).optional(),
  isInternal: z.boolean().default(false),
});
export const toolPhotoBody = z.object({ fileId: uuid, caption: z.string().trim().max(200).optional() });

/** What an event does to the tool's status. */
const STATUS_AFTER: Partial<Record<ToolEventKind, ToolStatus>> = {
  TRIAL: 'TRIAL',
  SAMPLES_APPROVED: 'STORED',
  PRODUCTION_RUN: 'STORED',
  MAINTENANCE: 'MAINTENANCE',
  REPAIR: 'MAINTENANCE',
  TRANSFERRED: 'TRANSFERRED',
  RETIRED: 'RETIRED',
};

export async function staffTool(ctx: AppContext, id: string) {
  if (!uuid.safeParse(id).success) throw notFound('Tool');
  const t = await ctx.db.tool.findUnique({ where: { id }, include: toolInclude });
  if (!t) throw notFound('Tool');
  return t;
}

export async function staffToolDto(ctx: AppContext, id: string) {
  const t = await staffTool(ctx, id);
  return toolStaffDto(t, statementFor(await settings(ctx.db), t, t.company.name));
}

export async function listStaffTools(ctx: AppContext, q: { companyId?: string; orderId?: string; search?: string }) {
  const s = await settings(ctx.db);
  const tools = await ctx.db.tool.findMany({
    where: {
      ...(q.companyId ? { companyId: q.companyId } : {}),
      ...(q.orderId ? { orderId: q.orderId } : {}),
      ...(q.search
        ? {
            OR: [
              { reference: { contains: q.search, mode: 'insensitive' } },
              { name: { contains: q.search, mode: 'insensitive' } },
              { company: { name: { contains: q.search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    },
    include: toolInclude,
    orderBy: { updatedAt: 'desc' },
    take: 200,
  });
  return tools.map((t) => toolStaffDto(t, statementFor(s, t, t.company.name)));
}

export async function createTool(ctx: AppContext, req: Request, me: UserActor, body: z.infer<typeof createToolBody>) {
  let companyId = body.companyId ?? null;
  let quoteRequestId: string | null = null;
  if (body.orderId) {
    const o = await ctx.db.order.findUnique({ where: { id: body.orderId } });
    if (!o) throw notFound('Order');
    if (companyId && companyId !== o.companyId) throw badRequest('The order belongs to another company.');
    companyId = o.companyId;
    quoteRequestId = o.quoteRequestId;
  }
  if (!companyId) throw badRequest('Say which order paid for the tool, or which company owns it.');
  if (!(await ctx.db.company.findUnique({ where: { id: companyId } }))) throw notFound('Company');
  const { orderId: _o, companyId: _c, ...spec } = body;
  return ctx.db.$transaction(async (tx) => {
    const t = await tx.tool.create({
      data: {
        ...spec,
        reference: await nextReference(tx, 'TL'),
        companyId: companyId!,
        orderId: body.orderId ?? null,
        quoteRequestId,
        createdById: me.userId,
        events: {
          create: { kind: 'CREATED', title: 'Passport opened. The tool belongs to its owner from today.', actorUserId: me.userId },
        },
      },
    });
    if (body.orderId) {
      await tx.orderEvent.create({
        data: { orderId: body.orderId, title: `Mold passport opened for ${t.name} (${t.reference})`, actorUserId: me.userId },
      });
    }
    await audit(tx, req, 'tool.created', 'Tool', t.id, { orderId: body.orderId ?? null, companyId });
    return t.id;
  });
}

export async function updateTool(ctx: AppContext, req: Request, me: UserActor, id: string, body: z.infer<typeof updateToolBody>) {
  const t = await staffTool(ctx, id);
  await ctx.db.$transaction(async (tx) => {
    await tx.tool.update({ where: { id: t.id }, data: body });
    if (body.status && body.status !== t.status) {
      await tx.toolEvent.create({
        data: { toolId: t.id, kind: 'NOTE', title: `Status: ${TOOL_STATUS_LABEL[body.status]}`, actorUserId: me.userId },
      });
    }
    if (body.storageLocation !== undefined && body.storageLocation !== t.storageLocation && body.storageLocation) {
      await tx.toolEvent.create({
        data: { toolId: t.id, kind: 'MOVED', title: `Stored at ${body.storageLocation}`, actorUserId: me.userId },
      });
    }
    await audit(tx, req, 'tool.updated', 'Tool', t.id, body);
  });
}

export async function addToolEvent(ctx: AppContext, req: Request, me: UserActor, id: string, body: z.infer<typeof toolEventBody>) {
  const t = await staffTool(ctx, id);
  if (body.kind === 'PRODUCTION_RUN' && !body.shots) throw badRequest('Enter the shots made in this run.');
  const status = STATUS_AFTER[body.kind];
  await ctx.db.$transaction(async (tx) => {
    await tx.toolEvent.create({
      data: {
        toolId: t.id,
        kind: body.kind,
        title: body.title,
        note: body.note ?? null,
        shots: body.shots ?? null,
        isInternal: body.isInternal,
        actorUserId: me.userId,
      },
    });
    await tx.tool.update({
      where: { id: t.id },
      data: {
        ...(body.shots ? { shotCount: { increment: body.shots } } : {}),
        ...(status && !body.isInternal ? { status } : {}),
      },
    });
    await audit(tx, req, 'tool.event_added', 'Tool', t.id, { kind: body.kind, shots: body.shots ?? null });
  });
}

export async function addToolPhoto(ctx: AppContext, req: Request, id: string, body: z.infer<typeof toolPhotoBody>) {
  const t = await staffTool(ctx, id);
  const f = await ctx.db.fileAsset.findFirst({ where: { id: body.fileId, companyId: t.companyId, deletedAt: null } });
  if (!f || f.formatKey !== 'image') throw badRequest('Upload a PNG, JPEG or WebP photo for this tool first.');
  await ctx.db.toolPhoto.upsert({
    where: { toolId_fileId: { toolId: t.id, fileId: f.id } },
    create: { toolId: t.id, fileId: f.id, caption: body.caption ?? null },
    update: { caption: body.caption ?? null },
  });
  await audit(ctx.db, req, 'tool.photo_added', 'Tool', t.id, { fileId: f.id });
}

export async function removeToolPhoto(ctx: AppContext, req: Request, id: string, fileId: string) {
  const t = await staffTool(ctx, id);
  if (!uuid.safeParse(fileId).success) throw notFound('Photo');
  await ctx.db.toolPhoto.deleteMany({ where: { toolId: t.id, fileId } });
  await audit(ctx.db, req, 'tool.photo_removed', 'Tool', t.id, { fileId });
}
