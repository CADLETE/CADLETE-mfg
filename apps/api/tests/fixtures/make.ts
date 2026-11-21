/**
 * Synthetic CAD fixtures generated in code, so the test suite never depends on
 * (or ships) real customer files.
 */
import yazl from 'yazl';

type V = [number, number, number];

/** Axis-aligned box as 12 triangles with outward normals (CCW seen from outside). */
export function boxTriangles(sx: number, sy: number, sz: number, origin: V = [0, 0, 0], omitTop = false): V[][] {
  const [ox, oy, oz] = origin;
  const p = (x: number, y: number, z: number): V => [ox + x * sx, oy + y * sy, oz + z * sz];
  const quads: V[][] = [
    [p(0, 0, 0), p(0, 1, 0), p(1, 1, 0), p(1, 0, 0)], // bottom (-z)
    [p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)], // top (+z)
    [p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)], // front (-y)
    [p(0, 1, 0), p(0, 1, 1), p(1, 1, 1), p(1, 1, 0)], // back (+y)
    [p(0, 0, 0), p(0, 0, 1), p(0, 1, 1), p(0, 1, 0)], // left (-x)
    [p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)], // right (+x)
  ];
  const tris: V[][] = [];
  quads.forEach((q, i) => {
    if (omitTop && i === 1) return;
    tris.push([q[0]!, q[1]!, q[2]!], [q[0]!, q[2]!, q[3]!]);
  });
  return tris;
}

export function binaryStl(tris: V[][]): Buffer {
  const buf = Buffer.alloc(84 + tris.length * 50);
  buf.write('synthetic test part', 0, 'latin1');
  buf.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => {
    const o = 84 + i * 50;
    t.forEach((v, k) => v.forEach((c, j) => buf.writeFloatLE(c, o + 12 + k * 12 + j * 4)));
  });
  return buf;
}

export function asciiStl(tris: V[][]): Buffer {
  const lines = ['solid test'];
  for (const t of tris) {
    lines.push(' facet normal 0 0 0', '  outer loop');
    for (const v of t) lines.push(`   vertex ${v[0]} ${v[1]} ${v[2]}`);
    lines.push('  endloop', ' endfacet');
  }
  lines.push('endsolid test');
  return Buffer.from(lines.join('\n'));
}

export function objFile(tris: V[][]): Buffer {
  const lines = ['o Bracket'];
  tris.forEach((t) => t.forEach((v) => lines.push(`v ${v[0]} ${v[1]} ${v[2]}`)));
  tris.forEach((_, i) => lines.push(`f ${i * 3 + 1} ${i * 3 + 2} ${i * 3 + 3}`));
  return Buffer.from(lines.join('\n'));
}

/** A 100 x 50 mm plate with a 10 mm hole, written as loose LINE entities plus a CIRCLE. */
export function dxfPlate(opts: { units?: number; text?: boolean; openGap?: boolean } = {}): Buffer {
  const g = (code: number, value: string | number) => `${code}\n${value}\n`;
  let s = g(0, 'SECTION') + g(2, 'HEADER') + g(9, '$INSUNITS') + g(70, opts.units ?? 4) + g(0, 'ENDSEC');
  s += g(0, 'SECTION') + g(2, 'ENTITIES');
  const line = (x1: number, y1: number, x2: number, y2: number) =>
    g(0, 'LINE') + g(8, '0') + g(10, x1) + g(20, y1) + g(30, 0) + g(11, x2) + g(21, y2) + g(31, 0);
  s += line(0, 0, 100, 0) + line(100, 0, 100, 50) + line(100, 50, 0, 50);
  s += opts.openGap ? line(0, 50, 0, 5) : line(0, 50, 0, 0);
  s += g(0, 'CIRCLE') + g(8, '0') + g(10, 25) + g(20, 25) + g(30, 0) + g(40, 5);
  if (opts.text) s += g(0, 'TEXT') + g(8, '0') + g(10, 60) + g(20, 20) + g(30, 0) + g(40, 5) + g(1, 'CADLETE');
  s += g(0, 'ENDSEC') + g(0, 'EOF');
  return Buffer.from(s);
}

export function zipOf(files: Record<string, Buffer | string>): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const zip = new yazl.ZipFile();
    for (const [name, data] of Object.entries(files)) zip.addBuffer(Buffer.isBuffer(data) ? data : Buffer.from(data), name);
    zip.end();
    const chunks: Buffer[] = [];
    zip.outputStream.on('data', (c: Buffer) => chunks.push(c));
    zip.outputStream.on('end', () => resolve(Buffer.concat(chunks)));
    zip.outputStream.on('error', reject);
  });
}

/** A 50 x 30 mm two-layer board with mask, an outline and a drill file. */
export function gerberSet(opts: { outline?: boolean; drill?: boolean } = {}): Record<string, string> {
  const head = '%FSLAX46Y46*%\n%MOMM*%\n';
  const copper = `${head}%ADD10C,0.250000*%\n%ADD11R,1.500000X1.500000*%\nD11*\nX10000000Y15000000D03*\nX40000000Y15000000D03*\nD10*\nX10000000Y15000000D02*\nX40000000Y15000000D01*\nM02*\n`;
  const mask = `${head}%ADD11R,1.700000X1.700000*%\nD11*\nX10000000Y15000000D03*\nX40000000Y15000000D03*\nM02*\n`;
  const files: Record<string, string> = {
    'board-F_Cu.gtl': copper,
    'board-B_Cu.gbl': copper,
    'board-F_Mask.gts': mask,
    'board-B_Mask.gbs': mask,
  };
  if (opts.outline !== false) {
    files['board-Edge_Cuts.gm1'] = `${head}%ADD10C,0.100000*%\nD10*\nX0Y0D02*\nX50000000Y0D01*\nX50000000Y30000000D01*\nX0Y30000000D01*\nX0Y0D01*\nM02*\n`;
  }
  if (opts.drill !== false) files['board.drl'] = 'M48\nMETRIC\nT1C0.800\nT2C3.200\n%\nT1\nX10.0Y15.0\nX40.0Y15.0\nT2\nX3.5Y3.5\nM30\n';
  return files;
}
