import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context';
import { requireStaff } from '../auth/actor';
import {
  closeBody,
  closeFinding,
  createFinding,
  deleteFinding,
  findingBody,
  findingPatch,
  listFindings,
  replyBody,
  replyToFinding,
  revisePart,
  shareFindings,
  updateFinding,
} from './service';

const noStore = (r: Router) =>
  r.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

/** /api/v1/staff: engineers write, share and close review findings. */
export function staffReviewRoutes(ctx: AppContext) {
  const r = noStore(Router());

  r.get('/quote-requests/:id/findings', async (req, res) => {
    requireStaff(req, 'requests:read');
    res.json({ findings: await listFindings(ctx, String(req.params.id)) });
  });

  r.post('/quote-requests/:id/findings', async (req, res) => {
    const me = requireStaff(req, 'requests:manage');
    const id = await createFinding(ctx, req, me, String(req.params.id), findingBody.parse(req.body));
    res.status(201).json({ id });
  });

  r.post('/quote-requests/:id/findings/share', async (req, res) => {
    const me = requireStaff(req, 'requests:manage');
    res.json(await shareFindings(ctx, req, me, String(req.params.id)));
  });

  r.patch('/findings/:id', async (req, res) => {
    requireStaff(req, 'requests:manage');
    await updateFinding(ctx, req, String(req.params.id), findingPatch.parse(req.body));
    res.json({ ok: true });
  });

  r.delete('/findings/:id', async (req, res) => {
    requireStaff(req, 'requests:manage');
    await deleteFinding(ctx, req, String(req.params.id));
    res.json({ ok: true });
  });

  r.post('/findings/:id/close', async (req, res) => {
    const me = requireStaff(req, 'requests:manage');
    await closeFinding(ctx, req, me, String(req.params.id), closeBody.parse(req.body));
    res.json({ ok: true });
  });

  return r;
}

/** /api/v1/quote-requests: the customer answers findings and sends revised files. */
export function clientReviewRoutes(ctx: AppContext) {
  const r = noStore(Router());

  r.post('/:id/findings/:findingId/reply', async (req, res) => {
    await replyToFinding(ctx, req, String(req.params.id), String(req.params.findingId), replyBody.parse(req.body));
    res.json({ ok: true });
  });

  r.post('/:id/items/:itemId/revision', async (req, res) => {
    const { fileId } = z.object({ fileId: z.string().uuid() }).parse(req.body);
    const revision = await revisePart(ctx, req, String(req.params.id), String(req.params.itemId), fileId);
    res.status(201).json({ revision });
  });

  return r;
}
