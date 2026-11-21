import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context';
import { requireStaff, requireUser } from '../auth/actor';
import { renderPassportPdf } from './pdf';
import {
  addToolEvent,
  addToolPhoto,
  createTool,
  createToolBody,
  customerToolDto,
  listCustomerTools,
  listStaffTools,
  removeToolPhoto,
  requestTransfer,
  staffToolDto,
  toolEventBody,
  toolPhotoBody,
  transferRequestBody,
  updateTool,
  updateToolBody,
} from './service';

const noStore = (_req: unknown, res: { set: (k: string, v: string) => void }, next: () => void) => {
  res.set('Cache-Control', 'no-store');
  next();
};

function sendPdf(res: import('express').Response, reference: string, pdf: Buffer) {
  res
    .set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${reference}-mold-passport.pdf"`,
      'Cache-Control': 'private, no-store',
    })
    .send(pdf);
}

/** /api/v1/tools: the customer's molds and dies (their mold passports). */
export function clientToolRoutes(ctx: AppContext) {
  const r = Router();
  r.use(noStore);

  r.get('/', async (req, res) => {
    const me = requireUser(req);
    res.json({ tools: await listCustomerTools(ctx, me) });
  });

  r.get('/:id', async (req, res) => {
    const me = requireUser(req);
    res.json({ tool: await customerToolDto(ctx, me, String(req.params.id)) });
  });

  r.get('/:id/passport.pdf', async (req, res) => {
    const me = requireUser(req);
    const t = await customerToolDto(ctx, me, String(req.params.id));
    sendPdf(res, t.reference, await renderPassportPdf(t));
  });

  r.post('/:id/transfer-request', async (req, res) => {
    const me = requireUser(req);
    await requestTransfer(ctx, req, me, String(req.params.id), transferRequestBody.parse(req.body));
    res.json({ ok: true });
  });

  return r;
}

/** /api/v1/staff/tools: keep every customer's mold passport up to date. */
export function staffToolRoutes(ctx: AppContext) {
  const r = Router();
  r.use(noStore);

  r.get('/tools', async (req, res) => {
    requireStaff(req, 'orders:read');
    const q = z
      .object({
        companyId: z.string().uuid().optional(),
        orderId: z.string().uuid().optional(),
        search: z.string().trim().max(120).optional(),
      })
      .parse(req.query);
    res.json({ tools: await listStaffTools(ctx, q) });
  });

  r.get('/tools/:id', async (req, res) => {
    requireStaff(req, 'orders:read');
    res.json({ tool: await staffToolDto(ctx, String(req.params.id)) });
  });

  r.get('/tools/:id/passport.pdf', async (req, res) => {
    requireStaff(req, 'orders:read');
    const t = await staffToolDto(ctx, String(req.params.id));
    sendPdf(res, t.reference, await renderPassportPdf(t));
  });

  r.post('/tools', async (req, res) => {
    const me = requireStaff(req, 'orders:manage');
    res.status(201).json({ id: await createTool(ctx, req, me, createToolBody.parse(req.body)) });
  });

  r.patch('/tools/:id', async (req, res) => {
    const me = requireStaff(req, 'orders:manage');
    await updateTool(ctx, req, me, String(req.params.id), updateToolBody.parse(req.body));
    res.json({ ok: true });
  });

  r.post('/tools/:id/events', async (req, res) => {
    const me = requireStaff(req, 'orders:manage');
    await addToolEvent(ctx, req, me, String(req.params.id), toolEventBody.parse(req.body));
    res.status(201).json({ ok: true });
  });

  r.post('/tools/:id/photos', async (req, res) => {
    requireStaff(req, 'orders:manage');
    await addToolPhoto(ctx, req, String(req.params.id), toolPhotoBody.parse(req.body));
    res.status(201).json({ ok: true });
  });

  r.delete('/tools/:id/photos/:fileId', async (req, res) => {
    requireStaff(req, 'orders:manage');
    await removeToolPhoto(ctx, req, String(req.params.id), String(req.params.fileId));
    res.json({ ok: true });
  });

  return r;
}
