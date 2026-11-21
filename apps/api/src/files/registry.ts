/**
 * Central file-format registry. A format is only marked "supported" when its
 * upload, parsing, preview and validation path actually works end to end
 * (see tests/files.test.ts). Everything else is stated honestly as partial,
 * conversion-required or unsupported, and is still accepted for engineering
 * review where it is useful to a human engineer.
 */

export type FormatSupport = 'supported' | 'partial' | 'conversion_required' | 'unsupported';
export type FormatCategory =
  'mesh3d' | 'brep3d' | 'drawing2d' | 'pcb' | 'electronics_data' | 'document' | 'image' | 'video' | 'archive' | 'native_cad';
export type AnalyzerKey = 'stl' | 'obj' | '3mf' | 'step' | 'iges' | 'dxf' | 'gerber-zip';
export type PreviewKind = 'mesh' | 'drawing2d' | 'pcb';

export interface FileFormat {
  key: string;
  label: string;
  extensions: string[];
  category: FormatCategory;
  support: FormatSupport;
  analyzer?: AnalyzerKey;
  preview?: PreviewKind;
  maxMb: number;
  mimeType: string;
  /** Shown to customers next to the format. */
  note: string;
  /** Content check on the first 64 KB. Extensions and browser MIME types are never trusted alone. */
  sniff: (head: Buffer, size: number) => boolean;
}

const startsWith = (head: Buffer, sig: number[] | string) =>
  typeof sig === 'string' ? head.subarray(0, sig.length).toString('latin1') === sig : sig.every((b, i) => head[i] === b);

export const isText = (head: Buffer) => {
  const n = Math.min(head.length, 8192);
  for (let i = 0; i < n; i++) if (head[i] === 0) return false;
  return true;
};

const textStart = (head: Buffer) =>
  head
    .subarray(0, 4096)
    .toString('latin1')
    .replace(/^\uFEFF/, '');

const isZip = (head: Buffer) => startsWith(head, [0x50, 0x4b, 0x03, 0x04]);

function sniffStl(head: Buffer, size: number): boolean {
  if (size >= 84) {
    const n = head.readUInt32LE(80);
    if (84 + 50 * n === size) return true; // binary STL
  }
  const t = textStart(head).trimStart().toLowerCase();
  return isText(head) && t.startsWith('solid') && (t.includes('facet') || size < 4096);
}

function sniffIges(head: Buffer): boolean {
  if (!isText(head)) return false;
  const first = textStart(head).split(/\r?\n/)[0] ?? '';
  return first.length >= 73 && first[72] === 'S';
}

function sniffDxf(head: Buffer): boolean {
  if (startsWith(head, 'AutoCAD Binary DXF')) return true;
  if (!isText(head)) return false;
  const lines = textStart(head)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  // ASCII DXF is group-code/value pairs and starts with 0 / SECTION (some exporters
  // put a 999 comment first).
  const idx = lines[0] === '999' ? 2 : 0;
  return lines[idx] === '0' && lines[idx + 1] === 'SECTION';
}

function sniffGerberLayer(head: Buffer): boolean {
  if (!isText(head)) return false;
  const t = textStart(head);
  return /%FS[LT][AI]X\d\dY\d\d\*%/.test(t) || /^G04\b/m.test(t) || /%MO(MM|IN)\*%/.test(t);
}

function sniffExcellon(head: Buffer): boolean {
  return isText(head) && /^\s*M48\b/m.test(textStart(head));
}

export const FORMATS: FileFormat[] = [
  {
    key: 'stl',
    label: 'STL mesh',
    extensions: ['stl'],
    category: 'mesh3d',
    support: 'supported',
    analyzer: 'stl',
    preview: 'mesh',
    maxMb: 200,
    mimeType: 'model/stl',
    note: 'Measured automatically: size, volume, surface area and mesh integrity. STL has no units, so you confirm them.',
    sniff: sniffStl,
  },
  {
    key: 'obj',
    label: 'OBJ mesh',
    extensions: ['obj'],
    category: 'mesh3d',
    support: 'supported',
    analyzer: 'obj',
    preview: 'mesh',
    maxMb: 150,
    mimeType: 'model/obj',
    note: 'Measured automatically. OBJ has no units, so you confirm them.',
    sniff: (h) => isText(h) && /^\s*(v|f|o|g)\s/m.test(textStart(h)),
  },
  {
    key: '3mf',
    label: '3MF',
    extensions: ['3mf'],
    category: 'mesh3d',
    support: 'supported',
    analyzer: '3mf',
    preview: 'mesh',
    maxMb: 150,
    mimeType: 'model/3mf',
    note: 'Measured automatically, units read from the file.',
    sniff: (h) => isZip(h),
  },
  {
    key: 'step',
    label: 'STEP',
    extensions: ['step', 'stp'],
    category: 'brep3d',
    support: 'partial',
    analyzer: 'step',
    preview: 'mesh',
    maxMb: 150,
    mimeType: 'model/step',
    note: 'Read with OpenCASCADE. Size and part count are exact; volume is measured on a fine tessellation, so it is an approximation.',
    sniff: (h) => isText(h) && textStart(h).trimStart().startsWith('ISO-10303-21'),
  },
  {
    key: 'iges',
    label: 'IGES',
    extensions: ['iges', 'igs'],
    category: 'brep3d',
    support: 'partial',
    analyzer: 'iges',
    preview: 'mesh',
    maxMb: 100,
    mimeType: 'model/iges',
    note: 'Read with OpenCASCADE. IGES often contains surfaces rather than solids, so engineering review is common.',
    sniff: sniffIges,
  },
  {
    key: 'dxf',
    label: 'DXF drawing',
    extensions: ['dxf'],
    category: 'drawing2d',
    support: 'supported',
    analyzer: 'dxf',
    preview: 'drawing2d',
    maxMb: 50,
    mimeType: 'image/vnd.dxf',
    note: 'Measured automatically: outline size, cut length, number of pierces, open contours and units.',
    sniff: sniffDxf,
  },
  {
    key: 'dwg',
    label: 'DWG drawing',
    extensions: ['dwg'],
    category: 'drawing2d',
    support: 'conversion_required',
    maxMb: 50,
    mimeType: 'image/vnd.dwg',
    note: 'Accepted for engineering review. Export a DXF for an instant laser-cutting price.',
    sniff: (h) => startsWith(h, 'AC10'),
  },
  {
    key: 'gerber-zip',
    label: 'Gerber ZIP',
    extensions: ['zip'],
    category: 'pcb',
    support: 'supported',
    analyzer: 'gerber-zip',
    preview: 'pcb',
    maxMb: 50,
    mimeType: 'application/zip',
    note: 'Layers identified automatically; board size, layer count and drill data are measured.',
    sniff: (h) => isZip(h),
  },
  {
    key: 'gerber-layer',
    label: 'Single Gerber layer',
    extensions: ['gbr', 'ger', 'gtl', 'gbl', 'gto', 'gbo', 'gts', 'gbs', 'gtp', 'gbp', 'gko', 'gm1', 'gml', 'g1', 'g2', 'g3', 'g4'],
    category: 'pcb',
    support: 'partial',
    maxMb: 20,
    mimeType: 'application/vnd.gerber',
    note: 'Stored for review. Upload all layers together as one ZIP for automatic board analysis.',
    sniff: sniffGerberLayer,
  },
  {
    key: 'excellon',
    label: 'Excellon drill',
    extensions: ['drl', 'xln'],
    category: 'pcb',
    support: 'partial',
    maxMb: 10,
    mimeType: 'text/plain',
    note: 'Stored for review. Include the drill file inside your Gerber ZIP for automatic analysis.',
    sniff: sniffExcellon,
  },
  {
    key: 'spreadsheet',
    label: 'BOM / pick-and-place (CSV, XLSX)',
    extensions: ['csv', 'xlsx', 'xls', 'pos'],
    category: 'electronics_data',
    support: 'partial',
    maxMb: 10,
    mimeType: 'text/csv',
    note: 'Stored for engineering review. Automatic BOM matching is not available yet.',
    sniff: (h) => isZip(h) || startsWith(h, [0xd0, 0xcf, 0x11, 0xe0]) || isText(h),
  },
  {
    key: 'pdf',
    label: 'PDF drawing or specification',
    extensions: ['pdf'],
    category: 'document',
    support: 'supported',
    maxMb: 40,
    mimeType: 'application/pdf',
    note: 'Attached for engineers (tolerances, threads, finishes). Not machine-read.',
    sniff: (h) => startsWith(h, '%PDF-'),
  },
  {
    key: 'office-doc',
    label: 'Word document',
    extensions: ['docx'],
    category: 'document',
    support: 'supported',
    maxMb: 25,
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    note: 'Attached for engineers.',
    sniff: (h) => isZip(h),
  },
  {
    key: 'image',
    label: 'Image (sketch, photo, artwork)',
    extensions: ['png', 'jpg', 'jpeg', 'webp'],
    category: 'image',
    support: 'supported',
    maxMb: 25,
    mimeType: 'image/*',
    note: 'Attached for engineers.',
    sniff: (h) =>
      startsWith(h, [0x89, 0x50, 0x4e, 0x47]) ||
      startsWith(h, [0xff, 0xd8, 0xff]) ||
      (startsWith(h, 'RIFF') && h.subarray(8, 12).toString('latin1') === 'WEBP'),
  },
  {
    key: 'video',
    label: 'Video (MP4, MOV)',
    extensions: ['mp4', 'mov'],
    category: 'video',
    support: 'supported',
    maxMb: 200,
    mimeType: 'video/mp4',
    note: 'Attached for engineers.',
    sniff: (h) => h.subarray(4, 8).toString('latin1') === 'ftyp',
  },
  {
    key: 'native-cad',
    label: 'Native CAD (SolidWorks, Inventor, Fusion, Creo, Parasolid, CATIA)',
    extensions: ['sldprt', 'sldasm', 'ipt', 'iam', 'f3d', 'prt', 'asm', 'x_t', 'x_b', 'catpart', 'catproduct'],
    category: 'native_cad',
    support: 'conversion_required',
    maxMb: 150,
    mimeType: 'application/octet-stream',
    note: 'Accepted for engineering review. Export STEP for automatic analysis and preview.',
    // Proprietary containers with no stable public signature; size and extension limits still apply.
    sniff: () => true,
  },
  {
    key: 'archive',
    label: 'ZIP archive',
    extensions: ['zip'],
    category: 'archive',
    support: 'partial',
    maxMb: 200,
    mimeType: 'application/zip',
    note: 'Stored for engineering review. Its contents are listed, not analysed.',
    sniff: (h) => isZip(h),
  },
];

export function formatsForExtension(ext: string): FileFormat[] {
  return FORMATS.filter((f) => f.extensions.includes(ext));
}

export function formatByKey(key: string): FileFormat | undefined {
  return FORMATS.find((f) => f.key === key);
}

/** Public, customer-safe view of the registry (no sniff functions). */
export function publicFormatList() {
  return FORMATS.map(({ sniff: _s, analyzer: _a, ...f }) => f);
}

export function extensionOf(name: string): string {
  const m = /\.([A-Za-z0-9_]{1,12})$/.exec(name.trim());
  return m?.[1]?.toLowerCase() ?? '';
}

/** Strips paths and control characters; the stored name is display-only and never used on disk. */
export function safeDisplayName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'file';
  // eslint-disable-next-line no-control-regex -- removing control characters is the point
  return base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_').slice(0, 180) || 'file';
}
