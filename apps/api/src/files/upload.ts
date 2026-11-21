import Busboy from 'busboy';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import type { Request } from 'express';
import { AppError, badRequest } from '../http/errors';
import type { Storage } from './storage';

export type ReceivedUpload = {
  tempPath: string;
  originalName: string;
  size: number;
  sha256: string;
  head: Buffer;
  fields: Record<string, string>;
};

const HEAD_BYTES = 64 * 1024;

/** Streams exactly one file to private temp storage. The body is never fully
 * buffered in memory, and the byte cap is enforced while streaming. */
export function receiveSingleFile(req: Request, storage: Storage, maxBytes: number): Promise<ReceivedUpload> {
  return new Promise((resolve, reject) => {
    if (!req.is('multipart/form-data')) return reject(badRequest('Upload must be multipart/form-data.'));
    let bb: Busboy.Busboy;
    try {
      bb = Busboy({
        headers: req.headers,
        // busboy flags truncation on an exact byte match, so the limit must be an integer.
        limits: { files: 1, fileSize: Math.floor(maxBytes), fields: 10, fieldSize: 2000, parts: 12, headerPairs: 50 },
      });
    } catch {
      return reject(badRequest('Malformed upload.'));
    }
    const fields: Record<string, string> = {};
    let fileTask: Promise<ReceivedUpload> | null = null;
    let failed: Error | null = null;

    bb.on('field', (name, value) => {
      if (/^[a-zA-Z_]{1,40}$/.test(name)) fields[name] = value;
    });

    bb.on('file', (name, stream, info) => {
      if (name !== 'file' || fileTask) {
        stream.resume();
        return;
      }
      // Attach the limit listener synchronously: busboy can emit 'limit' before
      // the async part below runs, and a truncated file must never be accepted.
      let truncated = false;
      stream.on('limit', () => {
        truncated = true;
      });
      fileTask = (async () => {
        const tempPath = await storage.tempPath('.upload');
        const hash = createHash('sha256');
        const headChunks: Buffer[] = [];
        let headLen = 0;
        let size = 0;
        const out = createWriteStream(tempPath, { flags: 'wx', mode: 0o600 });
        stream.on('data', (chunk: Buffer) => {
          size += chunk.length;
          hash.update(chunk);
          if (headLen < HEAD_BYTES) {
            headChunks.push(chunk.subarray(0, HEAD_BYTES - headLen));
            headLen += Math.min(chunk.length, HEAD_BYTES - headLen);
          }
        });
        await new Promise<void>((res, rej) => {
          stream.pipe(out);
          out.on('finish', () => res());
          out.on('error', rej);
          stream.on('error', rej);
        });
        if (truncated || (stream as { truncated?: boolean }).truncated) {
          await rm(tempPath, { force: true });
          throw new AppError(413, 'file_too_large', `Files must be under ${Math.round(maxBytes / 1024 / 1024)} MB.`);
        }
        return {
          tempPath,
          originalName: info.filename || 'file',
          size,
          sha256: hash.digest('hex'),
          head: Buffer.concat(headChunks),
          fields,
        };
      })();
      fileTask.catch((e) => {
        failed = e;
      });
    });

    bb.on('error', () => reject(badRequest('Malformed upload.')));
    bb.on('close', async () => {
      if (!fileTask) return reject(badRequest('No file was attached (form field must be named "file").'));
      try {
        const r = await fileTask;
        if (failed) throw failed;
        resolve(r);
      } catch (e) {
        reject(e);
      }
    });
    req.pipe(bb);
  });
}
