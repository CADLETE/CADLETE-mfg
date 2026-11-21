import type { DeliveryAnswersDto } from './delivery';
import type { JobView, Track } from './track';
import type { JobWeight, PartWeight } from './weight';

export type Severity = 'error' | 'warning' | 'advisory';
export interface Issue {
  code: string;
  severity: Severity;
  message: string;
}

export type Readiness = 'READY' | 'READY_WITH_WARNINGS' | 'REVIEW_RECOMMENDED' | 'UNABLE_TO_PROCESS';
export type FileStatus = 'QUEUED' | 'PROCESSING' | 'STORED' | 'REJECTED' | Readiness;

export interface FileDto {
  id: string;
  name: string;
  extension: string;
  sizeBytes: number;
  format: {
    key: string;
    label: string;
    support: string;
    category: string;
    preview: 'mesh' | 'drawing2d' | 'pcb' | null;
    note: string;
  } | null;
  status: FileStatus;
  statusMessage: string | null;
  createdAt: string;
  analysis: { readiness: Readiness; metrics: Record<string, any>; issues: Issue[]; analyzerVersion: string } | null;
  previews: string[];
}

export interface RequirementField {
  key: string;
  label: string;
  type: 'select' | 'multiselect' | 'number' | 'text' | 'textarea' | 'boolean' | 'date';
  section?: 'essentials' | 'tooling' | 'finish' | 'quality' | 'delivery';
  options?: string[];
  required?: boolean;
  help?: string;
  unit?: string;
  placeholder?: string;
  showIf?: { key: string; equals: string[] };
  hideIf?: { key: string; equals: string[] };
  min?: number;
  max?: number;
}

export interface ServiceSummary {
  slug: string;
  name: string;
  category: 'MANUFACTURING' | 'ELECTRONICS' | 'ENGINEERING';
  summary: string;
  defaultMode: 'INSTANT' | 'ESTIMATE_REVIEW' | 'MANUAL';
  instantAvailable: boolean;
  fileRequired: boolean;
}

export interface ServiceDetail extends ServiceSummary {
  isDemoPricing: boolean;
  currency: string | null;
  acceptedFormats: {
    key: string;
    label: string;
    extensions: string[];
    support: string;
    note: string;
    maxMb: number;
    category: string;
    priced: boolean;
  }[];
  /** What the per-part quantity means for this service. */
  quantityLabel: string;
  requirements: RequirementField[];
  options: Record<string, any> | null;
  leadTimes: { code: string; name: string; days: number }[];
}

export interface QuoteVersionDto {
  version: number;
  kind: 'INSTANT' | 'PRELIMINARY_ESTIMATE' | 'FIRM';
  currency: string;
  subtotal: string;
  discountTotal: string;
  taxTotal: string;
  taxLabel: string | null;
  shippingTotal: string;
  grandTotal: string;
  estimateRange: { low: string; high: string } | null;
  isDemoPricing: boolean;
  validUntil: string;
  leadTimeDays: number | null;
  assumptions: string[];
  exclusions: string[];
  terms: string | null;
  customerNotes: string | null;
  issuedAt: string | null;
  lineItems: {
    id: string;
    kind: string;
    title: string;
    description: string | null;
    quantity: string;
    unitPrice: string;
    total: string;
    specs: Record<string, string> | null;
  }[];
}

export interface QuoteDto {
  id: string;
  reference: string;
  status: string;
  createdAt: string;
  acceptedAt: string | null;
  /** A team member asked the company's buyers to confirm this quotation. */
  handoff: { by: string | null; at: string; note: string | null } | null;
  version: QuoteVersionDto | null;
}

export interface RequestDto {
  id: string;
  reference: string;
  status: string;
  mode: 'INSTANT' | 'ESTIMATE_REVIEW' | 'MANUAL';
  service: { slug: string; name: string };
  project: { id: string; name: string } | null;
  description: string | null;
  options: Record<string, any>;
  contact: Record<string, string> | null;
  /** Delivery terms and import details the customer gave. */
  delivery?: DeliveryAnswersDto | null;
  deliveryAnsweredAt?: string | null;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
  items: {
    id: string;
    name: string;
    quantity: number;
    configuration: Record<string, any>;
    /** What is different about this part, in the customer's words. */
    note: string | null;
    /** Goes up each time the part's file is replaced after an engineer's review. */
    revision: number;
    file: FileDto | null;
    /** Weight from the file's volume and the material; null when the service's parts are not weighed. */
    weight: PartWeight | null;
  }[];
  /** Net weight of all the parts, when the service's parts are weighed. */
  weight: JobWeight | null;
  attachments: { role: string; file: FileDto }[];
  quotes: QuoteDto[];
  /** The order placed from this request, once there is one. */
  order: JobOrder | null;
  track: Track;
  /** The engineer's review findings that have been shared with the customer. */
  review: ReviewFindingDto[];
  /** The named DFM engineer who owns this job (or the colleague covering while they are away). Null until assigned. */
  engineer?: JobEngineer | null;
}

/** The customer's engineer for a job. */
export interface JobEngineer {
  name: string;
  title: string;
  email: string;
  phone: string | null;
  /** True while a colleague covers for the owner. */
  covering: boolean;
}

/** One point of an engineer's review, as the customer sees it. */
export interface ReviewFindingDto {
  id: string;
  /** The part it is about; null when it concerns the whole job. */
  itemId: string | null;
  severity: 'MUST_FIX' | 'SUGGESTION';
  title: string;
  detail: string;
  status: 'OPEN' | 'ANSWERED' | 'RESOLVED' | 'WAIVED';
  sharedAt: string | null;
  reply: 'WILL_REVISE' | 'KEEP_AS_IS' | 'QUESTION' | null;
  replyNote: string | null;
  repliedAt: string | null;
  closedAt: string | null;
  closeNote: string | null;
  /** The customer still has something to do about this finding. */
  awaitsYou: boolean;
  /** They said they would send a revised file, and it has not arrived yet. */
  needsFile: boolean;
}

/** A finding in the staff console: also drafts, and who wrote and closed it. */
export interface StaffFindingDto extends ReviewFindingDto {
  raisedOnRevision: number;
  partRevision: number | null;
  createdAt: string;
  createdBy: string | null;
  closedBy: string | null;
}

export interface PricedItem {
  itemId: string;
  name: string;
  quantity: number;
  status: 'priced' | 'estimate' | 'review' | 'incomplete';
  reasons: string[];
  fieldErrors?: { path: string; message: string }[];
  unitPrice: string | null;
  total: string | null;
  leadTimeDays: number | null;
  specs: Record<string, string>;
  quantityBreaks: { quantity: number; unitPrice: string }[];
}

export interface PricingOutcome {
  mode: 'INSTANT' | 'PRELIMINARY_ESTIMATE' | 'REVIEW_REQUIRED' | 'INCOMPLETE';
  currency: string;
  isDemoPricing: boolean;
  items: PricedItem[];
  subtotal: string | null;
  minimumOrderAdjustment: string | null;
  tax: { label: string; ratePct: number; amount: string } | null;
  total: string | null;
  estimateRange: { low: string; high: string } | null;
  leadTime: { code: string; name: string; days: number } | null;
  leadTimeOptions: { code: string; name: string; days: number }[];
  reasons: string[];
  validityDays: number;
  notes: string[];
}

export type PriceResult =
  | { state: 'files_processing'; pendingFiles: string[] }
  | { state: 'review_only'; reason: string }
  | { state: 'priced'; outcome: PricingOutcome };

/** GET /auth/me in the client app. */
export type ClientMe =
  | { authenticated: false }
  | {
      authenticated: true;
      user: { id: string; name: string; email: string; emailVerified: boolean };
      companies: { id: string; name: string; isPersonal: boolean; country: string | null; role: CompanyRoleName }[];
    };

/** The signed-in person in the staff and admin consoles. */
export interface StaffMe {
  id: string;
  name: string;
  email: string;
  staffRole: string;
  permissions: string[];
}

// ---------------------------------------------------------------- client app (step 2)

/** One question of a service's intake (see apps/api/src/catalog/services.ts). */
export type FieldSection = 'essentials' | 'tooling' | 'finish' | 'quality' | 'delivery';

export interface ProjectRef {
  id: string;
  name: string;
}

/** A request as shown in the customer's tables. */
export interface RequestRow {
  id: string;
  reference: string;
  status: string;
  mode: string;
  service: { slug: string; name: string };
  project: ProjectRef | null;
  itemCount: number;
  quotes: { id: string; reference: string; status: string }[];
  quote: { id: string; reference: string; status: string; kind: string; currency: string; grandTotal: string; validUntil: string } | null;
  submittedAt: string | null;
  updatedAt: string;
}

/** An order as shown in the customer's tables. */
export interface OrderRow {
  id: string;
  reference: string;
  status: string;
  paymentStatus: string;
  currency: string;
  grandTotal: string;
  amountDueNow: string;
  amountPaid: string;
  poNumber: string | null;
  quoteId: string;
  quoteRequestId: string | null;
  request: { id: string; reference: string } | null;
  service: { slug: string; name: string } | null;
  project: ProjectRef | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  description: string | null;
  customerReference: string | null;
  status: 'ACTIVE' | 'ARCHIVED';
  createdAt: string;
  lastActivityAt: string;
  requestCount: number;
  quotesReady: number;
  orderCount: number;
}

/** The order side of a job, as far as lists and the track need it. */
export interface JobOrder {
  id: string;
  reference: string;
  status: string;
  paymentStatus: string;
  currency: string;
  grandTotal: string;
  amountDueNow: string;
  amountPaid: string;
  poNumber: string | null;
  createdAt: string;
}

/**
 * A job: one request with the quotation and the order that grew out of it.
 * This is what the customer's lists show. `id` and `reference` are the request's.
 */
export interface JobRow {
  id: string;
  reference: string;
  /** What the job is, in the customer's own part names: "Bracket" or "Bracket and 2 more". */
  title: string;
  status: string;
  service: { slug: string; name: string };
  project: ProjectRef | null;
  itemCount: number;
  quote: RequestRow['quote'];
  order: JobOrder | null;
  track: Track;
  submittedAt: string | null;
  updatedAt: string;
}

export interface JobList {
  total: number;
  page: number;
  pageSize: number;
  /** How many jobs sit in each view, for the filter tabs. */
  counts: Record<JobView, number>;
  jobs: JobRow[];
}

/** The home board: what waits for the customer, and what CADLETE is working on. */
export interface HomeData {
  /** True until the customer confirms their email address. */
  confirmEmail: boolean;
  yourMove: JobRow[];
  withCadlete: JobRow[];
  /** The newest unsent brief, if any, and how many there are in all. */
  drafts: { count: number; latest: JobRow | null };
  /** Support conversations where CADLETE replied and waits for the customer. */
  support: { id: string; reference: string; subject: string; lastMessageAt: string }[];
  counts: { yourMove: number; withCadlete: number; finished: number; projects: number };
}

export interface PartRow {
  id: string;
  name: string;
  quantity: number;
  service: { slug: string; name: string };
  project: ProjectRef | null;
  request: { id: string; reference: string; status: string };
  quotedAt: string | null;
  file: { id: string; name: string; sizeBytes: number; sizeMm: number[] | null; previews: string[] } | null;
  lastPrice: { unitPrice: string; quantity: string; currency: string } | null;
}

export interface AddressDto {
  id: string;
  label: string | null;
  line1: string;
  line2: string | null;
  city: string;
  region: string | null;
  postalCode: string | null;
  country: string;
  isDefault: boolean;
}

export interface AccountData {
  user: {
    id: string;
    title: string | null;
    name: string;
    email: string;
    phone: string | null;
    emailVerified: boolean;
    memberSince: string;
  };
  company: {
    id: string;
    name: string;
    isPersonal: boolean;
    country: string | null;
    postalCode: string | null;
    taxId: string | null;
    website: string | null;
  };
  role: CompanyRoleName;
  canManageCompany: boolean;
  addresses: AddressDto[];
}

// ---------------------------------------------------------------- orders

export interface OrderAddress {
  name: string;
  line1: string;
  line2?: string;
  city: string;
  region?: string;
  postalCode?: string;
  country: string;
  phone?: string;
  label?: string;
}

export interface OrderBilling {
  companyName: string;
  taxId?: string;
  email?: string;
  address?: string;
  country?: string;
}

export type PaymentRoute = 'ONLINE' | 'BANK_TRANSFER' | 'PURCHASE_ORDER';

export interface OrderDocumentDto {
  id: string;
  kind: string;
  /** Plain name of the kind: "Invoice", "Inspection report". */
  label: string;
  title: string;
  fileId: string;
  fileName: string;
  sizeBytes: number;
  sampleId: string | null;
  /** Set when the file was posted with a stage update. */
  eventId?: string | null;
  fromCustomer: boolean;
  visibleToCustomer: boolean;
  createdAt: string;
}

export interface OrderSampleDto {
  id: string;
  round: number;
  note: string;
  videoUrl: string | null;
  status: 'WAITING' | 'APPROVED' | 'CHANGES_REQUESTED';
  customerNote: string | null;
  decidedAt: string | null;
  createdAt: string;
  media: OrderDocumentDto[];
}

export interface ShipmentDto {
  id: string;
  carrier: string;
  trackingNumber: string | null;
  trackingUrl: string | null;
  shippedAt: string;
  deliveredAt: string | null;
  note: string | null;
}

export interface OrderDto {
  id: string;
  reference: string;
  status: string;
  paymentStatus: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID' | 'REFUNDED';
  currency: string;
  grandTotal: string;
  amountDueNow: string;
  amountPaid: string;
  /** Agreed days after the invoice to pay the balance; null when the balance is due before dispatch. */
  paymentDays?: number | null;
  poNumber: string | null;
  paymentRoute: PaymentRoute | null;
  shippingAddress: OrderAddress | null;
  billing: OrderBilling | null;
  deliveryNote: string | null;
  quoteId: string;
  quoteRequestId: string | null;
  createdAt: string;
  items: { id: string; kind: string; title: string; description: string | null; quantity: string; unitPrice: string; total: string }[];
  timeline: {
    id: string;
    status: string | null;
    title: string;
    note: string | null;
    /** A video of this stage, when one was linked. */
    videoUrl?: string | null;
    /** Photos posted with this stage update. */
    media?: OrderDocumentDto[];
    createdAt: string;
  }[];
}

/** GET /orders/:id in the client app. */
export interface OrderPage {
  order: OrderDto;
  job: { id: string; reference: string; title: string; service: { slug: string; name: string }; project: ProjectRef | null } | null;
  track: Track;
  documents: OrderDocumentDto[];
  samples: OrderSampleDto[];
  shipments: ShipmentDto[];
  deliveryEditable: boolean;
  bankDetails: string;
  paymentsEnabled: boolean;
}

/** What a customer needs to confirm an order from a quotation (GET /quotes/:id). */
export interface CheckoutInfo {
  paymentsEnabled: boolean;
  advancePct: number;
  termsNote: string;
  dueNow: string;
}

export interface BillingData {
  totals: { currency: string; ordered: string; paid: string; dueNow: string; balance: string }[];
  orders: {
    id: string;
    reference: string;
    poNumber: string | null;
    status: string;
    paymentStatus: string;
    currency: string;
    grandTotal: string;
    amountPaid: string;
    dueNow: string;
    createdAt: string;
  }[];
  payments: {
    id: string;
    order: { id: string; reference: string };
    amount: string;
    currency: string;
    status: string;
    method: string | null;
    reference: string | null;
    at: string;
  }[];
  documents: {
    id: string;
    order: { id: string; reference: string };
    kind: string;
    title: string;
    fileId: string;
    fileName: string;
    createdAt: string;
  }[];
}

// ---------------------------------------------------------------- repeat parts

/** A part with a price agreed for ordering it again. */
export interface RepeatPartDto {
  id: string;
  name: string;
  partNumber: string | null;
  service: { slug: string; name: string };
  file: { id: string; name: string; sizeMm: number[] | null; previews: string[] } | null;
  currency: string;
  priceBreaks: { minQty: number; unitPrice: string }[];
  minQuantity: number;
  leadTimeDays: number | null;
  validUntil: string;
  expired: boolean;
  notes: string | null;
  status: 'ACTIVE' | 'RETIRED';
  updatedAt: string;
}

export interface StaffRepeatPartDto extends RepeatPartDto {
  company: { id: string; name: string } | null;
  sourceItemId: string | null;
}

// ---------------------------------------------------------------- team

export type CompanyRoleName = 'OWNER' | 'ADMIN' | 'BUYER' | 'MEMBER';

/** Roles that may confirm quotations as orders. */
export const ORDER_ROLES: readonly CompanyRoleName[] = ['OWNER', 'ADMIN', 'BUYER'];

export const COMPANY_ROLE_LABEL: Record<CompanyRoleName, string> = { OWNER: 'Owner', ADMIN: 'Admin', BUYER: 'Buyer', MEMBER: 'Member' };

/** What each role may do, in the words the Team page uses. */
export const COMPANY_ROLE_HELP: Record<CompanyRoleName, string> = {
  OWNER: 'Everything, including the team, the company details and other owners.',
  ADMIN: 'Everything except making or changing owners.',
  BUYER: 'Confirms orders and pays. Sees every job of the company.',
  MEMBER: 'Starts and follows jobs, answers engineers and approves samples. Asks a buyer to confirm orders.',
};

export interface TeamData {
  company: { id: string; name: string; isPersonal: boolean };
  myRole: CompanyRoleName;
  canManage: boolean;
  members: {
    userId: string;
    name: string;
    email: string;
    role: CompanyRoleName;
    joinedAt: string;
    lastSignInAt: string | null;
    isYou: boolean;
  }[];
  invitations: {
    id: string;
    email: string;
    name: string | null;
    role: CompanyRoleName;
    invitedBy: string | null;
    createdAt: string;
    expiresAt: string;
  }[];
}

export interface InvitationInfo {
  email: string;
  name: string | null;
  role: CompanyRoleName;
  company: string;
  invitedBy: string | null;
  expiresAt: string;
}

// ---------------------------------------------------------------- support centre

export type SupportTopic = 'JOB' | 'ORDER' | 'BILLING' | 'DELIVERY' | 'QUALITY' | 'ACCOUNT' | 'OTHER';
export type SupportStatus = 'OPEN' | 'WAITING_CUSTOMER' | 'CLOSED';

export const SUPPORT_TOPIC_LABEL: Record<SupportTopic, string> = {
  JOB: 'A quotation or job',
  ORDER: 'An order in production',
  BILLING: 'Invoices and payments',
  DELIVERY: 'Delivery and shipping',
  QUALITY: 'Quality of delivered parts',
  ACCOUNT: 'My account or team',
  OTHER: 'Something else',
};

export interface SupportThreadRow {
  id: string;
  reference: string;
  topic: SupportTopic;
  subject: string;
  status: SupportStatus;
  job: { id: string; reference: string } | null;
  order: { id: string; reference: string } | null;
  lastMessageAt: string;
  createdAt: string;
  closedAt: string | null;
}

export interface SupportThreadDto extends SupportThreadRow {
  messages: {
    id: string;
    fromStaff: boolean;
    internal: boolean;
    author: string;
    body: string;
    files: { id: string; name: string; sizeBytes: number }[];
    createdAt: string;
  }[];
}

// ---------------------------------------------------------------- tooling (mold passport)

/** One line of a mold passport's log. */
export interface ToolLogEntry {
  id: string;
  kind: string;
  title: string;
  note: string | null;
  shots: number | null;
  /** Staff only: entries the customer does not see. */
  isInternal?: boolean;
  createdAt: string;
}

/** A mold or die the customer owns, as their passport shows it. */
export interface ToolDto {
  id: string;
  reference: string;
  kind: 'INJECTION_MOLD' | 'DIE_CASTING_DIE' | 'OTHER';
  kindLabel: string;
  name: string;
  partNames: string[];
  material: string | null;
  cavities: number | null;
  size: string | null;
  weightKg: string | null;
  pressTonnage: number | null;
  runner: string | null;
  expectedLifeShots: number | null;
  shotCount: number;
  /** Share of the expected life used, when a life is stated. */
  lifeUsedPct: number | null;
  status: string;
  statusLabel: string;
  storageLocation: string | null;
  condition: string | null;
  ownedSince: string;
  owner: string;
  orderId: string | null;
  /** The ownership and right-to-move wording printed on the passport. */
  statement: string;
  photos: { fileId: string; caption: string | null; createdAt: string }[];
  log: ToolLogEntry[];
  updatedAt: string;
}

/** The staff view adds internal notes and the full log. */
export interface StaffToolDto extends ToolDto {
  companyId: string;
  quoteRequestId: string | null;
  internalNotes: string | null;
}
