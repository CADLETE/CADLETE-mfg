import type { DbOrTx } from './db';

/** Gap-tolerant, human-friendly references such as QR-2026-000123 and Q-2026-000045.
 * The counter row is incremented atomically in the caller's transaction. */
export async function nextReference(db: DbOrTx, prefix: 'QR' | 'Q' | 'ORD' | 'INV' | 'SUP' | 'TL'): Promise<string> {
  const year = new Date().getUTCFullYear();
  const key = `${prefix}-${year}`;
  const rows = await db.$queryRaw<{ value: number }[]>`
    INSERT INTO "ReferenceCounter" ("key", "value") VALUES (${key}, 1)
    ON CONFLICT ("key") DO UPDATE SET "value" = "ReferenceCounter"."value" + 1
    RETURNING "value"`;
  const value = rows[0]?.value ?? 1;
  return `${key}-${String(value).padStart(6, '0')}`;
}
