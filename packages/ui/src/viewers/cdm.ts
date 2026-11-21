/**
 * The server's "CDM1" 3D preview: "CDM1", a u32 header length, a JSON header
 * listing each part (name, vertex and index ranges), then f32 positions (mm)
 * and u32 triangle indices for all parts.
 */
export interface CdmPart {
  name: string;
  vertexOffset: number;
  vertexCount: number;
  indexOffset: number;
  indexCount: number;
}

export function decodeCdm(buf: ArrayBuffer) {
  const magic = new TextDecoder().decode(new Uint8Array(buf, 0, 4));
  if (magic !== 'CDM1') throw new Error('Unknown preview format');
  const headerLen = new DataView(buf).getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, headerLen))) as { parts: CdmPart[] };
  const vTotal = header.parts.reduce((s, p) => s + p.vertexCount, 0);
  const iTotal = header.parts.reduce((s, p) => s + p.indexCount, 0);
  const positions = new Float32Array(buf, 8 + headerLen, vTotal * 3);
  const indices = new Uint32Array(buf, 8 + headerLen + vTotal * 12, iTotal);
  return { header, positions, indices, triangles: iTotal / 3 };
}

export interface PartStats {
  triangles: number;
  /** Bounding box size in mm. */
  sizeMm: [number, number, number];
  /** Bounding box centre in mm, in the file's coordinates. */
  centreMm: [number, number, number];
  /** Enclosed volume in mm³ (meaningful for closed parts). */
  volumeMm3: number;
  surfaceMm2: number;
}

/** Measures one part from its triangles: size, volume (signed tetrahedra) and surface area. */
export function partStats(positions: Float32Array, indices: Uint32Array, p: CdmPart): PartStats {
  const base = p.vertexOffset;
  // Only the vertices the part's triangles use: some formats share one vertex list between parts.
  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity,
    maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;
  for (let t = 0; t < p.indexCount; t++) {
    const i = (base + indices[p.indexOffset + t]!) * 3;
    const x = positions[i]!,
      y = positions[i + 1]!,
      z = positions[i + 2]!;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  let volume = 0;
  let area = 0;
  for (let t = 0; t < p.indexCount; t += 3) {
    const a = (base + indices[p.indexOffset + t]!) * 3;
    const b = (base + indices[p.indexOffset + t + 1]!) * 3;
    const c = (base + indices[p.indexOffset + t + 2]!) * 3;
    const ax = positions[a]!,
      ay = positions[a + 1]!,
      az = positions[a + 2]!;
    const bx = positions[b]!,
      by = positions[b + 1]!,
      bz = positions[b + 2]!;
    const cx = positions[c]!,
      cy = positions[c + 1]!,
      cz = positions[c + 2]!;
    volume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    const ux = bx - ax,
      uy = by - ay,
      uz = bz - az;
    const vx = cx - ax,
      vy = cy - ay,
      vz = cz - az;
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx;
    area += Math.sqrt(nx * nx + ny * ny + nz * nz) / 2;
  }
  return {
    triangles: p.indexCount / 3,
    sizeMm: p.indexCount ? [maxX - minX, maxY - minY, maxZ - minZ] : [0, 0, 0],
    centreMm: p.indexCount ? [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2] : [0, 0, 0],
    volumeMm3: Math.abs(volume),
    surfaceMm2: area,
  };
}
