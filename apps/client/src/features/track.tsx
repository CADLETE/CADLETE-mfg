import type { JobRow, Track } from '@cadlete/shared';
import { MOVE_LABEL, TRACK_LABEL, TRACK_SHORT, TRACK_STOPS, date, money } from '@cadlete/shared';
import { cx } from '@cadlete/ui';
import { Icon } from '@cadlete/ui/shell';

/**
 * The job track on screen. A job is one request with its quotation and order;
 * it sits at one of seven stops and is either the customer's move or with
 * CADLETE. The rule itself lives in @cadlete/shared (track.ts).
 */

/** Where a job leads: back into the brief while it is unsent, to its order once it has one. */
export function jobHref(j: Pick<JobRow, 'id' | 'status' | 'order'>): string {
  if (j.status === 'DRAFT') return `/quotes/new/?draft=${j.id}`;
  return j.order ? `/order/?id=${j.order.id}` : `/request/?id=${j.id}`;
}

/** The amount a job stands at: the order total once ordered, the quotation before that. */
export function jobAmount(j: Pick<JobRow, 'quote' | 'order'>): string {
  if (j.order) return money(j.order.grandTotal, j.order.currency);
  if (!j.quote) return '';
  return `${j.quote.kind === 'PRELIMINARY_ESTIMATE' ? '≈ ' : ''}${money(j.quote.grandTotal, j.quote.currency)}`;
}

const TURN: Record<Track['turn'], { label: string; cls: string }> = {
  you: { label: 'Your move', cls: 'bg-brand-red text-white' },
  cadlete: { label: 'With CADLETE', cls: 'bg-brand-black text-white' },
  done: { label: 'Delivered', cls: 'bg-brand-ok-bg text-brand-ok' },
  closed: { label: 'Closed', cls: 'bg-brand-surface-2 text-brand-muted' },
};

export function TurnChip({ track }: { track: Track }) {
  // An unsent brief is the customer's to finish, but it is not counted as a move waiting on them.
  const t = track.paused
    ? { label: 'On hold', cls: 'bg-brand-warn-bg text-brand-warn' }
    : track.move === 'finish_brief'
      ? { label: 'Not sent', cls: 'bg-brand-surface-2 text-brand-muted' }
      : TURN[track.turn];
  return (
    <span
      className={cx('inline-flex shrink-0 items-center rounded-full px-2.5 py-1 font-inter text-[11px] font-semibold leading-none', t.cls)}
    >
      {t.label}
    </span>
  );
}

/** Seven short bars for list rows: filled up to the current stop. */
export function MiniTrack({ track }: { track: Track }) {
  const closed = track.turn === 'closed';
  return (
    <div
      className="flex items-center gap-1"
      role="img"
      aria-label={`Stop ${track.index + 1} of ${TRACK_STOPS.length}: ${TRACK_LABEL[track.stop]}`}
    >
      {TRACK_STOPS.map((s, i) => (
        <span
          key={s}
          className={cx(
            'h-1.5 w-5 rounded-full sm:w-6',
            closed
              ? i <= track.index
                ? 'bg-brand-hint'
                : 'bg-brand-surface-2'
              : i < track.index
                ? 'bg-brand-black'
                : i === track.index
                  ? track.turn === 'you'
                    ? 'bg-brand-red'
                    : track.turn === 'done'
                      ? 'bg-brand-ok'
                      : 'bg-brand-black'
                  : 'bg-brand-surface-2',
          )}
        />
      ))}
    </div>
  );
}

/** The full line with its seven named stops, for the top of a job's page. */
export function JobTrack({ track, reached }: { track: Track; reached?: Partial<Record<(typeof TRACK_STOPS)[number], string>> }) {
  const closed = track.turn === 'closed';
  return (
    <div className="rounded-2xl border border-brand-border bg-brand-white p-5 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-poppins text-[16px] font-bold leading-snug text-brand-black md:text-[18px]">{track.headline}</p>
        <TurnChip track={track} />
      </div>
      <ol className="mt-5 grid grid-cols-7" aria-label="Where this job stands">
        {TRACK_STOPS.map((s, i) => {
          const past = i < track.index;
          const here = i === track.index;
          const node = closed
            ? here || past
              ? 'border-brand-hint bg-brand-hint'
              : 'border-brand-border bg-brand-white'
            : past
              ? 'border-brand-black bg-brand-black'
              : here
                ? track.turn === 'you'
                  ? 'border-brand-red bg-brand-red ring-4 ring-brand-red-light'
                  : track.turn === 'done'
                    ? 'border-brand-ok bg-brand-ok'
                    : 'border-brand-black bg-brand-black ring-4 ring-brand-surface-2'
                : 'border-brand-border bg-brand-white';
          return (
            <li key={s} className="relative min-w-0 text-center" aria-current={here ? 'step' : undefined}>
              {i > 0 && (
                <span
                  aria-hidden="true"
                  className={cx(
                    'absolute right-1/2 top-[7px] h-0.5 w-full -translate-y-1/2',
                    closed ? 'bg-brand-border' : i <= track.index ? 'bg-brand-black' : 'bg-brand-border',
                  )}
                />
              )}
              <span className={cx('relative z-10 mx-auto block h-3.5 w-3.5 rounded-full border-2', node)} />
              <span
                className={cx(
                  'mt-2 block truncate px-0.5 font-inter text-[10px] font-semibold sm:text-[11px]',
                  here ? 'text-brand-black' : past ? 'text-brand-muted' : 'text-brand-hint',
                )}
              >
                <span className="sm:hidden">{TRACK_SHORT[s]}</span>
                <span className="hidden sm:inline">{TRACK_LABEL[s]}</span>
              </span>
              {reached?.[s] && <span className="hidden font-inter text-[10px] text-brand-hint md:block">{date(reached[s])}</span>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function Meta({ job }: { job: JobRow }) {
  return (
    <span className="mt-0.5 block truncate font-inter text-[12px] text-brand-hint">
      {job.order ? `${job.order.reference} · ` : ''}
      {job.reference} · {job.service.name}
      {job.project ? ` · ${job.project.name}` : ''}
    </span>
  );
}

/** A job on the home board. In the "your move" lane it carries the button for that move. */
export function JobCard({ job, lane }: { job: JobRow; lane: 'you' | 'cadlete' }) {
  const amount = jobAmount(job);
  const due = job.order ? Number(job.order.amountDueNow) - Number(job.order.amountPaid) : 0;
  return (
    <a
      href={jobHref(job)}
      className="group block rounded-xl border border-brand-border bg-brand-white p-4 transition-colors hover:border-brand-black focus-visible:outline-2 focus-visible:outline-brand-black"
    >
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0">
          <span className="block truncate font-poppins text-[15px] font-semibold text-brand-black">{job.title}</span>
          <Meta job={job} />
        </span>
        {amount && <span className="shrink-0 font-poppins text-[14px] font-bold text-brand-black">{amount}</span>}
      </span>
      <span className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <span className="min-w-0">
          <MiniTrack track={job.track} />
          <span className="mt-1.5 block font-inter text-[13px] leading-snug text-brand-body">
            {job.track.move === 'pay' && due > 0 ? `${money(due, job.order!.currency)} due before production starts` : job.track.headline}
          </span>
        </span>
        {lane === 'you' && job.track.move && (
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-brand-red px-3 py-2 font-poppins text-[12px] font-bold text-white group-hover:bg-brand-red-hover">
            {MOVE_LABEL[job.track.move]}
            <Icon name="arrow" className="h-3.5 w-3.5" />
          </span>
        )}
      </span>
    </a>
  );
}

/** One line of the Jobs list. */
export function JobLine({ job, showProject = true }: { job: JobRow; showProject?: boolean }) {
  const amount = jobAmount(job);
  return (
    <li>
      <a
        href={jobHref(job)}
        className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-2 px-4 py-4 hover:bg-brand-surface focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-black md:grid-cols-[minmax(0,1.5fr)_minmax(0,1.2fr)_190px] md:px-5"
      >
        <span className="min-w-0">
          <span className="block truncate font-poppins text-[15px] font-semibold text-brand-black">{job.title}</span>
          <span className="mt-0.5 block truncate font-inter text-[12px] text-brand-hint">
            {job.order ? `${job.order.reference} · ` : ''}
            {job.reference} · {job.service.name}
            {showProject && job.project ? ` · ${job.project.name}` : ''}
          </span>
        </span>
        <span className="order-3 col-span-2 min-w-0 md:order-none md:col-span-1">
          <MiniTrack track={job.track} />
          <span className="mt-1.5 block truncate font-inter text-[13px] text-brand-body">{job.track.headline}</span>
        </span>
        <span className="flex flex-col items-end gap-1.5 text-right">
          <TurnChip track={job.track} />
          <span className="font-inter text-[13px] text-brand-body">
            {amount && <strong className="font-semibold text-brand-black">{amount} · </strong>}
            <span className="text-brand-hint">{date(job.updatedAt)}</span>
          </span>
        </span>
      </a>
    </li>
  );
}

export function JobLines({ jobs, showProject }: { jobs: JobRow[]; showProject?: boolean }) {
  return (
    <ul className="divide-y divide-brand-border overflow-hidden rounded-2xl border border-brand-border bg-brand-white">
      {jobs.map((j) => (
        <JobLine key={j.id} job={j} showProject={showProject} />
      ))}
    </ul>
  );
}
