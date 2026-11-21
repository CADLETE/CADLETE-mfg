import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context';
import { requireStaff } from '../auth/actor';
import {
  createThread,
  customerClose,
  customerReply,
  getThread,
  listThreads,
  replyBody,
  staffDetail,
  staffList,
  staffPatchBody,
  staffReply,
  staffReplyBody,
  staffUpdate,
  threadBody,
} from './service';

const noStore = (r: Router) =>
  r.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

/** /api/v1/support: the customer's support conversations. */
export function clientSupportRoutes(ctx: AppContext) {
  const r = noStore(Router());

  r.get('/threads', async (req, res) => {
    const { status } = z.object({ status: z.enum(['open', 'closed', 'all']).default('all') }).parse(req.query);
    res.json({ threads: await listThreads(ctx, req, status) });
  });

  r.post('/threads', async (req, res) => {
    res.status(201).json({ id: await createThread(ctx, req, threadBody.parse(req.body)) });
  });

  r.get('/threads/:id', async (req, res) => {
    res.json({ thread: await getThread(ctx, req, String(req.params.id)) });
  });

  r.post('/threads/:id/messages', async (req, res) => {
    await customerReply(ctx, req, String(req.params.id), replyBody.parse(req.body));
    res.status(201).json({ ok: true });
  });

  r.post('/threads/:id/close', async (req, res) => {
    await customerClose(ctx, req, String(req.params.id));
    res.json({ ok: true });
  });

  return r;
}

/** /api/v1/staff/support: the support inbox. */
export function staffSupportRoutes(ctx: AppContext) {
  const r = noStore(Router());

  r.get('/support', async (req, res) => {
    const me = requireStaff(req, 'requests:read');
    const q = z
      .object({
        status: z.enum(['active', 'OPEN', 'WAITING_CUSTOMER', 'CLOSED']).optional(),
        assigned: z.enum(['me', 'unassigned']).optional(),
        search: z.string().trim().max(120).optional(),
      })
      .parse(req.query);
    res.json(await staffList(ctx, me, q));
  });

  r.get('/support/:id', async (req, res) => {
    requireStaff(req, 'requests:read');
    res.json({ thread: await staffDetail(ctx, String(req.params.id)) });
  });

  r.post('/support/:id/messages', async (req, res) => {
    const me = requireStaff(req, 'requests:manage');
    await staffReply(ctx, req, me, String(req.params.id), staffReplyBody.parse(req.body));
    res.status(201).json({ ok: true });
  });

  r.patch('/support/:id', async (req, res) => {
    requireStaff(req, 'requests:manage');
    await staffUpdate(ctx, req, String(req.params.id), staffPatchBody.parse(req.body));
    res.json({ ok: true });
  });

  return r;
}
