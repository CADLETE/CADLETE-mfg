export function money(value: string | number | null | undefined, currency = 'INR'): string {
  if (value === null || value === undefined || value === '') return '';
  const n = typeof value === 'string' ? Number(value) : value;
  return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-GB', { style: 'currency', currency, maximumFractionDigits: 2 }).format(n);
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function dims(size: number[] | undefined, digits = 1): string {
  if (!size?.length) return '';
  return `${size.map((v) => Number(v).toFixed(digits)).join(' × ')} mm`;
}

export function date(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export const STATUS_LABEL: Record<string, string> = {
  DRAFT: 'Draft',
  NEW: 'Received',
  FILES_PROCESSING: 'Processing files',
  NEEDS_INFO: 'Needs information',
  READY_FOR_INSTANT_QUOTE: 'Ready to quote',
  UNDER_ENGINEERING_REVIEW: 'Engineer reviewing',
  COSTING: 'Costing',
  APPROVAL_REQUIRED: 'Awaiting approval',
  QUOTE_SENT: 'Quote ready',
  NEGOTIATION: 'In discussion',
  ACCEPTED: 'Accepted',
  REJECTED: 'Declined',
  EXPIRED: 'Expired',
  CONVERTED: 'Order placed',
  CANCELLED: 'Cancelled',
  SENT: 'Issued',
  PENDING_APPROVAL: 'Awaiting approval',
  APPROVED: 'Approved',
  WITHDRAWN: 'Withdrawn',
};

/** Colour group for a request or quote status pill. */
export function statusKind(s: string): 'good' | 'warn' | 'bad' | 'dark' | 'neutral' {
  if (['QUOTE_SENT', 'ACCEPTED', 'CONVERTED', 'SENT', 'APPROVED'].includes(s)) return 'good';
  if (['NEEDS_INFO', 'APPROVAL_REQUIRED', 'NEGOTIATION', 'PENDING_APPROVAL'].includes(s)) return 'warn';
  if (['REJECTED', 'EXPIRED', 'CANCELLED', 'WITHDRAWN'].includes(s)) return 'bad';
  if (s === 'DRAFT') return 'neutral';
  return 'dark';
}
