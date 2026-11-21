import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context';
import type { Prisma } from '../generated/prisma/client';
import { requireStaff } from '../auth/actor';
import { notFound } from '../http/errors';
import { audit } from '../audit';
import { jobInclude, jobRow } from '../home/rows';
import { companyTermsBody, describeTerms, paymentTermsFor } from '../orders/terms';

const uuid = z.string().uuid();
const STAGES = ['NEW', 'CONTACTED', 'QUALIFIED', 'CUSTOMER', 'LOST'] as const;

const endOfToday = () => {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d;
};

/**
 * /api/v1/staff: the sales side of the console.
 *
 * Leads are everyone who has ever asked CADLETE for a quotation, kept as one
 * pipeline (new, contacted, qualified, customer, lost) with an owner and a
 * next follow-up date. Customers are the company accounts on the platform,
 * with everything they have asked for, ordered and paid.
 */
export function staffCrmRoutes(ctx: AppContext) {
  const r = Router();
  r.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  // ------------------------------------------------------------ leads

  r.get('/pipeline', async (req, res) => {
    const me = requireStaff(req, 'leads:manage');
    const q = z
      .object({
        stage: z.enum(STAGES).optional(),
        followUp: z.enum(['due', 'none']).optional(),
        mine: z.coerce.boolean().optional(),
        search: z.string().trim().max(120).optional(),
      })
      .parse(req.query);
    const where: Prisma.LeadWhereInput = {
      ...(q.stage ? { status: q.stage } : {}),
      ...(q.followUp === 'due' ? { nextFollowUpAt: { lte: endOfToday() }, status: { notIn: ['LOST'] } } : {}),
      ...(q.followUp === 'none' ? { nextFollowUpAt: null, status: { in: ['NEW', 'CONTACTED', 'QUALIFIED'] } } : {}),
      ...(q.mine ? { assignedToId: me.userId } : {}),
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
    const [byStage, due, leads] = await Promise.all([
      ctx.db.lead.groupBy({ by: ['status'], _count: { _all: true } }),
      ctx.db.lead.count({ where: { nextFollowUpAt: { lte: endOfToday() }, status: { notIn: ['LOST'] } } }),
      ctx.db.lead.findMany({
        where,
        include: { assignedTo: { select: { id: true, name: true } }, _count: { select: { quoteRequests: true } } },
        orderBy: [{ nextFollowUpAt: { sort: 'asc', nulls: 'last' } }, { updatedAt: 'desc' }],
        take: 200,
      }),
    ]);
    res.json({
      counts: { ...Object.fromEntries(STAGES.map((s) => [s, 0])), ...Object.fromEntries(byStage.map((s) => [s.status, s._count._all])) },
      followUpsDue: due,
      leads: leads.map((l) => ({
        id: l.id,
        name: l.name,
        email: l.email,
        phone: l.phone,
        companyName: l.companyName,
        country: l.country,
        stage: l.status,
        source: l.source,
        assignedTo: l.assignedTo,
        nextFollowUpAt: l.nextFollowUpAt,
        doNotContact: l.doNotContact,
        requestCount: l._count.quoteRequests,
        createdAt: l.createdAt,
        updatedAt: l.updatedAt,
      })),
    });
  });

  r.get('/leads/:id', async (req, res) => {
    requireStaff(req, 'leads:manage');
    if (!uuid.safeParse(req.params.id).success) throw notFound('Lead');
    const l = await ctx.db.lead.findUnique({
      where: { id: req.params.id },
      include: {
        assignedTo: { select: { id: true, name: true } },
        quoteRequests: { where: { status: { not: 'DRAFT' } }, include: jobInclude, orderBy: { updatedAt: 'desc' }, take: 50 },
      },
    });
    if (!l) throw notFound('Lead');
    const activities = await ctx.db.crmActivity.findMany({
      where: { OR: [{ leadId: l.id }, { quoteRequestId: { in: l.quoteRequests.map((q) => q.id) } }] },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const authorIds = [...new Set(activities.map((a) => a.actorUserId).filter((x): x is string => !!x))];
    const authors = authorIds.length
      ? await ctx.db.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, name: true } })
      : [];
    const company = l.companyId ? await ctx.db.company.findUnique({ where: { id: l.companyId }, select: { id: true, name: true } }) : null;
    res.json({
      lead: {
        id: l.id,
        name: l.name,
        email: l.email,
        phone: l.phone,
        companyName: l.companyName,
        country: l.country,
        stage: l.status,
        source: l.source,
        attribution: l.attribution,
        assignedTo: l.assignedTo,
        nextFollowUpAt: l.nextFollowUpAt,
        doNotContact: l.doNotContact,
        createdAt: l.createdAt,
        company,
      },
      jobs: l.quoteRequests.map(jobRow),
      activities: activities.map((a) => ({
        id: a.id,
        type: a.type,
        summary: a.summary,
        internal: a.isInternal,
        by: authors.find((u) => u.id === a.actorUserId)?.name ?? null,
        requestId: a.quoteRequestId,
        createdAt: a.createdAt,
      })),
    });
  });

  r.post('/leads/:id/notes', async (req, res) => {
    const me = requireStaff(req, 'leads:manage');
    const { summary } = z.object({ summary: z.string().trim().min(1).max(4000) }).parse(req.body);
    if (!uuid.safeParse(req.params.id).success) throw notFound('Lead');
    const l = await ctx.db.lead.findUnique({ where: { id: req.params.id } });
    if (!l) throw notFound('Lead');
    await ctx.db.$transaction(async (tx) => {
      await tx.crmActivity.create({ data: { leadId: l.id, actorUserId: me.userId, type: 'note', summary, isInternal: true } });
      await tx.lead.update({ where: { id: l.id }, data: { updatedAt: new Date() } });
      await audit(tx, req, 'lead.note_added', 'Lead', l.id);
    });
    res.status(201).json({ ok: true });
  });

  // ------------------------------------------------------------ customers

  r.get('/customers', async (req, res) => {
    requireStaff(req, 'requests:read');
    const q = z.object({ search: z.string().trim().max(120).optional(), page: z.coerce.number().int().min(1).default(1) }).parse(req.query);
    const where: Prisma.CompanyWhereInput = q.search
      ? {
          OR: [
            { name: { contains: q.search, mode: 'insensitive' } },
            { memberships: { some: { user: { email: { contains: q.search, mode: 'insensitive' } } } } },
          ],
        }
      : {};
    const PAGE = 30;
    const [total, companies] = await Promise.all([
      ctx.db.company.count({ where }),
      ctx.db.company.findMany({
        where,
        include: { _count: { select: { memberships: true, projects: true } } },
        orderBy: { updatedAt: 'desc' },
        take: PAGE,
        skip: (q.page - 1) * PAGE,
      }),
    ]);
    const ids = companies.map((c) => c.id);
    const [jobs, orders, lastJobs] = await Promise.all([
      ctx.db.quoteRequest.groupBy({
        by: ['companyId'],
        where: { companyId: { in: ids }, status: { not: 'DRAFT' } },
        _count: { _all: true },
      }),
      ctx.db.order.groupBy({
        by: ['companyId', 'currency'],
        where: { companyId: { in: ids }, status: { not: 'CANCELLED' } },
        _count: { _all: true },
        _sum: { grandTotal: true, amountPaid: true },
      }),
      ctx.db.quoteRequest.groupBy({ by: ['companyId'], where: { companyId: { in: ids } }, _max: { updatedAt: true } }),
    ]);
    res.json({
      total,
      page: q.page,
      pageSize: PAGE,
      customers: companies.map((c) => {
        const o = orders.filter((x) => x.companyId === c.id);
        return {
          id: c.id,
          name: c.name,
          isPersonal: c.isPersonal,
          country: c.country,
          members: c._count.memberships,
          projects: c._count.projects,
          jobs: jobs.find((j) => j.companyId === c.id)?._count._all ?? 0,
          orders: o.reduce((n, x) => n + x._count._all, 0),
          // Kept per currency: amounts in different currencies are never added together.
          ordered: o.map((x) => ({
            currency: x.currency,
            total: (x._sum.grandTotal ?? 0).toString(),
            paid: (x._sum.amountPaid ?? 0).toString(),
          })),
          lastActivityAt: lastJobs.find((x) => x.companyId === c.id)?._max.updatedAt ?? c.updatedAt,
          createdAt: c.createdAt,
        };
      }),
    });
  });

  r.get('/customers/:id', async (req, res) => {
    requireStaff(req, 'requests:read');
    if (!uuid.safeParse(req.params.id).success) throw notFound('Customer');
    const c = await ctx.db.company.findUnique({
      where: { id: req.params.id },
      include: {
        memberships: {
          include: { user: { select: { id: true, name: true, email: true, phone: true, lastLoginAt: true, emailVerifiedAt: true } } },
        },
        addresses: { orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] },
        projects: { orderBy: { updatedAt: 'desc' }, take: 50, select: { id: true, name: true, status: true, customerReference: true } },
      },
    });
    if (!c) throw notFound('Customer');
    const [jobs, repeatParts, threads, leads, terms] = await Promise.all([
      ctx.db.quoteRequest.findMany({
        where: { companyId: c.id, status: { not: 'DRAFT' } },
        include: jobInclude,
        orderBy: { updatedAt: 'desc' },
        take: 100,
      }),
      ctx.db.repeatPart.count({ where: { companyId: c.id, status: 'ACTIVE' } }),
      ctx.db.supportThread.findMany({
        where: { companyId: c.id },
        orderBy: { lastMessageAt: 'desc' },
        take: 20,
        select: { id: true, reference: true, subject: true, status: true, lastMessageAt: true },
      }),
      ctx.db.lead.findMany({ where: { companyId: c.id }, select: { id: true, name: true, email: true, status: true } }),
      paymentTermsFor(ctx.db, c.id),
    ]);
    res.json({
      customer: {
        id: c.id,
        name: c.name,
        isPersonal: c.isPersonal,
        country: c.country,
        postalCode: c.postalCode,
        taxId: c.taxId,
        website: c.website,
        createdAt: c.createdAt,
      },
      members: c.memberships.map((m) => ({
        userId: m.user.id,
        name: m.user.name,
        email: m.user.email,
        phone: m.user.phone,
        role: m.role,
        emailVerified: !!m.user.emailVerifiedAt,
        lastSignInAt: m.user.lastLoginAt,
      })),
      addresses: c.addresses,
      projects: c.projects,
      jobs: jobs.map(jobRow),
      repeatParts,
      support: threads,
      leads,
      /** Payment terms: agreed with this company, or the standard ones. */
      terms: {
        advancePct: c.advancePct,
        paymentDays: c.paymentDays,
        note: c.paymentNote,
        agreed: terms.agreed,
        summary: terms.termsNote,
        standard: describeTerms(terms.settings.advancePct, null),
      },
    });
  });

  /** Finance agrees payment terms with a company. New orders use them; placed orders keep theirs. */
  r.put('/customers/:id/terms', async (req, res) => {
    requireStaff(req, 'payments:record');
    if (!uuid.safeParse(req.params.id).success) throw notFound('Customer');
    const body = companyTermsBody.parse(req.body ?? {});
    const c = await ctx.db.company.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!c) throw notFound('Customer');
    await ctx.db.$transaction(async (tx) => {
      await tx.company.update({
        where: { id: c.id },
        data: { advancePct: body.advancePct, paymentDays: body.paymentDays, paymentNote: body.note || null },
      });
      await audit(tx, req, 'customer.terms_changed', 'Company', c.id, body);
    });
    const terms = await paymentTermsFor(ctx.db, c.id);
    res.json({ terms: { ...body, agreed: terms.agreed, summary: terms.termsNote } });
  });

  return r;
}
