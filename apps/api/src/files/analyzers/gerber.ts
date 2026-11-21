import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { AnalysisResult, AnalyzerInput, Issue } from './types';
import { AnalysisFailure, readinessFrom } from './types';
import { readZipBuffer } from '../zip';
import { isText } from '../registry';

export const GERBER_ANALYZER_VERSION = '1.0.0';

const require = createRequire(import.meta.url);
type LayerId = { type: string | null; side: string | null };
const whatsThatGerber = require('whats-that-gerber') as (names: string[]) => Record<string, LayerId>;
const pcbStackup = require('pcb-stackup') as (
  layers: { filename: string; gerber: Buffer; type?: string; side?: string }[],
  opts?: Record<string, unknown>,
) => Promise<{ top: StackSide; bottom: StackSide }>;
const gerberParser = require('gerber-parser') as (opts: { filetype: string }) => NodeJS.EventEmitter & {
  write: (s: string) => void;
  end: () => void;
};

type StackSide = { svg: string; width: number; height: number; units: string };

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

function sniffLayer(name: string, buf: Buffer): LayerId | null {
  if (!isText(buf.subarray(0, 8192))) return null;
  const head = buf.subarray(0, 4096).toString('latin1');
  if (/^\s*M48\b/m.test(head)) return { type: 'drill', side: 'all' };
  return null;
}

function drillStats(text: string): Promise<{ holes: number; slots: number; tools: number; minMm: number | null; maxMm: number | null }> {
  return new Promise((resolve) => {
    const p = gerberParser({ filetype: 'drill' });
    let units = 'mm';
    const tools = new Map<string, number>();
    let current: string | null = null;
    let holes = 0;
    let slots = 0;
    const used = new Set<string>();
    p.on('data', (o: any) => {
      if (o.type === 'set' && o.prop === 'units') units = o.value;
      else if (o.type === 'tool' && o.tool?.shape === 'circle') tools.set(o.code, Number(o.tool.params?.[0] ?? 0));
      else if (o.type === 'set' && o.prop === 'tool') current = o.value;
      else if (o.type === 'op' && o.op === 'flash') {
        holes++;
        if (current) used.add(current);
      } else if (o.type === 'op' && o.op === 'int') slots++;
    });
    p.on('error', () => resolve({ holes, slots, tools: tools.size, minMm: null, maxMm: null }));
    p.on('end', () => {
      const f = units === 'in' ? 25.4 : 1;
      const sizes = [...used].map((c) => (tools.get(c) ?? 0) * f).filter((d) => d > 0);
      resolve({
        holes,
        slots,
        tools: used.size,
        minMm: sizes.length ? round(Math.min(...sizes), 3) : null,
        maxMm: sizes.length ? round(Math.max(...sizes), 3) : null,
      });
    });
    try {
      p.write(text);
      p.end();
    } catch {
      resolve({ holes, slots, tools: tools.size, minMm: null, maxMm: null });
    }
  });
}

const REVIEW_CODES = new Set(['gerber_no_outline', 'gerber_unidentified_many']);

export async function analyzeGerberZip(input: AnalyzerInput): Promise<AnalysisResult> {
  const buf = await readFile(input.inputPath);
  const { contents } = await readZipBuffer(buf, (e) => !/(^|\/)(__MACOSX|\.)/.test(e.name) && e.uncompressedSize < 40 * 1024 * 1024);
  const files = [...contents.entries()].map(([full, data]) => ({ full, base: full.split('/').pop() ?? full, data }));
  if (files.length === 0) throw new AnalysisFailure('gerber_empty', 'The ZIP is empty.');

  const ids = whatsThatGerber(files.map((f) => f.base));
  const layers: { filename: string; gerber: Buffer; type: string; side: string }[] = [];
  const unidentified: string[] = [];
  for (const f of files) {
    const id = ids[f.base]?.type ? ids[f.base]! : sniffLayer(f.base, f.data);
    if (!id?.type) {
      if (!/\.(pdf|txt|md|png|jpe?g|html?|csv|xlsx?|rpt|gbrjob|json|kicad_\w+|sch|brd|pcbdoc|schdoc)$/i.test(f.base))
        unidentified.push(f.base);
      continue;
    }
    if (id.type === 'drawing') continue;
    layers.push({ filename: f.base, gerber: f.data, type: id.type, side: id.side ?? 'all' });
  }

  const issues: Issue[] = [];
  const copper = layers.filter((l) => l.type === 'copper');
  if (copper.length === 0) {
    issues.push({
      code: 'gerber_no_copper',
      severity: 'error',
      message: 'No copper layers were recognised. Check that the ZIP contains your Gerber files (RS-274X).',
    });
    return {
      analyzer: 'gerber-zip',
      analyzerVersion: GERBER_ANALYZER_VERSION,
      readiness: 'UNABLE_TO_PROCESS',
      metrics: { files: files.map((f) => f.base), unidentified },
      issues,
      artifacts: [],
    };
  }
  const has = (type: string, side?: string) => layers.some((l) => l.type === type && (!side || l.side === side));
  const hasOutline = has('outline');
  const drills = layers.filter((l) => l.type === 'drill');

  let width: number | null = null;
  let height: number | null = null;
  const artifacts: AnalysisResult['artifacts'] = [];
  try {
    const stack = await pcbStackup(layers, { useOutline: hasOutline, outlineGapFill: 0.011 });
    const f = stack.top.units === 'in' ? 25.4 : 1;
    width = round(stack.top.width * f);
    height = round(stack.top.height * f);
    await writeFile(path.join(input.outDir, 'top.svg'), stack.top.svg);
    await writeFile(path.join(input.outDir, 'bottom.svg'), stack.bottom.svg);
    artifacts.push({ kind: 'pcb-top', fileName: 'top.svg', contentType: 'image/svg+xml' });
    artifacts.push({ kind: 'pcb-bottom', fileName: 'bottom.svg', contentType: 'image/svg+xml' });
  } catch (err) {
    issues.push({
      code: 'gerber_render_failed',
      severity: 'warning',
      message: `The board preview could not be rendered (${(err as Error).message.slice(0, 100)}).`,
    });
  }

  const drill = { holes: 0, slots: 0, tools: 0, minMm: null as number | null, maxMm: null as number | null };
  for (const d of drills) {
    const s = await drillStats(d.gerber.toString('latin1'));
    drill.holes += s.holes;
    drill.slots += s.slots;
    drill.tools += s.tools;
    if (s.minMm !== null) drill.minMm = drill.minMm === null ? s.minMm : Math.min(drill.minMm, s.minMm);
    if (s.maxMm !== null) drill.maxMm = drill.maxMm === null ? s.maxMm : Math.max(drill.maxMm, s.maxMm);
  }

  if (!hasOutline) {
    issues.push({
      code: 'gerber_no_outline',
      severity: 'warning',
      message:
        'No board outline (edge cuts / profile) layer was found, so the board size is estimated from the copper. An engineer will confirm it.',
    });
  }
  if (drills.length === 0) {
    issues.push({
      code: 'gerber_no_drill',
      severity: 'warning',
      message: 'No drill file was found. If your board has holes or vias, add the Excellon drill file to the ZIP.',
    });
  }
  if (!has('soldermask')) {
    issues.push({
      code: 'gerber_no_mask',
      severity: 'advisory',
      message: 'No solder mask layers were found. Boards without mask are possible but unusual; confirm this is intended.',
    });
  }
  if (unidentified.length) {
    issues.push({
      code: unidentified.length > 3 ? 'gerber_unidentified_many' : 'gerber_unidentified',
      severity: unidentified.length > 3 ? 'warning' : 'advisory',
      message: `Files we could not identify: ${unidentified.slice(0, 8).join(', ')}${unidentified.length > 8 ? '…' : ''}.`,
    });
  }

  const inner = copper.filter((l) => l.side === 'inner').length;
  const layerCount = copper.filter((l) => l.side === 'top').length + copper.filter((l) => l.side === 'bottom').length + inner;

  return {
    analyzer: 'gerber-zip',
    analyzerVersion: GERBER_ANALYZER_VERSION,
    readiness: readinessFrom(issues, REVIEW_CODES),
    metrics: {
      units: 'mm',
      boardWidthMm: width,
      boardHeightMm: height,
      boardAreaCm2: width && height ? round((width * height) / 100, 2) : null,
      sizeFromOutline: hasOutline,
      layerCount,
      layers: layers.map((l) => ({ file: l.filename, type: l.type, side: l.side })),
      unidentified,
      hasSolderMask: { top: has('soldermask', 'top'), bottom: has('soldermask', 'bottom') },
      hasSilkscreen: { top: has('silkscreen', 'top'), bottom: has('silkscreen', 'bottom') },
      hasPaste: has('solderpaste'),
      drill,
    },
    issues,
    artifacts,
  };
}
