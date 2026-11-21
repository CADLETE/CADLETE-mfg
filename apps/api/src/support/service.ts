import { z } from 'zod';
import type { Request } from 'express';
import type { AppContext } from '../context';
import { appUrl } from '../config';
import type { Prisma } from '../generated/prisma/client';
import type { SupportStatus } from '../generated/prisma/enums';
import type { UserActor } from '../auth/actor';
import { requireUser } from '../auth/actor';
import { badRequest, conflict, notFound } from '../http/errors';
import { nextReference } from '../references';
import { audit } from '../audit';
import { enqueue } from '../jobs/queue';

/**
 * Support centre. Questions about a quotation in progress stay on that job, in
 * its conversation with the engineer. Everything else (an order's delivery, an
 * invoice, a quality concern, the account) is a support conversation: one
 * subject, a topic, optionally a job or order it is about, and messages back
 * and forth. Each conversation is either waiting for CADLETE or for the customer.
 */

const uuid = z.string().uuid();
export const TOPICS = ['JOB', 'ORDER', 'BILLING', 'DELIVERY', 'QUALITY', 'ACCOUNT', 'OTHER'] as const;

const body = z.string().trim().min(2, 'Please write your message.').max(6000);
const fileIds = z.array(uuid).max(6).default([]);

export const threadBody = z.object({
  topic: z.enum(TOPICS),
  subject: z.string().trim().min(3, 'Please give your question a short subject.').max(160),
  body,
  quoteRequestId: uuid.optional(),
  orderId: uuid.optional(),
  fileIds,
});
export const replyBody = z.object({ body, fileIds });
export const staffReplyBody = z.object({ body, internal: z.boolean().default(false) });
export const staffPatchBody = z.object({
  status: z.enum(['OPEN', 'WAITING_CUSTOMER', 'CLOSED']).optional(),
  assignedToId: uuid.nullable().optional(),
});

const threadInclude = { messages: { orderBy: { createdAt: 'asc' } } } as const satisfies Prisma.SupportThreadInclude;
type ThreadRow = Prisma.SupportThreadGetPayload<{ include: typeof threadInclude }>;

async function links(ctx: AppContext, rows: { quoteRequestId: string | null; orderId: string | null }[]) {
  const reqIds = [...new Set(rows.map((r) => r.quoteRequestId).filter((x): x is string => !!x))];
  const ordIds = [...new Set(rows.map((r) => r.orderId).filter((x): x is string => !!x))];
  const [requests, orders] = await Promise.all([
    reqIds.length ? ctx.db.quoteRequest.findMany({ where: { id: { in: reqIds } }, select: { id: true, reference: true } }) : [],
    ordIds.length ? ctx.db.order.findMany({ where: { id: { in: ordIds } }, select: { id: true, reference: true } }) : [],
  ]);
  return { request: new Map(requests.map((x) => [x.id, x])), order: new Map(orders.map((x) => [x.id, x])) };
}

async function names(ctx: AppContext, ids: string[]) {
  const unique = [...new Set(ids)];
  const users = unique.length ? await ctx.db.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } }) : [];
  return new Map(users.map((u) => [u.id, u.name]));
}

async function fileSummaries(ctx: AppContext, ids: string[]) {
  const unique = [...new Set(ids)];
  const files = unique.length
    ? await ctx.db.fileAsset.findMany({
        where: { id: { in: unique }, deletedAt: null },
        select: { id: true, originalName: true, sizeBytes: true },
      })
    : [];
  return new Map(files.map((f) => [f.id, { id: f.id, name: f.originalName, sizeBytes: f.sizeBytes }]));
}

function summary(t: Omit<ThreadRow, 'messages'>, l: Awaited<ReturnType<typeof links>>) {
  return {
    id: t.id,
    reference: t.reference,
    topic: t.topic,
    subject: t.subject,
    status: t.status,
    job: t.quoteRequestId ? (l.request.get(t.quoteRequestId) ?? null) : null,
    order: t.orderId ? (l.order.get(t.orderId) ?? null) : null,
    lastMessageAt: t.lastMessageAt,
    createdAt: t.createdAt,
    closedAt: t.closedAt,
  };
}

async function detail(ctx: AppContext, t: ThreadRow, forCustomer: boolean) {
  const messages = t.messages.filter((m) => !forCustomer || !m.isInternal);
  const [l, who, files] = await Promise.all([
    links(ctx, [t]),
    names(
      ctx,
      messages.map((m) => m.authorId),
    ),
    fileSummaries(
      ctx,
      messages.flatMap((m) => m.fileIds),
    ),
  ]);
  return {
    ...summary(t, l),
    messages: messages.map((m) => ({
      id: m.id,
      fromStaff: m.fromStaff,
      internal: m.isInternal,
      // Customers see "CADLETE" and the engineer's name; never internal notes.
      author: who.get(m.authorId) ?? (m.fromStaff ? 'CADLETE' : 'Customer'),
      body: m.body,
      files: m.fileIds.map((id) => files.get(id)).filter((f): f is NonNullable<typeof f> => !!f),
      createdAt: m.createdAt,
    })),
  };
}

/** Files attached by a customer must already belong to their company. */
async function ownFiles(ctx: AppContext, companyId: string, ids: string[]) {
  if (!ids.length) return;
  const n = await ctx.db.fileAsset.count({ where: { id: { in: [...new Set(ids)] }, companyId, deletedAt: null } });
  if (n !== new Set(ids).size) throw notFound('File');
}

function companyOf(me: UserActor) {
  if (!me.primaryCompanyId) throw badRequest('Your account is not linked to a company yet.');
  return me.primaryCompanyId;
}

// ---------------------------------------------------------------- customer

export async function listThreads(ctx: AppContext, req: Request, status: 'open' | 'closed' | 'all') {
  const me = requireUser(req);
  const where: Prisma.SupportThreadWhereInput = {
    companyId: { in: me.companyIds },
    ...(status === 'open' ? { status: { not: 'CLOSED' } } : status === 'closed' ? { status: 'CLOSED' } : {}),
  };
  const rows = await ctx.db.supportThread.findMany({ where, orderBy: { lastMessageAt: 'desc' }, take: 200 });
  const l = await links(ctx, rows);
  return rows.map((t) => summary(t, l));
}

async function ownThread(ctx: AppContext, req: Request, id: string) {
  const me = requireUser(req);
  if (!uuid.safeParse(id).success) throw notFound('Conversation');
  const t = await ctx.db.supportThread.findFirst({ where: { id, companyId: { in: me.companyIds } }, include: threadInclude });
  if (!t) throw notFound('Conversation');
  return { me, t };
}

export async function getThread(ctx: AppContext, req: Request, id: string) {
  const { t } = await ownThread(ctx, req, id);
  return detail(ctx, t, true);
}

async function notifyStaff(
  ctx: AppContext,
  tx: Prisma.TransactionClient,
  t: { id: string; reference: string; subject: string },
  lines: string[],
) {
  await enqueue(tx, 'email.send', {
    template: 'staff-notice',
    to: ctx.config.STAFF_NOTIFY_EMAIL,
    data: { subject: `${t.reference}: ${t.subject}`, lines, link: appUrl(ctx.config, 'staff', `/support/thread/?id=${t.id}`) },
  });
}

export async function createThread(ctx: AppContext, req: Request, input: z.infer<typeof threadBody>) {
  const me = requireUser(req);
  const companyId = companyOf(me);
  if (input.quoteRequestId) {
    const r = await ctx.db.quoteRequest.findFirst({ where: { id: input.quoteRequestId, companyId: { in: me.companyIds } } });
    if (!r) throw notFound('Job');
  }
  if (input.orderId) {
    const o = await ctx.db.order.findFirst({ where: { id: input.orderId, companyId: { in: me.companyIds } } });
    if (!o) throw notFound('Order');
  }
  await ownFiles(ctx, companyId, input.fileIds);
  const t = await ctx.db.$transaction(async (tx) => {
    const created = await tx.supportThread.create({
      data: {
        reference: await nextReference(tx, 'SUP'),
        companyId,
        createdById: me.userId,
        topic: input.topic,
        subject: input.subject,
        quoteRequestId: input.quoteRequestId ?? null,
        orderId: input.orderId ?? null,
        messages: { create: { authorId: me.userId, body: input.body, fileIds: input.fileIds } },
      },
    });
    await notifyStaff(ctx, tx, created, [`${me.name} opened a support conversation (${input.topic.toLowerCase()}).`, input.body]);
    await audit(tx, req, 'support.opened', 'SupportThread', created.id, { topic: input.topic });
    return created;
  });
  return t.id;
}

export async function customerReply(ctx: AppContext, req: Request, id: string, input: z.infer<typeof replyBody>) {
  const { me, t } = await ownThread(ctx, req, id);
  await ownFiles(ctx, t.companyId, input.fileIds);
  await ctx.db.$transaction(async (tx) => {
    await tx.supportMessage.create({ data: { threadId: t.id, authorId: me.userId, body: input.body, fileIds: input.fileIds } });
    // Writing again reopens a closed conversation; either way it is now with CADLETE.
    await tx.supportThread.update({ where: { id: t.id }, data: { status: 'OPEN', closedAt: null, lastMessageAt: new Date() } });
    await notifyStaff(ctx, tx, t, [`${me.name} replied.`, input.body]);
    await audit(tx, req, 'support.customer_replied', 'SupportThread', t.id);
  });
}

export async function customerClose(ctx: AppContext, req: Request, id: string) {
  const { t } = await ownThread(ctx, req, id);
  if (t.status === 'CLOSED') return;
  await ctx.db.$transaction(async (tx) => {
    await tx.supportThread.update({ where: { id: t.id }, data: { status: 'CLOSED', closedAt: new Date() } });
    await audit(tx, req, 'support.closed_by_customer', 'SupportThread', t.id);
  });
}

/** Conversations waiting for the customer, for the home page. */
export async function waitingOnCustomer(ctx: AppContext, companyIds: string[]) {
  return ctx.db.supportThread.findMany({
    where: { companyId: { in: companyIds }, status: 'WAITING_CUSTOMER' },
    orderBy: { lastMessageAt: 'desc' },
    take: 5,
    select: { id: true, reference: true, subject: true, lastMessageAt: true },
  });
}

// ---------------------------------------------------------------- staff

export async function staffList(
  ctx: AppContext,
  me: UserActor,
  q: { status?: SupportStatus | 'active'; assigned?: 'me' | 'unassigned'; search?: string },
) {
  const where: Prisma.SupportThreadWhereInput = {
    ...(q.status === 'active' || !q.status ? { status: { not: 'CLOSED' } } : { status: q.status }),
    ...(q.assigned === 'me' ? { assignedToId: me.userId } : q.assigned === 'unassigned' ? { assignedToId: null } : {}),
    ...(q.search
      ? { OR: [{ reference: { contains: q.search, mode: 'insensitive' } }, { subject: { contains: q.search, mode: 'insensitive' } }] }
      : {}),
  };
  const rows = await ctx.db.supportThread.findMany({ where, orderBy: { lastMessageAt: 'desc' }, take: 200 });
  const [l, companies, who, counts] = await Promise.all([
    links(ctx, rows),
    ctx.db.company.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.companyId))] } }, select: { id: true, name: true } }),
    names(
      ctx,
      rows.flatMap((r) => [r.createdById, ...(r.assignedToId ? [r.assignedToId] : [])]),
    ),
    ctx.db.supportThread.groupBy({ by: ['status'], _count: { _all: true } }),
  ]);
  return {
    counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
    threads: rows.map((t) => ({
      ...summary(t, l),
      company: companies.find((c) => c.id === t.companyId)?.name ?? null,
      customer: who.get(t.createdById) ?? null,
      assignedTo: t.assignedToId ? { id: t.assignedToId, name: who.get(t.assignedToId) ?? null } : null,
    })),
  };
}

async function staffThread(ctx: AppContext, id: string) {
  if (!uuid.safeParse(id).success) throw notFound('Conversation');
  const t = await ctx.db.supportThread.findUnique({ where: { id }, include: threadInclude });
  if (!t) throw notFound('Conversation');
  return t;
}

export async function staffDetail(ctx: AppContext, id: string) {
  const t = await staffThread(ctx, id);
  const [d, company, customer, assignee] = await Promise.all([
    detail(ctx, t, false),
    ctx.db.company.findUnique({ where: { id: t.companyId }, select: { id: true, name: true, country: true } }),
    ctx.db.user.findUnique({ where: { id: t.createdById }, select: { id: true, name: true, email: true, phone: true } }),
    t.assignedToId ? ctx.db.user.findUnique({ where: { id: t.assignedToId }, select: { id: true, name: true } }) : null,
  ]);
  return { ...d, company, customer, assignedTo: assignee };
}

export async function staffReply(ctx: AppContext, req: Request, me: UserActor, id: string, input: z.infer<typeof staffReplyBody>) {
  const t = await staffThread(ctx, id);
  await ctx.db.$transaction(async (tx) => {
    await tx.supportMessage.create({
      data: { threadId: t.id, authorId: me.userId, fromStaff: true, isInternal: input.internal, body: input.body },
    });
    if (!input.internal) {
      await tx.supportThread.update({
        where: { id: t.id },
        data: { status: 'WAITING_CUSTOMER', closedAt: null, lastMessageAt: new Date(), assignedToId: t.assignedToId ?? me.userId },
      });
      const customer = await tx.user.findUnique({ where: { id: t.createdById } });
      if (customer?.isActive) {
        await enqueue(tx, 'email.send', {
          template: 'job-update',
          to: customer.email,
          data: {
            name: customer.name,
            reference: t.reference,
            headline: `Reply to "${t.subject}"`,
            note: input.body,
            link: appUrl(ctx.config, 'client', `/support/thread/?id=${t.id}`),
          },
        });
      }
    }
    await audit(tx, req, input.internal ? 'support.internal_note' : 'support.staff_replied', 'SupportThread', t.id);
  });
}

export async function staffUpdate(ctx: AppContext, req: Request, id: string, input: z.infer<typeof staffPatchBody>) {
  const t = await staffThread(ctx, id);
  if (input.assignedToId) {
    const staff = await ctx.db.user.findFirst({ where: { id: input.assignedToId, kind: 'STAFF', isActive: true } });
    if (!staff) throw badRequest('Assign it to an active staff member.');
  }
  if (input.status === 'WAITING_CUSTOMER' && t.status === 'CLOSED') throw conflict('Reopen the conversation by replying to it.');
  await ctx.db.$transaction(async (tx) => {
    await tx.supportThread.update({
      where: { id: t.id },
      data: {
        ...(input.status ? { status: input.status, closedAt: input.status === 'CLOSED' ? new Date() : null } : {}),
        ...(input.assignedToId !== undefined ? { assignedToId: input.assignedToId } : {}),
      },
    });
    await audit(tx, req, 'support.updated', 'SupportThread', t.id, input);
  });
}
