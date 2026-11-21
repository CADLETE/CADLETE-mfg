import { Router, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import type { AppContext } from '../context';
import { assertMayCreate, ownerScope } from '../auth/actor';
import { notFound } from '../http/errors';
import { audit } from '../audit';
import { receiveSingleFile } from './upload';
import { fileDto, fileInclude, ingestUpload } from './service';
import { publicFormatList } from './registry';

export const uuid = z.string().uuid();

/** Streams a stored object with headers that stop browsers from rendering or
 * caching confidential files. */
export function sendPrivateObject(
  ctx: AppContext,
  res: Response,
  key: string,
  opts: { contentType: string; downloadName?: string; size?: number },
) {
  res.set({
    'Content-Type': opts.contentType,
    'Cache-Control': 'private, no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    'Cross-Origin-Resource-Policy': 'same-site',
  });
  if (opts.size !== undefined) res.set('Content-Length', String(opts.size));
  if (opts.downloadName) {
    const ascii = opts.downloadName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '');
    res.set('Content-Disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(opts.downloadName)}`);
  }
  const stream = ctx.storage.stream(key);
  stream.on('error', () => res.destroy());
  stream.pipe(res);
}

const IMAGE_MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };

/** Sends an uploaded photo (PNG, JPEG or WebP only) for display, not download. */
export function sendPhoto(
  ctx: AppContext,
  res: Response,
  f: { storageKey: string; extension: string; formatKey: string; sizeBytes: number },
) {
  const mime = f.formatKey === 'image' ? IMAGE_MIME[f.extension.toLowerCase()] : undefined;
  if (!mime) throw notFound('Photo');
  sendPrivateObject(ctx, res, f.storageKey, { contentType: mime, size: f.sizeBytes });
}

export function fileRoutes(ctx: AppContext, uploadLimiter: RequestHandler) {
  const r = Router();

  r.get('/formats', (_req, res) => {
    res.set('Cache-Control', 'public, max-age=3600');
    res.json({ formats: publicFormatList() });
  });

  r.post('/', uploadLimiter, async (req, res) => {
    // Checked before a single byte of the body is stored.
    assertMayCreate(ctx.config, req);
    const upload = await receiveSingleFile(req, ctx.storage, ctx.config.MAX_UPLOAD_MB * 1024 * 1024);
    const file = await ingestUpload(ctx, req, res, upload);
    const full = await ctx.db.fileAsset.findUniqueOrThrow({ where: { id: file.id }, include: fileInclude });
    res.status(201).json({ file: fileDto(full) });
  });

  async function ownedFile(req: import('express').Request, id: string) {
    const scope = ownerScope(req);
    if (!scope || !uuid.safeParse(id).success) throw notFound('File');
    const f = await ctx.db.fileAsset.findFirst({ where: { id, deletedAt: null, ...scope }, include: fileInclude });
    if (!f) throw notFound('File');
    return f;
  }

  r.get('/:id', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ file: fileDto(await ownedFile(req, req.params.id!)) });
  });

  r.get('/:id/content', async (req, res) => {
    const f = await ownedFile(req, req.params.id!);
    await audit(ctx.db, req, 'file.downloaded', 'FileAsset', f.id);
    sendPrivateObject(ctx, res, f.storageKey, { contentType: 'application/octet-stream', downloadName: f.originalName, size: f.sizeBytes });
  });

  r.get('/:id/photo', async (req, res) => {
    sendPhoto(ctx, res, await ownedFile(req, req.params.id!));
  });

  r.get('/:id/preview/:kind', async (req, res) => {
    const f = await ownedFile(req, req.params.id!);
    const art = await ctx.db.processingArtifact.findUnique({ where: { fileId_kind: { fileId: f.id, kind: String(req.params.kind) } } });
    if (!art) throw notFound('Preview');
    sendPrivateObject(ctx, res, art.storageKey, { contentType: art.contentType, size: art.sizeBytes });
  });

  r.delete('/:id', async (req, res) => {
    const f = await ownedFile(req, req.params.id!);
    // Files already attached to a submitted request are part of a business record and stay.
    const [parts, supporting, documents] = await Promise.all([
      ctx.db.quoteRequestItem.count({ where: { fileId: f.id, quoteRequest: { status: { not: 'DRAFT' } } } }),
      ctx.db.quoteRequestFile.count({ where: { fileId: f.id, quoteRequest: { status: { not: 'DRAFT' } } } }),
      ctx.db.orderDocument.count({ where: { fileId: f.id } }),
    ]);
    if (parts + supporting + documents > 0) {
      res.status(409).json({
        error: { code: 'file_in_use', message: 'This file is part of a submitted request or an order and cannot be deleted here.' },
      });
      return;
    }
    await ctx.db.fileAsset.update({ where: { id: f.id }, data: { deletedAt: new Date() } });
    await ctx.storage.delete(f.storageKey);
    await audit(ctx.db, req, 'file.deleted', 'FileAsset', f.id);
    res.json({ ok: true });
  });

  return r;
}
