import type { Prisma } from '../generated/prisma/client';

/**
 * What the track needs to know about a job's review findings: is any of them
 * still waiting for the customer? Kept free of other imports so both the list
 * rows and the review service can use it.
 */
export const pendingFindingSelect = {
  severity: true,
  status: true,
  reply: true,
  raisedOnRevision: true,
  item: { select: { revision: true } },
} as const satisfies Prisma.ReviewFindingSelect;

export type PendingFinding = Prisma.ReviewFindingGetPayload<{ select: typeof pendingFindingSelect }>;

/** Only findings the customer can see and that are not closed count. */
export const liveFindingWhere = {
  sharedAt: { not: null },
  status: { in: ['OPEN', 'ANSWERED'] },
} as const satisfies Prisma.ReviewFindingWhereInput;

/**
 * A finding waits for the customer until they reply. If they replied "I will
 * send a revised file", it keeps waiting until that file arrives (the part's
 * revision moves past the one the finding was raised on).
 */
export function awaitsCustomer(f: PendingFinding): boolean {
  if (f.status === 'OPEN') return true;
  return f.status === 'ANSWERED' && f.reply === 'WILL_REVISE' && !!f.item && f.item.revision <= f.raisedOnRevision;
}

/** "Must change" findings the customer still has to act on. */
export function mustFixWaiting(findings: PendingFinding[]): number {
  return findings.filter((f) => f.severity === 'MUST_FIX' && awaitsCustomer(f)).length;
}
