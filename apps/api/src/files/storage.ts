import { createReadStream, type ReadStream } from 'node:fs';
import { mkdir, rename, rm, stat, writeFile, copyFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

/**
 * Storage abstraction for confidential customer files. The local driver keeps
 * everything outside any web root; an S3-compatible driver can implement the
 * same interface without touching callers (see docs/architecture.md).
 * Object keys are always generated server side (never from the upload name).
 */
export interface Storage {
  /** Temporary local path for streaming an upload or writing analysis output. */
  tempPath(suffix?: string): Promise<string>;
  putFile(localPath: string, key: string): Promise<void>;
  putBuffer(key: string, data: Buffer | string): Promise<void>;
  read(key: string): Promise<Buffer>;
  stream(key: string): ReadStream;
  /** Local path for tools that need a real file (the analysis child). */
  localPath(key: string): Promise<string>;
  size(key: string): Promise<number>;
  delete(key: string): Promise<void>;
}

const KEY_RE = /^[a-z0-9][a-z0-9/_.-]{0,200}$/;

export class LocalStorage implements Storage {
  constructor(private readonly root: string) {}

  private resolve(key: string): string {
    if (!KEY_RE.test(key) || key.includes('..')) throw new Error(`Invalid storage key: ${key}`);
    const full = path.resolve(this.root, key);
    if (!full.startsWith(path.resolve(this.root) + path.sep)) throw new Error('Storage key escapes root');
    return full;
  }

  async tempPath(suffix = ''): Promise<string> {
    const dir = path.resolve(this.root, 'tmp');
    await mkdir(dir, { recursive: true });
    return path.join(dir, `${randomUUID()}${suffix}`);
  }

  async putFile(localPath: string, key: string): Promise<void> {
    const dest = this.resolve(key);
    await mkdir(path.dirname(dest), { recursive: true });
    try {
      await rename(localPath, dest);
    } catch {
      await copyFile(localPath, dest);
      await rm(localPath, { force: true });
    }
  }

  async putBuffer(key: string, data: Buffer | string): Promise<void> {
    const dest = this.resolve(key);
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, data);
  }

  read(key: string): Promise<Buffer> {
    return readFile(this.resolve(key));
  }

  stream(key: string): ReadStream {
    return createReadStream(this.resolve(key));
  }

  async localPath(key: string): Promise<string> {
    return this.resolve(key);
  }

  async size(key: string): Promise<number> {
    return (await stat(this.resolve(key))).size;
  }

  async delete(key: string): Promise<void> {
    await rm(this.resolve(key), { force: true });
  }
}

export function newObjectKey(prefix: 'objects' | 'artifacts', id: string = randomUUID()): string {
  const d = new Date();
  return `${prefix}/${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${id}`;
}
