import type { Request } from 'express';
import type { AppContext } from '../context';
import type { DbOrTx } from '../db';
import type { Prisma } from '../generated/prisma/client';
import type { UserActor } from '../auth/actor';
import { badRequest, conflict, notFound } from '../http/errors';
import { audit } from '../audit';
import { readWorkbook, type CellValue } from './xlsx';

/**
 * CADLETE's rate card. An administrator uploads the filled rate sheet
 * (docs/rates/CADLETE_Rate_Sheet.xlsx), checks what changed against the
 * published card and publishes it, confirming the numbers are CADLETE's own.
 * Every row is keyed by the code in column G, so the layout of the sheet can
 * change without breaking the import.
 */

export type Rate = {
  /** The number entered, or null when the row is not offered (NO) or missing (XX). */
  value: number | null;
  /** False when the sheet says NO: CADLETE does not offer this. */
  offered: boolean;
  unit: string;
  item: string;
  sheet: string;
  note: string | null;
  /** Position in the sheet, so the card can be shown in the sheet's order (JSON storage does not keep key order). */
  order?: number;
};
export type Rates = Record<string, Rate>;
export type RateProblem = { code: string; sheet: string; item: string; problem: string };

const CODE = /^[a-z0-9]+(\.[a-z0-9_]+)+$/;
const str = (v: CellValue) => (v === null || v === undefined ? '' : String(v).trim());

/** Reads every coded row of a filled rate sheet. */
export async function parseRateSheet(buf: Buffer): Promise<{ rates: Rates; problems: RateProblem[] }> {
  let sheets;
  try {
    sheets = await readWorkbook(buf);
  } catch (e) {
    throw badRequest(
      (e as Error).message?.startsWith('This is not') ? (e as Error).message : 'This file could not be read as an Excel workbook.',
    );
  }
  const rates: Rates = {};
  const problems: RateProblem[] = [];
  for (const s of sheets) {
    for (const [ref, v] of s.cells) {
      const m = ref.match(/^G(\d+)$/);
      if (!m || typeof v !== 'string' || !CODE.test(v.trim())) continue;
      const code = v.trim();
      const row = m[1];
      const raw = s.cells.get(`D${row}`) ?? null;
      const item = str(s.cells.get(`B${row}`) ?? null);
      const unit = str(s.cells.get(`C${row}`) ?? null);
      const note = str(s.cells.get(`F${row}`) ?? null) || null;
      if (rates[code]) {
        problems.push({ code, sheet: s.name, item, problem: 'This code appears twice; the first row was kept.' });
        continue;
      }
      let value: number | null = null;
      let offered = true;
      if (typeof raw === 'number') value = raw;
      else {
        const t = str(raw).toUpperCase();
        if (t === 'NO') offered = false;
        else if (t === '' || t === 'XX') problems.push({ code, sheet: s.name, item, problem: 'Not filled in yet.' });
        else {
          const n = Number(t.replace(/[,₹\s]/g, ''));
          if (Number.isFinite(n)) value = n;
          else problems.push({ code, sheet: s.name, item, problem: `"${str(raw)}" is not a number.` });
        }
      }
      if (value !== null && value < 0) {
        problems.push({ code, sheet: s.name, item, problem: 'Negative numbers are not allowed.' });
        value = null;
      }
      rates[code] = { value, offered, unit, item, sheet: s.name, note, order: Object.keys(rates).length };
    }
  }
  if (Object.keys(rates).length === 0) throw badRequest('No rate codes were found. Use the CADLETE rate sheet (codes in column G).');
  return { rates, problems };
}

export type Change = { code: string; item: string; sheet: string; unit: string; from: number | null; to: number | null };

/** What differs between two cards: new rows, changed values, rows switched on or off. */
export function compareRates(from: Rates | null, to: Rates): Change[] {
  const out: Change[] = [];
  for (const [code, r] of Object.entries(to)) {
    const old = from?.[code];
    const a = old ? (old.offered ? old.value : null) : null;
    const b = r.offered ? r.value : null;
    if (!old || a !== b || old.offered !== r.offered) out.push({ code, item: r.item, sheet: r.sheet, unit: r.unit, from: a, to: b });
  }
  return out;
}

export async function publishedRateCard(db: DbOrTx) {
  return db.rateCard.findFirst({ where: { status: 'PUBLISHED' }, orderBy: { version: 'desc' } });
}

/** The published rates, or null when no card has been published yet. */
export async function loadRates(db: DbOrTx): Promise<{ version: number; rates: Rates } | null> {
  const c = await publishedRateCard(db);
  return c ? { version: c.version, rates: c.rates as unknown as Rates } : null;
}

export async function importRateCard(ctx: AppContext, req: Request, me: UserActor, buf: Buffer, sourceName: string) {
  const { rates, problems } = await parseRateSheet(buf);
  const current = await publishedRateCard(ctx.db);
  return ctx.db.$transaction(async (tx) => {
    const last = await tx.rateCard.findFirst({ orderBy: { version: 'desc' } });
    const card = await tx.rateCard.create({
      data: {
        version: (last?.version ?? 0) + 1,
        rates: rates as unknown as Prisma.InputJsonValue,
        problems: problems as unknown as Prisma.InputJsonValue,
        sourceName: sourceName.slice(0, 200),
        importedById: me.userId,
      },
    });
    await audit(tx, req, 'rates.imported', 'RateCard', card.id, {
      version: card.version,
      rows: Object.keys(rates).length,
      problems: problems.length,
      changed: compareRates(current ? (current.rates as unknown as Rates) : null, rates).length,
    });
    return card;
  });
}

export async function rateCardDetail(ctx: AppContext, id: string) {
  const card = await ctx.db.rateCard.findUnique({ where: { id } });
  if (!card) throw notFound('Rate card');
  const current = await publishedRateCard(ctx.db);
  const rates = card.rates as unknown as Rates;
  const values = Object.values(rates);
  return {
    id: card.id,
    version: card.version,
    status: card.status,
    currency: card.currency,
    sourceName: card.sourceName,
    publishedAt: card.publishedAt,
    createdAt: card.createdAt,
    rates,
    problems: card.problems as unknown as RateProblem[],
    summary: {
      rows: values.length,
      filled: values.filter((r) => r.value !== null).length,
      notOffered: values.filter((r) => !r.offered).length,
      approximate: values.filter((r) => r.note?.toLowerCase().startsWith('approx')).length,
    },
    /** Compared with the published card (empty when this is the published card). */
    changes: current && current.id !== card.id ? compareRates(current.rates as unknown as Rates, rates) : [],
    comparedWith: current && current.id !== card.id ? current.version : null,
  };
}

/** Publishes a draft card. Only CADLETE's own, confirmed numbers are ever published. */
export async function publishRateCard(ctx: AppContext, req: Request, me: UserActor, id: string, confirmRealRates: boolean) {
  const card = await ctx.db.rateCard.findUnique({ where: { id } });
  if (!card) throw notFound('Rate card');
  if (card.status !== 'DRAFT') throw conflict('Only a draft rate card can be published.');
  if (!confirmRealRates) throw badRequest('Confirm that every number on this card is a real CADLETE rate to publish it.');
  const problems = card.problems as unknown as RateProblem[];
  const missing = problems.filter((p) => p.problem === 'Not filled in yet.').length;
  return ctx.db.$transaction(async (tx) => {
    await tx.rateCard.updateMany({ where: { status: 'PUBLISHED' }, data: { status: 'ARCHIVED' } });
    const done = await tx.rateCard.update({
      where: { id: card.id },
      data: { status: 'PUBLISHED', publishedAt: new Date(), publishedById: me.userId },
    });
    await audit(tx, req, 'rates.published', 'RateCard', card.id, { version: card.version, missingRows: missing });
    return done;
  });
}
