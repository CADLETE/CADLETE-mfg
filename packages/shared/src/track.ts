/**
 * The job track: CADLETE's own way of showing where a customer's job stands.
 *
 * A job is one request and everything that grows out of it (its quotation and
 * its order). It moves along one line of seven stops, and at any moment it is
 * in exactly one pair of hands: the customer's ("your move") or CADLETE's.
 *
 * This file is the single place that turns the internal statuses of a request,
 * a quotation and an order into that picture. The API uses it to build lists
 * and counters; the apps use it to draw the track. Nothing else should map a
 * status to customer wording.
 */

export const TRACK_STOPS = ['brief', 'review', 'quotation', 'order', 'production', 'quality', 'delivery'] as const;
export type TrackStop = (typeof TRACK_STOPS)[number];

export const TRACK_LABEL: Record<TrackStop, string> = {
  brief: 'Brief',
  review: 'Engineer review',
  quotation: 'Quotation',
  order: 'Order',
  production: 'Production',
  quality: 'Quality check',
  delivery: 'Delivery',
};

/** Short form for tight spaces (list rows, phone screens). */
export const TRACK_SHORT: Record<TrackStop, string> = {
  brief: 'Brief',
  review: 'Review',
  quotation: 'Quote',
  order: 'Order',
  production: 'Make',
  quality: 'Check',
  delivery: 'Ship',
};

/**
 * Whose move it is.
 * - you: the job waits for the customer.
 * - cadlete: CADLETE is working on it.
 * - done: delivered.
 * - closed: ended without an order being delivered (declined, expired, cancelled).
 */
export type Turn = 'you' | 'cadlete' | 'done' | 'closed';

/** What the customer is asked to do when it is their move. */
export type MoveKind = 'finish_brief' | 'answer' | 'revise' | 'decide' | 'pay' | 'approve_sample';

export interface Track {
  stop: TrackStop;
  /** Position of `stop` on the line, 0 to 6. */
  index: number;
  turn: Turn;
  /** One line that says where the job is, in plain words. */
  headline: string;
  /** Set when `turn` is "you". */
  move: MoveKind | null;
  /** The job is paused (on hold). The stop is where it paused. */
  paused: boolean;
}

export interface TrackInput {
  requestStatus: string;
  /** Engineer findings marked "must change" that the customer has not answered yet. */
  openMustFix?: number;
  order?: {
    status: string;
    amountDueNow: string | number;
    amountPaid: string | number;
    /** Where the order was before it was put on hold, when known. */
    heldFrom?: string | null;
    /** At the sample stage: false once the customer asked for changes and CADLETE is reworking the sample. */
    sampleWaiting?: boolean;
  } | null;
}

const at = (stop: TrackStop, turn: Turn, headline: string, move: MoveKind | null = null, paused = false): Track => ({
  stop,
  index: TRACK_STOPS.indexOf(stop),
  turn,
  headline,
  move,
  paused,
});

/** Orders that have not reached the shop floor yet. A payment that is due holds the job here. */
const BEFORE_PRODUCTION = ['CONFIRMED', 'ENGINEERING_REVIEW', 'PROCUREMENT', 'PRODUCTION_SCHEDULED'];

const ORDER_HEADLINE: Record<string, [TrackStop, string]> = {
  CONFIRMED: ['order', 'Order confirmed'],
  ENGINEERING_REVIEW: ['order', 'Final engineering check before production'],
  PROCUREMENT: ['order', 'Buying materials'],
  PRODUCTION_SCHEDULED: ['order', 'Production is scheduled'],
  SAMPLE_APPROVAL: ['production', 'First sample is ready for you to approve'],
  IN_PRODUCTION: ['production', 'In production'],
  QUALITY_INSPECTION: ['quality', 'Being inspected'],
  READY_TO_DISPATCH: ['quality', 'Inspected and packed, ready to dispatch'],
  SHIPPED: ['delivery', 'On its way to you'],
  DELIVERED: ['delivery', 'Delivered'],
  COMPLETED: ['delivery', 'Delivered and closed'],
};

export function trackOf(input: TrackInput): Track {
  const o = input.order;
  if (o) {
    if (o.status === 'CANCELLED') return at('order', 'closed', 'Order cancelled');
    if (o.status === 'ON_HOLD') {
      const [stop] = ORDER_HEADLINE[o.heldFrom ?? ''] ?? ['order'];
      return at(stop, 'cadlete', 'On hold. See the latest update', null, true);
    }
    const due = Number(o.amountDueNow) - Number(o.amountPaid);
    if (due > 0.004 && BEFORE_PRODUCTION.includes(o.status)) return at('order', 'you', 'Payment due before production starts', 'pay');
    if (o.status === 'SAMPLE_APPROVAL') {
      return o.sampleWaiting === false
        ? at('production', 'cadlete', 'We are reworking the sample after your comments')
        : at('production', 'you', ORDER_HEADLINE.SAMPLE_APPROVAL![1], 'approve_sample');
    }
    const [stop, headline] = ORDER_HEADLINE[o.status] ?? ['order', 'Order confirmed'];
    return at(stop, o.status === 'DELIVERED' || o.status === 'COMPLETED' ? 'done' : 'cadlete', headline);
  }

  switch (input.requestStatus) {
    case 'DRAFT':
      return at('brief', 'you', 'Brief started, not sent yet', 'finish_brief');
    case 'NEEDS_INFO':
      return (input.openMustFix ?? 0) > 0
        ? at('review', 'you', 'Our engineer asks for a change to your design', 'revise')
        : at('review', 'you', 'We have a question for you', 'answer');
    case 'NEW':
    case 'FILES_PROCESSING':
    case 'READY_FOR_INSTANT_QUOTE':
    case 'UNDER_ENGINEERING_REVIEW':
      return at('review', 'cadlete', 'An engineer is reviewing your brief');
    case 'COSTING':
    case 'APPROVAL_REQUIRED':
      return at('quotation', 'cadlete', 'We are preparing your quotation');
    case 'NEGOTIATION':
      return at('quotation', 'cadlete', 'We are revising your quotation');
    case 'QUOTE_SENT':
      return at('quotation', 'you', 'Your quotation is ready for your decision', 'decide');
    case 'ACCEPTED':
    case 'CONVERTED':
      return at('order', 'cadlete', 'Order confirmed');
    case 'REJECTED':
      return at('quotation', 'closed', 'You declined this quotation');
    case 'EXPIRED':
      return at('quotation', 'closed', 'This quotation has expired');
    case 'CANCELLED':
      return at('brief', 'closed', 'Cancelled');
    default:
      return at('review', 'cadlete', 'An engineer is reviewing your brief');
  }
}

/** Button wording for each kind of move. */
export const MOVE_LABEL: Record<MoveKind, string> = {
  finish_brief: 'Finish and send',
  answer: 'Answer',
  revise: 'See what to change',
  decide: 'Review quotation',
  pay: 'Pay now',
  approve_sample: 'See the sample',
};

/** Filters of the Jobs list. */
export const JOB_VIEWS = ['all', 'you', 'cadlete', 'draft', 'finished'] as const;
export type JobView = (typeof JOB_VIEWS)[number];

export function inView(track: Track, requestStatus: string, view: JobView): boolean {
  const draft = requestStatus === 'DRAFT';
  switch (view) {
    case 'all':
      return true;
    case 'draft':
      return draft;
    case 'you':
      return track.turn === 'you' && !draft;
    case 'cadlete':
      return track.turn === 'cadlete';
    case 'finished':
      return track.turn === 'done' || track.turn === 'closed';
  }
}
