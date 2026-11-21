import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import yazl from 'yazl';
import type { Prisma } from '../src/generated/prisma/client';
import { parseRateSheet, type Rates } from '../src/rates/service';
import type { TestCtx } from './helpers';

/**
 * Test rate cards, built from the blank template in docs/rates with neutral
 * numbers. CADLETE's real filled sheet is confidential and never in git.
 * Building from the template also proves every code the platform reads is a
 * row of the template.
 */

const TEMPLATE = fileURLToPath(new URL('../../../docs/rates/CADLETE_Rate_Sheet.xlsx', import.meta.url));

export type Row = { code: string; item: string; unit: string; value: number | string; note?: string };

/** Values the tests work out by hand, deliberately unlike CADLETE's real rates. Everything else gets a neutral number by unit. */
export const SET: Record<string, number> = {
  'gen.margin': 25,
  'gen.min_order': 1000,
  'gen.rush': 50,
  'gen.disc.10': 4,
  'gen.disc.50': 8,
  'gen.disc.100': 12,
  'gen.disc.500': 16,
  'gen.disc.1000': 30,
  'gen.staff.cam': 600,
  'cnc.mat.al6061': 500,
  'cnc.machine.vmc3': 600,
  'cnc.setup.per_setup': 400,
  'cnc.extra.deburr': 20,
  'cnc.order.min_part': 50,
  'im.mold.p20.small': 250000,
  'bb.rate.assembly': 3,
  'bb.rate.tester': 5,
  'ship.pack.carton': 100,
  'ship.pack.pallet': 2000,
  'ship.pack.labour': 500,
  'ship.courier.usa': 700,
  'ship.courier.min': 3000,
  'ship.air.usa': 500,
  'ship.in.transport': 6000,
  'ship.in.customs': 5000,
  'ship.in.docs': 2000,
  'ship.dest.broker_us': 15000,
  'ship.dest.delivery': 20000,
  'ship.dest.insurance': 0.5,
};

function neutral(code: string, unit: string): number {
  if (SET[code] !== undefined) return SET[code]!;
  if (unit.startsWith('%')) return 10;
  if (/day/.test(unit)) return 5;
  if (/week/.test(unit)) return 4;
  if (/^(minutes|parts|units|boxes)$/.test(unit)) return unit === 'minutes' ? 1 : 100;
  if (/per (US\$|€|£)/.test(unit)) return 90;
  return 100;
}

let cached: Row[] | null = null;
/** Every row of the template, with a test value. */
export async function templateRows(): Promise<Row[]> {
  cached ??= Object.entries((await parseRateSheet(readFileSync(TEMPLATE))).rates).map(([code, r]) => ({
    code,
    item: r.item,
    unit: r.unit,
    value: neutral(code, r.unit),
  }));
  return cached.map((r) => ({ ...r }));
}

export const toRates = (rows: Row[]): Rates =>
  Object.fromEntries(
    rows.map((r, order) => [
      r.code,
      { value: Number(r.value), offered: true, unit: r.unit, item: r.item, sheet: 'Rates', note: r.note ?? null, order },
    ]),
  );

/** Publishes a card straight into the database, for tests that are not about importing. */
export async function publishRates(ctx: TestCtx, rows?: Row[]) {
  const rates = toRates(rows ?? (await templateRows()));
  const last = await ctx.db.rateCard.findFirst({ orderBy: { version: 'desc' } });
  await ctx.db.rateCard.updateMany({ where: { status: 'PUBLISHED' }, data: { status: 'ARCHIVED' } });
  return ctx.db.rateCard.create({
    data: {
      version: (last?.version ?? 0) + 1,
      status: 'PUBLISHED',
      rates: rates as unknown as Prisma.InputJsonValue,
      sourceName: 'test.xlsx',
      importedById: '00000000-0000-4000-8000-000000000000',
      publishedAt: new Date(),
    },
  });
}

async function zip(files: Record<string, string>): Promise<Buffer> {
  const z = new yazl.ZipFile();
  for (const [name, text] of Object.entries(files)) z.addBuffer(Buffer.from(text, 'utf8'), name);
  z.end();
  const chunks: Buffer[] = [];
  for await (const c of z.outputStream) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const str = (ref: string, t: string) => `<c r="${ref}" t="inlineStr"><is><t>${esc(t)}</t></is></c>`;

/** A minimal .xlsx with the rate sheet's columns: B item, C unit, D value, F note, G code. */
export async function sheet(rows: Row[]): Promise<Buffer> {
  const body = rows
    .map((r, i) => {
      const n = i + 2;
      const value = typeof r.value === 'number' ? `<c r="D${n}"><v>${r.value}</v></c>` : str(`D${n}`, r.value);
      return `<row r="${n}">${str(`B${n}`, r.item)}${str(`C${n}`, r.unit)}${value}${r.note ? str(`F${n}`, r.note) : ''}${str(`G${n}`, r.code)}</row>`;
    })
    .join('');
  return zip({
    'xl/workbook.xml': `<workbook xmlns:r="r"><sheets><sheet name="Rates" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
    'xl/worksheets/sheet1.xml': `<worksheet><sheetData><row r="1">${str('G1', 'Code')}</row>${body}</sheetData></worksheet>`,
  });
}
