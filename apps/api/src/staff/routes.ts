import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context';
import type { Prisma } from '../generated/prisma/client';
import { requireStaff } from '../auth/actor';
import { roleHas } from '../auth/rbac';
import { badRequest, notFound } from '../http/errors';
import { audit } from '../audit';
import { fileDto, fileInclude } from '../files/service';
import { sendPhoto, sendPrivateObject } from '../files/routes';
import { quoteAdminDto } from '../quotes/dto';
import { serviceDefinition } from '../catalog/services';
import { weighItems } from '../quotes/weight';
import { appUrl } from '../config';
import { enqueue } from '../jobs/queue';
import { ENGINEER_MOVE_STATUSES, OPEN_REQUEST_STATUSES, deadlineState, isAway, loadOwnership, openJobCounts } from '../ownership/service';

const uuid = z.string().uuid();
const STATUSES = [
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
  'REJECTED',
  'EXPIRED',
  'CONVERTED',
  'CANCELLED',
] as const;

/** /api/v1/staff: the request queue, customer files and leads. Staff console only. */
export function staffRoutes(ctx: AppContext) {
  const r = Router();
  r.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  // ------------------------------------------------------------ dashboard

  r.get('/dashboard', async (req, res) => {
    requireStaff(req, 'requests:read');
    const since = new Date(Date.now() - 30 * 86_400_000);
    const [byStatus, newToday, byService, sent30, accepted30] = await Promise.all([
      ctx.db.quoteRequest.groupBy({ by: ['status'], where: { status: { not: 'DRAFT' } }, _count: { _all: true } }),
      ctx.db.quoteRequest.count({ where: { submittedAt: { gte: new Date(new Date().setHours(0, 0, 0, 0)) } } }),
      ctx.db.quoteRequest.groupBy({ by: ['serviceId'], where: { submittedAt: { gte: since } }, _count: { _all: true } }),
      ctx.db.quote.count({
        where: { createdAt: { gte: since }, status: { in: ['SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CONVERTED'] } },
      }),
      ctx.db.quote.count({ where: { createdAt: { gte: since }, status: { in: ['ACCEPTED', 'CONVERTED'] } } }),
    ]);
    const services = await ctx.db.service.findMany({ select: { id: true, name: true } });
    res.json({
      byStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])),
      newToday,
      last30Days: {
        byService: byService.map((s) => ({
          service: services.find((x) => x.id === s.serviceId)?.name ?? s.serviceId,
          count: s._count._all,
        })),
        quotesIssued: sent30,
        quotesAccepted: accepted30,
        conversionRate: sent30 ? Math.round((accepted30 / sent30) * 1000) / 10 : null,
      },
    });
  });

  r.get('/staff', async (req, res) => {
    requireStaff(req, 'requests:read');
    const staff = await ctx.db.user.findMany({
      where: { kind: 'STAFF', isActive: true },
      select: { id: true, name: true, email: true, staffRole: true },
      orderBy: { name: 'asc' },
    });
    res.json({ staff });
  });

  // ------------------------------------------------------------ job owners

  /**
   * Who owns what: every engineer's open jobs, how many are their move or
   * overdue, who is away and who covers, plus jobs nobody owns yet.
   */
  r.get('/workload', async (req, res) => {
    requireStaff(req, 'requests:read');
    const now = new Date();
    const settings = await loadOwnership(ctx.db);
    const staff = await ctx.db.user.findMany({
      where: { kind: 'STAFF', isActive: true },
      include: { engineerProfile: true },
      orderBy: { name: 'asc' },
    });
    const open = await ctx.db.quoteRequest.findMany({
      where: { status: { in: OPEN_REQUEST_STATUSES } },
      select: {
        id: true,
        reference: true,
        status: true,
        assignedToId: true,
        submittedAt: true,
        replyDueAt: true,
        firstReplyAt: true,
        quoteDueAt: true,
        firstQuoteAt: true,
        service: { select: { name: true, slug: true } },
        lead: { select: { name: true, companyName: true } },
      },
      orderBy: { submittedAt: 'asc' },
    });
    const counts = await openJobCounts(ctx.db);
    const names = new Map(staff.map((u) => [u.id, u.name]));
    const row = (x: (typeof open)[number]) => {
      const reply = deadlineState(x, 'reply', now);
      const quote = deadlineState(x, 'quote', now);
      return {
        id: x.id,
        reference: x.reference,
        status: x.status,
        service: x.service.name,
        customer: x.lead?.companyName || x.lead?.name || null,
        owner: x.assignedToId ? { id: x.assignedToId, name: names.get(x.assignedToId) ?? 'Former staff' } : null,
        submittedAt: x.submittedAt,
        reply,
        quote,
        overdue: reply.state === 'overdue' || quote.state === 'overdue',
      };
    };
    const rows = open.map(row);
    const soon = now.getTime() + 4 * 3_600_000;
    const dueSoon = (x: (typeof rows)[number]) => [x.reply, x.quote].some((d) => d.state === 'due' && d.dueAt && d.dueAt.getTime() <= soon);
    const engineers = staff
      .filter((u) => u.engineerProfile || counts.has(u.id))
      .map((u) => {
        const mine = rows.filter((x) => x.owner?.id === u.id);
        const p = u.engineerProfile;
        return {
          id: u.id,
          name: u.name,
          staffRole: u.staffRole,
          profile: p
            ? {
                title: p.title,
                services: p.services,
                maxOpenJobs: p.maxOpenJobs,
                autoAssign: p.autoAssign,
                awayFrom: p.awayFrom,
                awayUntil: p.awayUntil,
                cover: p.coverUserId ? { id: p.coverUserId, name: names.get(p.coverUserId) ?? 'Former staff' } : null,
                customerPhone: p.customerPhone,
              }
            : null,
          away: isAway(p, now),
          open: counts.get(u.id) ?? 0,
          theirMove: mine.filter((x) => ENGINEER_MOVE_STATUSES.includes(x.status)).length,
          overdue: mine.filter((x) => x.overdue).length,
          dueSoon: mine.filter(dueSoon).length,
        };
      });
    res.json({
      settings,
      engineers,
      unassigned: rows.filter((x) => !x.owner),
      overdue: rows.filter((x) => x.overdue),
    });
  });

  /** Any member of staff sets their own leave and the colleague who covers it. */
  r.put('/me/availability', async (req, res) => {
    const me = requireStaff(req, 'requests:read');
    const body = z
      .object({
        awayFrom: z.coerce.date().nullable(),
        awayUntil: z.coerce.date().nullable(),
        coverUserId: uuid.nullable(),
      })
      .parse(req.body);
    if (body.awayFrom && body.awayUntil && body.awayUntil <= body.awayFrom)
      throw badRequest('The return date must be after the start date.');
    if (body.coverUserId) {
      if (body.coverUserId === me.userId) throw badRequest('Choose a colleague to cover for you.');
      const cover = await ctx.db.user.findFirst({ where: { id: body.coverUserId, kind: 'STAFF', isActive: true } });
      if (!cover) throw badRequest('The cover person must be an active member of staff.');
    }
    await ctx.db.engineerProfile.upsert({
      where: { userId: me.userId },
      create: { userId: me.userId, autoAssign: me.staffRole === 'ENGINEER', ...body },
      update: body,
    });
    await audit(ctx.db, req, 'staff.availability_updated', 'User', me.userId, body);
    res.json({ ok: true });
  });

  r.get('/me/availability', async (req, res) => {
    const me = requireStaff(req, 'requests:read');
    const p = await ctx.db.engineerProfile.findUnique({ where: { userId: me.userId } });
    res.json({
      availability: {
        awayFrom: p?.awayFrom ?? null,
        awayUntil: p?.awayUntil ?? null,
        coverUserId: p?.coverUserId ?? null,
        away: isAway(p),
      },
    });
  });

  // ------------------------------------------------------------ requests

  r.get('/quote-requests', async (req, res) => {
    const me = requireStaff(req, 'requests:read');
    const q = z
      .object({
        status: z.enum(STATUSES).optional(),
        service: z.string().max(60).optional(),
        assigned: z.enum(['me', 'unassigned']).optional(),
        /** Jobs whose reply or quote deadline has passed and it is still CADLETE's move. */
        overdue: z.enum(['1']).optional(),
        search: z.string().trim().max(120).optional(),
        page: z.coerce.number().int().min(1).default(1),
      })
      .parse(req.query);
    const where: Prisma.QuoteRequestWhereInput = {
      status: q.status ?? { not: 'DRAFT' },
      ...(q.service ? { service: { slug: q.service } } : {}),
      ...(q.assigned === 'me' ? { assignedToId: me.userId } : q.assigned === 'unassigned' ? { assignedToId: null } : {}),
      ...(q.overdue
        ? {
            AND: [
              { status: { in: ENGINEER_MOVE_STATUSES } },
              {
                OR: [
                  { replyDueAt: { lt: new Date() }, firstReplyAt: null },
                  { quoteDueAt: { lt: new Date() }, firstQuoteAt: null },
                ],
              },
            ],
          }
        : {}),
      ...(q.search
        ? {
            OR: [
              { reference: { contains: q.search, mode: 'insensitive' } },
              { lead: { email: { contains: q.search, mode: 'insensitive' } } },
              { lead: { name: { contains: q.search, mode: 'insensitive' } } },
              { lead: { companyName: { contains: q.search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      ctx.db.quoteRequest.count({ where }),
      ctx.db.quoteRequest.findMany({
        where,
        include: {
          service: true,
          lead: true,
          assignedTo: { select: { id: true, name: true } },
          items: { select: { id: true } },
          quotes: { select: { reference: true, status: true } },
        },
        orderBy: { submittedAt: 'desc' },
        take: 25,
        skip: (q.page - 1) * 25,
      }),
    ]);
    res.json({
      total,
      page: q.page,
      requests: rows.map((x) => ({
        id: x.id,
        reference: x.reference,
        status: x.status,
        mode: x.mode,
        service: x.service.name,
        customer: x.lead ? { name: x.lead.name, email: x.lead.email, company: x.lead.companyName, country: x.lead.country } : null,
        assignedTo: x.assignedTo,
        itemCount: x.items.length,
        quotes: x.quotes,
        submittedAt: x.submittedAt,
        routingReason: x.routingReason,
        reply: deadlineState(x, 'reply'),
        quote: deadlineState(x, 'quote'),
      })),
    });
  });

  r.get('/quote-requests/:id', async (req, res) => {
    const me = requireStaff(req, 'requests:read');
    if (!uuid.safeParse(req.params.id).success) throw notFound('Quote request');
    const x = await ctx.db.quoteRequest.findUnique({
      where: { id: req.params.id },
      include: {
        service: true,
        lead: true,
        project: { select: { id: true, name: true, customerReference: true } },
        assignedTo: { select: { id: true, name: true } },
        items: { orderBy: { sortOrder: 'asc' } },
        attachments: true,
        activities: { orderBy: { createdAt: 'desc' }, take: 100 },
        quotes: {
          orderBy: { createdAt: 'desc' },
          include: { versions: { orderBy: { version: 'desc' }, include: { lineItems: { orderBy: { sortOrder: 'asc' } } } } },
        },
      },
    });
    if (!x || x.status === 'DRAFT') throw notFound('Quote request');
    const fileIds = [...x.items.map((i) => i.fileId).filter((f): f is string => !!f), ...x.attachments.map((a) => a.fileId)];
    const files = await ctx.db.fileAsset.findMany({ where: { id: { in: fileIds } }, include: fileInclude });
    const fmap = new Map(files.map((f) => [f.id, f]));
    const canSeeCosts = roleHas(me.staffRole, 'pricing:view_costs');
    const def = serviceDefinition(x.service.slug);
    const items = x.items.map((i) => ({ ...i, file: i.fileId && fmap.has(i.fileId) ? fileDto(fmap.get(i.fileId)!) : null }));
    const weight = await weighItems(ctx, x.service.slug, x.options, items);
    res.json({
      request: {
        id: x.id,
        reference: x.reference,
        status: x.status,
        mode: x.mode,
        service: { slug: x.service.slug, name: x.service.name, requirements: def?.requirements ?? [] },
        project: x.project,
        description: x.description,
        options: x.options,
        contact: x.contact,
        delivery: x.delivery ?? null,
        deliveryAnsweredAt: x.deliveryAnsweredAt,
        lead: x.lead,
        assignedTo: x.assignedTo,
        ownership: { assignedAt: x.assignedAt, reply: deadlineState(x, 'reply'), quote: deadlineState(x, 'quote') },
        routingReason: x.routingReason,
        source: x.source,
        attribution: x.attribution,
        submittedAt: x.submittedAt,
        items: items.map((i, n) => ({ ...i, weight: weight.items[n] ?? null })),
        weight: weight.job,
        attachments: x.attachments.map((a) => ({ role: a.role, file: fmap.has(a.fileId) ? fileDto(fmap.get(a.fileId)!) : null })),
        quotes: x.quotes.map((q) => quoteAdminDto(q, canSeeCosts)),
        activities: x.activities.map((a) => ({ ...a, data: canSeeCosts ? a.data : undefined })),
      },
    });
  });

  r.patch('/quote-requests/:id', async (req, res) => {
    const me = requireStaff(req, 'requests:manage');
    const body = z.object({ status: z.enum(STATUSES).optional(), assignedToId: uuid.nullable().optional() }).parse(req.body);
    if (!uuid.safeParse(req.params.id).success) throw notFound('Quote request');
    const x = await ctx.db.quoteRequest.findUnique({ where: { id: req.params.id } });
    if (!x || x.status === 'DRAFT') throw notFound('Quote request');
    const newOwner = body.assignedToId
      ? await ctx.db.user.findFirst({ where: { id: body.assignedToId, kind: 'STAFF', isActive: true } })
      : null;
    if (body.assignedToId && !newOwner) throw badRequest('Assignee must be an active staff member.');
    const ownerChanged = body.assignedToId !== undefined && body.assignedToId !== x.assignedToId;
    await ctx.db.$transaction(async (tx) => {
      await tx.quoteRequest.update({
        where: { id: x.id },
        data: {
          ...(body.status ? { status: body.status } : {}),
          ...(ownerChanged ? { assignedToId: body.assignedToId, assignedAt: body.assignedToId ? new Date() : null } : {}),
        },
      });
      const changes = [
        body.status && body.status !== x.status ? `status ${x.status} → ${body.status}` : null,
        ownerChanged ? (newOwner ? `${newOwner.name} now owns this job` : 'owner removed') : null,
      ].filter(Boolean);
      if (newOwner && ownerChanged && newOwner.id !== me.userId) {
        await enqueue(tx, 'email.send', {
          template: 'staff-notice',
          to: newOwner.email,
          data: {
            subject: `You own ${x.reference}`,
            lines: [`${x.reference} was handed to you. You own it from here to delivery.`],
            link: appUrl(ctx.config, 'staff', `/request/?id=${x.id}`),
          },
        });
      }
      if (changes.length) {
        await tx.crmActivity.create({
          data: { leadId: x.leadId, quoteRequestId: x.id, actorUserId: me.userId, type: 'request.updated', summary: changes.join(', ') },
        });
      }
      await audit(tx, req, 'request.updated', 'QuoteRequest', x.id, body);
    });
    res.json({ ok: true });
  });

  r.post('/quote-requests/:id/notes', async (req, res) => {
    const me = requireStaff(req, 'requests:manage');
    const { summary } = z.object({ summary: z.string().trim().min(1).max(4000) }).parse(req.body);
    if (!uuid.safeParse(req.params.id).success) throw notFound('Quote request');
    const x = await ctx.db.quoteRequest.findUnique({ where: { id: req.params.id } });
    if (!x) throw notFound('Quote request');
    const note = await ctx.db.crmActivity.create({
      data: { leadId: x.leadId, quoteRequestId: x.id, actorUserId: me.userId, type: 'note', summary, isInternal: true },
    });
    res.status(201).json({ note });
  });

  // ------------------------------------------------------------ files (staff)

  async function staffFile(id: string) {
    if (!uuid.safeParse(id).success) throw notFound('File');
    const f = await ctx.db.fileAsset.findFirst({ where: { id, deletedAt: null } });
    if (!f) throw notFound('File');
    return f;
  }

  r.get('/files/:id/content', async (req, res) => {
    requireStaff(req, 'files:read_any');
    const f = await staffFile(req.params.id!);
    await audit(ctx.db, req, 'file.downloaded_by_staff', 'FileAsset', f.id);
    sendPrivateObject(ctx, res, f.storageKey, { contentType: 'application/octet-stream', downloadName: f.originalName, size: f.sizeBytes });
  });

  r.get('/files/:id/photo', async (req, res) => {
    requireStaff(req, 'files:read_any');
    sendPhoto(ctx, res, await staffFile(req.params.id!));
  });

  r.get('/files/:id/preview/:kind', async (req, res) => {
    requireStaff(req, 'files:read_any');
    const f = await staffFile(req.params.id!);
    const art = await ctx.db.processingArtifact.findUnique({ where: { fileId_kind: { fileId: f.id, kind: String(req.params.kind) } } });
    if (!art) throw notFound('Preview');
    sendPrivateObject(ctx, res, art.storageKey, { contentType: art.contentType, size: art.sizeBytes });
  });

  // ------------------------------------------------------------ leads

  r.get('/leads', async (req, res) => {
    requireStaff(req, 'leads:manage');
    const q = z
      .object({
        status: z.enum(['NEW', 'CONTACTED', 'QUALIFIED', 'CUSTOMER', 'LOST']).optional(),
        search: z.string().trim().max(120).optional(),
        page: z.coerce.number().int().min(1).default(1),
      })
      .parse(req.query);
    const where: Prisma.LeadWhereInput = {
      ...(q.status ? { status: q.status } : {}),
      ...(q.search
        ? {
            OR: [
              { email: { contains: q.search, mode: 'insensitive' } },
              { name: { contains: q.search, mode: 'insensitive' } },
              { companyName: { contains: q.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [total, leads] = await Promise.all([
      ctx.db.lead.count({ where }),
      ctx.db.lead.findMany({
        where,
        include: { _count: { select: { quoteRequests: true } }, assignedTo: { select: { id: true, name: true } } },
        orderBy: { updatedAt: 'desc' },
        take: 25,
        skip: (q.page - 1) * 25,
      }),
    ]);
    res.json({ total, page: q.page, leads });
  });

  r.patch('/leads/:id', async (req, res) => {
    requireStaff(req, 'leads:manage');
    const body = z
      .object({
        status: z.enum(['NEW', 'CONTACTED', 'QUALIFIED', 'CUSTOMER', 'LOST']).optional(),
        assignedToId: uuid.nullable().optional(),
        nextFollowUpAt: z.coerce.date().nullable().optional(),
      })
      .parse(req.body);
    if (!uuid.safeParse(req.params.id).success) throw notFound('Lead');
    const lead = await ctx.db.lead.update({ where: { id: req.params.id }, data: body }).catch(() => null);
    if (!lead) throw notFound('Lead');
    await audit(ctx.db, req, 'lead.updated', 'Lead', lead.id, body);
    res.json({ lead });
  });

  return r;
}
