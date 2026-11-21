import { useEffect, useState } from 'react';
import type { JobList, JobView } from '@cadlete/shared';
import { JOB_VIEWS } from '@cadlete/shared';
import { Button, EmptyState, Input, LinkButton, Loading, Notice, PageHeader, cx } from '@cadlete/ui';
import { Icon } from '@cadlete/ui/shell';
import { api, ApiError } from '../../lib/api';
import ClientFrame from '../frame';
import { JobLines } from '../track';

const VIEWS: Record<JobView, { label: string; empty: string }> = {
  all: { label: 'All jobs', empty: 'You have no jobs yet. A job starts when you ask for a quotation.' },
  you: { label: 'Your move', empty: 'Nothing is waiting for you. We will email you when something is.' },
  cadlete: { label: 'With CADLETE', empty: 'We are not working on anything for you right now.' },
  draft: { label: 'Unsent briefs', empty: 'No unsent briefs. A brief you start but do not send is kept here.' },
  finished: { label: 'Finished', empty: 'No delivered or closed jobs yet.' },
};

function Body() {
  const params = new URLSearchParams(window.location.search);
  const wanted = params.get('view') as JobView | null;
  const [view, setView] = useState<JobView>(wanted && JOB_VIEWS.includes(wanted) ? wanted : 'all');
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<JobList | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setError(null);
    const qs = new URLSearchParams({ view, page: String(page), ...(applied ? { search: applied } : {}) });
    api<JobList>(`/jobs?${qs}`)
      .then((r) => live && setData(r))
      .catch((e) => live && setError(e instanceof ApiError ? e.message : 'Could not load your jobs.'));
    return () => {
      live = false;
    };
  }, [view, applied, page]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const choose = (v: JobView) => {
    setView(v);
    setPage(1);
    window.history.replaceState(null, '', v === 'all' ? window.location.pathname : `?view=${v}`);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        label="Jobs"
        title="Jobs"
        sub="Each job is one request with its quotation and its order, on one track from brief to delivery."
        actions={
          <LinkButton href="/quotes/new/">
            <Icon name="plus" className="h-4 w-4" />
            Get a quote
          </LinkButton>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Show">
          {JOB_VIEWS.map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={view === v}
              onClick={() => choose(v)}
              className={cx(
                'inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 font-inter text-[13px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-black',
                view === v
                  ? 'border-brand-black bg-brand-black text-white'
                  : 'border-brand-border bg-brand-white text-brand-body hover:border-brand-black',
              )}
            >
              {VIEWS[v].label}
              {data && (
                <span
                  className={cx(
                    'rounded-full px-1.5 py-0.5 text-[11px] leading-none',
                    view === v
                      ? 'bg-white/20 text-white'
                      : v === 'you' && data.counts.you > 0
                        ? 'bg-brand-red text-white'
                        : 'bg-brand-surface-2 text-brand-muted',
                  )}
                >
                  {data.counts[v]}
                </span>
              )}
            </button>
          ))}
        </div>
        <form
          className="flex w-full gap-2 sm:w-auto"
          onSubmit={(e) => {
            e.preventDefault();
            setApplied(search.trim());
            setPage(1);
          }}
        >
          <Input
            aria-label="Search jobs"
            placeholder="Part, project, order or PO number"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="sm:w-[260px]"
          />
          <Button type="submit" variant="secondary">
            Search
          </Button>
        </form>
      </div>

      {error && <Notice kind="error">{error}</Notice>}
      {!data && !error && <Loading />}

      {data && data.jobs.length === 0 && (
        <EmptyState
          title={applied ? 'No job matches your search' : 'Nothing here'}
          action={!applied && view === 'all' ? <LinkButton href="/quotes/new/">Get your first quote</LinkButton> : undefined}
        >
          {applied ? 'Try a part name, a project, an order reference or your PO number.' : VIEWS[view].empty}
        </EmptyState>
      )}

      {data && data.jobs.length > 0 && <JobLines jobs={data.jobs} />}

      {data && pages > 1 && (
        <nav className="flex items-center justify-between" aria-label="Pages">
          <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <span className="font-inter text-[13px] text-brand-muted">
            Page {page} of {pages}
          </span>
          <Button variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </nav>
      )}
    </div>
  );
}

export default function Jobs() {
  return <ClientFrame active="Jobs">{() => <Body />}</ClientFrame>;
}
