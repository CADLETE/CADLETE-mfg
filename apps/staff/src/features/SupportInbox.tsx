import { useCallback, useEffect, useState } from 'react';
import { SUPPORT_TOPIC_LABEL, bytes, date, type SupportTopic } from '@cadlete/shared';
import { Button, Input, Label, Notice, Pill, Select, Spinner, Textarea, cx } from '@cadlete/ui';
import { api, ApiError, apiBase } from '../lib/api';
import StaffFrame, { PageTitle, Panel, can, useMe } from './frame';

/** The support inbox: customer conversations that are not about a quotation in progress. */

const STATUS: Record<string, { label: string; kind: 'bad' | 'dark' | 'neutral' }> = {
  OPEN: { label: 'Waiting for us', kind: 'bad' },
  WAITING_CUSTOMER: { label: 'Waiting for customer', kind: 'dark' },
  CLOSED: { label: 'Closed', kind: 'neutral' },
};

function List() {
  const [status, setStatus] = useState('active');
  const [assigned, setAssigned] = useState('');
  const [search, setSearch] = useState('');
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const qs = new URLSearchParams({ status, ...(assigned ? { assigned } : {}), ...(search.trim() ? { search: search.trim() } : {}) });
    const t = setTimeout(() => {
      api<any>(`/support?${qs}`)
        .then(setData)
        .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the inbox.'));
    }, 200);
    return () => clearTimeout(t);
  }, [status, assigned, search]);
  const tabs: [string, string][] = [
    ['active', 'Open'],
    ['OPEN', 'Waiting for us'],
    ['WAITING_CUSTOMER', 'Waiting for customer'],
    ['CLOSED', 'Closed'],
  ];
  return (
    <>
      <PageTitle
        title="Support"
        sub="Questions about orders, invoices, delivery and accounts. Questions about a quotation stay on that request."
        actions={
          <Input
            aria-label="Search"
            className="!w-[240px]"
            placeholder="Reference or subject"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        }
      />
      {error && <Notice kind="error">{error}</Notice>}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {tabs.map(([v, l]) => (
          <button
            key={v}
            type="button"
            onClick={() => setStatus(v)}
            className={cx(
              'inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 font-inter text-[13px] font-semibold',
              status === v
                ? 'border-brand-black bg-brand-black text-white'
                : 'border-brand-border bg-brand-white text-brand-body hover:border-brand-black',
            )}
          >
            {l}
            {data && v !== 'active' && <span className="text-[11px] opacity-70">{data.counts[v] ?? 0}</span>}
          </button>
        ))}
        <Select
          aria-label="Assigned"
          className="ml-auto !w-auto !py-1.5 text-[13px]"
          value={assigned}
          onChange={(e) => setAssigned(e.target.value)}
        >
          <option value="">Anyone</option>
          <option value="me">Assigned to me</option>
          <option value="unassigned">Unassigned</option>
        </Select>
      </div>
      {!data ? (
        <Spinner className="h-4 w-4" />
      ) : data.threads.length === 0 ? (
        <Panel>
          <p className="font-inter text-[13px] text-brand-muted">Nothing here.</p>
        </Panel>
      ) : (
        <ul className="divide-y divide-brand-border overflow-hidden rounded-xl border border-brand-border bg-brand-white">
          {data.threads.map((t: any) => (
            <li key={t.id}>
              <a
                href={`/support/thread/?id=${t.id}`}
                className="grid gap-1 px-4 py-3.5 hover:bg-brand-surface sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4"
              >
                <span className="min-w-0">
                  <span className="block truncate font-poppins text-[14px] font-semibold text-brand-black">{t.subject}</span>
                  <span className="block truncate font-inter text-xs text-brand-hint">
                    {t.reference} · {t.company ?? 'Unknown company'} · {t.customer} · {SUPPORT_TOPIC_LABEL[t.topic as SupportTopic]}
                    {t.order ? ` · ${t.order.reference}` : t.job ? ` · ${t.job.reference}` : ''}
                    {t.assignedTo ? ` · ${t.assignedTo.name}` : ''}
                  </span>
                </span>
                <span className="flex items-center gap-3">
                  <Pill kind={STATUS[t.status]!.kind}>{STATUS[t.status]!.label}</Pill>
                  <span className="font-inter text-xs text-brand-hint">{date(t.lastMessageAt)}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function Thread({ id }: { id: string }) {
  const me = useMe();
  const [t, setT] = useState<any>(null);
  const [staff, setStaff] = useState<{ id: string; name: string }[]>([]);
  const [body, setBody] = useState('');
  const [internal, setInternal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => {
    api<any>(`/support/${id}`)
      .then((r) => setT(r.thread))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the conversation.'));
  }, [id]);
  useEffect(() => {
    load();
    api<any>('/staff')
      .then((r) => setStaff(r.staff))
      .catch(() => {});
  }, [load]);
  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Action failed.');
    } finally {
      setBusy(null);
    }
  }
  if (!t) return error ? <Notice kind="error">{error}</Notice> : <Spinner className="h-4 w-4" />;
  const manage = can(me, 'requests:manage');
  return (
    <>
      <a href="/support/" className="font-inter text-[13px] font-semibold text-brand-muted hover:text-brand-black">
        ← Support
      </a>
      <div className="mb-6 mt-2 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-inter text-xs font-semibold uppercase tracking-[0.08em] text-brand-red">
            {SUPPORT_TOPIC_LABEL[t.topic as SupportTopic]}
          </p>
          <h1 className="font-poppins text-[26px] font-extrabold tracking-[-0.8px] text-brand-black">{t.subject}</h1>
          <p className="font-inter text-[13px] text-brand-muted">
            {t.reference} · opened {date(t.createdAt)}
            {t.order && (
              <>
                {' · '}
                <a href={`/orders/?id=${t.order.id}`} className="font-semibold text-brand-black hover:underline">
                  {t.order.reference}
                </a>
              </>
            )}
            {t.job && (
              <>
                {' · '}
                <a href={`/request/?id=${t.job.id}`} className="font-semibold text-brand-black hover:underline">
                  {t.job.reference}
                </a>
              </>
            )}
          </p>
        </div>
        <Pill kind={STATUS[t.status]!.kind}>{STATUS[t.status]!.label}</Pill>
      </div>
      {error && (
        <div className="mb-4">
          <Notice kind="error">{error}</Notice>
        </div>
      )}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          <ol className="space-y-3">
            {t.messages.map((m: any) => (
              <li
                key={m.id}
                className={cx(
                  'max-w-[90%] rounded-xl px-4 py-3',
                  m.internal
                    ? 'ml-auto border border-brand-warn-border bg-brand-warn-bg'
                    : m.fromStaff
                      ? 'ml-auto bg-brand-black text-white'
                      : 'bg-brand-white ring-1 ring-brand-border',
                )}
              >
                <p className={cx('font-inter text-[11px] font-semibold', m.fromStaff && !m.internal ? 'text-white/60' : 'text-brand-hint')}>
                  {m.internal ? 'Internal note · ' : ''}
                  {m.author} · {new Date(m.createdAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
                </p>
                <p className="mt-1 whitespace-pre-wrap font-inter text-[14px] leading-relaxed">{m.body}</p>
                {m.files.length > 0 && (
                  <ul className="mt-2 space-y-1">
                    {m.files.map((f: any) => (
                      <li key={f.id}>
                        <a
                          href={`${apiBase()}/files/${f.id}/content`}
                          className="font-inter text-xs font-semibold underline underline-offset-2"
                        >
                          {f.name} ({bytes(f.sizeBytes)})
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ol>
          {manage && (
            <Panel>
              <Label htmlFor="reply">
                {internal ? 'Internal note (only CADLETE sees it)' : 'Reply to the customer (emailed and shown in their account)'}
              </Label>
              <Textarea id="reply" value={body} maxLength={6000} onChange={(e) => setBody(e.target.value)} />
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-center gap-2 font-inter text-[13px] text-brand-body">
                  <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Internal note
                </label>
                <Button
                  variant={internal ? 'dark' : 'primary'}
                  busy={busy === 'reply'}
                  disabled={body.trim().length < 2}
                  onClick={() =>
                    run('reply', async () => {
                      await api(`/support/${id}/messages`, { method: 'POST', body: { body: body.trim(), internal } });
                      setBody('');
                    })
                  }
                >
                  {internal ? 'Save note' : 'Send reply'}
                </Button>
              </div>
            </Panel>
          )}
        </div>
        <div className="space-y-6">
          <Panel title="Customer">
            <p className="font-inter text-[13px] leading-relaxed text-brand-body">
              <span className="font-semibold text-brand-black">{t.customer?.name}</span>
              <br />
              {t.customer?.email}
              {t.customer?.phone ? ` · ${t.customer.phone}` : ''}
              <br />
              {t.company && (
                <a href={`/customer/?id=${t.company.id}`} className="font-semibold text-brand-red hover:underline">
                  {t.company.name}
                </a>
              )}
            </p>
          </Panel>
          {manage && (
            <Panel title="Handling">
              <div className="space-y-3">
                <div>
                  <Label htmlFor="t-owner">Assigned to</Label>
                  <Select
                    id="t-owner"
                    value={t.assignedTo?.id ?? ''}
                    onChange={(e) =>
                      run('assign', () => api(`/support/${id}`, { method: 'PATCH', body: { assignedToId: e.target.value || null } }))
                    }
                  >
                    <option value="">Nobody</option>
                    {staff.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                </div>
                {t.status !== 'CLOSED' ? (
                  <Button
                    variant="secondary"
                    className="w-full"
                    busy={busy === 'close'}
                    onClick={() => run('close', () => api(`/support/${id}`, { method: 'PATCH', body: { status: 'CLOSED' } }))}
                  >
                    Close conversation
                  </Button>
                ) : (
                  <Button
                    variant="secondary"
                    className="w-full"
                    busy={busy === 'open'}
                    onClick={() => run('open', () => api(`/support/${id}`, { method: 'PATCH', body: { status: 'OPEN' } }))}
                  >
                    Reopen
                  </Button>
                )}
              </div>
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}

export default function SupportInbox() {
  const id = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('id') : null;
  return <StaffFrame active="Support">{() => (id ? <Thread id={id} /> : <List />)}</StaffFrame>;
}
