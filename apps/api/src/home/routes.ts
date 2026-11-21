import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context';
import type { Prisma } from '../generated/prisma/client';
import { requireUser } from '../auth/actor';
import { JOB_VIEWS, inView, type JobView } from '@cadlete/shared';
import { jobInclude, jobRow } from './rows';
import { waitingOnCustomer } from '../support/service';

/** A company's jobs are read in one go and filtered by the track rule. Far above what one account holds. */
const JOB_LIMIT = 2000;
const JOB_PAGE = 20;

/**
 * /api/v1/home, /api/v1/jobs and /api/v1/parts: the client app's home board,
 * its Jobs list and its parts library. Everything is limited to the caller's own companies.
 */
export function homeRoutes(ctx: AppContext) {
  const r = Router();
  r.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  /** Every live job of the caller's companies, newest first, as rows with their track. */
  async function loadJobs(companyIds: string[], extra: Prisma.QuoteRequestWhereInput = {}) {
    const rows = await ctx.db.quoteRequest.findMany({
      where: { companyId: { in: companyIds }, NOT: { status: 'CANCELLED' }, ...extra },
      include: jobInclude,
      orderBy: { updatedAt: 'desc' },
      take: JOB_LIMIT,
    });
    return rows.map(jobRow).sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  }

  /**
   * The home board in one call: what waits for the customer ("your move"),
   * what CADLETE is working on, and the newest unsent brief.
   */
  r.get('/home', async (req, res) => {
    const me = requireUser(req);
    const [jobs, projects, user, support] = await Promise.all([
      loadJobs(me.companyIds),
      ctx.db.project.count({ where: { companyId: { in: me.companyIds }, status: 'ACTIVE' } }),
      ctx.db.user.findUniqueOrThrow({ where: { id: me.userId }, select: { emailVerifiedAt: true } }),
      waitingOnCustomer(ctx, me.companyIds),
    ]);
    const of = (view: JobView) => jobs.filter((j) => inView(j.track, j.status, view));
    const drafts = of('draft');
    const yours = of('you');
    const ours = of('cadlete');
    res.json({
      confirmEmail: !user.emailVerifiedAt,
      yourMove: yours.slice(0, 12),
      withCadlete: ours.slice(0, 12),
      drafts: { count: drafts.length, latest: drafts[0] ?? null },
      /** Support conversations where CADLETE replied and waits for the customer. */
      support,
      counts: { yourMove: yours.length, withCadlete: ours.length, finished: of('finished').length, projects },
    });
  });

  /**
   * The Jobs list. The view ("your move", "with CADLETE" ...) is decided by the
   * same track rule the screens use, so a tab and its rows can never disagree.
   */
  r.get('/jobs', async (req, res) => {
    const me = requireUser(req);
    const q = z
      .object({
        view: z.enum(JOB_VIEWS).default('all'),
        projectId: z.string().uuid().optional(),
        search: z.string().trim().max(120).optional(),
        page: z.coerce.number().int().min(1).default(1),
      })
      .parse(req.query);
    const jobs = await loadJobs(me.companyIds, {
      ...(q.projectId ? { projectId: q.projectId } : {}),
      ...(q.search
        ? {
            OR: [
              { reference: { contains: q.search, mode: 'insensitive' } },
              { project: { name: { contains: q.search, mode: 'insensitive' } } },
              { items: { some: { name: { contains: q.search, mode: 'insensitive' } } } },
              { orders: { some: { reference: { contains: q.search, mode: 'insensitive' } } } },
              { orders: { some: { poNumber: { contains: q.search, mode: 'insensitive' } } } },
            ],
          }
        : {}),
    });
    const counts = Object.fromEntries(JOB_VIEWS.map((v) => [v, jobs.filter((j) => inView(j.track, j.status, v)).length]));
    const shown = jobs.filter((j) => inView(j.track, j.status, q.view));
    res.json({
      total: shown.length,
      page: q.page,
      pageSize: JOB_PAGE,
      counts,
      jobs: shown.slice((q.page - 1) * JOB_PAGE, q.page * JOB_PAGE),
    });
  });

  /**
   * Parts library: every part the company has sent for a quote, newest first.
   * A part is one line of a submitted request; drafts are not listed.
   */
  r.get('/parts', async (req, res) => {
    const me = requireUser(req);
    const q = z.object({ search: z.string().trim().max(120).optional(), page: z.coerce.number().int().min(1).default(1) }).parse(req.query);
    const where: Prisma.QuoteRequestItemWhereInput = {
      quoteRequest: { companyId: { in: me.companyIds }, status: { notIn: ['DRAFT', 'CANCELLED'] } },
      ...(q.search ? { name: { contains: q.search, mode: 'insensitive' } } : {}),
    };
    const PAGE = 24;
    const [total, items] = await Promise.all([
      ctx.db.quoteRequestItem.count({ where }),
      ctx.db.quoteRequestItem.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: PAGE,
        skip: (q.page - 1) * PAGE,
        include: {
          quoteRequest: {
            select: {
              id: true,
              reference: true,
              status: true,
              submittedAt: true,
              service: { select: { slug: true, name: true } },
              project: { select: { id: true, name: true } },
            },
          },
        },
      }),
    ]);

    const fileIds = [...new Set(items.map((i) => i.fileId).filter((x): x is string => !!x))];
    const [files, lines] = await Promise.all([
      fileIds.length
        ? ctx.db.fileAsset.findMany({
            where: { id: { in: fileIds }, deletedAt: null, companyId: { in: me.companyIds } },
            include: { analysis: { select: { metrics: true } }, artifacts: { select: { kind: true } } },
          })
        : [],
      // The latest issued price for each part, if it has one.
      items.length
        ? ctx.db.quoteLineItem.findMany({
            where: { requestItemId: { in: items.map((i) => i.id) }, quoteVersion: { issuedAt: { not: null } } },
            orderBy: { quoteVersion: { issuedAt: 'desc' } },
            select: { requestItemId: true, unitPrice: true, quantity: true, quoteVersion: { select: { currency: true, kind: true } } },
          })
        : [],
    ]);
    const fileById = new Map(files.map((f) => [f.id, f]));

    res.json({
      total,
      page: q.page,
      pageSize: PAGE,
      parts: items.map((i) => {
        const f = i.fileId ? fileById.get(i.fileId) : undefined;
        const metrics = (f?.analysis?.metrics ?? {}) as { bboxMm?: { size?: number[] }; boardWidthMm?: number; boardHeightMm?: number };
        const price = lines.find((l) => l.requestItemId === i.id);
        return {
          id: i.id,
          name: i.name,
          quantity: i.quantity,
          service: i.quoteRequest.service,
          project: i.quoteRequest.project,
          request: { id: i.quoteRequest.id, reference: i.quoteRequest.reference, status: i.quoteRequest.status },
          quotedAt: i.quoteRequest.submittedAt,
          file: f
            ? {
                id: f.id,
                name: f.originalName,
                sizeBytes: f.sizeBytes,
                sizeMm:
                  metrics.bboxMm?.size ??
                  (metrics.boardWidthMm && metrics.boardHeightMm ? [metrics.boardWidthMm, metrics.boardHeightMm] : null),
                previews: f.artifacts.map((a) => a.kind),
              }
            : null,
          lastPrice:
            price && price.quoteVersion.kind !== 'PRELIMINARY_ESTIMATE'
              ? { unitPrice: price.unitPrice.toFixed(2), quantity: price.quantity.toFixed(0), currency: price.quoteVersion.currency }
              : null,
        };
      }),
    });
  });

  return r;
}
