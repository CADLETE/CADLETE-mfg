import { readZipBuffer, type ZipLimits } from '../files/zip';

/**
 * A small, read-only .xlsx reader: sheet names and cell values (shared
 * strings, inline strings, numbers, booleans, cached formula results). It is
 * enough for the rate sheet and needs no spreadsheet library. The workbook
 * is opened with the platform's ZIP limits, so a crafted file cannot exhaust
 * memory.
 */

export type CellValue = string | number | boolean | null;
export type Sheet = { name: string; cells: Map<string, CellValue> };

const LIMITS: ZipLimits = { maxEntries: 200, maxEntryBytes: 20 * 1024 * 1024, maxTotalBytes: 60 * 1024 * 1024, maxRatio: 200 };

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Text of every <t> element inside a fragment (rich text runs included). */
function texts(fragment: string): string {
  let out = '';
  for (const m of fragment.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) out += decode(m[1] ?? '');
  return out;
}

function attr(attrs: string, name: string): string | null {
  const m = attrs.match(new RegExp(`\\b${name}="([^"]*)"`));
  return m ? decode(m[1]!) : null;
}

export async function readWorkbook(buf: Buffer): Promise<Sheet[]> {
  const { contents } = await readZipBuffer(
    buf,
    (e) =>
      e.name === 'xl/workbook.xml' ||
      e.name === 'xl/_rels/workbook.xml.rels' ||
      e.name === 'xl/sharedStrings.xml' ||
      /^xl\/worksheets\/sheet\d+\.xml$/.test(e.name),
    LIMITS,
  );
  const workbook = contents.get('xl/workbook.xml')?.toString('utf8');
  const rels = contents.get('xl/_rels/workbook.xml.rels')?.toString('utf8');
  if (!workbook || !rels) throw new Error('This is not an Excel workbook (.xlsx).');

  const shared: string[] = [];
  const sst = contents.get('xl/sharedStrings.xml')?.toString('utf8');
  if (sst) for (const m of sst.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(texts(m[1] ?? ''));

  const targets = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = attr(m[1]!, 'Id');
    const target = attr(m[1]!, 'Target');
    if (id && target) targets.set(id, target.replace(/^\/?xl\//, '').replace(/^\//, ''));
  }

  const sheets: Sheet[] = [];
  for (const m of workbook.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const name = attr(m[1]!, 'name');
    const rid = attr(m[1]!, 'r:id');
    const target = rid ? targets.get(rid) : undefined;
    const xml = target ? contents.get(`xl/${target}`)?.toString('utf8') : undefined;
    if (!name || !xml) continue;
    const cells = new Map<string, CellValue>();
    for (const c of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const a = c[1] ?? '';
      const ref = attr(a, 'r');
      if (!ref) continue;
      const type = attr(a, 't');
      const inner = c[2] ?? '';
      const v = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let value: CellValue = null;
      if (type === 's') value = v !== undefined ? (shared[Number(v)] ?? null) : null;
      else if (type === 'inlineStr') value = texts(inner);
      else if (type === 'str') value = v !== undefined ? decode(v) : null;
      else if (type === 'b') value = v === '1';
      else if (v !== undefined) {
        const n = Number(v);
        value = Number.isFinite(n) ? n : decode(v);
      }
      cells.set(ref.toUpperCase(), value);
    }
    sheets.push({ name, cells });
  }
  return sheets;
}
