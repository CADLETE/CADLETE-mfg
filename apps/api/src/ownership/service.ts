import { z } from 'zod';
import type { AppContext } from '../context';
import type { Db, DbOrTx, Tx } from '../db';
import type { QuoteRequestStatus } from '../generated/prisma/client';
import { appUrl } from '../config';
import { enqueue } from '../jobs/queue';

/**
 * Job ownership: every submitted request gets one named DFM engineer who owns
 * it from the first file to delivery (CADLETE's operating model, VJ
 * 2026-10-13). This module decides who that is, sets the reply and quote
 * deadlines, hands jobs to a cover person during leave and escalates missed
 * deadlines once. Nothing here is visible to customers except the owner's
 * name, title and contact details (see customerEngineer below).
 */

export const ownershipSettingsSchema = z.object({
  /** Give each new request an owner automatically. */
  autoAssign: z.boolean(),
  /** Keep a returning customer with the engineer who ran their earlier jobs. */
  keepCustomerEngineer: z.boolean(),
  /** First reply (questions, review or a rough price) within this many hours. */
  replyHours: z.number().min(0.5).max(240),
  /** A quote within this many hours of the request. */
  quoteHours: z.number().min(1).max(720),
});
export type OwnershipSettings = z.infer<typeof ownershipSettingsSchema>;
export const DEFAULT_OWNERSHIP: OwnershipSettings = { autoAssign: true, keepCustomerEngineer: true, replyHours: 2, quoteHours: 24 };

export async function loadOwnership(db: DbOrTx): Promise<OwnershipSettings> {
  const row = await db.setting.findUnique({ where: { key: 'ownership' } });
  return { ...DEFAULT_OWNERSHIP, ...((row?.value as Partial<OwnershipSettings>) ?? {}) };
}

/** Request statuses in which the job is still with CADLETE or the customer. */
export const OPEN_REQUEST_STATUSES: QuoteRequestStatus[] = [
  'NEW',
  'FILES_PROCESSING',
  'NEEDS_INFO',
  'READY_FOR_INSTANT_QUOTE',
  'UNDER_ENGINEERING_REVIEW',
  'COSTING',
  'APPROVAL_REQUIRED',
  'QUOTE_SENT',
  'NEGOTIATION',
  'ACCEPTED',
];
/** Request statuses in which the next move is the engineer's (deadlines run). */
export const ENGINEER_MOVE_STATUSES: QuoteRequestStatus[] = ['NEW', 'UNDER_ENGINEERING_REVIEW', 'COSTING', 'APPROVAL_REQUIRED'];
const OPEN_ORDER_STATUSES = [
  'CONFIRMED',
  'ENGINEERING_REVIEW',
  'PROCUREMENT',
  'PRODUCTION_SCHEDULED',
  'SAMPLE_APPROVAL',
  'IN_PRODUCTION',
  'QUALITY_INSPECTION',
  'READY_TO_DISPATCH',
  'SHIPPED',
  'ON_HOLD',
] as const;

type Profile = {
  userId: string;
  title: string;
  services: string[];
  maxOpenJobs: number;
  autoAssign: boolean;
  awayFrom: Date | null;
  awayUntil: Date | null;
  coverUserId: string | null;
  customerPhone: string | null;
};

export function isAway(p: Pick<Profile, 'awayFrom' | 'awayUntil'> | null | undefined, now = new Date()): boolean {
  if (!p || (!p.awayFrom && !p.awayUntil)) return false;
  if (p.awayFrom && now < p.awayFrom) return false;
  if (p.awayUntil && now > p.awayUntil) return false;
  return true;
}

const takesService = (p: Profile, slug: string) => p.services.length === 0 || p.services.includes(slug);

/** Open jobs per owner: open requests plus unfinished orders from their requests. */
export async function openJobCounts(db: DbOrTx, userIds?: string[]): Promise<Map<string, number>> {
  const scope = userIds ? { in: userIds } : { not: null };
  const [requests, orders] = await Promise.all([
    db.quoteRequest.groupBy({
      by: ['assignedToId'],
      where: { assignedToId: scope, status: { in: OPEN_REQUEST_STATUSES } },
      _count: { _all: true },
    }),
    db.order.findMany({
      where: { status: { in: [...OPEN_ORDER_STATUSES] }, quoteRequest: { assignedToId: scope, status: { notIn: OPEN_REQUEST_STATUSES } } },
      select: { quoteRequest: { select: { assignedToId: true } } },
    }),
  ]);
  const out = new Map<string, number>();
  for (const r of requests) if (r.assignedToId) out.set(r.assignedToId, (out.get(r.assignedToId) ?? 0) + r._count._all);
  for (const o of orders) {
    const id = o.quoteRequest?.assignedToId;
    if (id) out.set(id, (out.get(id) ?? 0) + 1);
  }
  return out;
}

/** The person who actually answers for an owner today: the owner, or their cover while they are away. */
export async function activeHandler(db: DbOrTx, ownerId: string, now = new Date()): Promise<{ userId: string; covering: boolean } | null> {
  const owner = await db.user.findFirst({ where: { id: ownerId, kind: 'STAFF', isActive: true }, include: { engineerProfile: true } });
  if (!owner) return null;
  const p = owner.engineerProfile;
  if (!isAway(p, now)) return { userId: owner.id, covering: false };
  if (p?.coverUserId) {
    const cover = await db.user.findFirst({
      where: { id: p.coverUserId, kind: 'STAFF', isActive: true },
      include: { engineerProfile: true },
    });
    if (cover && !isAway(cover.engineerProfile, now)) return { userId: cover.id, covering: true };
  }
  return { userId: owner.id, covering: false };
}

export type OwnerChoice = { userId: string; reason: string };

/**
 * Who should own a new request. In order: the engineer who ran this
 * customer's earlier jobs (or their cover while they are away), then the
 * least-loaded engineer who takes this service, is not away and has room.
 * Null when nobody qualifies; the request then waits in "Unassigned".
 */
export async function pickOwner(
  db: DbOrTx,
  input: { companyId: string | null; leadId?: string | null; serviceSlug: string; excludeRequestId?: string },
  settings: OwnershipSettings,
  now = new Date(),
): Promise<OwnerChoice | null> {
  if (settings.keepCustomerEngineer && (input.companyId || input.leadId)) {
    const earlier = await db.quoteRequest.findFirst({
      where: {
        assignedToId: { not: null },
        status: { not: 'DRAFT' },
        ...(input.excludeRequestId ? { id: { not: input.excludeRequestId } } : {}),
        OR: [...(input.companyId ? [{ companyId: input.companyId }] : []), ...(input.leadId ? [{ leadId: input.leadId }] : [])],
      },
      orderBy: { submittedAt: 'desc' },
      select: { assignedToId: true },
    });
    if (earlier?.assignedToId) {
      const handler = await activeHandler(db, earlier.assignedToId, now);
      if (handler)
        return {
          userId: handler.userId,
          reason: handler.covering
            ? 'Covering for the engineer who ran this customer’s earlier jobs.'
            : 'Same engineer as this customer’s earlier jobs.',
        };
    }
  }

  const people = await db.user.findMany({
    where: { kind: 'STAFF', isActive: true, engineerProfile: { is: { autoAssign: true } } },
    include: { engineerProfile: true },
  });
  const candidates = people.filter(
    (u) => u.engineerProfile && takesService(u.engineerProfile, input.serviceSlug) && !isAway(u.engineerProfile, now),
  );
  if (!candidates.length) return null;
  const load = await openJobCounts(
    db,
    candidates.map((c) => c.id),
  );
  const lastAssigned = await db.quoteRequest.groupBy({
    by: ['assignedToId'],
    where: { assignedToId: { in: candidates.map((c) => c.id) } },
    _max: { assignedAt: true },
  });
  const last = new Map(lastAssigned.map((r) => [r.assignedToId, r._max.assignedAt?.getTime() ?? 0]));
  const ranked = candidates
    .map((c) => ({ id: c.id, open: load.get(c.id) ?? 0, max: c.engineerProfile!.maxOpenJobs, last: last.get(c.id) ?? 0 }))
    .filter((c) => c.open < c.max)
    .sort((a, b) => a.open - b.open || a.last - b.last);
  const best = ranked[0];
  if (!best) return null;
  return { userId: best.id, reason: `Least busy engineer for this service (${best.open} open jobs).` };
}

export function deadlines(settings: OwnershipSettings, from: Date) {
  return {
    replyDueAt: new Date(from.getTime() + settings.replyHours * 3_600_000),
    quoteDueAt: new Date(from.getTime() + settings.quoteHours * 3_600_000),
  };
}

/**
 * Called inside the submit transaction. Sets the deadlines, records an
 * instant quote as both the first reply and the first quote, and assigns the
 * owner (unless auto-assignment is off). Returns the owner's name for the
 * customer's confirmation email.
 */
export async function assignOnSubmit(
  ctx: AppContext,
  tx: Tx,
  r: { id: string; reference: string; companyId: string | null; leadId: string | null; assignedToId: string | null },
  info: { serviceSlug: string; serviceName: string; quoted: boolean; replied: boolean; customer: string },
): Promise<{ ownerName: string | null; ownerTitle: string | null }> {
  const settings = await loadOwnership(tx);
  const now = new Date();
  const due = deadlines(settings, now);
  const choice = r.assignedToId
    ? { userId: r.assignedToId, reason: 'Already assigned.' }
    : settings.autoAssign
      ? await pickOwner(
          tx,
          { companyId: r.companyId, leadId: r.leadId, serviceSlug: info.serviceSlug, excludeRequestId: r.id },
          settings,
          now,
        )
      : null;
  await tx.quoteRequest.update({
    where: { id: r.id },
    data: {
      ...due,
      ...(info.quoted ? { firstQuoteAt: now, firstReplyAt: now } : info.replied ? { firstReplyAt: now } : {}),
      ...(choice && !r.assignedToId ? { assignedToId: choice.userId, assignedAt: now } : {}),
    },
  });
  const link = appUrl(ctx.config, 'staff', `/request/?id=${r.id}`);
  if (!choice) {
    await tx.crmActivity.create({
      data: {
        leadId: r.leadId,
        quoteRequestId: r.id,
        type: 'request.unassigned',
        summary: settings.autoAssign ? 'No engineer was free for this service. Waiting for someone to take it.' : 'Waiting for an owner.',
      },
    });
    // With automatic assignment off, the team inbox already has the new-request email.
    if (settings.autoAssign) {
      await enqueue(tx, 'email.send', {
        template: 'staff-notice',
        to: ctx.config.STAFF_NOTIFY_EMAIL,
        data: {
          subject: `${r.reference} needs an owner`,
          lines: [
            `${info.serviceName} request ${r.reference} from ${info.customer} has no owner.`,
            'No engineer who takes this service is free (away, at capacity or not set up for it).',
            `Reply is due by ${due.replyDueAt.toISOString().slice(0, 16).replace('T', ' ')} UTC.`,
          ],
          link,
        },
      });
    }
    return { ownerName: null, ownerTitle: null };
  }
  const owner = await tx.user.findUniqueOrThrow({ where: { id: choice.userId }, include: { engineerProfile: true } });
  if (!r.assignedToId) {
    await tx.crmActivity.create({
      data: {
        leadId: r.leadId,
        quoteRequestId: r.id,
        type: 'request.assigned',
        summary: `${owner.name} owns this job. ${choice.reason}`,
        data: { ownerId: owner.id, reason: choice.reason },
      },
    });
    await enqueue(tx, 'email.send', {
      template: 'staff-notice',
      to: owner.email,
      data: {
        subject: `You own ${r.reference}`,
        lines: [
          `${info.serviceName} request ${r.reference} from ${info.customer} is yours, from quote to delivery.`,
          choice.reason,
          info.quoted
            ? 'An instant quote was issued automatically. Check it and follow up with the customer.'
            : `First reply due by ${due.replyDueAt.toISOString().slice(0, 16).replace('T', ' ')} UTC, quote by ${due.quoteDueAt.toISOString().slice(0, 16).replace('T', ' ')} UTC.`,
        ],
        link,
      },
    });
  }
  return { ownerName: owner.name, ownerTitle: owner.engineerProfile?.title ?? 'DFM Engineer' };
}

/** A staff reply reached the customer (message, shared review or quote). */
export async function markReplied(tx: DbOrTx, requestId: string, at = new Date()) {
  await tx.quoteRequest.updateMany({ where: { id: requestId, firstReplyAt: null }, data: { firstReplyAt: at } });
}

/** A quote was issued for the request. Also counts as a reply. */
export async function markQuoted(tx: DbOrTx, requestId: string, at = new Date()) {
  await tx.quoteRequest.updateMany({ where: { id: requestId, firstQuoteAt: null }, data: { firstQuoteAt: at } });
  await markReplied(tx, requestId, at);
}

export type DeadlineState = 'met' | 'due' | 'overdue' | 'paused' | 'none';

/** Where a request stands against one deadline, for lists and the job page. */
export function deadlineState(
  r: { status: QuoteRequestStatus; replyDueAt: Date | null; firstReplyAt: Date | null; quoteDueAt: Date | null; firstQuoteAt: Date | null },
  kind: 'reply' | 'quote',
  now = new Date(),
): { state: DeadlineState; dueAt: Date | null } {
  const dueAt = kind === 'reply' ? r.replyDueAt : r.quoteDueAt;
  const doneAt = kind === 'reply' ? r.firstReplyAt : r.firstQuoteAt;
  if (!dueAt) return { state: 'none', dueAt: null };
  if (doneAt) return { state: 'met', dueAt };
  if (!ENGINEER_MOVE_STATUSES.includes(r.status)) return { state: 'paused', dueAt };
  return { state: now > dueAt ? 'overdue' : 'due', dueAt };
}

/**
 * Escalates missed deadlines once each: an email to the owner (or the
 * person covering) and to the team inbox. Run from the worker's housekeeping
 * loop and by tests.
 */
export async function escalateMissedDeadlines(ctx: AppContext, now = new Date()): Promise<number> {
  let sent = 0;
  for (const kind of ['reply', 'quote'] as const) {
    const due = kind === 'reply' ? 'replyDueAt' : 'quoteDueAt';
    const done = kind === 'reply' ? 'firstReplyAt' : 'firstQuoteAt';
    const flag = kind === 'reply' ? 'replyEscalatedAt' : 'quoteEscalatedAt';
    const rows = await ctx.db.quoteRequest.findMany({
      where: { status: { in: ENGINEER_MOVE_STATUSES }, [due]: { lt: now }, [done]: null, [flag]: null },
      include: { service: { select: { name: true } }, lead: { select: { name: true, companyName: true } } },
      take: 200,
    });
    for (const r of rows) {
      await ctx.db.$transaction(async (tx) => {
        const claimed = await tx.quoteRequest.updateMany({ where: { id: r.id, [flag]: null }, data: { [flag]: now } });
        if (!claimed.count) return;
        const handler = r.assignedToId ? await activeHandler(tx, r.assignedToId, now) : null;
        const person = handler ? await tx.user.findUnique({ where: { id: handler.userId }, select: { name: true, email: true } }) : null;
        const what = kind === 'reply' ? 'first reply' : 'quote';
        const lines = [
          `The ${what} for ${r.service.name} request ${r.reference} (${r.lead?.companyName || r.lead?.name || 'customer'}) was due ${(r[due] as Date).toISOString().slice(0, 16).replace('T', ' ')} UTC.`,
          person ? `Owner: ${person.name}${handler?.covering ? ' (covering)' : ''}.` : 'Nobody owns this job yet.',
        ];
        const link = appUrl(ctx.config, 'staff', `/request/?id=${r.id}`);
        await tx.crmActivity.create({
          data: { leadId: r.leadId, quoteRequestId: r.id, type: 'request.deadline_missed', summary: `Missed ${what} deadline escalated.` },
        });
        const recipients = new Set([ctx.config.STAFF_NOTIFY_EMAIL, ...(person ? [person.email] : [])]);
        for (const to of recipients) {
          await enqueue(tx, 'email.send', {
            template: 'staff-notice',
            to,
            data: { subject: `${r.reference}: ${what} overdue`, lines, link },
          });
        }
        sent++;
      });
    }
  }
  return sent;
}

/**
 * What a customer sees about their engineer: name, title and contact. While
 * the owner is away, the cover person is shown with "covering".
 */
export async function customerEngineer(db: Db | Tx, ownerId: string | null, now = new Date()) {
  if (!ownerId) return null;
  const handler = await activeHandler(db, ownerId, now);
  if (!handler) return null;
  const u = await db.user.findUnique({ where: { id: handler.userId }, include: { engineerProfile: true } });
  if (!u) return null;
  return {
    name: u.name,
    title: u.engineerProfile?.title ?? 'DFM Engineer',
    email: u.email,
    phone: u.engineerProfile?.customerPhone ?? null,
    covering: handler.covering,
  };
}
