import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { Request, Response } from 'express';
import type { AppContext } from '../context';
import type { FileAsset, FileAnalysis, ProcessingArtifact, Prisma } from '../generated/prisma/client';
import { AppError } from '../http/errors';
import { resolveOwner, type Owner } from '../auth/actor';
import { audit } from '../audit';
import { enqueue } from '../jobs/queue';
import { extensionOf, formatByKey, formatsForExtension, safeDisplayName, FORMATS, type FileFormat } from './registry';
import { newObjectKey } from './storage';
import type { ReceivedUpload } from './upload';
import { listZipFile, ZipLimitError } from './zip';
import { runAnalysisInChild } from './run-analysis';

const require = createRequire(import.meta.url);
const whatsThatGerber = require('whats-that-gerber') as (names: string[]) => Record<string, { type: string | null }>;

async function classifyZip(tempPath: string): Promise<'gerber-zip' | 'archive'> {
  const entries = await listZipFile(tempPath);
  const names = entries.filter((e) => !e.isDirectory && !/(^|\/)(__MACOSX|\.)/.test(e.name)).map((e) => e.name.split('/').pop()!);
  const ids = whatsThatGerber(names);
  const types = Object.values(ids)
    .map((i) => i.type)
    .filter(Boolean);
  return types.includes('copper') && types.length >= 2 ? 'gerber-zip' : 'archive';
}

const unsupported = (ext: string) =>
  new AppError(
    415,
    'unsupported_format',
    ext
      ? `.${ext} files are not accepted. Accepted: ${[...new Set(FORMATS.flatMap((f) => f.extensions))].map((e) => `.${e}`).join(', ')}.`
      : 'The file has no extension, so we cannot tell what it is.',
  );

/** Validates and stores an upload. Nothing reaches permanent storage until the
 * extension, content signature and size limit all agree. */
export async function ingestUpload(
  ctx: AppContext,
  req: Request,
  res: Response,
  up: ReceivedUpload,
  /** Staff uploading on a customer's behalf name the owner; customers never do. */
  ownerOverride?: Owner,
) {
  const cleanup = () => rm(up.tempPath, { force: true });
  try {
    const name = safeDisplayName(up.originalName);
    const ext = extensionOf(name);
    const candidates = formatsForExtension(ext);
    if (!ext || candidates.length === 0) throw unsupported(ext);
    if (up.size === 0) throw new AppError(422, 'empty_file', 'The file is empty.');

    let format: FileFormat;
    if (ext === 'zip') {
      try {
        format = formatByKey(await classifyZip(up.tempPath))!;
      } catch (err) {
        if (err instanceof ZipLimitError) throw new AppError(422, 'unsafe_archive', err.message);
        throw new AppError(422, 'invalid_archive', 'The ZIP file is damaged or could not be opened.');
      }
    } else {
      format = candidates[0]!;
    }
    if (!format.sniff(up.head, up.size)) {
      throw new AppError(
        415,
        'content_mismatch',
        `This file does not look like a valid ${format.label} (.${ext}). It may be damaged or renamed.`,
      );
    }
    if (up.size > format.maxMb * 1024 * 1024) {
      throw new AppError(413, 'file_too_large', `${format.label} files must be under ${format.maxMb} MB.`);
    }

    const owner = ownerOverride ?? (await resolveOwner(ctx.db, ctx.config, req, res));
    const storageKey = newObjectKey('objects');
    await ctx.storage.putFile(up.tempPath, storageKey);

    const file = await ctx.db.$transaction(async (tx) => {
      const f = await tx.fileAsset.create({
        data: {
          originalName: name,
          extension: ext,
          formatKey: format.key,
          mimeType: format.mimeType,
          sizeBytes: up.size,
          sha256: up.sha256,
          storageKey,
          status: format.analyzer ? 'QUEUED' : 'STORED',
          statusMessage: format.analyzer ? null : format.note,
          companyId: owner.companyId,
          guestId: owner.guestId,
          uploadedById: owner.userId,
        },
      });
      if (format.analyzer) await enqueue(tx, 'file.analyze', { fileId: f.id }, { dedupeKey: `analyze:${f.id}`, maxAttempts: 2 });
      await audit(tx, req, 'file.uploaded', 'FileAsset', f.id, { format: format.key, size: up.size, sha256: up.sha256 });
      return f;
    });
    return file;
  } finally {
    await cleanup();
  }
}

/** Background job: runs the sandboxed analyzer and stores results + previews. */
export async function analyzeFile(ctx: AppContext, fileId: string): Promise<void> {
  const file = await ctx.db.fileAsset.findUnique({ where: { id: fileId } });
  if (!file || file.deletedAt) return;
  const format = formatByKey(file.formatKey);
  if (!format?.analyzer) return;
  await ctx.db.fileAsset.update({ where: { id: file.id }, data: { status: 'PROCESSING' } });

  const outDir = await mkdtemp(path.join(path.dirname(await ctx.storage.tempPath()), 'analysis-'));
  try {
    const outcome = await runAnalysisInChild({
      analyzer: format.analyzer,
      inputPath: await ctx.storage.localPath(file.storageKey),
      outDir,
      timeoutMs: ctx.config.ANALYSIS_TIMEOUT_MS,
      maxMemoryMb: ctx.config.ANALYSIS_MAX_MEMORY_MB,
    });
    if (!outcome.ok && outcome.code === 'analysis_spawn_failed') {
      // Infrastructure problem, not a file problem: let the job retry.
      await ctx.db.fileAsset.update({ where: { id: file.id }, data: { status: 'QUEUED' } });
      throw new Error(outcome.message);
    }
    if (!outcome.ok && !outcome.expected)
      ctx.logger.warn({ fileId, code: outcome.code, msg: outcome.message }, 'analysis failed unexpectedly');

    const result = outcome.ok
      ? outcome.result
      : {
          analyzer: format.analyzer,
          analyzerVersion: 'n/a',
          readiness: 'UNABLE_TO_PROCESS' as const,
          metrics: {},
          issues: [
            {
              code: outcome.code,
              severity: 'error' as const,
              message: outcome.expected
                ? outcome.message
                : 'We could not process this file automatically. An engineer can still review it.',
            },
          ],
          artifacts: [],
        };

    for (const art of result.artifacts) {
      const key = `artifacts/${file.id}/${art.kind}`;
      await ctx.storage.putFile(path.join(outDir, art.fileName), key);
      const size = await ctx.storage.size(key);
      await ctx.db.processingArtifact.upsert({
        where: { fileId_kind: { fileId: file.id, kind: art.kind } },
        create: { fileId: file.id, kind: art.kind, storageKey: key, contentType: art.contentType, sizeBytes: size },
        update: { storageKey: key, contentType: art.contentType, sizeBytes: size },
      });
    }
    const analysis = {
      analyzer: result.analyzer,
      analyzerVersion: result.analyzerVersion,
      readiness: result.readiness,
      metrics: result.metrics as Prisma.InputJsonValue,
      issues: result.issues as unknown as Prisma.InputJsonValue,
      durationMs: outcome.durationMs,
    };
    await ctx.db.$transaction([
      ctx.db.fileAnalysis.upsert({ where: { fileId: file.id }, create: { fileId: file.id, ...analysis }, update: analysis }),
      ctx.db.fileAsset.update({
        where: { id: file.id },
        data: { status: result.readiness, statusMessage: result.issues.find((i) => i.severity === 'error')?.message ?? null },
      }),
    ]);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}

type FileWithAnalysis = FileAsset & { analysis: FileAnalysis | null; artifacts: Pick<ProcessingArtifact, 'kind'>[] };

/** Customer-safe representation. Never exposes storage keys or owner ids. */
export function fileDto(f: FileWithAnalysis) {
  const format = formatByKey(f.formatKey);
  return {
    id: f.id,
    name: f.originalName,
    extension: f.extension,
    sizeBytes: f.sizeBytes,
    format: format
      ? {
          key: format.key,
          label: format.label,
          support: format.support,
          category: format.category,
          preview: format.preview ?? null,
          note: format.note,
        }
      : null,
    status: f.status,
    statusMessage: f.statusMessage,
    createdAt: f.createdAt,
    analysis: f.analysis
      ? {
          readiness: f.analysis.readiness,
          metrics: f.analysis.metrics,
          issues: f.analysis.issues,
          analyzerVersion: `${f.analysis.analyzer}@${f.analysis.analyzerVersion}`,
        }
      : null,
    previews: f.artifacts.map((a) => a.kind),
  };
}

export const fileInclude = { analysis: true, artifacts: { select: { kind: true } } } as const;
