import yauzl from 'yauzl';

export type ZipLimits = {
  maxEntries: number;
  maxEntryBytes: number;
  maxTotalBytes: number;
  /** Uncompressed / compressed. Real CAD and Gerber data rarely exceeds ~30x. */
  maxRatio: number;
};

export const DEFAULT_ZIP_LIMITS: ZipLimits = {
  maxEntries: 500,
  maxEntryBytes: 80 * 1024 * 1024,
  maxTotalBytes: 300 * 1024 * 1024,
  maxRatio: 200,
};

export type ZipEntryInfo = { name: string; compressedSize: number; uncompressedSize: number; isDirectory: boolean };

export class ZipLimitError extends Error {}

type OpenFn = (cb: (err: Error | null, zip?: yauzl.ZipFile) => void) => void;

function walk(
  open: OpenFn,
  limits: ZipLimits,
  want: (e: ZipEntryInfo) => boolean,
): Promise<{ entries: ZipEntryInfo[]; contents: Map<string, Buffer> }> {
  return new Promise((resolve, reject) => {
    open((err, zip) => {
      if (err || !zip) return reject(err ?? new Error('Could not open ZIP'));
      const entries: ZipEntryInfo[] = [];
      const contents = new Map<string, Buffer>();
      let total = 0;
      let settled = false;
      const fail = (e: Error) => {
        if (settled) return;
        settled = true;
        zip.close();
        reject(e);
      };
      if (zip.entryCount > limits.maxEntries) return fail(new ZipLimitError(`ZIP has too many entries (${zip.entryCount}).`));

      // yauzl's own path validation errors also mean an unsafe archive.
      zip.on('error', (e: Error) =>
        fail(
          /relative path|absolute path|invalid characters/i.test(e.message) ? new ZipLimitError('ZIP contains an unsafe file path.') : e,
        ),
      );
      zip.on('end', () => {
        if (settled) return;
        settled = true;
        resolve({ entries, contents });
      });
      zip.on('entry', (entry: yauzl.Entry) => {
        const name = entry.fileName;
        const isDirectory = /\/$/.test(name);
        if (yauzl.validateFileName(name) !== null) return fail(new ZipLimitError('ZIP contains an unsafe file path.'));
        const info: ZipEntryInfo = {
          name,
          compressedSize: entry.compressedSize,
          uncompressedSize: entry.uncompressedSize,
          isDirectory,
        };
        total += entry.uncompressedSize;
        if (entry.uncompressedSize > limits.maxEntryBytes || total > limits.maxTotalBytes) {
          return fail(new ZipLimitError('ZIP expands beyond the allowed size.'));
        }
        if (
          entry.compressedSize > 0 &&
          entry.uncompressedSize / entry.compressedSize > limits.maxRatio &&
          entry.uncompressedSize > 1024 * 1024
        ) {
          return fail(new ZipLimitError('ZIP compression ratio is suspicious (possible zip bomb).'));
        }
        entries.push(info);
        if (isDirectory || !want(info)) return zip.readEntry();
        zip.openReadStream(entry, (e, stream) => {
          if (e || !stream) return fail(e ?? new Error('Could not read ZIP entry'));
          const chunks: Buffer[] = [];
          let read = 0;
          stream.on('data', (c: Buffer) => {
            read += c.length;
            // yauzl validates actual vs declared size, but cap again in case of lies.
            if (read > limits.maxEntryBytes) {
              stream.destroy();
              fail(new ZipLimitError('ZIP entry exceeds the allowed size.'));
              return;
            }
            chunks.push(c);
          });
          stream.on('error', fail);
          stream.on('end', () => {
            contents.set(name, Buffer.concat(chunks));
            zip.readEntry();
          });
        });
      });
      zip.readEntry();
    });
  });
}

export function listZipFile(path: string, limits = DEFAULT_ZIP_LIMITS) {
  return walk(
    (cb) => yauzl.open(path, { lazyEntries: true, validateEntrySizes: true }, cb),
    limits,
    () => false,
  ).then((r) => r.entries);
}

export function readZipBuffer(buf: Buffer, want: (e: ZipEntryInfo) => boolean, limits = DEFAULT_ZIP_LIMITS) {
  return walk((cb) => yauzl.fromBuffer(buf, { lazyEntries: true, validateEntrySizes: true }, cb), limits, want);
}
