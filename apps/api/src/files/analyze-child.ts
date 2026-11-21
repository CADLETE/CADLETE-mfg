/**
 * Entry point of the sandboxed analysis process. It is forked per file with a
 * heap limit, a wall-clock timeout and an environment that contains no
 * secrets, so a malicious or pathological CAD file can at worst crash or
 * stall this throwaway process, never the API or the database credentials.
 */
import { runAnalyzer } from './analyzers/index';
import { AnalysisFailure } from './analyzers/types';
import type { AnalyzerKey } from './registry';

type Msg = { analyzer: AnalyzerKey; inputPath: string; outDir: string };

process.once('message', async (msg: Msg) => {
  let reply: unknown;
  try {
    const result = await runAnalyzer(msg.analyzer, { inputPath: msg.inputPath, outDir: msg.outDir });
    reply = { ok: true, result };
  } catch (err) {
    reply =
      err instanceof AnalysisFailure
        ? { ok: false, code: err.code, message: err.message, expected: true }
        : { ok: false, code: 'analysis_error', message: (err as Error)?.message?.slice(0, 300) ?? 'unknown', expected: false };
  }
  process.send?.(reply, () => process.exit(0));
});
