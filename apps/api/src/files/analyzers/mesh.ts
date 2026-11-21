import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AnalysisResult, ArtifactOut, Issue } from './types';
import { readinessFrom } from './types';

export const MESH_ANALYZER_VERSION = '1.0.0';
/** Above this the mesh is still measured, but no browser preview is generated. */
const PREVIEW_MAX_TRIANGLES = 2_000_000;
/** Above this we refuse to analyse (memory/time guard inside the sandboxed child). */
const ANALYSIS_MAX_TRIANGLES = 6_000_000;

export interface RawPart {
  name: string;
  /** xyz triplets */
  positions: ArrayLike<number>;
  /** triangle vertex indices; when absent, positions are consecutive triangles */
  indices?: ArrayLike<number>;
}

export interface WeldedPart {
  name: string;
  positions: Float32Array;
  indices: Uint32Array;
}

type Vec3 = [number, number, number];

function bboxOf(parts: RawPart[]): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) {
    const a = p.positions;
    for (let i = 0; i + 2 < a.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const v = a[i + k]!;
        if (v < min[k]!) min[k] = v;
        if (v > max[k]!) max[k] = v;
      }
    }
  }
  return { min, max };
}

/** Merges coincident vertices so edge topology can be checked. Exporters
 * (and OpenCASCADE tessellation per face) duplicate vertices along seams. */
function weld(part: RawPart, eps: number): WeldedPart {
  const src = part.positions;
  const vertexCount = Math.floor(src.length / 3);
  const triIdx = part.indices ?? Array.from({ length: vertexCount - (vertexCount % 3) }, (_, i) => i);
  const map = new Map<string, number>();
  const remap = new Int32Array(vertexCount).fill(-1);
  const out: number[] = [];
  const inv = 1 / eps;
  for (let i = 0; i < vertexCount; i++) {
    const x = src[i * 3]!;
    const y = src[i * 3 + 1]!;
    const z = src[i * 3 + 2]!;
    const key = `${Math.round(x * inv)},${Math.round(y * inv)},${Math.round(z * inv)}`;
    let idx = map.get(key);
    if (idx === undefined) {
      idx = out.length / 3;
      map.set(key, idx);
      out.push(x, y, z);
    }
    remap[i] = idx;
  }
  const indices = new Uint32Array(triIdx.length - (triIdx.length % 3));
  for (let i = 0; i < indices.length; i++) indices[i] = remap[triIdx[i]!]!;
  return { name: part.name, positions: Float32Array.from(out), indices };
}

class UnionFind {
  private parent: Int32Array;
  constructor(n: number) {
    this.parent = new Int32Array(n);
    for (let i = 0; i < n; i++) this.parent[i] = i;
  }
  find(a: number): number {
    while (this.parent[a] !== a) {
      this.parent[a] = this.parent[this.parent[a]!]!;
      a = this.parent[a]!;
    }
    return a;
  }
  union(a: number, b: number) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[ra] = rb;
  }
}

export interface PartStats {
  name: string;
  triangles: number;
  vertices: number;
  bodies: number;
  volume: number;
  signedVolume: number;
  surfaceArea: number;
  openEdges: number;
  nonManifoldEdges: number;
  inconsistentEdges: number;
  degenerateTriangles: number;
  bboxMin: Vec3;
  bboxMax: Vec3;
}

export function partStats(p: WeldedPart, areaEps: number): PartStats {
  const pos = p.positions;
  const idx = p.indices;
  const nv = pos.length / 3;
  const nt = idx.length / 3;
  const edges = new Map<number, number>(); // undirected edge -> use count
  const directed = new Map<number, number>(); // undirected edge -> sum of orientation (+1/-1)
  const uf = new UnionFind(nv);
  let signedVolume = 0;
  let area = 0;
  let degenerate = 0;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];

  for (let t = 0; t < nt; t++) {
    const a = idx[t * 3]!;
    const b = idx[t * 3 + 1]!;
    const c = idx[t * 3 + 2]!;
    const ax = pos[a * 3]!,
      ay = pos[a * 3 + 1]!,
      az = pos[a * 3 + 2]!;
    const bx = pos[b * 3]!,
      by = pos[b * 3 + 1]!,
      bz = pos[b * 3 + 2]!;
    const cx = pos[c * 3]!,
      cy = pos[c * 3 + 1]!,
      cz = pos[c * 3 + 2]!;
    for (const [x, y, z] of [
      [ax, ay, az],
      [bx, by, bz],
      [cx, cy, cz],
    ] as Vec3[]) {
      if (x < min[0]) min[0] = x;
      if (y < min[1]) min[1] = y;
      if (z < min[2]) min[2] = z;
      if (x > max[0]) max[0] = x;
      if (y > max[1]) max[1] = y;
      if (z > max[2]) max[2] = z;
    }
    // Cross product of edges gives twice the triangle area.
    const ux = bx - ax,
      uy = by - ay,
      uz = bz - az;
    const vx = cx - ax,
      vy = cy - ay,
      vz = cz - az;
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx;
    const triArea = 0.5 * Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (a === b || b === c || a === c || triArea < areaEps) {
      degenerate++;
      continue;
    }
    area += triArea;
    // Signed tetrahedron volume against the origin; sums to the enclosed volume for closed meshes.
    signedVolume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    uf.union(a, b);
    uf.union(b, c);
    for (const [u, v] of [
      [a, b],
      [b, c],
      [c, a],
    ] as [number, number][]) {
      const lo = u < v ? u : v;
      const hi = u < v ? v : u;
      const key = lo * nv + hi;
      edges.set(key, (edges.get(key) ?? 0) + 1);
      directed.set(key, (directed.get(key) ?? 0) + (u < v ? 1 : -1));
    }
  }

  let open = 0;
  let nonManifold = 0;
  let inconsistent = 0;
  for (const [key, count] of edges) {
    if (count === 1) open++;
    else if (count > 2) nonManifold++;
    else if (directed.get(key) !== 0) inconsistent++;
  }
  const roots = new Set<number>();
  for (let t = 0; t < nt; t++) roots.add(uf.find(idx[t * 3]!));

  return {
    name: p.name,
    triangles: nt,
    vertices: nv,
    bodies: roots.size,
    volume: Math.abs(signedVolume),
    signedVolume,
    surfaceArea: area,
    openEdges: open,
    nonManifoldEdges: nonManifold,
    inconsistentEdges: inconsistent,
    degenerateTriangles: degenerate,
    bboxMin: min,
    bboxMax: max,
  };
}

/** Binary preview: "CDM1" | u32 headerLen | JSON header (padded to 4) | f32 positions | u32 indices. */
export function encodePreview(parts: WeldedPart[]): Buffer {
  let vOff = 0;
  let iOff = 0;
  const header = {
    v: 1,
    parts: parts.map((p) => {
      const h = { name: p.name, vertexOffset: vOff, vertexCount: p.positions.length / 3, indexOffset: iOff, indexCount: p.indices.length };
      vOff += h.vertexCount;
      iOff += h.indexCount;
      return h;
    }),
  };
  let json = Buffer.from(JSON.stringify(header), 'utf8');
  const pad = (4 - (json.length % 4)) % 4;
  if (pad) json = Buffer.concat([json, Buffer.alloc(pad, 0x20)]);
  const head = Buffer.alloc(8);
  head.write('CDM1', 0, 'latin1');
  head.writeUInt32LE(json.length, 4);
  const pos = new Float32Array(vOff * 3);
  const ind = new Uint32Array(iOff);
  let pv = 0;
  let pi = 0;
  for (const p of parts) {
    pos.set(p.positions, pv * 3);
    ind.set(p.indices, pi);
    pv += p.positions.length / 3;
    pi += p.indices.length;
  }
  return Buffer.concat([head, json, Buffer.from(pos.buffer), Buffer.from(ind.buffer)]);
}

const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;

export interface MeshAnalysisOptions {
  analyzer: string;
  outDir: string;
  /** 'file' when the format carries units (STEP, 3MF), 'assumed' for STL/OBJ. */
  unitsSource: 'file' | 'assumed';
  /** Factor to convert source coordinates to millimetres. */
  toMm: number;
  /** STEP/IGES volume comes from tessellation, which is approximate. */
  volumeApproximate: boolean;
  extraIssues?: Issue[];
}

/** Codes that need an engineer before a firm or instant price. */
const REVIEW_CODES = new Set(['mesh_not_watertight', 'mesh_non_manifold', 'units_suspicious_scale', 'too_many_triangles_preview']);

export async function analyzeMeshParts(raw: RawPart[], opts: MeshAnalysisOptions): Promise<AnalysisResult> {
  const issues: Issue[] = [...(opts.extraIssues ?? [])];
  const totalTris = raw.reduce((s, p) => s + Math.floor((p.indices?.length ?? p.positions.length / 3) / 3), 0);
  if (totalTris === 0) {
    issues.push({ code: 'mesh_empty', severity: 'error', message: 'No geometry was found in this file.' });
    return {
      analyzer: opts.analyzer,
      analyzerVersion: MESH_ANALYZER_VERSION,
      readiness: 'UNABLE_TO_PROCESS',
      metrics: {},
      issues,
      artifacts: [],
    };
  }
  if (totalTris > ANALYSIS_MAX_TRIANGLES) {
    issues.push({
      code: 'mesh_too_large',
      severity: 'error',
      message: `This mesh has ${totalTris.toLocaleString('en')} triangles. Please export at a lower resolution (under ${(ANALYSIS_MAX_TRIANGLES / 1e6).toFixed(0)} million) or send a STEP file.`,
    });
    return {
      analyzer: opts.analyzer,
      analyzerVersion: MESH_ANALYZER_VERSION,
      readiness: 'UNABLE_TO_PROCESS',
      metrics: { triangles: totalTris },
      issues,
      artifacts: [],
    };
  }

  // Normalise to millimetres for every measurement and the preview. The
  // customer's original file is never modified; this is a measuring copy.
  const scaled: RawPart[] =
    opts.toMm === 1 ? raw : raw.map((p) => ({ ...p, positions: Float32Array.from(p.positions, (v) => v * opts.toMm) }));
  const box = bboxOf(scaled);
  const diag = Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]) || 1;
  const eps = Math.max(diag * 1e-7, 1e-9);
  const areaEps = (diag * 1e-9) ** 2;

  const welded = scaled.map((p) => weld(p, eps));
  const stats = welded.map((p) => partStats(p, areaEps));

  const sum = (f: (s: PartStats) => number) => stats.reduce((s, x) => s + f(x), 0);
  const size: Vec3 = [box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]];
  const openEdges = sum((s) => s.openEdges);
  const nonManifold = sum((s) => s.nonManifoldEdges);
  const inconsistent = sum((s) => s.inconsistentEdges);
  const degenerate = sum((s) => s.degenerateTriangles);
  const bodies = sum((s) => s.bodies);
  const watertight = openEdges === 0 && nonManifold === 0;
  const inverted = stats.some((s) => s.signedVolume < 0 && s.openEdges === 0);

  if (!watertight && openEdges > 0) {
    issues.push({
      code: 'mesh_not_watertight',
      severity: 'warning',
      message: `The model has ${openEdges.toLocaleString('en')} open edges (holes in the surface). Volume cannot be measured reliably until it is closed.`,
    });
  }
  if (nonManifold > 0) {
    issues.push({
      code: 'mesh_non_manifold',
      severity: 'warning',
      message: `${nonManifold.toLocaleString('en')} edges are shared by more than two faces (non-manifold geometry).`,
    });
  }
  if (inconsistent > 0) {
    issues.push({
      code: 'mesh_inconsistent_winding',
      severity: 'warning',
      message: 'Some faces point the wrong way (inconsistent winding). Most slicers repair this automatically.',
    });
  }
  if (inverted) {
    issues.push({
      code: 'mesh_inverted_normals',
      severity: 'warning',
      message: 'Surface normals appear to point inwards. This is usually repaired automatically before printing.',
    });
  }
  if (degenerate > 0) {
    issues.push({
      code: 'mesh_degenerate_triangles',
      severity: 'advisory',
      message: `${degenerate.toLocaleString('en')} zero-area triangles were ignored.`,
    });
  }
  if (welded.length > 1) {
    issues.push({
      code: 'assembly_parts',
      severity: 'advisory',
      message: `This file is an assembly of ${welded.length} parts. Tell us which parts to quote and how many of each.`,
    });
  }
  if (bodies > welded.length) {
    issues.push({
      code: 'mesh_multiple_bodies',
      severity: 'warning',
      message: `This file contains ${bodies} separate bodies. Confirm whether they are one part or several parts to be made separately.`,
    });
  }
  const maxDim = Math.max(...size);
  if (opts.unitsSource === 'assumed') {
    if (maxDim < 3 || maxDim > 3000) {
      issues.push({
        code: 'units_suspicious_scale',
        severity: 'warning',
        message: `Read as millimetres, the part is ${round(size[0], 2)} x ${round(size[1], 2)} x ${round(size[2], 2)} mm. That looks unusual; please confirm the units (the file may be in inches or metres).`,
      });
    } else {
      issues.push({
        code: 'units_assumed_mm',
        severity: 'advisory',
        message: 'This format has no units. We read it as millimetres; change the units if that is wrong.',
      });
    }
  }
  if (opts.volumeApproximate) {
    issues.push({
      code: 'volume_from_tessellation',
      severity: 'advisory',
      message: 'Volume is measured on a fine triangle mesh of your CAD model, so it is approximate (typically within 1%).',
    });
  }
  issues.push({
    code: 'wall_thickness_not_checked',
    severity: 'advisory',
    message: 'Wall thickness and small features are not checked automatically yet. Our engineers check them before production.',
  });

  const artifacts: ArtifactOut[] = [];
  if (totalTris <= PREVIEW_MAX_TRIANGLES) {
    await writeFile(path.join(opts.outDir, 'mesh.cdm'), encodePreview(welded));
    artifacts.push({ kind: 'mesh', fileName: 'mesh.cdm', contentType: 'application/octet-stream' });
  } else {
    issues.push({
      code: 'too_many_triangles_preview',
      severity: 'advisory',
      message: 'The model is too detailed for an in-browser preview. It was still measured.',
    });
  }

  return {
    analyzer: opts.analyzer,
    analyzerVersion: MESH_ANALYZER_VERSION,
    readiness: readinessFrom(issues, REVIEW_CODES),
    metrics: {
      units: 'mm',
      unitsSource: opts.unitsSource,
      triangles: totalTris,
      bodies,
      partCount: welded.length,
      bboxMm: { min: box.min.map((v) => round(v)), max: box.max.map((v) => round(v)), size: size.map((v) => round(v)) },
      volumeMm3:
        watertight || opts.volumeApproximate
          ? round(
              sum((s) => s.volume),
              2,
            )
          : null,
      volumeIfClosedMm3: round(
        sum((s) => s.volume),
        2,
      ),
      volumeApproximate: opts.volumeApproximate,
      surfaceAreaMm2: round(
        sum((s) => s.surfaceArea),
        2,
      ),
      watertight,
      openEdges,
      nonManifoldEdges: nonManifold,
      inconsistentEdges: inconsistent,
      degenerateTriangles: degenerate,
      invertedNormals: inverted,
      parts: stats.slice(0, 300).map((s) => ({
        name: s.name,
        triangles: s.triangles,
        bodies: s.bodies,
        sizeMm: [s.bboxMax[0] - s.bboxMin[0], s.bboxMax[1] - s.bboxMin[1], s.bboxMax[2] - s.bboxMin[2]].map((v) => round(v)),
        volumeMm3: round(s.volume, 2),
        watertight: s.openEdges === 0 && s.nonManifoldEdges === 0,
      })),
    },
    issues,
    artifacts,
  };
}
