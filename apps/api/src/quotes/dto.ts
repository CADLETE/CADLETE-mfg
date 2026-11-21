import type {
  Quote,
  QuoteVersion,
  QuoteLineItem,
  QuoteRequest,
  QuoteRequestItem,
  QuoteRequestFile,
  Service,
  CrmActivity,
} from '../generated/prisma/client';
import { fileDto } from '../files/service';
import { jobOrder, jobTrack, type JobSource } from '../home/rows';
import { findingCustomerDto } from '../review/service';
import type { Prisma } from '../generated/prisma/client';

type FileForDto = Parameters<typeof fileDto>[0];
type VersionWithLines = QuoteVersion & { lineItems: QuoteLineItem[] };
export type QuoteWithVersions = Quote & { versions: VersionWithLines[] };

const n = (d: { toFixed: (n: number) => string } | null | undefined, places = 2) => (d == null ? null : d.toFixed(places));

/** Customer-facing quote. Excludes internal cost, margin, confidence score,
 * internal notes and the calculation trace. */
export function quoteCustomerDto(q: QuoteWithVersions) {
  const v = q.versions[0];
  const calc = (v?.calculation ?? {}) as {
    outcome?: { estimateRange?: unknown; isDemoPricing?: boolean; notes?: string[]; tax?: { label: string; ratePct: number } | null };
    tax?: { label: string; ratePct: number } | null;
  };
  const tax = calc.outcome?.tax ?? calc.tax ?? null;
  return {
    id: q.id,
    reference: q.reference,
    // While staff prepare a revision or wait for approval, the customer still holds the last issued version.
    status: q.status === 'DRAFT' || q.status === 'PENDING_APPROVAL' ? 'SENT' : q.status,
    createdAt: q.createdAt,
    acceptedAt: q.acceptedAt,
    /** A team member asked the company's buyers to confirm this quotation. */
    handoff: q.handoffAt ? { by: q.handoffByName, at: q.handoffAt, note: q.handoffNote } : null,
    version: v
      ? {
          version: v.version,
          kind: v.kind,
          currency: v.currency,
          subtotal: n(v.subtotal),
          discountTotal: n(v.discountTotal),
          taxTotal: n(v.taxTotal),
          taxLabel: tax ? `${tax.label} (${tax.ratePct}%)` : null,
          shippingTotal: n(v.shippingTotal),
          grandTotal: n(v.grandTotal),
          estimateRange: calc.outcome?.estimateRange ?? null,
          isDemoPricing: !!calc.outcome?.isDemoPricing,
          validUntil: v.validUntil,
          leadTimeDays: v.leadTimeDays,
          assumptions: v.assumptions,
          exclusions: v.exclusions,
          terms: v.terms,
          customerNotes: v.customerNotes,
          issuedAt: v.issuedAt,
          lineItems: v.lineItems.map((l) => ({
            id: l.id,
            kind: l.kind,
            title: l.title,
            description: l.description,
            quantity: n(l.quantity, 0),
            unitPrice: n(l.unitPrice),
            total: n(l.total),
            specs: l.specs,
          })),
        }
      : null,
  };
}

/** Staff view: everything, gated by the caller's permissions. */
export function quoteAdminDto(q: QuoteWithVersions, canSeeCosts: boolean) {
  const base = quoteCustomerDto(q);
  return {
    ...base,
    status: q.status,
    versions: q.versions.map((v) => ({
      id: v.id,
      version: v.version,
      kind: v.kind,
      grandTotal: n(v.grandTotal),
      confidence: v.confidence,
      confidenceScore: v.confidenceScore,
      internalNotes: v.internalNotes,
      createdAt: v.createdAt,
      issuedAt: v.issuedAt,
      ...(canSeeCosts
        ? {
            internalCostTotal: n(v.internalCostTotal),
            calculation: v.calculation,
            lineItemCosts: v.lineItems.map((l) => ({ id: l.id, unitCost: n(l.unitCost, 4) })),
          }
        : {}),
    })),
  };
}

export type RequestForDto = QuoteRequest & {
  service: Service;
  project?: { id: string; name: string } | null;
  items: QuoteRequestItem[];
  attachments: QuoteRequestFile[];
  quotes: QuoteWithVersions[];
  activities?: CrmActivity[];
  orders?: JobSource['orders'];
  findings?: Prisma.ReviewFindingGetPayload<{ include: { item: { select: { revision: true } } } }>[];
};

export function requestCustomerDto(r: RequestForDto, files: Map<string, FileForDto>) {
  return {
    id: r.id,
    reference: r.reference,
    status: r.status,
    mode: r.mode,
    service: { slug: r.service.slug, name: r.service.name },
    project: r.project ?? null,
    description: r.description,
    options: r.options,
    contact: r.contact,
    /** Delivery terms and import details the customer gave. */
    delivery: r.delivery ?? null,
    deliveryAnsweredAt: r.deliveryAnsweredAt ?? null,
    submittedAt: r.submittedAt,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    items: r.items.map((i) => ({
      id: i.id,
      name: i.name,
      quantity: i.quantity,
      configuration: i.configuration,
      note: i.note,
      revision: i.revision,
      file: i.fileId && files.has(i.fileId) ? fileDto(files.get(i.fileId)!) : null,
    })),
    attachments: r.attachments.filter((a) => files.has(a.fileId)).map((a) => ({ role: a.role, file: fileDto(files.get(a.fileId)!) })),
    quotes: r.quotes.map(quoteCustomerDto),
    order: jobOrder(r.orders?.[0]),
    track: jobTrack({ status: r.status, orders: r.orders ?? [], findings: r.findings ?? [] }),
    /** The engineer's review, once it has been shared. */
    review: (r.findings ?? []).map(findingCustomerDto),
    messages: (r.activities ?? [])
      .filter((a) => !a.isInternal && (a.type.startsWith('message.') || a.type === 'quote.rejected'))
      .map((a) => ({ id: a.id, from: a.type === 'message.staff' ? 'cadlete' : 'customer', body: a.summary, createdAt: a.createdAt })),
  };
}
