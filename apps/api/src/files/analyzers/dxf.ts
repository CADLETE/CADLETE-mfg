import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { AnalysisResult, AnalyzerInput, Issue } from './types';
import { AnalysisFailure, readinessFrom } from './types';

export const DXF_ANALYZER_VERSION = '1.0.0';

type P = [number, number];
type Kind = 'cut' | 'bend' | 'etch';
interface Path2 {
  pts: P[];
  closed: boolean;
  length: number;
  kind: Kind;
  /** For circles: exact radius, used for smallest-hole checks. */
  radius?: number;
}

/** $INSUNITS -> millimetres. 0 = unitless (assumed mm). */
const INSUNITS_MM: Record<number, number> = {
  1: 25.4,
  2: 304.8,
  4: 1,
  5: 10,
  6: 1000,
  8: 0.0000254,
  9: 0.0254,
  10: 914.4,
  12: 0.000001,
  13: 0.001,
  14: 100,
};

const CHORD_TOL = 0.02; // mm, preview / area sampling accuracy
const JOIN_TOL = 0.02; // mm, endpoints closer than this are treated as connected

type Xf = { a: number; b: number; c: number; d: number; tx: number; ty: number }; // [a c tx; b d ty]
const IDENT: Xf = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
const apply = (m: Xf, p: P): P => [m.a * p[0] + m.c * p[1] + m.tx, m.b * p[0] + m.d * p[1] + m.ty];
const compose = (outer: Xf, inner: Xf): Xf => ({
  a: outer.a * inner.a + outer.c * inner.b,
  b: outer.b * inner.a + outer.d * inner.b,
  c: outer.a * inner.c + outer.c * inner.d,
  d: outer.b * inner.c + outer.d * inner.d,
  tx: outer.a * inner.tx + outer.c * inner.ty + outer.tx,
  ty: outer.b * inner.tx + outer.d * inner.ty + outer.ty,
});
const scaleOf = (m: Xf) => Math.sqrt(Math.abs(m.a * m.d - m.b * m.c));

function arcSegments(r: number, sweep: number): number {
  if (r <= 0) return 1;
  const step = 2 * Math.acos(Math.max(-1, 1 - Math.min(CHORD_TOL / r, 1)));
  return Math.min(720, Math.max(4, Math.ceil(Math.abs(sweep) / (step || 0.1))));
}

function sampleArc(cx: number, cy: number, r: number, start: number, sweep: number): P[] {
  const n = arcSegments(r, sweep);
  const pts: P[] = [];
  for (let i = 0; i <= n; i++) {
    const t = start + (sweep * i) / n;
    pts.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]);
  }
  return pts;
}

const polyLen = (pts: P[], closed: boolean) => {
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
  if (closed && pts.length > 1) l += Math.hypot(pts[0]![0] - pts.at(-1)![0], pts[0]![1] - pts.at(-1)![1]);
  return l;
};

/** De Boor evaluation of a (non-rational) B-spline. */
function sampleSpline(ctrl: P[], knots: number[], degree: number, samples: number): P[] {
  const n = ctrl.length - 1;
  if (knots.length !== n + degree + 2) return ctrl;
  const lo = knots[degree]!;
  const hi = knots[n + 1]!;
  const out: P[] = [];
  for (let s = 0; s <= samples; s++) {
    const u = lo + ((hi - lo) * s) / samples;
    let k = degree;
    while (k < n && u >= knots[k + 1]!) k++;
    const d: P[] = [];
    for (let j = 0; j <= degree; j++) d.push([...ctrl[j + k - degree]!] as P);
    for (let r = 1; r <= degree; r++) {
      for (let j = degree; j >= r; j--) {
        const i = j + k - degree;
        const denom = knots[i + degree - r + 1]! - knots[i]!;
        const alpha = denom === 0 ? 0 : (u - knots[i]!) / denom;
        d[j] = [(1 - alpha) * d[j - 1]![0] + alpha * d[j]![0], (1 - alpha) * d[j - 1]![1] + alpha * d[j]![1]];
      }
    }
    out.push(d[degree]!);
  }
  return out;
}

type Ent = Record<string, any>;

interface Counters {
  text: number;
  dimensions: number;
  ignored: Record<string, number>;
  arrays: number;
}

function layerKind(layer: unknown): Kind {
  const l = String(layer ?? '');
  if (/bend|fold/i.test(l)) return 'bend';
  if (/etch|engrav|mark|scribe/i.test(l)) return 'etch';
  return 'cut';
}

function flatten(
  ents: Ent[],
  blocks: Record<string, { entities?: Ent[]; position?: { x: number; y: number } }>,
  xf: Xf,
  toMm: number,
  out: Path2[],
  counters: Counters,
  depth: number,
) {
  const s = scaleOf(xf);
  for (const e of ents) {
    const kind = layerKind(e.layer);
    const mirror = e.extrusionDirectionZ === -1 || e.extrusionDirection?.z === -1; // OCS (0,0,-1) mirrors X
    const px = (x: number) => (mirror ? -x : x);
    const T = (x: number, y: number): P => {
      const p = apply(xf, [px(x), y]);
      return [p[0] * toMm, p[1] * toMm];
    };
    switch (e.type) {
      case 'LINE': {
        const [a, b] = e.vertices ?? [];
        if (!a || !b) break;
        const pts = [T(a.x, a.y), T(b.x, b.y)];
        out.push({ pts, closed: false, length: polyLen(pts, false), kind });
        break;
      }
      case 'LWPOLYLINE':
      case 'POLYLINE': {
        if (e.is3dPolygonMesh || e.isPolyfaceMesh) {
          counters.ignored['3D mesh'] = (counters.ignored['3D mesh'] ?? 0) + 1;
          break;
        }
        const vs: Ent[] = e.vertices ?? [];
        if (vs.length < 2) break;
        const closed = !!e.shape;
        const pts: P[] = [];
        let length = 0;
        const segCount = closed ? vs.length : vs.length - 1;
        for (let i = 0; i < segCount; i++) {
          const v1 = vs[i]!;
          const v2 = vs[(i + 1) % vs.length]!;
          const bulge = mirror ? -(v1.bulge ?? 0) : (v1.bulge ?? 0);
          const p1: P = [px(v1.x), v1.y];
          const p2: P = [px(v2.x), v2.y];
          if (!bulge) {
            if (i === 0) pts.push(p1);
            pts.push(p2);
            length += Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
            continue;
          }
          // Bulge = tan(theta/4); centre lies on the left normal of the chord.
          const dx = p2[0] - p1[0];
          const dy = p2[1] - p1[1];
          const chord = Math.hypot(dx, dy);
          if (chord === 0) continue;
          const theta = 4 * Math.atan(bulge);
          const r = Math.abs((chord * (1 + bulge * bulge)) / (4 * bulge));
          const h = (chord * (1 - bulge * bulge)) / (4 * bulge);
          const cx = (p1[0] + p2[0]) / 2 + (-dy / chord) * h;
          const cy = (p1[1] + p2[1]) / 2 + (dx / chord) * h;
          const start = Math.atan2(p1[1] - cy, p1[0] - cx);
          const arc = sampleArc(cx, cy, r, start, theta);
          if (i === 0) pts.push(arc[0]!);
          pts.push(...arc.slice(1));
          length += r * Math.abs(theta);
        }
        const tp = pts.map((p) => {
          const q = apply(xf, p);
          return [q[0] * toMm, q[1] * toMm] as P;
        });
        if (closed && tp.length > 1) {
          const f = tp[0]!;
          const l = tp.at(-1)!;
          if (Math.hypot(f[0] - l[0], f[1] - l[1]) < 1e-9) tp.pop();
        }
        out.push({ pts: tp, closed, length: length * s * toMm, kind });
        break;
      }
      case 'CIRCLE': {
        if (!e.center || !(e.radius > 0)) break;
        const c = apply(xf, [px(e.center.x), e.center.y]);
        const r = e.radius * s;
        const pts = sampleArc(c[0], c[1], r, 0, 2 * Math.PI)
          .slice(0, -1)
          .map((p) => [p[0] * toMm, p[1] * toMm] as P);
        out.push({ pts, closed: true, length: 2 * Math.PI * r * toMm, kind, radius: r * toMm });
        break;
      }
      case 'ARC': {
        if (!e.center || !(e.radius > 0)) break;
        let start = e.startAngle ?? 0;
        let end = e.endAngle ?? 0;
        if (mirror) [start, end] = [Math.PI - end, Math.PI - start];
        let sweep = end - start;
        if (sweep <= 0) sweep += 2 * Math.PI;
        const local = sampleArc(px(e.center.x), e.center.y, e.radius, start, sweep);
        const pts = local.map((p) => {
          const q = apply(xf, p);
          return [q[0] * toMm, q[1] * toMm] as P;
        });
        out.push({ pts, closed: false, length: e.radius * sweep * s * toMm, kind });
        break;
      }
      case 'ELLIPSE': {
        if (!e.center || !e.majorAxisEndPoint) break;
        const mx = e.majorAxisEndPoint.x;
        const my = e.majorAxisEndPoint.y;
        const ratio = e.axisRatio ?? 1;
        const t0 = e.startAngle ?? 0;
        let t1 = e.endAngle ?? 2 * Math.PI;
        if (t1 <= t0) t1 += 2 * Math.PI;
        const full = Math.abs(t1 - t0 - 2 * Math.PI) < 1e-6;
        const n = Math.max(32, Math.ceil(((t1 - t0) / (2 * Math.PI)) * 256));
        const local: P[] = [];
        for (let i = 0; i <= n; i++) {
          const t = t0 + ((t1 - t0) * i) / n;
          local.push([
            px(e.center.x + Math.cos(t) * mx - Math.sin(t) * ratio * my),
            e.center.y + Math.cos(t) * my + Math.sin(t) * ratio * mx,
          ]);
        }
        let pts = local.map((p) => {
          const q = apply(xf, p);
          return [q[0] * toMm, q[1] * toMm] as P;
        });
        if (full) pts = pts.slice(0, -1);
        out.push({ pts, closed: full, length: polyLen(pts, full), kind });
        break;
      }
      case 'SPLINE': {
        const ctrl: P[] = (e.controlPoints ?? []).map((p: Ent) => [px(p.x), p.y] as P);
        let local: P[];
        if (ctrl.length >= 2 && Array.isArray(e.knotValues) && e.degreeOfSplineCurve) {
          local = sampleSpline(ctrl, e.knotValues, e.degreeOfSplineCurve, Math.max(64, ctrl.length * 16));
        } else {
          local = (e.fitPoints ?? []).map((p: Ent) => [px(p.x), p.y] as P);
        }
        if (local.length < 2) break;
        let pts = local.map((p) => {
          const q = apply(xf, p);
          return [q[0] * toMm, q[1] * toMm] as P;
        });
        const closed = !!e.closed || Math.hypot(pts[0]![0] - pts.at(-1)![0], pts[0]![1] - pts.at(-1)![1]) < JOIN_TOL;
        if (closed && pts.length > 2 && Math.hypot(pts[0]![0] - pts.at(-1)![0], pts[0]![1] - pts.at(-1)![1]) < JOIN_TOL)
          pts = pts.slice(0, -1);
        out.push({ pts, closed, length: polyLen(pts, closed), kind });
        break;
      }
      case 'INSERT': {
        const blk = blocks[e.name];
        if (!blk?.entities || depth > 8) break;
        if ((e.columnCount ?? 1) > 1 || (e.rowCount ?? 1) > 1) counters.arrays++;
        const rot = ((e.rotation ?? 0) * Math.PI) / 180;
        const sx = e.xScale ?? 1;
        const sy = e.yScale ?? 1;
        const base = blk.position ?? { x: 0, y: 0 };
        const pos = e.position ?? { x: 0, y: 0 };
        // local = R * S * (p - base) + pos
        const cos = Math.cos(rot);
        const sin = Math.sin(rot);
        const local: Xf = {
          a: cos * sx,
          b: sin * sx,
          c: -sin * sy,
          d: cos * sy,
          tx: pos.x - (cos * sx * base.x - sin * sy * base.y),
          ty: pos.y - (sin * sx * base.x + cos * sy * base.y),
        };
        flatten(blk.entities, blocks, compose(xf, local), toMm, out, counters, depth + 1);
        break;
      }
      case 'TEXT':
      case 'MTEXT':
      case 'ATTDEF':
        counters.text++;
        break;
      case 'DIMENSION':
        counters.dimensions++;
        break;
      default:
        counters.ignored[e.type] = (counters.ignored[e.type] ?? 0) + 1;
    }
  }
}

/** Joins open segments end-to-end into contours (exporters often write a
 * closed outline as many loose LINE/ARC entities). */
function chain(open: Path2[]): Path2[] {
  const used = new Array(open.length).fill(false);
  const key = (p: P) => `${Math.round(p[0] / JOIN_TOL)},${Math.round(p[1] / JOIN_TOL)}`;
  const index = new Map<string, number[]>();
  const add = (p: P, i: number) => {
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        const k = `${Math.round(p[0] / JOIN_TOL) + dx},${Math.round(p[1] / JOIN_TOL) + dy}`;
        const list = index.get(k);
        if (list) list.push(i);
        else index.set(k, [i]);
      }
  };
  open.forEach((s, i) => {
    add(s.pts[0]!, i);
    add(s.pts.at(-1)!, i);
  });
  const near = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= JOIN_TOL;
  const result: Path2[] = [];
  for (let i = 0; i < open.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    const seed = open[i]!;
    let pts = [...seed.pts];
    let length = seed.length;
    let grew = true;
    while (grew) {
      grew = false;
      const tail = pts.at(-1)!;
      for (const j of index.get(key(tail)) ?? []) {
        if (used[j] || open[j]!.kind !== seed.kind) continue;
        const s = open[j]!;
        if (near(s.pts[0]!, tail)) pts = pts.concat(s.pts.slice(1));
        else if (near(s.pts.at(-1)!, tail)) pts = pts.concat([...s.pts].reverse().slice(1));
        else continue;
        used[j] = true;
        length += s.length;
        grew = true;
        break;
      }
      if (!grew) {
        const head = pts[0]!;
        for (const j of index.get(key(head)) ?? []) {
          if (used[j] || open[j]!.kind !== seed.kind) continue;
          const s = open[j]!;
          if (near(s.pts.at(-1)!, head)) pts = s.pts.slice(0, -1).concat(pts);
          else if (near(s.pts[0]!, head)) pts = [...s.pts].reverse().slice(0, -1).concat(pts);
          else continue;
          used[j] = true;
          length += s.length;
          grew = true;
          break;
        }
      }
    }
    const closed = pts.length > 2 && near(pts[0]!, pts.at(-1)!);
    if (closed) pts = pts.slice(0, -1);
    result.push({ pts, closed, length, kind: seed.kind });
  }
  return result;
}

const shoelace = (pts: P[]) => {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
};

function bbox(pts: P[]) {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return { x0, y0, x1, y1 };
}

function pointInPolygon(p: P, poly: P[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1] || 1e-30) + a[0]) inside = !inside;
  }
  return inside;
}

const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;

const REVIEW_CODES = new Set(['dxf_open_contours', 'units_suspicious_scale', 'dxf_text_entities']);

export async function analyzeDxf(input: AnalyzerInput): Promise<AnalysisResult> {
  const buf = await readFile(input.inputPath);
  if (buf.subarray(0, 18).toString('latin1') === 'AutoCAD Binary DXF') {
    throw new AnalysisFailure('dxf_binary', 'Binary DXF is not supported. Please save the drawing as an ASCII DXF.');
  }
  const require = createRequire(import.meta.url);
  const DxfParser = require('dxf-parser') as new () => { parseSync: (s: string) => Ent };
  let doc: Ent;
  try {
    doc = new DxfParser().parseSync(buf.toString('utf8'));
  } catch (err) {
    throw new AnalysisFailure(
      'dxf_parse',
      `We could not read this DXF (${(err as Error).message.slice(0, 120)}). Try re-exporting it as DXF R2013 or R2018.`,
    );
  }
  const insUnits = Number(doc?.header?.$INSUNITS ?? 0);
  const toMm = INSUNITS_MM[insUnits] ?? 1;
  const unitsSource = INSUNITS_MM[insUnits] ? 'file' : 'assumed';

  const counters: Counters = { text: 0, dimensions: 0, ignored: {}, arrays: 0 };
  const raw: Path2[] = [];
  flatten(doc?.entities ?? [], doc?.blocks ?? {}, IDENT, toMm, raw, counters, 0);

  const issues: Issue[] = [];
  const cutRaw = raw.filter((p) => p.kind === 'cut' && p.pts.length > 0);
  if (cutRaw.length === 0) {
    issues.push({ code: 'dxf_empty', severity: 'error', message: 'No cutting geometry was found in this DXF.' });
    return {
      analyzer: 'dxf',
      analyzerVersion: DXF_ANALYZER_VERSION,
      readiness: 'UNABLE_TO_PROCESS',
      metrics: { counters },
      issues,
      artifacts: [],
    };
  }

  const closedIn = raw.filter((p) => p.closed);
  const contours = closedIn.concat(chain(raw.filter((p) => !p.closed)));
  const cut = contours.filter((c) => c.kind === 'cut');
  const closed = cut.filter((c) => c.closed && c.pts.length >= 3);
  const openCut = cut.filter((c) => !c.closed);

  // Nesting depth decides material vs hole: even depth = material, odd = hole.
  const info = closed.map((c) => ({ c, area: c.radius ? Math.PI * c.radius * c.radius : shoelace(c.pts), box: bbox(c.pts), depth: 0 }));
  info.sort((a, b) => b.area - a.area);
  for (let i = 0; i < info.length; i++) {
    const inner = info[i]!;
    for (let j = 0; j < i; j++) {
      const outer = info[j]!;
      const b = outer.box;
      const ib = inner.box;
      if (ib.x0 < b.x0 || ib.y0 < b.y0 || ib.x1 > b.x1 || ib.y1 > b.y1) continue;
      if (pointInPolygon(inner.c.pts[0]!, outer.c.pts)) inner.depth++;
    }
  }
  const outerCount = info.filter((i) => i.depth === 0).length;
  const holes = info.filter((i) => i.depth % 2 === 1);
  const netArea = info.reduce((s, i) => s + (i.depth % 2 === 0 ? i.area : -i.area), 0);
  const holeRadii = holes.map((h) => h.c.radius).filter((r): r is number => typeof r === 'number');
  const allPts = cut.flatMap((c) => c.pts);
  const box = bbox(allPts);
  const size: [number, number] = [box.x1 - box.x0, box.y1 - box.y0];
  const cutLength = cut.reduce((s, c) => s + c.length, 0);
  const bends = contours.filter((c) => c.kind === 'bend').length;
  const etchLength = contours.filter((c) => c.kind === 'etch').reduce((s, c) => s + c.length, 0);

  if (openCut.length > 0) {
    issues.push({
      code: 'dxf_open_contours',
      severity: 'warning',
      message: `${openCut.length} cut path${openCut.length > 1 ? 's are' : ' is'} not closed. A part with a gap in its outline cannot be cut out cleanly; an engineer will check it.`,
    });
  }
  if (counters.text > 0) {
    issues.push({
      code: 'dxf_text_entities',
      severity: 'warning',
      message: `${counters.text} text item${counters.text > 1 ? 's' : ''} found. Text is not cut unless converted to outlines; tell us if it should be engraved instead.`,
    });
  }
  if (counters.dimensions > 0) {
    issues.push({ code: 'dxf_dimensions_ignored', severity: 'advisory', message: 'Dimension annotations were ignored for cutting.' });
  }
  if (bends > 0) {
    issues.push({
      code: 'dxf_bend_lines',
      severity: 'advisory',
      message: `${bends} bend line${bends > 1 ? 's' : ''} found on a bend layer. Bending is priced by an engineer.`,
    });
  }
  if (etchLength > 0) {
    issues.push({
      code: 'dxf_etch_paths',
      severity: 'advisory',
      message: 'Engraving/etching paths found; they are excluded from the cut length.',
    });
  }
  if (outerCount > 1) {
    issues.push({
      code: 'dxf_multiple_parts',
      severity: 'advisory',
      message: `This drawing contains ${outerCount} separate parts. The quantity you enter applies to the whole drawing (one set).`,
    });
  }
  const maxDim = Math.max(...size);
  if (unitsSource === 'assumed') {
    if (maxDim < 3 || maxDim > 3000) {
      issues.push({
        code: 'units_suspicious_scale',
        severity: 'warning',
        message: `Read as millimetres, the drawing is ${round(size[0], 2)} x ${round(size[1], 2)} mm. Please confirm the units.`,
      });
    } else {
      issues.push({
        code: 'units_assumed_mm',
        severity: 'advisory',
        message: 'The DXF does not declare units, so we read it as millimetres. Change the units if that is wrong.',
      });
    }
  }
  const ignoredTypes = Object.entries(counters.ignored);
  if (ignoredTypes.length) {
    issues.push({
      code: 'dxf_ignored_entities',
      severity: 'advisory',
      message: `Ignored entities: ${ignoredTypes.map(([t, n]) => `${t} (${n})`).join(', ')}.`,
    });
  }

  // Preview: normalised paths, decimated to keep the payload small.
  const budget = 150_000;
  const totalPts = contours.reduce((s, c) => s + c.pts.length, 0);
  const stride = totalPts > budget ? Math.ceil(totalPts / budget) : 1;
  const preview = {
    v: 1,
    units: 'mm',
    bbox: [round(box.x0), round(box.y0), round(box.x1), round(box.y1)],
    paths: contours.map((c) => ({
      kind: c.kind === 'cut' && !c.closed ? 'open' : c.kind,
      closed: c.closed,
      pts: c.pts.filter((_, i) => i % stride === 0 || i === c.pts.length - 1).map((p) => [round(p[0], 2), round(p[1], 2)]),
    })),
  };
  await writeFile(path.join(input.outDir, 'drawing.json'), JSON.stringify(preview));

  return {
    analyzer: 'dxf',
    analyzerVersion: DXF_ANALYZER_VERSION,
    readiness: readinessFrom(issues, REVIEW_CODES),
    metrics: {
      units: 'mm',
      unitsSource,
      insUnits,
      bboxMm: { min: [round(box.x0), round(box.y0)], max: [round(box.x1), round(box.y1)], size: size.map((v) => round(v)) },
      cutLengthMm: round(cutLength, 2),
      pierceCount: closed.length + openCut.length,
      closedContours: closed.length,
      openContours: openCut.length,
      separateParts: outerCount,
      holes: holes.length,
      smallestHoleDiaMm: holeRadii.length ? round(Math.min(...holeRadii) * 2) : null,
      netAreaMm2: round(netArea, 2),
      bendLines: bends,
      etchLengthMm: round(etchLength, 2),
      textEntities: counters.text,
    },
    issues,
    artifacts: [{ kind: 'drawing2d', fileName: 'drawing.json', contentType: 'application/json' }],
  };
}
