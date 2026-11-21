import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context';
import { requireStaff } from '../auth/actor';
import {
  createBody,
  createRepeatPart,
  listRepeatParts,
  listRepeatPartsForStaff,
  orderBody,
  orderRepeatPart,
  updateBody,
  updateRepeatPart,
} from './service';

const noStore = (r: Router) =>
  r.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

/** /api/v1/repeat-parts: a customer's parts with an agreed repeat price. */
export function clientRepeatRoutes(ctx: AppContext) {
  const r = noStore(Router());

  r.get('/', async (req, res) => {
    res.json({ parts: await listRepeatParts(ctx, req) });
  });

  r.post('/:id/order', async (req, res) => {
    res.status(201).json(await orderRepeatPart(ctx, req, String(req.params.id), orderBody.parse(req.body)));
  });

  return r;
}

/** /api/v1/staff/repeat-parts: reading needs request access; setting a price needs the right to approve quotations. */
export function staffRepeatRoutes(ctx: AppContext) {
  const r = noStore(Router());

  r.get('/repeat-parts', async (req, res) => {
    requireStaff(req, 'requests:read');
    const q = z.object({ companyId: z.string().uuid().optional(), search: z.string().trim().max(120).optional() }).parse(req.query);
    res.json({ parts: await listRepeatPartsForStaff(ctx, q) });
  });

  r.post('/repeat-parts', async (req, res) => {
    const me = requireStaff(req, 'quotes:approve');
    const id = await createRepeatPart(ctx, req, me, createBody.parse(req.body));
    res.status(201).json({ id });
  });

  r.patch('/repeat-parts/:id', async (req, res) => {
    const me = requireStaff(req, 'quotes:approve');
    await updateRepeatPart(ctx, req, me, String(req.params.id), updateBody.parse(req.body));
    res.json({ ok: true });
  });

  return r;
}
