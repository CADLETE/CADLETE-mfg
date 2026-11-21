import { Router, type RequestHandler } from 'express';
import { readFile, rm } from 'node:fs/promises';
import { z } from 'zod';
import type { AppContext } from '../context';
import { requireStaff } from '../auth/actor';
import { badRequest, notFound } from '../http/errors';
import { receiveSingleFile } from '../files/upload';
import { importRateCard, publishRateCard, rateCardDetail } from './service';
import { generateRules } from './rules';

const uuid = z.string().uuid();

/** /api/v1/admin/rates: CADLETE's rate card (import, check, publish) and the instant-quote rules made from it. */
export function rateRoutes(ctx: AppContext, uploadLimiter: RequestHandler) {
  const r = Router();
  r.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  r.get('/rates', async (req, res) => {
    requireStaff(req, 'pricing:read');
    const cards = await ctx.db.rateCard.findMany({
      orderBy: { version: 'desc' },
      select: { id: true, version: true, status: true, sourceName: true, publishedAt: true, createdAt: true },
      take: 50,
    });
    res.json({ cards });
  });

  r.get('/rates/:id', async (req, res) => {
    requireStaff(req, 'pricing:read');
    if (!uuid.safeParse(req.params.id).success) throw notFound('Rate card');
    res.json({ card: await rateCardDetail(ctx, String(req.params.id)) });
  });

  /** Upload a filled rate sheet (.xlsx, at most 2 MB). It becomes a draft card. */
  r.post('/rates/import', uploadLimiter, async (req, res) => {
    const me = requireStaff(req, 'pricing:manage');
    const upload = await receiveSingleFile(req, ctx.storage, 2 * 1024 * 1024);
    try {
      if (!/\.xlsx$/i.test(upload.originalName)) throw badRequest('Upload the rate sheet as an .xlsx file.');
      const buf = await readFile(upload.tempPath);
      const card = await importRateCard(ctx, req, me, buf, upload.originalName);
      res.status(201).json({ id: card.id, version: card.version });
    } finally {
      await rm(upload.tempPath, { force: true });
    }
  });

  r.post('/rates/:id/publish', async (req, res) => {
    const me = requireStaff(req, 'pricing:manage');
    if (!uuid.safeParse(req.params.id).success) throw notFound('Rate card');
    const { confirmRealRates } = z.object({ confirmRealRates: z.boolean().default(false) }).parse(req.body ?? {});
    const card = await publishRateCard(ctx, req, me, String(req.params.id), confirmRealRates);
    res.json({ id: card.id, version: card.version, status: card.status });
  });

  /** Draft instant-quote rules (3D printing, laser cutting, PCB fabrication) from the published card. */
  r.post('/rates/generate-rules', async (req, res) => {
    const me = requireStaff(req, 'pricing:manage');
    res.status(201).json(await generateRules(ctx, req, me));
  });

  return r;
}
