import { Router, type RequestHandler } from 'express';
import { rm } from 'node:fs/promises';
import { z } from 'zod';
import type { AppContext } from '../context';
import { requireStaff } from '../auth/actor';
import { badRequest, notFound } from '../http/errors';
import { receiveSingleFile } from '../files/upload';
import { fileDto, fileInclude, ingestUpload } from '../files/service';
import {
  addShipment,
  addStaffDocument,
  markShipmentDelivered,
  postSample,
  postStageUpdate,
  stageUpdateBody,
  removeStaffDocument,
  sampleBody,
  setOrderTerms,
  shipmentBody,
  staffDocumentBody,
  termsBody,
} from './fulfilment';

const uuid = z.string().uuid();

/** /api/v1/staff: order documents, first-sample sign-off, shipments and payment terms. */
export function staffFulfilmentRoutes(ctx: AppContext, uploadLimiter: RequestHandler) {
  const r = Router();
  r.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  /**
   * Staff upload a file for one order (an invoice, a report, a sample video).
   * The file is stored under the customer's company, so the customer can open
   * it from their own account and nobody else can.
   */
  r.post('/files', uploadLimiter, async (req, res) => {
    const me = requireStaff(req, 'orders:manage');
    const upload = await receiveSingleFile(req, ctx.storage, ctx.config.MAX_UPLOAD_MB * 1024 * 1024);
    const { orderId, toolId } = upload.fields;
    const order = orderId && uuid.safeParse(orderId).success ? await ctx.db.order.findUnique({ where: { id: orderId } }) : null;
    const tool = !order && toolId && uuid.safeParse(toolId).success ? await ctx.db.tool.findUnique({ where: { id: toolId } }) : null;
    const companyId = order?.companyId ?? tool?.companyId;
    if (!companyId) {
      // ingestUpload removes the temp file; nothing was ingested here, so remove it now.
      await rm(upload.tempPath, { force: true });
      throw badRequest('Say which order or tool the file belongs to.');
    }
    const file = await ingestUpload(ctx, req, res, upload, { companyId, guestId: null, userId: me.userId });
    const full = await ctx.db.fileAsset.findUniqueOrThrow({ where: { id: file.id }, include: fileInclude });
    res.status(201).json({ file: fileDto(full) });
  });

  r.post('/orders/:id/documents', async (req, res) => {
    const me = requireStaff(req, 'orders:manage');
    const id = await addStaffDocument(ctx, req, me, String(req.params.id), staffDocumentBody.parse(req.body));
    res.status(201).json({ id });
  });

  r.delete('/documents/:id', async (req, res) => {
    requireStaff(req, 'orders:manage');
    await removeStaffDocument(ctx, req, String(req.params.id));
    res.json({ ok: true });
  });

  r.post('/orders/:id/updates', async (req, res) => {
    const me = requireStaff(req, 'orders:manage');
    res.status(201).json(await postStageUpdate(ctx, req, me, String(req.params.id), stageUpdateBody.parse(req.body)));
  });

  r.post('/orders/:id/samples', async (req, res) => {
    const me = requireStaff(req, 'orders:manage');
    res.status(201).json(await postSample(ctx, req, me, String(req.params.id), sampleBody.parse(req.body)));
  });

  r.post('/orders/:id/shipments', async (req, res) => {
    const me = requireStaff(req, 'orders:manage');
    const id = await addShipment(ctx, req, me, String(req.params.id), shipmentBody.parse(req.body));
    res.status(201).json({ id });
  });

  r.patch('/shipments/:id', async (req, res) => {
    const me = requireStaff(req, 'orders:manage');
    const { deliveredAt } = z.object({ deliveredAt: z.coerce.date().nullable() }).parse(req.body);
    if (!uuid.safeParse(req.params.id).success) throw notFound('Shipment');
    await markShipmentDelivered(ctx, req, me, String(req.params.id), deliveredAt);
    res.json({ ok: true });
  });

  /** Finance only: what must be paid before production starts on this order. */
  r.patch('/orders/:id/terms', async (req, res) => {
    const me = requireStaff(req, 'payments:record');
    await setOrderTerms(ctx, req, me, String(req.params.id), termsBody.parse(req.body));
    res.json({ ok: true });
  });

  return r;
}
