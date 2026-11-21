import { useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { Button, Input, Notice, Spinner } from '@cadlete/ui';
import AdminFrame, { PageTitle, Panel } from './frame';

type Person = { id: string; name: string; email: string; kind: 'CUSTOMER' | 'STAFF' };
type Entry = {
  id: string;
  actorType: 'USER' | 'GUEST' | 'SYSTEM';
  actorId: string | null;
  /** Who did it, when someone was signed in. */
  actor: Person | null;
  /** The account the entry is about (sign-ins, registrations, password resets). */
  subject: Person | null;
  action: string;
  entityType: string;
  entityId: string | null;
  data: unknown;
  ip: string | null;
  createdAt: string;
};
type Page = { total: number; page: number; pageSize: number; logs: Entry[] };

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

const label = (p: Person) => `${p.name} (${p.kind === 'STAFF' ? 'staff' : 'customer'})`;

/** The person to show for an entry: whoever did it, or, for account events
 * that happen before anyone is signed in, the account they are about. */
function person(e: Entry): Person | null {
  return e.actor ?? (e.actorType === 'SYSTEM' ? e.subject : null);
}

function who(e: Entry): string {
  const p = person(e);
  if (p) return label(p);
  if (e.actorType === 'SYSTEM') return 'System';
  if (e.actorType === 'GUEST') return 'Visitor without an account';
  return 'Deleted account';
}

function Body() {
  const [entityType, setEntityType] = useState('');
  const [applied, setApplied] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setError(null);
    const qs = new URLSearchParams({ page: String(page), ...(applied ? { entityType: applied } : {}) });
    api<Page>(`/audit-logs?${qs}`)
      .then((r) => live && setData(r))
      .catch((e) => live && setError(e instanceof ApiError ? e.message : 'Could not load the audit log.'));
    return () => {
      live = false;
    };
  }, [page, applied]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <>
      <PageTitle
        title="Audit log"
        sub="Every sign-in, price change, quotation, approval, order update and staff file download, newest first. Entries cannot be edited."
      />
      <form
        className="mb-4 flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setApplied(entityType.trim());
        }}
      >
        <div>
          <label htmlFor="entity" className="mb-1.5 block font-inter text-[13px] font-semibold text-brand-black">
            Record type
          </label>
          <Input
            id="entity"
            className="!w-[240px]"
            placeholder="e.g. Quote, Order, User"
            value={entityType}
            onChange={(e) => setEntityType(e.target.value)}
          />
        </div>
        <Button type="submit" variant="dark" className="!py-2.5">
          Filter
        </Button>
        {applied && (
          <Button
            type="button"
            variant="ghost"
            className="!py-2.5"
            onClick={() => {
              setEntityType('');
              setApplied('');
              setPage(1);
            }}
          >
            Clear
          </Button>
        )}
      </form>

      {error && <Notice kind="error">{error}</Notice>}
      {!data && !error && (
        <div className="flex items-center gap-2 font-inter text-sm text-brand-muted" role="status">
          <Spinner className="h-4 w-4" /> Loading
        </div>
      )}
      {data && (
        <Panel className="overflow-hidden [&>div]:p-0">
          {data.logs.length === 0 ? (
            <p className="p-5 font-inter text-sm text-brand-muted">No entries{applied ? ` for “${applied}”` : ''}.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-left">
                <thead className="bg-brand-surface">
                  <tr className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">
                    <th scope="col" className="px-5 py-3">
                      When
                    </th>
                    <th scope="col" className="px-5 py-3">
                      Who
                    </th>
                    <th scope="col" className="px-5 py-3">
                      Action
                    </th>
                    <th scope="col" className="px-5 py-3">
                      Record
                    </th>
                    <th scope="col" className="px-5 py-3">
                      IP address
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-border">
                  {data.logs.map((e) => (
                    <tr key={e.id} className="align-top font-inter text-[13px] text-brand-body">
                      <td className="whitespace-nowrap px-5 py-3 text-brand-muted">{when(e.createdAt)}</td>
                      <td className="px-5 py-3">
                        <span className="block font-semibold text-brand-black">{who(e)}</span>
                        {person(e) && <span className="text-xs text-brand-hint">{person(e)!.email}</span>}
                      </td>
                      <td className="px-5 py-3 font-mono text-[12px] text-brand-black">{e.action}</td>
                      <td className="px-5 py-3">
                        {e.entityType}
                        {e.entityId && (
                          <span className="block max-w-[220px] truncate font-mono text-[11px] text-brand-hint">{e.entityId}</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-brand-muted">{e.ip ?? '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex items-center justify-between gap-3 border-t border-brand-border px-5 py-3 font-inter text-[13px] text-brand-muted">
            <span>
              {data.total} {data.total === 1 ? 'entry' : 'entries'} · page {data.page} of {pages}
            </span>
            <span className="flex gap-2">
              <Button variant="secondary" className="!px-3 !py-1.5 text-xs" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                Newer
              </Button>
              <Button variant="secondary" className="!px-3 !py-1.5 text-xs" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                Older
              </Button>
            </span>
          </div>
        </Panel>
      )}
    </>
  );
}

export default function AuditLog() {
  return <AdminFrame active="Audit log">{() => <Body />}</AdminFrame>;
}
