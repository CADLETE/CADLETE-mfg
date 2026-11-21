/**
 * Reads a Gerber set in the browser (a ZIP, or loose Gerber and drill files)
 * and renders the board top and bottom with the tracespace libraries
 * (whats-that-gerber, pcb-stackup), the same ones the API uses for previews.
 */

export interface Board {
  topSvg: string;
  bottomSvg: string;
  widthMm: number;
  heightMm: number;
  hasOutline: boolean;
  layers: { filename: string; type: string; side: string }[];
  unidentified: string[];
}

const MAX_FILES = 200;
const MAX_ENTRY = 40 * 1024 * 1024;
const MAX_TOTAL = 150 * 1024 * 1024;
const IGNORE = /\.(pdf|txt|md|png|jpe?g|html?|csv|xlsx?|rpt|gbrjob|json|kicad_\w+|sch|brd|pcbdoc|schdoc)$/i;

const round = (n: number) => Math.round(n * 100) / 100;

async function entries(files: File[]): Promise<{ name: string; text: string }[]> {
  const out: { name: string; text: string }[] = [];
  let total = 0;
  const decoder = new TextDecoder();
  for (const f of files) {
    if (/\.zip$/i.test(f.name)) {
      const { unzipSync } = await import('fflate');
      let unzipped: Record<string, Uint8Array>;
      try {
        unzipped = unzipSync(new Uint8Array(await f.arrayBuffer()), {
          filter: (e) => !/(^|\/)(__MACOSX|\.)/.test(e.name) && !e.name.endsWith('/') && e.originalSize <= MAX_ENTRY,
        });
      } catch {
        throw new Error(`${f.name} is not a ZIP file we can open.`);
      }
      for (const [name, data] of Object.entries(unzipped)) {
        total += data.length;
        if (total > MAX_TOTAL) throw new Error('These files are too large to open in the browser.');
        out.push({ name: name.split('/').pop() ?? name, text: decoder.decode(data) });
      }
    } else {
      total += f.size;
      if (f.size > MAX_ENTRY || total > MAX_TOTAL) throw new Error('These files are too large to open in the browser.');
      out.push({ name: f.name, text: await f.text() });
    }
    if (out.length > MAX_FILES) throw new Error(`A Gerber set has at most ${MAX_FILES} files.`);
  }
  return out;
}

/** Content check for files whose names do not say what they are. */
function sniff(name: string, text: string): { type: string; side: string } | null {
  const head = text.slice(0, 4000);
  if (/^M48/m.test(head) || /^;.*(drill|excellon)/im.test(head)) return { type: 'drill', side: 'all' };
  if (/%FS[LT][AI]X\d\dY\d\d\*%/.test(head) || /%MO(MM|IN)\*%/.test(head)) {
    if (/outline|edge|profile|board/i.test(name)) return { type: 'outline', side: 'all' };
  }
  return null;
}

export async function readGerbers(files: File[]): Promise<Board> {
  const list = await entries(files);
  if (!list.length) throw new Error('No files were found.');
  // The tracespace libraries are written for Node streams: give them Buffer and process first.
  const g = globalThis as unknown as { Buffer?: unknown; process?: unknown };
  if (!g.Buffer || !g.process) {
    const [{ Buffer }, proc] = await Promise.all([import('buffer'), import('process/browser.js')]);
    g.Buffer ??= Buffer;
    g.process ??= (proc as { default?: unknown }).default ?? proc;
  }
  const [{ default: whatsThatGerber }, { default: pcbStackup }] = await Promise.all([import('whats-that-gerber'), import('pcb-stackup')]);
  const ids = whatsThatGerber(list.map((f) => f.name)) as Record<string, { type: string | null; side: string | null }>;
  const layers: { filename: string; gerber: string; type: string; side: string }[] = [];
  const unidentified: string[] = [];
  for (const f of list) {
    const id = ids[f.name]?.type ? ids[f.name]! : sniff(f.name, f.text);
    if (!id?.type) {
      if (!IGNORE.test(f.name)) unidentified.push(f.name);
      continue;
    }
    if (id.type === 'drawing') continue;
    layers.push({ filename: f.name, gerber: f.text, type: id.type, side: id.side ?? 'all' });
  }
  if (!layers.some((l) => l.type === 'copper')) {
    throw new Error('No copper layers were recognized. Check that these are RS-274X Gerber files.');
  }
  const hasOutline = layers.some((l) => l.type === 'outline');
  type Stack = { top: { svg: string; width: number; height: number; units: string }; bottom: { svg: string } };
  // Called without a callback, pcb-stackup returns a promise (its typings only describe the callback form).
  const render = pcbStackup as unknown as (layers: unknown, options: unknown) => Promise<Stack>;
  let stack: Stack;
  try {
    stack = await render(layers, { useOutline: hasOutline, outlineGapFill: 0.011 });
  } catch (e) {
    throw new Error(`The board could not be drawn (${String((e as Error)?.message ?? e).slice(0, 120)}).`, { cause: e });
  }
  const f = stack.top.units === 'in' ? 25.4 : 1;
  return {
    topSvg: stack.top.svg,
    bottomSvg: stack.bottom.svg,
    widthMm: round(stack.top.width * f),
    heightMm: round(stack.top.height * f),
    hasOutline,
    layers: layers.map(({ filename, type, side }) => ({ filename, type, side })),
    unidentified,
  };
}
