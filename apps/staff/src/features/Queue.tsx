import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { Input, Pill, Select, Spinner } from '@cadlete/ui';
import { STATUS_LABEL, date } from '@cadlete/shared';
import StaffFrame, { PageTitle } from './frame';
import { statusKind } from '@cadlete/shared';
import { DeadlineChip, nextDeadline, type Deadline } from './deadline';

type Row = {
  id: string;
  reference: string;
  status: string;
  mode: string;
  service: string;
  customer: { name: string; email: string; company: string | null; country: string | null } | null;
  assignedTo: { id: string; name: string } | null;
  itemCount: number;
  quotes: { reference: string; status: string }[];
  submittedAt: string;
  routingReason: string | null;
  reply: Deadline;
  quote: Deadline;
};

const MODE: Record<string, string> = { INSTANT: 'Instant', ESTIMATE_REVIEW: 'Review', MANUAL: 'Manual' };

function Body() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [total, setTotal] = useState(0);
  const [dash, setDash] = useState<any>(null);
  const [f, setF] = useState({ status: '', assigned: '', overdue: '', search: '', page: 1 });

  useEffect(() => {
    api('/dashboard')
      .then(setDash)
      .catch(() => {});
  }, []);
  useEffect(() => {
    const qs = new URLSearchParams();
    if (f.status) qs.set('status', f.status);
    if (f.assigned) qs.set('assigned', f.assigned);
    if (f.overdue) qs.set('overdue', '1');
    if (f.search) qs.set('search', f.search);
    if (f.page > 1) qs.set('page', String(f.page));
    const t = setTimeout(
      () => {
        setRows(null);
        api<{ requests: Row[]; total: number }>(`/quote-requests?${qs}`).then((r) => {
          setRows(r.requests);
          setTotal(r.total);
        });
      },
      f.search ? 300 : 0,
    );
    return () => clearTimeout(t);
  }, [f]);

  const s = dash?.byStatus ?? {};
  const tiles = [
    ['New today', dash?.newToday ?? '-'],
    ['Needs engineering', (s.UNDER_ENGINEERING_REVIEW ?? 0) + (s.NEW ?? 0)],
    ['Costing / approval', (s.COSTING ?? 0) + (s.APPROVAL_REQUIRED ?? 0)],
    ['Quotes out', (s.QUOTE_SENT ?? 0) + (s.NEGOTIATION ?? 0)],
    ['Conversion (30 days)', dash?.last30Days?.conversionRate != null ? `${dash.last30Days.conversionRate}%` : '-'],
  ];

  return (
    <>
      <PageTitle title="Quote requests" sub="Every submitted request, newest first. Drafts that were never submitted are not shown." />
      <dl className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
        {tiles.map(([k, v]) => (
          <div key={k as string} className="rounded-xl border border-brand-border bg-brand-white px-4 py-3">
            <dt className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">{k}</dt>
            <dd className="mt-1 font-poppins text-2xl font-extrabold text-brand-black">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mb-4 flex flex-wrap gap-3">
        <Input
          placeholder="Search reference, email, name or company"
          className="max-w-sm"
          value={f.search}
          onChange={(e) => setF({ ...f, search: e.target.value, page: 1 })}
          aria-label="Search"
        />
        <Select
          className="max-w-[220px]"
          value={f.status}
          onChange={(e) => setF({ ...f, status: e.target.value, page: 1 })}
          aria-label="Status"
        >
          <option value="">All statuses</option>
          {Object.keys(STATUS_LABEL)
            .filter((k) => !['DRAFT', 'SENT', 'PENDING_APPROVAL', 'APPROVED', 'WITHDRAWN'].includes(k))
            .map((k) => (
              <option key={k} value={k}>
                {STATUS_LABEL[k]}
              </option>
            ))}
        </Select>
        <Select
          className="max-w-[180px]"
          value={f.assigned}
          onChange={(e) => setF({ ...f, assigned: e.target.value, page: 1 })}
          aria-label="Assignment"
        >
          <option value="">Anyone</option>
          <option value="me">Assigned to me</option>
          <option value="unassigned">Unassigned</option>
        </Select>
        <Select
          className="max-w-[180px]"
          value={f.overdue}
          onChange={(e) => setF({ ...f, overdue: e.target.value, page: 1 })}
          aria-label="Deadline"
        >
          <option value="">Any deadline</option>
          <option value="1">Overdue only</option>
        </Select>
      </div>
      <div className="overflow-hidden rounded-xl border border-brand-border bg-brand-white">
        <table className="w-full text-left">
          <thead className="border-b border-brand-border bg-brand-surface">
            <tr className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">
              <th className="px-4 py-3">Request</th>
              <th className="px-4 py-3">Customer</th>
              <th className="hidden px-4 py-3 lg:table-cell">Service</th>
              <th className="px-4 py-3">Status</th>
              <th className="hidden px-4 py-3 md:table-cell">Deadline</th>
              <th className="hidden px-4 py-3 xl:table-cell">Owner</th>
              <th className="hidden px-4 py-3 text-right md:table-cell">Submitted</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-brand-border">
            {!rows && (
              <tr>
                <td colSpan={7} className="px-4 py-8">
                  <span className="flex items-center gap-2 font-inter text-sm text-brand-muted">
                    <Spinner className="h-4 w-4" /> Loading
                  </span>
                </td>
              </tr>
            )}
            {rows?.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center font-inter text-sm text-brand-muted">
                  No requests match.
                </td>
              </tr>
            )}
            {rows?.map((r) => (
              <tr
                key={r.id}
                className="cursor-pointer hover:bg-brand-surface"
                onClick={() => (window.location.href = `/request/?id=${r.id}`)}
              >
                <td className="px-4 py-3">
                  <a href={`/request/?id=${r.id}`} className="font-poppins text-[14px] font-semibold text-brand-black hover:text-brand-red">
                    {r.reference}
                  </a>
                  <p className="font-inter text-xs text-brand-hint">
                    {MODE[r.mode] ?? r.mode} · {r.itemCount} item{r.itemCount === 1 ? '' : 's'}
                  </p>
                </td>
                <td className="px-4 py-3 font-inter text-[13px]">
                  <span className="block font-semibold text-brand-black">{r.customer?.company || r.customer?.name || '-'}</span>
                  <span className="text-brand-hint">
                    {r.customer?.email}
                    {r.customer?.country ? ` · ${r.customer.country}` : ''}
                  </span>
                </td>
                <td className="hidden px-4 py-3 font-inter text-[13px] text-brand-body lg:table-cell">{r.service}</td>
                <td className="px-4 py-3">
                  <Pill kind={statusKind(r.status)}>{STATUS_LABEL[r.status] ?? r.status}</Pill>
                </td>
                <td className="hidden px-4 py-3 md:table-cell">
                  {(() => {
                    const n = nextDeadline(r.reply, r.quote);
                    return <DeadlineChip d={n.d} what={n.what} />;
                  })()}
                </td>
                <td className="hidden px-4 py-3 font-inter text-[13px] text-brand-body xl:table-cell">
                  {r.assignedTo?.name ?? <span className="text-brand-hint">Unassigned</span>}
                </td>
                <td className="hidden px-4 py-3 text-right font-inter text-[13px] text-brand-hint md:table-cell">{date(r.submittedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {total > 25 && (
        <div className="mt-4 flex items-center justify-between font-inter text-[13px] text-brand-muted">
          <span>
            Page {f.page} of {Math.ceil(total / 25)}
          </span>
          <span className="flex gap-2">
            <button
              type="button"
              disabled={f.page === 1}
              onClick={() => setF({ ...f, page: f.page - 1 })}
              className="rounded border border-brand-border px-3 py-1 disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={f.page * 25 >= total}
              onClick={() => setF({ ...f, page: f.page + 1 })}
              className="rounded border border-brand-border px-3 py-1 disabled:opacity-40"
            >
              Next
            </button>
          </span>
        </div>
      )}
    </>
  );
}

export default function Queue() {
  return <StaffFrame active="Requests">{() => <Body />}</StaffFrame>;
}
