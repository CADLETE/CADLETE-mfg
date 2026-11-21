import { z } from 'zod';
import type { Request } from 'express';
import type { AppContext } from '../context';
import { appUrl } from '../config';
import type { Prisma } from '../generated/prisma/client';
import type { Db, Tx } from '../db';
import type { UserActor } from '../auth/actor';
import { ownerScope } from '../auth/actor';
import { badRequest, conflict, notFound } from '../http/errors';
import { audit } from '../audit';
import { enqueue } from '../jobs/queue';
import { serviceDefinition } from '../catalog/services';
import { awaitsCustomer, liveFindingWhere, mustFixWaiting, pendingFindingSelect } from './pending';
import { markReplied } from '../ownership/service';

/**
 * Engineer review. After a job is sent, an engineer can raise findings about
 * it: things that must change before it can be made, and suggestions. Findings
 * are written privately and shared with the customer in one go. The customer
 * answers each one, and can replace a part's file with a revised one.
 *
 * Rules (docs/quoting-sop.md, "Engineer review"):
 *  - A shared "must change" finding that waits for the customer puts the job
 *    in the customer's hands (status NEEDS_INFO).
 *  - A firm quotation cannot be issued while a shared "must change" finding is
 *    neither resolved nor waived.
 *  - A customer may keep a design against a suggestion, never against a
 *    "must change": that takes a revised file, a question, or an engineer's waiver.
 */

const uuid = z.string().uuid();

/** Statuses a job can be pulled out of when a finding needs the customer. */
const HOLDABLE = ['NEW', 'READY_FOR_INSTANT_QUOTE', 'UNDER_ENGINEERING_REVIEW', 'COSTING', 'NEGOTIATION'] as const;
/** Once a job has reached one of these, its parts can no longer be revised here. */
const REVISION_CLOSED = ['DRAFT', 'ACCEPTED', 'CONVERTED', 'REJECTED', 'EXPIRED', 'CANCELLED'];

export const findingBody = z.object({
  /** The part the finding is about; leave out for the whole job. */
  itemId: uuid.nullable().optional(),
  severity: z.enum(['MUST_FIX', 'SUGGESTION']),
  title: z.string().trim().min(3).max(160),
  detail: z.string().trim().min(3).max(4000),
});
export const findingPatch = findingBody.partial();

export const closeBody = z.object({
  outcome: z.enum(['RESOLVED', 'WAIVED']),
  note: z.string().trim().max(2000).optional(),
});

export const replyBody = z
  .object({
    reply: z.enum(['WILL_REVISE', 'KEEP_AS_IS', 'QUESTION']),
    note: z.string().trim().max(2000).optional(),
  })
  .refine((b) => b.reply !== 'QUESTION' || (b.note?.length ?? 0) >= 3, { path: ['note'], message: 'Please write your question.' });

type FindingRow = Prisma.ReviewFindingGetPayload<{ include: { item: { select: { revision: true } } } }>;

/** What a customer sees of a finding. Never includes who wrote it or internal notes. */
export function findingCustomerDto(f: FindingRow) {
  const waits = awaitsCustomer(f);
  return {
    id: f.id,
    itemId: f.itemId,
    severity: f.severity,
    title: f.title,
    detail: f.detail,
    status: f.status,
    sharedAt: f.sharedAt,
    reply: f.reply,
    replyNote: f.replyNote,
    repliedAt: f.repliedAt,
    closedAt: f.closedAt,
    closeNote: f.closeNote,
    /** The customer still has something to do about this finding. */
    awaitsYou: waits,
    /** They said they would send a revised file, and it has not arrived yet. */
    needsFile: waits && f.status === 'ANSWERED',
  };
}

export const customerFindingInclude = {
  where: { sharedAt: { not: null } },
  orderBy: { createdAt: 'asc' },
  include: { item: { select: { revision: true } } },
} as const satisfies Prisma.QuoteRequest$findingsArgs;

/**
 * Moves the job between "with the customer" and "with the engineer" after a
 * change to its findings. Other statuses are left alone.
 */
export async function syncReviewStatus(tx: Tx, requestId: string): Promise<'held' | 'released' | 'unchanged'> {
  const r = await tx.quoteRequest.findUniqueOrThrow({
    where: { id: requestId },
    select: { status: true, findings: { where: liveFindingWhere, select: pendingFindingSelect } },
  });
  const waiting = mustFixWaiting(r.findings) > 0;
  if (waiting && (HOLDABLE as readonly string[]).includes(r.status)) {
    await tx.quoteRequest.update({ where: { id: requestId }, data: { status: 'NEEDS_INFO' } });
    return 'held';
  }
  if (!waiting && r.status === 'NEEDS_INFO') {
    await tx.quoteRequest.update({ where: { id: requestId }, data: { status: 'UNDER_ENGINEERING_REVIEW' } });
    return 'released';
  }
  return 'unchanged';
}

/** Blocks a firm quotation while a shared "must change" finding is still open or only answered. */
export async function assertReviewAllowsFirmQuote(db: Db | Tx, requestId: string | null): Promise<void> {
  if (!requestId) return;
  const open = await db.reviewFinding.count({ where: { quoteRequestId: requestId, severity: 'MUST_FIX', ...liveFindingWhere } });
  if (open > 0) {
    throw conflict(
      `${open} "must change" ${open === 1 ? 'finding is' : 'findings are'} still open on this job. Resolve or waive ${open === 1 ? 'it' : 'them'} before issuing a firm quotation.`,
    );
  }
}

// ---------------------------------------------------------------- staff

async function submittedRequest(ctx: AppContext, requestId: string) {
  if (!uuid.safeParse(requestId).success) throw notFound('Quote request');
  const r = await ctx.db.quoteRequest.findUnique({
    where: { id: requestId },
    include: { items: { select: { id: true, name: true, revision: true } }, lead: true, service: true },
  });
  if (!r || r.status === 'DRAFT') throw notFound('Quote request');
  return r;
}

export async function listFindings(ctx: AppContext, requestId: string) {
  const r = await submittedRequest(ctx, requestId);
  const rows = await ctx.db.reviewFinding.findMany({
    where: { quoteRequestId: r.id },
    orderBy: { createdAt: 'asc' },
    include: { item: { select: { revision: true } } },
  });
  const authorIds = [...new Set(rows.flatMap((f) => [f.createdById, f.closedById]).filter((x): x is string => !!x))];
  const authors = authorIds.length
    ? await ctx.db.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, name: true } })
    : [];
  const nameOf = (id: string | null) => authors.find((a) => a.id === id)?.name ?? null;
  return rows.map((f) => ({
    ...findingCustomerDto(f),
    raisedOnRevision: f.raisedOnRevision,
    partRevision: f.item?.revision ?? null,
    createdAt: f.createdAt,
    createdBy: nameOf(f.createdById),
    closedBy: nameOf(f.closedById),
  }));
}

export async function createFinding(ctx: AppContext, req: Request, me: UserActor, requestId: string, body: z.infer<typeof findingBody>) {
  const r = await submittedRequest(ctx, requestId);
  const item = body.itemId ? r.items.find((i) => i.id === body.itemId) : null;
  if (body.itemId && !item) throw badRequest('That part does not belong to this job.');
  const f = await ctx.db.$transaction(async (tx) => {
    const created = await tx.reviewFinding.create({
      data: {
        quoteRequestId: r.id,
        itemId: item?.id ?? null,
        severity: body.severity,
        title: body.title,
        detail: body.detail,
        raisedOnRevision: item?.revision ?? 1,
        createdById: me.userId,
      },
    });
    await audit(tx, req, 'review.finding_created', 'ReviewFinding', created.id, { requestId: r.id, severity: body.severity });
    return created;
  });
  return f.id;
}

async function draftFinding(ctx: AppContext, findingId: string) {
  if (!uuid.safeParse(findingId).success) throw notFound('Finding');
  const f = await ctx.db.reviewFinding.findUnique({ where: { id: findingId } });
  if (!f) throw notFound('Finding');
  if (f.sharedAt)
    throw conflict('This finding has been shared with the customer and can no longer be edited. Close it and raise a new one.');
  return f;
}

export async function updateFinding(ctx: AppContext, req: Request, findingId: string, body: z.infer<typeof findingPatch>) {
  const f = await draftFinding(ctx, findingId);
  let revision: number | undefined;
  if (body.itemId) {
    const item = await ctx.db.quoteRequestItem.findFirst({ where: { id: body.itemId, quoteRequestId: f.quoteRequestId } });
    if (!item) throw badRequest('That part does not belong to this job.');
    revision = item.revision;
  }
  await ctx.db.$transaction(async (tx) => {
    await tx.reviewFinding.update({
      where: { id: f.id },
      data: {
        ...(body.itemId !== undefined ? { itemId: body.itemId, raisedOnRevision: revision ?? 1 } : {}),
        ...(body.severity ? { severity: body.severity } : {}),
        ...(body.title ? { title: body.title } : {}),
        ...(body.detail ? { detail: body.detail } : {}),
      },
    });
    await audit(tx, req, 'review.finding_updated', 'ReviewFinding', f.id);
  });
}

export async function deleteFinding(ctx: AppContext, req: Request, findingId: string) {
  const f = await draftFinding(ctx, findingId);
  await ctx.db.$transaction(async (tx) => {
    await tx.reviewFinding.delete({ where: { id: f.id } });
    await audit(tx, req, 'review.finding_deleted', 'ReviewFinding', f.id, { requestId: f.quoteRequestId });
  });
}

/** Shares every draft finding of a job with the customer in one go, and tells them. */
export async function shareFindings(ctx: AppContext, req: Request, me: UserActor, requestId: string) {
  const r = await submittedRequest(ctx, requestId);
  const drafts = await ctx.db.reviewFinding.findMany({ where: { quoteRequestId: r.id, sharedAt: null } });
  if (drafts.length === 0) throw conflict('There is nothing new to share.');
  const mustFix = drafts.filter((d) => d.severity === 'MUST_FIX').length;
  await ctx.db.$transaction(async (tx) => {
    await tx.reviewFinding.updateMany({ where: { id: { in: drafts.map((d) => d.id) } }, data: { sharedAt: new Date() } });
    const moved = await syncReviewStatus(tx, r.id);
    await markReplied(tx, r.id);
    await tx.crmActivity.create({
      data: {
        leadId: r.leadId,
        quoteRequestId: r.id,
        actorUserId: me.userId,
        type: 'review.shared',
        summary: `Engineer review shared: ${mustFix} must change, ${drafts.length - mustFix} ${drafts.length - mustFix === 1 ? 'suggestion' : 'suggestions'}.`,
      },
    });
    if (r.lead && !r.lead.doNotContact) {
      await enqueue(tx, 'email.send', {
        template: 'job-update',
        to: r.lead.email,
        data: {
          name: r.lead.name,
          reference: r.reference,
          headline: mustFix ? 'Our engineer asks for a change to your design' : 'Our engineer has suggestions for your design',
          note: mustFix
            ? `Our engineer reviewed your ${r.service.name} job and found ${mustFix} ${mustFix === 1 ? 'point' : 'points'} that must change before we can make it. Your quotation waits for your answer.`
            : `Our engineer reviewed your ${r.service.name} job and has ${drafts.length} ${drafts.length === 1 ? 'suggestion' : 'suggestions'}. You can keep your design as it is.`,
          link: appUrl(ctx.config, 'client', `/request/?id=${r.id}#review`),
        },
      });
    }
    await audit(tx, req, 'review.shared', 'QuoteRequest', r.id, { findings: drafts.length, mustFix, moved });
  });
  return { shared: drafts.length, mustFix };
}

export async function closeFinding(ctx: AppContext, req: Request, me: UserActor, findingId: string, body: z.infer<typeof closeBody>) {
  if (!uuid.safeParse(findingId).success) throw notFound('Finding');
  const f = await ctx.db.reviewFinding.findUnique({ where: { id: findingId } });
  if (!f) throw notFound('Finding');
  if (!f.sharedAt) throw conflict('Share the finding first, or delete the draft.');
  if (f.status === 'RESOLVED' || f.status === 'WAIVED') throw conflict('This finding is already closed.');
  await ctx.db.$transaction(async (tx) => {
    await tx.reviewFinding.update({
      where: { id: f.id },
      data: { status: body.outcome, closedById: me.userId, closedAt: new Date(), closeNote: body.note ?? null },
    });
    await syncReviewStatus(tx, f.quoteRequestId);
    await audit(tx, req, 'review.finding_closed', 'ReviewFinding', f.id, { outcome: body.outcome });
  });
}

// ---------------------------------------------------------------- customer

async function ownedRequest(ctx: AppContext, req: Request, requestId: string) {
  const scope = ownerScope(req);
  if (!scope || !uuid.safeParse(requestId).success) throw notFound('Quote request');
  const r = await ctx.db.quoteRequest.findFirst({ where: { id: requestId, ...scope }, include: { service: true, lead: true } });
  if (!r || r.status === 'DRAFT') throw notFound('Quote request');
  return r;
}

async function notifyStaff(ctx: AppContext, tx: Tx, r: { id: string; reference: string }, subject: string, lines: string[]) {
  await enqueue(tx, 'email.send', {
    template: 'staff-notice',
    to: ctx.config.STAFF_NOTIFY_EMAIL,
    data: { subject: `${r.reference}: ${subject}`, lines, link: appUrl(ctx.config, 'staff', `/request/?id=${r.id}`) },
  });
}

export async function replyToFinding(ctx: AppContext, req: Request, requestId: string, findingId: string, body: z.infer<typeof replyBody>) {
  const r = await ownedRequest(ctx, req, requestId);
  if (!uuid.safeParse(findingId).success) throw notFound('Finding');
  // A draft the customer cannot see does not exist for them.
  const f = await ctx.db.reviewFinding.findFirst({ where: { id: findingId, quoteRequestId: r.id, sharedAt: { not: null } } });
  if (!f) throw notFound('Finding');
  if (f.status === 'RESOLVED' || f.status === 'WAIVED') throw conflict('This point is already closed.');
  if (body.reply === 'KEEP_AS_IS' && f.severity === 'MUST_FIX') {
    throw badRequest('This point must change before we can make the part. Send a revised file, or ask the engineer about it.');
  }
  if (body.reply === 'WILL_REVISE' && !f.itemId) {
    throw badRequest('This point is about the whole job, not one file. Please reply with a question or a note.');
  }
  const actorId = req.actor.kind === 'user' ? req.actor.userId : null;
  await ctx.db.$transaction(async (tx) => {
    await tx.reviewFinding.update({
      where: { id: f.id },
      data: { status: 'ANSWERED', reply: body.reply, replyNote: body.note ?? null, repliedAt: new Date(), repliedById: actorId },
    });
    if (body.reply === 'QUESTION') {
      // A question is also a message, so it sits in the job's conversation.
      await tx.crmActivity.create({
        data: {
          leadId: r.leadId,
          quoteRequestId: r.id,
          actorUserId: actorId,
          type: 'message.customer',
          summary: `About "${f.title}": ${body.note}`,
          isInternal: false,
        },
      });
    }
    const moved = await syncReviewStatus(tx, r.id);
    const said =
      body.reply === 'WILL_REVISE'
        ? 'will send a revised file'
        : body.reply === 'KEEP_AS_IS'
          ? 'keeps the design as it is'
          : 'asked a question';
    await notifyStaff(ctx, tx, r, 'customer replied to the review', [
      `"${f.title}": the customer ${said}.`,
      ...(body.note ? [body.note] : []),
    ]);
    await audit(tx, req, 'review.finding_replied', 'ReviewFinding', f.id, { reply: body.reply, moved });
  });
}

/**
 * The customer replaces a part's file after the review. The old file is kept
 * with the job (marked superseded), the part's revision goes up, and the
 * engineer is told. Quantity, options and notes of the part stay as they were.
 */
export async function revisePart(ctx: AppContext, req: Request, requestId: string, itemId: string, fileId: string) {
  const r = await ownedRequest(ctx, req, requestId);
  if (REVISION_CLOSED.includes(r.status)) throw conflict('This job can no longer be changed here. Message the engineer instead.');
  if (!uuid.safeParse(itemId).success) throw notFound('Part');
  const item = await ctx.db.quoteRequestItem.findFirst({ where: { id: itemId, quoteRequestId: r.id } });
  if (!item) throw notFound('Part');
  const live = await ctx.db.reviewFinding.count({ where: { itemId: item.id, ...liveFindingWhere } });
  if (live === 0) throw conflict('There is no open review point on this part. Message the engineer if you need to change the file.');
  const file = await ctx.db.fileAsset.findFirst({ where: { id: fileId, deletedAt: null, companyId: r.companyId, guestId: r.guestId } });
  if (!file) throw notFound('File');
  if (file.id === item.fileId) throw badRequest('This is the file the part already has.');
  const def = serviceDefinition(r.service.slug);
  if (def && !def.acceptedFormats.includes(file.formatKey)) throw badRequest(`${r.service.name} does not accept this kind of file.`);
  if (file.status === 'QUEUED' || file.status === 'PROCESSING')
    throw conflict('The file is still being measured. Please try again in a moment.');
  if (file.status === 'REJECTED') throw badRequest('This file could not be accepted.');

  const actorId = req.actor.kind === 'user' ? req.actor.userId : null;
  const revision = item.revision + 1;
  await ctx.db.$transaction(async (tx) => {
    await tx.quoteRequestItem.update({ where: { id: item.id }, data: { fileId: file.id, revision } });
    if (item.fileId) {
      // The earlier file stays on record unless another part still uses it.
      const shared = await tx.quoteRequestItem.count({ where: { quoteRequestId: r.id, fileId: item.fileId } });
      if (shared === 0) {
        await tx.quoteRequestFile.upsert({
          where: { quoteRequestId_fileId: { quoteRequestId: r.id, fileId: item.fileId } },
          create: { quoteRequestId: r.id, fileId: item.fileId, role: 'superseded' },
          update: { role: 'superseded' },
        });
      }
    }
    await tx.quoteRequestFile.deleteMany({ where: { quoteRequestId: r.id, fileId: file.id } });
    await tx.crmActivity.create({
      data: {
        leadId: r.leadId,
        quoteRequestId: r.id,
        actorUserId: actorId,
        type: 'message.customer',
        summary: `Revised file for ${item.name} (revision ${revision}): ${file.originalName}`,
        isInternal: false,
      },
    });
    const moved = await syncReviewStatus(tx, r.id);
    await notifyStaff(ctx, tx, r, 'revised file received', [`${item.name} is now at revision ${revision}: ${file.originalName}.`]);
    await audit(tx, req, 'review.part_revised', 'QuoteRequestItem', item.id, {
      revision,
      fileId: file.id,
      previousFileId: item.fileId,
      moved,
    });
  });
  return revision;
}
