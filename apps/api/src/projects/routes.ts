import { Router } from 'express';
import { z } from 'zod';
import { projectSchema, projectUpdateSchema } from '@cadlete/shared/schemas';
import type { AppContext } from '../context';
import { requireUser, type UserActor } from '../auth/actor';
import { badRequest, notFound } from '../http/errors';
import { audit } from '../audit';
import { jobInclude, jobRow } from '../home/rows';

const uuid = z.string().uuid();

/** Customers work inside their own company; an account without one cannot hold projects. */
function companyOf(me: UserActor): string {
  if (!me.primaryCompanyId) throw badRequest('Your account is not linked to a company yet.');
  return me.primaryCompanyId;
}

/**
 * /api/v1/projects: a customer's folders. Every query is limited to the
 * caller's companies; a project of another company is a 404.
 */
export function projectRoutes(ctx: AppContext) {
  const r = Router();
  r.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  async function owned(me: UserActor, id: string) {
    if (!uuid.safeParse(id).success) throw notFound('Project');
    const p = await ctx.db.project.findFirst({ where: { id, companyId: { in: me.companyIds } } });
    if (!p) throw notFound('Project');
    return p;
  }

  r.get('/', async (req, res) => {
    const me = requireUser(req);
    const status = z
      .enum(['active', 'archived', 'all'])
      .default('active')
      .parse(req.query.status ?? 'active');
    const projects = await ctx.db.project.findMany({
      where: { companyId: { in: me.companyIds }, ...(status === 'all' ? {} : { status: status === 'active' ? 'ACTIVE' : 'ARCHIVED' }) },
      orderBy: { updatedAt: 'desc' },
      include: {
        quoteRequests: {
          where: { NOT: { status: 'CANCELLED' } },
          select: { id: true, status: true, updatedAt: true },
        },
      },
    });
    const requestIds = projects.flatMap((p) => p.quoteRequests.map((q) => q.id));
    const orders = requestIds.length
      ? await ctx.db.order.findMany({ where: { quoteRequestId: { in: requestIds } }, select: { quoteRequestId: true } })
      : [];
    res.json({
      projects: projects.map((p) => {
        const ids = new Set(p.quoteRequests.map((q) => q.id));
        const last = p.quoteRequests.reduce((d, q) => (q.updatedAt > d ? q.updatedAt : d), p.updatedAt);
        return {
          id: p.id,
          name: p.name,
          description: p.description,
          customerReference: p.customerReference,
          status: p.status,
          createdAt: p.createdAt,
          lastActivityAt: last,
          requestCount: p.quoteRequests.length,
          quotesReady: p.quoteRequests.filter((q) => q.status === 'QUOTE_SENT').length,
          orderCount: orders.filter((o) => o.quoteRequestId && ids.has(o.quoteRequestId)).length,
        };
      }),
    });
  });

  r.post('/', async (req, res) => {
    const me = requireUser(req);
    const body = projectSchema.parse(req.body);
    const project = await ctx.db.$transaction(async (tx) => {
      const p = await tx.project.create({
        data: {
          companyId: companyOf(me),
          name: body.name,
          description: body.description ?? null,
          customerReference: body.customerReference ?? null,
          createdById: me.userId,
        },
      });
      await audit(tx, req, 'project.created', 'Project', p.id);
      return p;
    });
    res.status(201).json({ project });
  });

  r.get('/:id', async (req, res) => {
    const me = requireUser(req);
    const p = await owned(me, String(req.params.id));
    const jobs = await ctx.db.quoteRequest.findMany({
      where: { projectId: p.id, NOT: { status: 'CANCELLED' } },
      include: jobInclude,
      orderBy: { updatedAt: 'desc' },
    });
    res.json({
      project: {
        id: p.id,
        name: p.name,
        description: p.description,
        customerReference: p.customerReference,
        status: p.status,
        createdAt: p.createdAt,
      },
      jobs: jobs.map(jobRow),
    });
  });

  r.patch('/:id', async (req, res) => {
    const me = requireUser(req);
    const p = await owned(me, String(req.params.id));
    const body = projectUpdateSchema.parse(req.body);
    const project = await ctx.db.$transaction(async (tx) => {
      const updated = await tx.project.update({
        where: { id: p.id },
        data: {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...('description' in req.body ? { description: body.description ?? null } : {}),
          ...('customerReference' in req.body ? { customerReference: body.customerReference ?? null } : {}),
          ...(body.status ? { status: body.status } : {}),
        },
      });
      await audit(tx, req, 'project.updated', 'Project', p.id, body);
      return updated;
    });
    res.json({ project });
  });

  return r;
}
