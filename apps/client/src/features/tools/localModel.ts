/**
 * Reads a 3D file in the visitor's browser and turns it into the "CDM1" mesh
 * the 3D studio already draws for uploaded files. Nothing leaves the browser:
 * STL, OBJ and 3MF are read with three.js loaders; STEP and IGES with
 * OpenCASCADE (WebAssembly) in a web worker so the page stays responsive.
 */

export const MODEL_EXTENSIONS = ['step', 'stp', 'iges', 'igs', 'stl', 'obj', '3mf'] as const;
export const MAX_MODEL_MB = 150;

export interface RawPart {
  name: string;
  positions: Float32Array;
  indices: Uint32Array;
}

export interface LocalModel {
  buffer: ArrayBuffer;
  parts: number;
  triangles: number;
  /** Shown when the format carries no units. */
  unitsNote: string | null;
  formatLabel: string;
  /** The same measurements the server analyzer reports, for the studio's info panel. */
  metrics: Record<string, unknown>;
}

const LABEL: Record<string, string> = {
  step: 'STEP',
  stp: 'STEP',
  iges: 'IGES',
  igs: 'IGES',
  stl: 'STL',
  obj: 'OBJ',
  '3mf': '3MF',
};

export const extOf = (name: string) => name.split('.').pop()?.toLowerCase() ?? '';

/** Packs parts into CDM1: "CDM1", u32 header length, JSON header (padded to 4 bytes), f32 positions, u32 indices. */
export function encodeCdm(parts: RawPart[]): ArrayBuffer {
  let v = 0;
  let ix = 0;
  const header = {
    parts: parts.map((p) => {
      const entry = { name: p.name, vertexOffset: v, vertexCount: p.positions.length / 3, indexOffset: ix, indexCount: p.indices.length };
      v += entry.vertexCount;
      ix += entry.indexCount;
      return entry;
    }),
  };
  let json = JSON.stringify(header);
  while ((8 + new TextEncoder().encode(json).length) % 4 !== 0) json += ' ';
  const head = new TextEncoder().encode(json);
  const buf = new ArrayBuffer(8 + head.length + v * 12 + ix * 4);
  const bytes = new Uint8Array(buf);
  bytes.set(new TextEncoder().encode('CDM1'), 0);
  new DataView(buf).setUint32(4, head.length, true);
  bytes.set(head, 8);
  const pos = new Float32Array(buf, 8 + head.length, v * 3);
  const ind = new Uint32Array(buf, 8 + head.length + v * 12, ix);
  let vo = 0;
  let io = 0;
  for (const p of parts) {
    pos.set(p.positions, vo * 3);
    ind.set(p.indices, io);
    vo += p.positions.length / 3;
    io += p.indices.length;
  }
  return buf;
}

/** Mesh parts from a three.js object tree, in world coordinates, with shared vertices merged. */
async function partsFromObject(root: any, fallback: string): Promise<RawPart[]> {
  const { mergeVertices } = await import('three/examples/jsm/utils/BufferGeometryUtils.js');
  root.updateMatrixWorld(true);
  const out: RawPart[] = [];
  root.traverse((o: any) => {
    if (!o.isMesh || !o.geometry?.attributes?.position) return;
    let g = o.geometry.clone();
    g.applyMatrix4(o.matrixWorld);
    for (const name of Object.keys(g.attributes)) if (name !== 'position') g.deleteAttribute(name);
    g = mergeVertices(g, 1e-5);
    const positions = Float32Array.from(g.attributes.position.array as ArrayLike<number>);
    const indices = g.index
      ? Uint32Array.from(g.index.array as ArrayLike<number>)
      : Uint32Array.from({ length: positions.length / 3 }, (_, i) => i);
    if (indices.length >= 3) out.push({ name: o.name?.trim() || `${fallback} ${out.length + 1}`, positions, indices });
  });
  return out;
}

function readBrep(format: 'step' | 'iges', data: ArrayBuffer): Promise<RawPart[]> {
  return new Promise((resolve, reject) => {
    const worker = new Worker('/workers/occt-worker.js');
    const done = (fn: () => void) => {
      worker.terminate();
      fn();
    };
    worker.onmessage = (
      ev: MessageEvent<{ ok: boolean; error?: string; meshes?: { name: string; position: Float32Array; index: Uint32Array | null }[] }>,
    ) => {
      const r = ev.data;
      if (!r.ok || !r.meshes?.length) {
        done(() =>
          reject(
            new Error(
              `We could not read solid geometry from this ${format.toUpperCase()} file. Try exporting it again (AP214 or AP242 for STEP).`,
            ),
          ),
        );
        return;
      }
      done(() =>
        resolve(
          r.meshes!.map((m) => ({
            name: m.name,
            positions: m.position,
            indices: m.index ?? Uint32Array.from({ length: m.position.length / 3 }, (_, i) => i),
          })),
        ),
      );
    };
    worker.onerror = () => done(() => reject(new Error('The 3D reader could not start in this browser.')));
    const bytes = new Uint8Array(data);
    worker.postMessage({ format, buffer: bytes }, [bytes.buffer]);
  });
}

/** Size, volume and surface of the whole model, measured from its triangles. */
export function measure(parts: RawPart[]) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let volume = 0;
  let area = 0;
  for (const p of parts) {
    const P = p.positions;
    let partVolume = 0;
    for (let t = 0; t < p.indices.length; t += 3) {
      const a = p.indices[t]! * 3;
      const b = p.indices[t + 1]! * 3;
      const c = p.indices[t + 2]! * 3;
      for (const i of [a, b, c]) {
        for (let k = 0; k < 3; k++) {
          const v = P[i + k]!;
          if (v < min[k]!) min[k] = v;
          if (v > max[k]!) max[k] = v;
        }
      }
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = [P[a]!, P[a + 1]!, P[a + 2]!, P[b]!, P[b + 1]!, P[b + 2]!, P[c]!, P[c + 1]!, P[c + 2]!];
      partVolume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
      const [ux, uy, uz, vx, vy, vz] = [bx - ax, by - ay, bz - az, cx - ax, cy - ay, cz - az];
      area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
    }
    volume += Math.abs(partVolume);
  }
  const r = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
  return {
    bboxMm: { size: [0, 1, 2].map((k) => r(max[k]! - min[k]!)) },
    volumeMm3: r(volume, 1),
    surfaceAreaMm2: r(area, 1),
    bodies: parts.length,
    triangles: parts.reduce((s, p) => s + p.indices.length / 3, 0),
  };
}

export async function readLocalModel(file: File): Promise<LocalModel> {
  const ext = extOf(file.name);
  if (!(MODEL_EXTENSIONS as readonly string[]).includes(ext)) throw new Error('Open a STEP, IGES, STL, OBJ or 3MF file.');
  if (file.size > MAX_MODEL_MB * 1024 * 1024) throw new Error(`Files up to ${MAX_MODEL_MB} MB open in the browser viewer.`);
  const data = await file.arrayBuffer();
  const stem = file.name.replace(/\.[^.]+$/, '');
  let parts: RawPart[];
  let unitsNote: string | null = null;

  if (ext === 'step' || ext === 'stp' || ext === 'iges' || ext === 'igs') {
    parts = await readBrep(ext === 'step' || ext === 'stp' ? 'step' : 'iges', data);
  } else if (ext === 'stl') {
    const { STLLoader } = await import('three/examples/jsm/loaders/STLLoader.js');
    const THREE = await import('three');
    const geometry = new STLLoader().parse(data);
    const mesh = new THREE.Mesh(geometry);
    mesh.name = stem;
    parts = await partsFromObject(mesh, stem);
    unitsNote = 'STL files carry no units. Sizes are shown as if the file is in millimeters.';
  } else if (ext === 'obj') {
    const { OBJLoader } = await import('three/examples/jsm/loaders/OBJLoader.js');
    parts = await partsFromObject(new OBJLoader().parse(new TextDecoder().decode(data)), 'Part');
    unitsNote = 'OBJ files carry no units. Sizes are shown as if the file is in millimeters.';
  } else {
    const { ThreeMFLoader } = await import('three/examples/jsm/loaders/3MFLoader.js');
    parts = await partsFromObject(new ThreeMFLoader().parse(data), 'Part');
  }

  if (!parts.length) throw new Error('No solid geometry was found in this file.');
  for (const p of parts) if (p.positions.some((n) => !Number.isFinite(n))) throw new Error('The file contains invalid coordinates.');
  const metrics = {
    ...measure(parts),
    unitsSource: unitsNote ? 'assumed' : 'file',
    // Solid models are measured on a fine tessellation, so curved volumes are close but not exact.
    volumeApproximate: !unitsNote && ext !== '3mf',
  };
  return {
    buffer: encodeCdm(parts),
    parts: parts.length,
    triangles: metrics.triangles,
    unitsNote,
    formatLabel: LABEL[ext] ?? ext.toUpperCase(),
    metrics,
  };
}
