import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context';
import { requireStaff } from '../auth/actor';
import { notFound } from '../http/errors';
import { costingProcesses, deleteEstimate, estimateBody, listEstimates, saveEstimate, workEstimate } from './service';

const uuid = z.string().uuid();

/** /api/v1/staff: engineers' cost estimates from the published rate card. Costs are only shown to roles that may see them. */
export function staffCostingRoutes(ctx: AppContext) {
  const r = Router();

  const requestId = (id: unknown) => {
    if (!uuid.safeParse(id).success) throw notFound('Quote request');
    return String(id);
  };

  r.get('/costing/processes', async (req, res) => {
    requireStaff(req, 'pricing:view_costs');
    res.set('Cache-Control', 'no-store');
    res.json(await costingProcesses(ctx.db));
  });

  r.get('/quote-requests/:id/estimates', async (req, res) => {
    requireStaff(req, 'pricing:view_costs');
    res.set('Cache-Control', 'no-store');
    res.json(await listEstimates(ctx.db, requestId(req.params.id)));
  });

  /** Works an estimate out without saving it. */
  r.post('/quote-requests/:id/estimates/preview', async (req, res) => {
    requireStaff(req, 'quotes:build');
    requireStaff(req, 'pricing:view_costs');
    res.json({ estimate: await workEstimate(ctx.db, requestId(req.params.id), estimateBody.parse(req.body ?? {})) });
  });

  r.post('/quote-requests/:id/estimates', async (req, res) => {
    requireStaff(req, 'quotes:build');
    const me = requireStaff(req, 'pricing:view_costs');
    const body = estimateBody.extend({ label: z.string().trim().max(200).optional() }).parse(req.body ?? {});
    const row = await saveEstimate(ctx, req, me, requestId(req.params.id), body, body.label);
    res.status(201).json({ id: row.id });
  });

  r.delete('/quote-requests/:id/estimates/:estimateId', async (req, res) => {
    requireStaff(req, 'quotes:build');
    requireStaff(req, 'pricing:view_costs');
    if (!uuid.safeParse(req.params.estimateId).success) throw notFound('Estimate');
    await deleteEstimate(ctx, req, requestId(req.params.id), String(req.params.estimateId));
    res.status(204).end();
  });

  return r;
}
