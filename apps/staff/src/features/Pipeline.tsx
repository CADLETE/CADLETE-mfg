import { useCallback, useEffect, useState } from 'react';
import { date } from '@cadlete/shared';
import { Button, Input, Label, Notice, Pill, Select, Spinner, Textarea, cx } from '@cadlete/ui';
import { api, ApiError } from '../lib/api';
import { staffTrack } from './track';
import StaffFrame, { PageTitle, Panel, can, useMe } from './frame';

/**
 * The sales pipeline: everyone who asked for a quotation, by stage, with who
 * owns them and when to follow up next. Follow-ups that are due come first.
 */

const STAGES = ['NEW', 'CONTACTED', 'QUALIFIED', 'CUSTOMER', 'LOST'] as const;
const STAGE_LABEL: Record<string, string> = {
  NEW: 'New',
  CONTACTED: 'Contacted',
  QUALIFIED: 'Qualified',
  CUSTOMER: 'Customer',
  LOST: 'Lost',
};
const stageKind = (s: string) => (s === 'CUSTOMER' ? 'good' : s === 'LOST' ? 'neutral' : s === 'NEW' ? 'bad' : 'dark');

const today = () => new Date().toISOString().slice(0, 10);
const isDue = (d: string | null) => !!d && d.slice(0, 10) <= today();

function List() {
  const [stage, setStage] = useState('');
  const [due, setDue] = useState(false);
  const [mine, setMine] = useState(false);
  const [search, setSearch] = useState('');
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const qs = new URLSearchParams({
      ...(stage ? { stage } : {}),
      ...(due ? { followUp: 'due' } : {}),
      ...(mine ? { mine: 'true' } : {}),
      ...(search.trim() ? { search: search.trim() } : {}),
    });
    const t = setTimeout(() => {
      api<any>(`/pipeline?${qs}`)
        .then(setData)
        .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the pipeline.'));
    }, 200);
    return () => clearTimeout(t);
  }, [stage, due, mine, search]);

  const chip = (on: boolean) =>
    cx(
      'inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 font-inter text-[13px] font-semibold',
      on ? 'border-brand-black bg-brand-black text-white' : 'border-brand-border bg-brand-white text-brand-body hover:border-brand-black',
    );

  return (
    <>
      <PageTitle
        title="Pipeline"
        sub="Everyone who has asked for a quotation, by stage. Set a follow-up date on every open lead so nobody waits."
        actions={
          <Input
            aria-label="Search leads"
            className="!w-[240px]"
            placeholder="Name, company or email"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        }
      />
      {error && <Notice kind="error">{error}</Notice>}
      {data && (
        <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-6">
          <button
            type="button"
            onClick={() => setDue(!due)}
            className={cx(
              'rounded-xl border px-4 py-3 text-left',
              due ? 'border-brand-red bg-brand-red-light' : 'border-brand-border bg-brand-white hover:border-brand-black',
            )}
          >
            <span className="block font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-red">Follow up today</span>
            <span className="font-poppins text-[22px] font-extrabold text-brand-black">{data.followUpsDue}</span>
          </button>
          {STAGES.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStage(stage === s ? '' : s)}
              className={cx(
                'rounded-xl border px-4 py-3 text-left',
                stage === s ? 'border-brand-black bg-brand-surface-2' : 'border-brand-border bg-brand-white hover:border-brand-black',
              )}
            >
              <span className="block font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">
                {STAGE_LABEL[s]}
              </span>
              <span className="font-poppins text-[22px] font-extrabold text-brand-black">{data.counts[s] ?? 0}</span>
            </button>
          ))}
        </div>
      )}
      <div className="mb-4 flex flex-wrap gap-2">
        <button type="button" className={chip(mine)} onClick={() => setMine(!mine)}>
          Assigned to me
        </button>
        {(stage || due || mine || search) && (
          <button
            type="button"
            className="font-inter text-[13px] font-semibold text-brand-muted hover:text-brand-black"
            onClick={() => {
              setStage('');
              setDue(false);
              setMine(false);
              setSearch('');
            }}
          >
            Clear filters
          </button>
        )}
      </div>
      {!data ? (
        <Spinner className="h-4 w-4" />
      ) : data.leads.length === 0 ? (
        <Panel>
          <p className="font-inter text-[13px] text-brand-muted">No leads match.</p>
        </Panel>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-brand-border bg-brand-white">
          <table className="w-full min-w-[820px] text-left">
            <thead className="bg-brand-surface font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">
              <tr>
                <th className="px-4 py-3">Lead</th>
                <th className="px-4 py-3">Stage</th>
                <th className="px-4 py-3">Owner</th>
                <th className="px-4 py-3">Next follow-up</th>
                <th className="px-4 py-3 text-right">Requests</th>
                <th className="px-4 py-3 text-right">Since</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-border font-inter text-[14px] text-brand-body">
              {data.leads.map((l: any) => (
                <tr key={l.id} className="hover:bg-brand-surface">
                  <td className="px-4 py-3">
                    <a href={`/lead/?id=${l.id}`} className="font-poppins font-semibold text-brand-black hover:text-brand-red">
                      {l.name}
                    </a>
                    <span className="block text-xs text-brand-hint">{[l.companyName, l.country, l.email].filter(Boolean).join(' · ')}</span>
                  </td>
                  <td className="px-4 py-3">
                    <Pill kind={stageKind(l.stage)}>{STAGE_LABEL[l.stage]}</Pill>
                  </td>
                  <td className="px-4 py-3">{l.assignedTo?.name ?? <span className="text-brand-hint">Nobody</span>}</td>
                  <td className={cx('px-4 py-3', isDue(l.nextFollowUpAt) && l.stage !== 'LOST' ? 'font-semibold text-brand-red' : '')}>
                    {l.nextFollowUpAt ? date(l.nextFollowUpAt) : <span className="text-brand-hint">Not set</span>}
                  </td>
                  <td className="px-4 py-3 text-right">{l.requestCount}</td>
                  <td className="px-4 py-3 text-right text-[13px] text-brand-hint">{date(l.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Detail({ id }: { id: string }) {
  const me = useMe();
  const [data, setData] = useState<any>(null);
  const [staff, setStaff] = useState<{ id: string; name: string }[]>([]);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    api<any>(`/leads/${id}`)
      .then(setData)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the lead.'));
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
  const patch = (body: object) => run('patch', () => api(`/leads/${id}`, { method: 'PATCH', body }));

  if (!data) return error ? <Notice kind="error">{error}</Notice> : <Spinner className="h-4 w-4" />;
  const l = data.lead;
  return (
    <>
      <a href="/leads/" className="font-inter text-[13px] font-semibold text-brand-muted hover:text-brand-black">
        ← Pipeline
      </a>
      <div className="mb-6 mt-2">
        <h1 className="font-poppins text-[28px] font-extrabold tracking-[-0.8px] text-brand-black">{l.name}</h1>
        <p className="font-inter text-[13px] text-brand-muted">
          {[l.companyName, l.country, l.email, l.phone].filter(Boolean).join(' · ')}
          {l.company && (
            <>
              {' · '}
              <a href={`/customer/?id=${l.company.id}`} className="font-semibold text-brand-black hover:underline">
                Customer account
              </a>
            </>
          )}
        </p>
      </div>
      {error && (
        <div className="mb-4">
          <Notice kind="error">{error}</Notice>
        </div>
      )}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          <Panel title={`Jobs (${data.jobs.length})`}>
            {data.jobs.length === 0 ? (
              <p className="font-inter text-[13px] text-brand-muted">No submitted requests yet.</p>
            ) : (
              <ul className="divide-y divide-brand-border">
                {data.jobs.map((j: any) => (
                  <li key={j.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                    <a href={`/request/?id=${j.id}`} className="font-inter text-[14px] font-semibold text-brand-black hover:text-brand-red">
                      {j.reference} · {j.title}
                    </a>
                    <span className="font-inter text-xs text-brand-hint">
                      {j.service.name} · {staffTrack(j.track)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Notes and activity">
            {can(me, 'leads:manage') && (
              <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-end">
                <Textarea
                  aria-label="Note"
                  className="min-h-[70px] flex-1"
                  placeholder="Call notes, what they need, next step"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
                <Button
                  variant="dark"
                  busy={busy === 'note'}
                  disabled={!note.trim()}
                  onClick={() =>
                    run('note', async () => {
                      await api(`/leads/${id}/notes`, { method: 'POST', body: { summary: note.trim() } });
                      setNote('');
                    })
                  }
                >
                  Add note
                </Button>
              </div>
            )}
            <ol className="space-y-2.5">
              {data.activities.map((a: any) => (
                <li key={a.id} className={cx('rounded-lg px-3 py-2.5', a.type === 'note' ? 'bg-brand-warn-bg' : 'bg-brand-surface')}>
                  <p className="font-inter text-[11px] font-semibold text-brand-hint">
                    {a.type === 'note' ? 'Note' : a.type} · {a.by ? `${a.by} · ` : ''}
                    {new Date(a.createdAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
                  </p>
                  <p className="whitespace-pre-wrap font-inter text-[13px] text-brand-body">{a.summary}</p>
                </li>
              ))}
            </ol>
          </Panel>
        </div>
        <div className="space-y-6">
          <Panel title="Lead">
            <div className="space-y-4">
              <div>
                <Label htmlFor="l-stage">Stage</Label>
                <Select id="l-stage" value={l.stage} onChange={(e) => patch({ status: e.target.value })}>
                  {STAGES.map((s) => (
                    <option key={s} value={s}>
                      {STAGE_LABEL[s]}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="l-owner">Owner</Label>
                <Select id="l-owner" value={l.assignedTo?.id ?? ''} onChange={(e) => patch({ assignedToId: e.target.value || null })}>
                  <option value="">Nobody</option>
                  {staff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="l-follow" hint="The day someone should get back to this lead.">
                  Next follow-up
                </Label>
                <Input
                  id="l-follow"
                  type="date"
                  value={l.nextFollowUpAt ? l.nextFollowUpAt.slice(0, 10) : ''}
                  onChange={(e) => patch({ nextFollowUpAt: e.target.value ? new Date(`${e.target.value}T09:00:00`).toISOString() : null })}
                />
              </div>
              {l.doNotContact && <Notice kind="warn">This person asked not to receive follow-up emails.</Notice>}
              <p className="font-inter text-xs text-brand-hint">
                First seen {date(l.createdAt)}
                {l.source ? ` · via ${l.source}` : ''}
              </p>
            </div>
          </Panel>
        </div>
      </div>
    </>
  );
}

export default function Pipeline() {
  const id = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('id') : null;
  return <StaffFrame active="Pipeline">{() => (id ? <Detail id={id} /> : <List />)}</StaffFrame>;
}
