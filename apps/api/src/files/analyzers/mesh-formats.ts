import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { AnalysisResult, AnalyzerInput, Issue } from './types';
import { AnalysisFailure } from './types';
import { analyzeMeshParts, type RawPart } from './mesh';
import { readZipBuffer } from '../zip';

// ---------------------------------------------------------------- STL

export function parseStl(buf: Buffer): RawPart[] {
  if (buf.length >= 84) {
    const n = buf.readUInt32LE(80);
    if (84 + 50 * n === buf.length) {
      const positions = new Float32Array(n * 9);
      for (let t = 0; t < n; t++) {
        const base = 84 + t * 50 + 12; // skip the stored normal
        for (let k = 0; k < 9; k++) positions[t * 9 + k] = buf.readFloatLE(base + k * 4);
      }
      return [{ name: 'Part', positions }];
    }
  }
  const text = buf.toString('latin1');
  const positions: number[] = [];
  const re = /vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) positions.push(Number(m[1]), Number(m[2]), Number(m[3]));
  if (positions.some((v) => !Number.isFinite(v))) throw new AnalysisFailure('stl_parse', 'The STL contains invalid numbers.');
  return [{ name: 'Part', positions: positions.slice(0, positions.length - (positions.length % 9)) }];
}

// ---------------------------------------------------------------- OBJ

export function parseObj(text: string): RawPart[] {
  const verts: number[] = [];
  const parts: { name: string; idx: number[] }[] = [{ name: 'Part', idx: [] }];
  let current = parts[0]!;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith('v ')) {
      const [, x, y, z] = line.split(/\s+/);
      verts.push(Number(x), Number(y), Number(z));
    } else if (line.startsWith('o ') || line.startsWith('g ')) {
      const name = line.slice(2).trim() || `Part ${parts.length + 1}`;
      current = current.idx.length === 0 ? Object.assign(current, { name }) : { name, idx: [] };
      if (!parts.includes(current)) parts.push(current);
    } else if (line.startsWith('f ')) {
      const nVerts = verts.length / 3;
      const face = line
        .slice(2)
        .trim()
        .split(/\s+/)
        .map((tok) => {
          const i = parseInt(tok.split('/')[0] ?? '', 10);
          return i < 0 ? nVerts + i : i - 1; // OBJ is 1-based; negatives are relative
        });
      for (let k = 1; k + 1 < face.length; k++) current.idx.push(face[0]!, face[k]!, face[k + 1]!); // fan triangulation
    }
  }
  if (verts.some((v) => !Number.isFinite(v))) throw new AnalysisFailure('obj_parse', 'The OBJ contains invalid vertex data.');
  const nv = verts.length / 3;
  for (const p of parts)
    if (p.idx.some((i) => i < 0 || i >= nv)) throw new AnalysisFailure('obj_parse', 'The OBJ references vertices that do not exist.');
  const positions = Float32Array.from(verts);
  return parts.filter((p) => p.idx.length > 0).map((p) => ({ name: p.name, positions, indices: Uint32Array.from(p.idx) }));
}

// ---------------------------------------------------------------- 3MF

const UNIT_TO_MM: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };

type Mat = number[]; // 3x4 affine, row-major as 3MF: m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32
const IDENTITY: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
const attr = (s: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(s)?.[1];
const parseMat = (s: string | undefined): Mat => {
  const n = s?.trim().split(/\s+/).map(Number);
  return n && n.length === 12 && n.every(Number.isFinite) ? n : IDENTITY;
};
// 3MF uses row vectors: p' = p * M
const mul = (a: Mat, b: Mat): Mat => {
  const r = new Array(12).fill(0);
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 3; j++) {
      let v = i === 3 ? b[9 + j]! : 0;
      for (let k = 0; k < 3; k++) v += a[i * 3 + k]! * b[k * 3 + j]!;
      r[i * 3 + j] = v;
    }
  return r;
};

export async function parse3mf(buf: Buffer): Promise<{ parts: RawPart[]; toMm: number }> {
  const { contents } = await readZipBuffer(buf, (e) => /\.model$/i.test(e.name));
  const modelEntry = [...contents.entries()].find(([n]) => /^3D\/3dmodel\.model$/i.test(n)) ?? [...contents.entries()][0];
  if (!modelEntry) throw new AnalysisFailure('3mf_no_model', 'This 3MF file has no 3D model inside.');
  const xml = modelEntry[1].toString('utf8');
  const unit = attr(/<model\b[^>]*>/.exec(xml)?.[0] ?? '', 'unit') ?? 'millimeter';
  const toMm = UNIT_TO_MM[unit] ?? 1;

  type Obj = { name: string; positions?: number[]; indices?: number[]; components: { id: string; m: Mat }[] };
  const objects = new Map<string, Obj>();
  const objRe = /<object\b([^>]*)>([\s\S]*?)<\/object>/g;
  let om: RegExpExecArray | null;
  while ((om = objRe.exec(xml))) {
    const head = om[1] ?? '';
    const body = om[2] ?? '';
    const id = attr(head, 'id');
    if (!id) continue;
    const o: Obj = { name: attr(head, 'name') ?? `Object ${id}`, components: [] };
    const meshBody = /<mesh\b[\s\S]*?<\/mesh>/.exec(body)?.[0];
    if (meshBody) {
      o.positions = [];
      o.indices = [];
      for (const v of meshBody.matchAll(/<vertex\b([^>]*)\/?>/g)) {
        o.positions.push(Number(attr(v[1]!, 'x')), Number(attr(v[1]!, 'y')), Number(attr(v[1]!, 'z')));
      }
      for (const t of meshBody.matchAll(/<triangle\b([^>]*)\/?>/g)) {
        o.indices.push(Number(attr(t[1]!, 'v1')), Number(attr(t[1]!, 'v2')), Number(attr(t[1]!, 'v3')));
      }
    }
    for (const c of body.matchAll(/<component\b([^>]*)\/?>/g)) {
      const cid = attr(c[1]!, 'objectid');
      if (cid) o.components.push({ id: cid, m: parseMat(attr(c[1]!, 'transform')) });
    }
    objects.set(id, o);
  }

  const parts: RawPart[] = [];
  const emit = (id: string, m: Mat, depth: number, label: string) => {
    const o = objects.get(id);
    if (!o || depth > 8) return;
    if (o.positions && o.indices) {
      const src = o.positions;
      const out = new Float32Array(src.length);
      for (let i = 0; i < src.length; i += 3) {
        const x = src[i]!,
          y = src[i + 1]!,
          z = src[i + 2]!;
        out[i] = x * m[0]! + y * m[3]! + z * m[6]! + m[9]!;
        out[i + 1] = x * m[1]! + y * m[4]! + z * m[7]! + m[10]!;
        out[i + 2] = x * m[2]! + y * m[5]! + z * m[8]! + m[11]!;
      }
      parts.push({ name: label || o.name, positions: out, indices: Uint32Array.from(o.indices) });
    }
    for (const c of o.components) emit(c.id, mul(c.m, m), depth + 1, '');
  };
  const build = /<build\b[\s\S]*?<\/build>/.exec(xml)?.[0] ?? '';
  for (const item of build.matchAll(/<item\b([^>]*)\/?>/g)) {
    const oid = attr(item[1]!, 'objectid');
    if (oid) emit(oid, parseMat(attr(item[1]!, 'transform')), 0, objects.get(oid)?.name ?? '');
  }
  if (parts.some((p) => Array.from(p.positions).some((v) => !Number.isFinite(v)))) {
    throw new AnalysisFailure('3mf_parse', 'The 3MF model contains invalid coordinates.');
  }
  return { parts, toMm };
}

// ---------------------------------------------------------------- STEP / IGES (OpenCASCADE)

type OcctMesh = {
  name: string;
  attributes: { position: { array: number[] } };
  index?: { array: number[] };
};
type OcctResult = { success: boolean; meshes: OcctMesh[] };
type Occt = {
  ReadStepFile: (b: Uint8Array, p: unknown) => OcctResult;
  ReadIgesFile: (b: Uint8Array, p: unknown) => OcctResult;
};

async function loadOcct(): Promise<Occt> {
  const require = createRequire(import.meta.url);
  const factory = require('occt-import-js') as () => Promise<Occt>;
  return factory();
}

export async function analyzeBrep(input: AnalyzerInput, kind: 'step' | 'iges'): Promise<AnalysisResult> {
  const buf = await readFile(input.inputPath);
  const occt = await loadOcct();
  const params = { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.001, angularDeflection: 0.35 };
  const res = kind === 'step' ? occt.ReadStepFile(new Uint8Array(buf), params) : occt.ReadIgesFile(new Uint8Array(buf), params);
  if (!res.success || res.meshes.length === 0) {
    throw new AnalysisFailure(
      `${kind}_parse`,
      `We could not read solid geometry from this ${kind.toUpperCase()} file. Try re-exporting it (AP214 or AP242 for STEP).`,
    );
  }
  const extra: Issue[] = [];
  const parts: RawPart[] = res.meshes.map((m, i) => ({
    name: m.name?.trim() || `Part ${i + 1}`,
    positions: Float32Array.from(m.attributes.position.array),
    indices: m.index ? Uint32Array.from(m.index.array) : undefined,
  }));
  return analyzeMeshParts(parts, {
    analyzer: kind,
    outDir: input.outDir,
    unitsSource: 'file',
    toMm: 1, // occt converts to millimetres from the units declared in the file
    volumeApproximate: true,
    extraIssues: extra,
  });
}

export async function analyzeStl(input: AnalyzerInput): Promise<AnalysisResult> {
  const parts = parseStl(await readFile(input.inputPath));
  return analyzeMeshParts(parts, { analyzer: 'stl', outDir: input.outDir, unitsSource: 'assumed', toMm: 1, volumeApproximate: false });
}

export async function analyzeObj(input: AnalyzerInput): Promise<AnalysisResult> {
  const parts = parseObj(await readFile(input.inputPath, 'utf8'));
  return analyzeMeshParts(parts, { analyzer: 'obj', outDir: input.outDir, unitsSource: 'assumed', toMm: 1, volumeApproximate: false });
}

export async function analyze3mf(input: AnalyzerInput): Promise<AnalysisResult> {
  const { parts, toMm } = await parse3mf(await readFile(input.inputPath));
  return analyzeMeshParts(parts, { analyzer: '3mf', outDir: input.outDir, unitsSource: 'file', toMm, volumeApproximate: false });
}
