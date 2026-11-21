import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { existsSync } from 'node:fs';
import type { AnalyzerKey } from './registry';
import type { AnalysisResult } from './analyzers/types';

export type ChildOutcome =
  | { ok: true; result: AnalysisResult; durationMs: number }
  | { ok: false; code: string; message: string; expected: boolean; durationMs: number };

const here = path.dirname(fileURLToPath(import.meta.url));

function childEntry(): { file: string; execArgv: string[] } {
  // Running from TypeScript sources (dev/tests): load the child through tsx.
  const ts = path.join(here, 'analyze-child.ts');
  if (existsSync(ts)) return { file: ts, execArgv: ['--import', 'tsx'] };
  // Production bundle: scripts/build.mjs emits dist/analyze-child.js next to index.js.
  return { file: path.join(here, 'analyze-child.js'), execArgv: [] };
}

export function runAnalysisInChild(opts: {
  analyzer: AnalyzerKey;
  inputPath: string;
  outDir: string;
  timeoutMs: number;
  maxMemoryMb: number;
}): Promise<ChildOutcome> {
  const started = Date.now();
  const entry = childEntry();
  return new Promise((resolve) => {
    let done = false;
    let stderr = '';
    const child = fork(entry.file, [], {
      execArgv: [...entry.execArgv, `--max-old-space-size=${opts.maxMemoryMb}`],
      // Deliberately minimal: no DATABASE_URL, SESSION_SECRET or other secrets.
      env: {
        NODE_ENV: process.env.NODE_ENV ?? 'production',
        PATH: process.env.PATH ?? '',
        ...(process.env.SYSTEMROOT ? { SYSTEMROOT: process.env.SYSTEMROOT } : {}),
        ...(process.env.TEMP ? { TEMP: process.env.TEMP, TMP: process.env.TMP ?? process.env.TEMP } : {}),
      },
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      serialization: 'json',
    });
    const finish = (o: ChildOutcome) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (child.exitCode === null) child.kill('SIGKILL');
      resolve(o);
    };
    const timer = setTimeout(
      () =>
        finish({
          ok: false,
          code: 'analysis_timeout',
          message: 'The file took too long to analyse. An engineer will review it manually.',
          expected: true,
          durationMs: Date.now() - started,
        }),
      opts.timeoutMs,
    );
    child.stderr?.on('data', (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-2000);
    });
    child.on('message', (m: any) => {
      if (m?.ok) finish({ ok: true, result: m.result, durationMs: Date.now() - started });
      else
        finish({
          ok: false,
          code: m?.code ?? 'analysis_error',
          message: m?.message ?? 'Analysis failed',
          expected: !!m?.expected,
          durationMs: Date.now() - started,
        });
    });
    child.on('error', (err) =>
      finish({ ok: false, code: 'analysis_spawn_failed', message: err.message, expected: false, durationMs: Date.now() - started }),
    );
    child.on('exit', (code, signal) =>
      finish({
        ok: false,
        code: 'analysis_crashed',
        message: `Analysis process exited (${signal ?? code}). ${/heap out of memory/i.test(stderr) ? 'The file needed more memory than allowed.' : stderr.slice(-300)}`,
        expected: /heap out of memory/i.test(stderr),
        durationMs: Date.now() - started,
      }),
    );
    child.send({ analyzer: opts.analyzer, inputPath: opts.inputPath, outDir: opts.outDir });
  });
}
