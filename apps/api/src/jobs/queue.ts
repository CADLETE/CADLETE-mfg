import type { Db, DbOrTx } from '../db';
import type { Prisma } from '../generated/prisma/client';

export type JobRow = { id: string; type: string; payload: unknown; attempts: number; maxAttempts: number };

export async function enqueue(
  db: DbOrTx,
  type: string,
  payload: Record<string, unknown>,
  opts: { dedupeKey?: string; runAfter?: Date; maxAttempts?: number } = {},
): Promise<void> {
  const data = {
    type,
    payload: payload as Prisma.InputJsonValue,
    dedupeKey: opts.dedupeKey ?? null,
    runAfter: opts.runAfter ?? new Date(),
    maxAttempts: opts.maxAttempts ?? 3,
  };
  if (opts.dedupeKey) {
    // Idempotent enqueue: a second request for the same logical job is a no-op.
    await db.job.upsert({ where: { dedupeKey: opts.dedupeKey }, create: data, update: {} });
  } else {
    await db.job.create({ data });
  }
}

/** Claims one due job. SKIP LOCKED lets several worker processes share the
 * table without double-processing, and a crashed worker's lock expires. */
export async function claimJob(db: Db, workerId: string, lockTimeoutMs = 10 * 60_000): Promise<JobRow | null> {
  const stale = new Date(Date.now() - lockTimeoutMs);
  const rows = await db.$queryRaw<JobRow[]>`
    UPDATE "Job" SET "status" = 'RUNNING', "lockedAt" = now(), "lockedBy" = ${workerId},
           "attempts" = "attempts" + 1, "updatedAt" = now()
    WHERE "id" = (
      SELECT "id" FROM "Job"
      WHERE ("status" = 'QUEUED' AND "runAfter" <= now())
         OR ("status" = 'RUNNING' AND "lockedAt" < ${stale})
      ORDER BY "runAfter" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    RETURNING "id", "type", "payload", "attempts", "maxAttempts"`;
  return rows[0] ?? null;
}

export async function completeJob(db: Db, id: string): Promise<void> {
  await db.job.update({
    where: { id },
    data: { status: 'SUCCEEDED', finishedAt: new Date(), lockedAt: null, lockedBy: null, lastError: null },
  });
}

export async function failJob(db: Db, job: JobRow, error: string, retryable: boolean): Promise<'retry' | 'dead'> {
  const dead = !retryable || job.attempts >= job.maxAttempts;
  // Exponential backoff: 30s, 2m, 8m...
  const backoffMs = 30_000 * 4 ** Math.max(0, job.attempts - 1);
  await db.job.update({
    where: { id: job.id },
    data: {
      status: dead ? 'DEAD' : 'QUEUED',
      lastError: error.slice(0, 2000),
      lockedAt: null,
      lockedBy: null,
      runAfter: dead ? undefined : new Date(Date.now() + backoffMs),
      finishedAt: dead ? new Date() : null,
    },
  });
  return dead ? 'dead' : 'retry';
}
