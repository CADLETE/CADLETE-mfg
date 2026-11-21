import { describe, expect, it, beforeAll } from 'vitest';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import yazl from 'yazl';
import { runAnalysisInChild } from '../src/files/run-analysis';
import { readZipBuffer, ZipLimitError } from '../src/files/zip';
import { FORMATS } from '../src/files/registry';
import { asciiStl, binaryStl, boxTriangles, dxfPlate, gerberSet, objFile, zipOf } from './fixtures/make';

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'cadlete-analyzers-'));
});

async function analyze(analyzer: any, name: string, data: Buffer) {
  const input = path.join(dir, name);
  await writeFile(input, data);
  const outDir = await mkdtemp(path.join(dir, 'out-'));
  const r = await runAnalysisInChild({ analyzer, inputPath: input, outDir, timeoutMs: 60_000, maxMemoryMb: 1024 });
  if (!r.ok) throw new Error(`${r.code}: ${r.message}`);
  return r.result;
}

describe('mesh analysis (sandboxed child)', () => {
  it('measures a watertight binary STL exactly', async () => {
    const r = await analyze('stl', 'cube.stl', binaryStl(boxTriangles(20, 20, 20)));
    expect(r.readiness).toBe('READY');
    expect(r.metrics).toMatchObject({ volumeMm3: 8000, surfaceAreaMm2: 2400, watertight: true, openEdges: 0, bodies: 1 });
    expect(r.artifacts.map((a) => a.kind)).toEqual(['mesh']);
  });

  it('reads ASCII STL and OBJ', async () => {
    expect((await analyze('stl', 'a.stl', asciiStl(boxTriangles(10, 10, 10)))).metrics.volumeMm3).toBe(1000);
    expect((await analyze('obj', 'p.obj', objFile(boxTriangles(10, 5, 2)))).metrics.volumeMm3).toBe(100);
  });

  it('detects open edges and recommends review without inventing a volume', async () => {
    const r = await analyze('stl', 'open.stl', binaryStl(boxTriangles(20, 20, 20, [0, 0, 0], true)));
    expect(r.readiness).toBe('REVIEW_RECOMMENDED');
    expect(r.metrics.openEdges).toBe(4);
    expect(r.metrics.volumeMm3).toBeNull();
    expect(r.issues.map((i) => i.code)).toContain('mesh_not_watertight');
  });

  it('counts separate bodies', async () => {
    const tris = [...boxTriangles(10, 10, 10), ...boxTriangles(10, 10, 10, [30, 0, 0])];
    const r = await analyze('stl', 'two.stl', binaryStl(tris));
    expect(r.metrics.bodies).toBe(2);
    expect(r.issues.map((i) => i.code)).toContain('mesh_multiple_bodies');
  });

  it('flags implausible scale when units are assumed', async () => {
    const r = await analyze('stl', 'm.stl', binaryStl(boxTriangles(0.05, 0.03, 0.02)));
    expect(r.issues.map((i) => i.code)).toContain('units_suspicious_scale');
    expect(r.readiness).toBe('REVIEW_RECOMMENDED');
  });

  it('reports a parse failure as unable-to-process, not a crash', async () => {
    const input = path.join(dir, 'broken.step');
    await writeFile(input, 'ISO-10303-21;\nHEADER;\nthis is not a step file\n');
    const outDir = await mkdtemp(path.join(dir, 'out-'));
    const r = await runAnalysisInChild({ analyzer: 'step', inputPath: input, outDir, timeoutMs: 60_000, maxMemoryMb: 1024 });
    expect(r.ok).toBe(false);
  });

  it('kills an analysis that exceeds its time limit', async () => {
    const input = path.join(dir, 'big.stl');
    await writeFile(input, binaryStl(boxTriangles(10, 10, 10)));
    const r = await runAnalysisInChild({ analyzer: 'stl', inputPath: input, outDir: dir, timeoutMs: 1, maxMemoryMb: 256 });
    expect(r).toMatchObject({ ok: false, code: 'analysis_timeout' });
  });
});

describe('DXF analysis', () => {
  it('measures cut length, pierces, holes and net area', async () => {
    const r = await analyze('dxf', 'plate.dxf', dxfPlate());
    expect(r.metrics).toMatchObject({
      unitsSource: 'file',
      pierceCount: 2,
      closedContours: 2,
      openContours: 0,
      holes: 1,
      separateParts: 1,
      smallestHoleDiaMm: 10,
    });
    expect(r.metrics.cutLengthMm).toBeCloseTo(300 + 2 * Math.PI * 5, 1);
    expect(r.metrics.netAreaMm2).toBeCloseTo(5000 - Math.PI * 25, 1);
    expect(r.readiness).toBe('READY');
  });

  it('converts inches using $INSUNITS', async () => {
    const r = await analyze('dxf', 'inch.dxf', dxfPlate({ units: 1 }));
    expect((r.metrics.bboxMm as any).size).toEqual([2540, 1270]);
  });

  it('flags an outline with a gap and text that is not converted to outlines', async () => {
    const r = await analyze('dxf', 'gap.dxf', dxfPlate({ openGap: true, text: true }));
    expect(r.metrics.openContours).toBe(1);
    expect(r.issues.map((i) => i.code)).toEqual(expect.arrayContaining(['dxf_open_contours', 'dxf_text_entities']));
    expect(r.readiness).toBe('REVIEW_RECOMMENDED');
  });
});

describe('Gerber analysis', () => {
  it('identifies layers and measures the board', async () => {
    const r = await analyze('gerber-zip', 'board.zip', await zipOf(gerberSet()));
    expect(r.readiness).toBe('READY');
    expect(r.metrics).toMatchObject({ boardWidthMm: 50, boardHeightMm: 30, layerCount: 2, sizeFromOutline: true });
    expect(r.metrics.drill).toMatchObject({ holes: 3, minMm: 0.8, maxMm: 3.2 });
    expect(r.artifacts.map((a) => a.kind).sort()).toEqual(['pcb-bottom', 'pcb-top']);
  });

  it('asks for review when the outline is missing', async () => {
    const r = await analyze('gerber-zip', 'no-outline.zip', await zipOf(gerberSet({ outline: false })));
    expect(r.readiness).toBe('REVIEW_RECOMMENDED');
    expect(r.metrics.sizeFromOutline).toBe(false);
  });
});

describe('ZIP safety', () => {
  it('rejects a zip bomb by compression ratio', async () => {
    const bomb = await zipOf({ 'zeros.gbr': Buffer.alloc(30 * 1024 * 1024, 0) });
    await expect(readZipBuffer(bomb, () => true)).rejects.toBeInstanceOf(ZipLimitError);
  });

  it('rejects entries with path traversal', async () => {
    const zip = new yazl.ZipFile();
    // yazl refuses ".." itself, so write the raw name through the private option used for tests.
    zip.addBuffer(Buffer.from('x'), 'ok.txt');
    zip.end();
    const chunks: Buffer[] = [];
    for await (const c of zip.outputStream) chunks.push(c as Buffer);
    const buf = Buffer.concat(chunks);
    // Patch both name copies ("ok.txt" -> "../a.x") in the local and central headers.
    const patched = Buffer.from(buf.toString('latin1').replaceAll('ok.txt', '../a.x'), 'latin1');
    await expect(readZipBuffer(patched, () => true)).rejects.toBeInstanceOf(ZipLimitError);
  });
});

describe('format registry', () => {
  it('only marks formats as supported when an analyzer or a deliberate store-only path exists', () => {
    for (const f of FORMATS) {
      if (f.support === 'supported' && ['mesh3d', 'drawing2d', 'pcb'].includes(f.category)) expect(f.analyzer).toBeDefined();
    }
  });
});
