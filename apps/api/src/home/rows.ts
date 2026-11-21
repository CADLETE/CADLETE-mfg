import { trackOf, type Track } from '@cadlete/shared';
import type { Prisma } from '../generated/prisma/client';
import { liveFindingWhere, mustFixWaiting, pendingFindingSelect, type PendingFinding } from '../review/pending';

/**
 * Row shapes shared by the customer lists (home, quotes, orders, projects).
 * One place decides what a customer sees about a request or an order in a
 * table, so the screens cannot drift apart. Never includes costs or margins.
 */
export const requestRowInclude = {
  service: { select: { slug: true, name: true } },
  project: { select: { id: true, name: true } },
  items: { select: { id: true } },
  quotes: {
    where: { versions: { some: { issuedAt: { not: null } } } },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      reference: true,
      status: true,
      versions: {
        where: { issuedAt: { not: null } },
        orderBy: { version: 'desc' },
        take: 1,
        select: { kind: true, currency: true, grandTotal: true, validUntil: true },
      },
    },
  },
} as const satisfies Prisma.QuoteRequestInclude;

export type RequestRowSource = Prisma.QuoteRequestGetPayload<{ include: typeof requestRowInclude }>;

export function requestRow(q: RequestRowSource) {
  const latest = q.quotes[0];
  const v = latest?.versions[0];
  return {
    id: q.id,
    reference: q.reference,
    status: q.status,
    mode: q.mode,
    service: q.service,
    project: q.project,
    itemCount: q.items.length,
    quotes: q.quotes.map((x) => ({ id: x.id, reference: x.reference, status: x.status })),
    quote:
      latest && v
        ? {
            id: latest.id,
            reference: latest.reference,
            status: latest.status,
            kind: v.kind,
            currency: v.currency,
            grandTotal: v.grandTotal.toFixed(2),
            validUntil: v.validUntil,
          }
        : null,
    submittedAt: q.submittedAt,
    updatedAt: q.updatedAt,
  };
}

type OrderSource = {
  id: string;
  reference: string;
  status: string;
  paymentStatus: string;
  currency: string;
  grandTotal: { toFixed: (n: number) => string };
  amountDueNow: { toFixed: (n: number) => string };
  amountPaid: { toFixed: (n: number) => string };
  poNumber: string | null;
  quoteId: string;
  quoteRequestId: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export function orderRow(o: OrderSource, request?: Pick<RequestRowSource, 'id' | 'reference' | 'service' | 'project'>) {
  return {
    id: o.id,
    reference: o.reference,
    status: o.status,
    paymentStatus: o.paymentStatus,
    currency: o.currency,
    grandTotal: o.grandTotal.toFixed(2),
    amountDueNow: o.amountDueNow.toFixed(2),
    amountPaid: o.amountPaid.toFixed(2),
    poNumber: o.poNumber,
    quoteId: o.quoteId,
    quoteRequestId: o.quoteRequestId,
    request: request ? { id: request.id, reference: request.reference } : null,
    service: request?.service ?? null,
    project: request?.project ?? null,
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
  };
}

/** Customer-side grouping of request statuses, used by filters and counters. */
export const STATUS_GROUPS = {
  draft: ['DRAFT'],
  review: [
    'NEW',
    'FILES_PROCESSING',
    'NEEDS_INFO',
    'READY_FOR_INSTANT_QUOTE',
    'UNDER_ENGINEERING_REVIEW',
    'COSTING',
    'APPROVAL_REQUIRED',
    'NEGOTIATION',
  ],
  quoted: ['QUOTE_SENT'],
  ordered: ['ACCEPTED', 'CONVERTED'],
  closed: ['REJECTED', 'EXPIRED'],
} as const;
export type StatusGroup = keyof typeof STATUS_GROUPS;

/** Orders that are still being worked on. */
export const OPEN_ORDER_STATUSES = [
  'CONFIRMED',
  'ENGINEERING_REVIEW',
  'PROCUREMENT',
  'PRODUCTION_SCHEDULED',
  'SAMPLE_APPROVAL',
  'IN_PRODUCTION',
  'QUALITY_INSPECTION',
  'READY_TO_DISPATCH',
  'SHIPPED',
  'ON_HOLD',
] as const;

// ---------------------------------------------------------------- jobs

/**
 * A job is a request together with the quotation and the order that came out
 * of it. Customers see their work as jobs on one track (see @cadlete/shared
 * track.ts), not as separate lists of quotes and orders.
 */
export const jobInclude = {
  service: { select: { slug: true, name: true } },
  project: { select: { id: true, name: true } },
  items: { select: { id: true, name: true }, orderBy: { sortOrder: 'asc' } },
  quotes: requestRowInclude.quotes,
  findings: { where: liveFindingWhere, select: pendingFindingSelect },
  orders: {
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: {
      id: true,
      reference: true,
      status: true,
      paymentStatus: true,
      currency: true,
      grandTotal: true,
      amountDueNow: true,
      amountPaid: true,
      poNumber: true,
      createdAt: true,
      updatedAt: true,
      samples: { orderBy: { round: 'desc' }, take: 1, select: { status: true } },
      // Where the order stood before a hold, so the track can show the right stop.
      events: {
        where: { status: { not: null, notIn: ['ON_HOLD'] } },
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: { status: true },
      },
    },
  },
} as const satisfies Prisma.QuoteRequestInclude;

export type JobSource = Prisma.QuoteRequestGetPayload<{ include: typeof jobInclude }>;

/** "Bracket", or "Bracket and 2 more" when the job has several parts. */
export function jobTitle(items: { name: string }[], serviceName: string): string {
  const first = items[0]?.name;
  if (!first) return serviceName;
  return items.length === 1 ? first : `${first} and ${items.length - 1} more`;
}

export function jobOrder(o: JobSource['orders'][number] | undefined) {
  if (!o) return null;
  return {
    id: o.id,
    reference: o.reference,
    status: o.status,
    paymentStatus: o.paymentStatus,
    currency: o.currency,
    grandTotal: o.grandTotal.toFixed(2),
    amountDueNow: o.amountDueNow.toFixed(2),
    amountPaid: o.amountPaid.toFixed(2),
    poNumber: o.poNumber,
    createdAt: o.createdAt,
  };
}

export function jobTrack(q: Pick<JobSource, 'status' | 'orders'> & { findings?: PendingFinding[] }): Track {
  const o = q.orders[0];
  return trackOf({
    requestStatus: q.status,
    openMustFix: mustFixWaiting(q.findings ?? []),
    order: o
      ? {
          status: o.status,
          amountDueNow: o.amountDueNow.toFixed(2),
          amountPaid: o.amountPaid.toFixed(2),
          heldFrom: o.events[0]?.status ?? null,
          sampleWaiting: o.samples[0] ? o.samples[0].status === 'WAITING' : true,
        }
      : null,
  });
}

export function jobRow(q: JobSource) {
  const base = requestRow(q);
  const order = q.orders[0];
  return {
    id: q.id,
    reference: q.reference,
    title: jobTitle(q.items, q.service.name),
    status: q.status,
    service: q.service,
    project: q.project,
    itemCount: q.items.length,
    quote: base.quote,
    order: jobOrder(order),
    track: jobTrack(q),
    submittedAt: q.submittedAt,
    // A job is as fresh as its newest part: the request or the order.
    updatedAt: order && order.updatedAt > q.updatedAt ? order.updatedAt : q.updatedAt,
  };
}
export type JobRowDto = ReturnType<typeof jobRow>;
