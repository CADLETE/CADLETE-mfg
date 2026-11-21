import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context';
import type { Prisma } from '../generated/prisma/client';
import { requireStaff } from '../auth/actor';
import { badRequest, conflict, notFound } from '../http/errors';
import { audit } from '../audit';
import { createFinding } from '../review/service';
import { AiUnavailableError, dfmInputFor, type DfmOutput } from './dfm';

const uuid = z.string().uuid();
/** Drafts per job per day, so a stuck button cannot run up the bill. */
const DAILY_LIMIT = 5;

/**
 * /api/v1/staff: AI-drafted DFM reviews. Engineers ask for a draft, read it,
 * and add the findings they agree with as private draft findings, which they
 * then edit and share through the normal engineer review.
 */
export function staffAiRoutes(ctx: AppContext) {
  const r = Router();
  r.use('/quote-requests/:id/ai-reviews', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  async function submitted(id: unknown) {
    if (!uuid.safeParse(id).success) throw notFound('Quote request');
    const q = await ctx.db.quoteRequest.findUnique({ where: { id: String(id) }, select: { id: true, status: true } });
    if (!q || q.status === 'DRAFT') throw notFound('Quote request');
    return q;
  }

  r.get('/quote-requests/:id/ai-reviews', async (req, res) => {
    requireStaff(req, 'requests:read');
    const q = await submitted(req.params.id);
    const rows = await ctx.db.aiReview.findMany({ where: { quoteRequestId: q.id }, orderBy: { createdAt: 'desc' }, take: 5 });
    const people = await ctx.db.user.findMany({
      where: { id: { in: [...new Set(rows.map((x) => x.createdById))] } },
      select: { id: true, name: true },
    });
    const names = new Map(people.map((p) => [p.id, p.name]));
    res.json({
      enabled: !!ctx.ai,
      reviews: rows.map((x) => ({
        id: x.id,
        model: x.model,
        createdAt: x.createdAt,
        createdBy: names.get(x.createdById) ?? null,
        output: x.output as unknown as DfmOutput,
        applied: x.applied as number[],
      })),
    });
  });

  r.post('/quote-requests/:id/ai-reviews', async (req, res) => {
    const me = requireStaff(req, 'requests:manage');
    const q = await submitted(req.params.id);
    if (!ctx.ai) throw conflict('AI review is not set up. Add ANTHROPIC_API_KEY to the API settings to turn it on.');
    const today = await ctx.db.aiReview.count({ where: { quoteRequestId: q.id, createdAt: { gt: new Date(Date.now() - 86_400_000) } } });
    if (today >= DAILY_LIMIT) throw conflict(`This job already has ${DAILY_LIMIT} AI drafts today. Work from the latest one.`);
    const input = await dfmInputFor(ctx.db, q.id);
    if (!input.parts.length && !input.brief) throw badRequest('This job has no parts or brief to review yet.');
    let result;
    try {
      result = await ctx.ai.draft(input);
    } catch (e) {
      if (e instanceof AiUnavailableError) throw conflict(`${e.message} Try again in a minute, or review by hand.`);
      throw e;
    }
    const row = await ctx.db.$transaction(async (tx) => {
      const created = await tx.aiReview.create({
        data: {
          quoteRequestId: q.id,
          model: result.model,
          input: input as unknown as Prisma.InputJsonValue,
          output: result.output as unknown as Prisma.InputJsonValue,
          usage: result.usage as unknown as Prisma.InputJsonValue,
          createdById: me.userId,
        },
      });
      await audit(tx, req, 'review.ai_drafted', 'AiReview', created.id, {
        requestId: q.id,
        model: result.model,
        findings: result.output.findings.length,
        ...result.usage,
      });
      return created;
    });
    res.status(201).json({ id: row.id, output: result.output });
  });

  /** Adds the chosen draft findings to the engineer review, as private drafts. */
  r.post('/quote-requests/:id/ai-reviews/:reviewId/apply', async (req, res) => {
    const me = requireStaff(req, 'requests:manage');
    const q = await submitted(req.params.id);
    if (!uuid.safeParse(req.params.reviewId).success) throw notFound('AI review');
    const { indexes } = z.object({ indexes: z.array(z.number().int().min(0).max(11)).min(1).max(12) }).parse(req.body ?? {});
    const review = await ctx.db.aiReview.findFirst({ where: { id: req.params.reviewId, quoteRequestId: q.id } });
    if (!review) throw notFound('AI review');
    const output = review.output as unknown as DfmOutput;
    const applied = new Set(review.applied as number[]);
    const items = await ctx.db.quoteRequestItem.findMany({ where: { quoteRequestId: q.id }, select: { id: true, name: true } });
    const created: string[] = [];
    for (const i of [...new Set(indexes)]) {
      const f = output.findings[i];
      if (!f || applied.has(i)) continue;
      const item = f.part ? items.find((x) => x.name === f.part) : undefined;
      created.push(
        await createFinding(ctx, req, me, q.id, {
          itemId: item?.id ?? null,
          severity: f.severity,
          title: f.title.slice(0, 160),
          detail: f.detail,
        }),
      );
      applied.add(i);
    }
    await ctx.db.aiReview.update({ where: { id: review.id }, data: { applied: [...applied].sort((a, b) => a - b) } });
    res.status(201).json({ created });
  });

  return r;
}
