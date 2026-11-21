import { useEffect, useState } from 'react';
import { COMPANY_ROLE_LABEL, countryName, date, money, type CompanyRoleName } from '@cadlete/shared';
import { Button, Input, Label, Notice, Pill, Spinner } from '@cadlete/ui';
import { api, ApiError } from '../lib/api';
import { staffTrack } from './track';
import StaffFrame, { PageTitle, Panel, can, useMe } from './frame';

/** Company accounts on the platform: who they are, what they asked for, ordered and paid. */

const ordered = (list: { currency: string; total: string }[]) =>
  list.length ? list.map((x) => money(x.total, x.currency)).join(' + ') : '-';

function List() {
  const [search, setSearch] = useState('');
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => {
      api<any>(`/customers${search.trim() ? `?search=${encodeURIComponent(search.trim())}` : ''}`)
        .then(setData)
        .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load customers.'));
    }, 200);
    return () => clearTimeout(t);
  }, [search]);
  return (
    <>
      <PageTitle
        title="Customers"
        sub="Every company account, newest activity first."
        actions={
          <Input
            aria-label="Search customers"
            className="!w-[260px]"
            placeholder="Company or person’s email"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        }
      />
      {error && <Notice kind="error">{error}</Notice>}
      {!data ? (
        <Spinner className="h-4 w-4" />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-brand-border bg-brand-white">
          <table className="w-full min-w-[820px] text-left">
            <thead className="bg-brand-surface font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">
              <tr>
                <th className="px-4 py-3">Company</th>
                <th className="px-4 py-3 text-right">People</th>
                <th className="px-4 py-3 text-right">Jobs</th>
                <th className="px-4 py-3 text-right">Orders</th>
                <th className="px-4 py-3 text-right">Ordered</th>
                <th className="px-4 py-3 text-right">Last activity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-border font-inter text-[14px] text-brand-body">
              {data.customers.map((c: any) => (
                <tr key={c.id} className="hover:bg-brand-surface">
                  <td className="px-4 py-3">
                    <a href={`/customer/?id=${c.id}`} className="font-poppins font-semibold text-brand-black hover:text-brand-red">
                      {c.name}
                    </a>
                    <span className="block text-xs text-brand-hint">
                      {[c.country ? countryName(c.country) : null, c.isPersonal ? 'Personal account' : null].filter(Boolean).join(' · ') ||
                        ' '}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">{c.members}</td>
                  <td className="px-4 py-3 text-right">{c.jobs}</td>
                  <td className="px-4 py-3 text-right">{c.orders}</td>
                  <td className="px-4 py-3 text-right font-semibold text-brand-black">{ordered(c.ordered)}</td>
                  <td className="px-4 py-3 text-right text-[13px] text-brand-hint">{date(c.lastActivityAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.customers.length === 0 && <p className="px-4 py-6 font-inter text-[13px] text-brand-muted">No customers match.</p>}
        </div>
      )}
    </>
  );
}

type Terms = {
  advancePct: number | null;
  paymentDays: number | null;
  note: string | null;
  agreed: boolean;
  summary: string;
  standard: string;
};

/** Payment terms finance agrees with this company. New orders use them; orders already placed keep theirs. */
function TermsPanel({ id, terms, canEdit }: { id: string; terms: Terms; canEdit: boolean }) {
  const [t, setT] = useState(terms);
  const [edit, setEdit] = useState(false);
  const [form, setForm] = useState({
    advancePct: terms.advancePct === null ? '' : String(terms.advancePct),
    paymentDays: terms.paymentDays === null ? '' : String(terms.paymentDays),
    note: terms.note ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save(reset = false) {
    setBusy(true);
    setError(null);
    try {
      const body = reset
        ? { advancePct: null, paymentDays: null, note: null }
        : {
            advancePct: form.advancePct === '' ? null : Number(form.advancePct),
            paymentDays: form.paymentDays === '' ? null : Number(form.paymentDays),
            note: form.note.trim() || null,
          };
      const r = await api<{ terms: Terms }>(`/customers/${id}/terms`, { method: 'PUT', body });
      setT({ ...t, ...r.terms });
      if (reset) setForm({ advancePct: '', paymentDays: '', note: '' });
      setEdit(false);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the terms.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel
      title="Payment terms"
      actions={
        canEdit && !edit ? (
          <button type="button" className="font-inter text-xs font-semibold text-brand-red hover:underline" onClick={() => setEdit(true)}>
            Change
          </button>
        ) : null
      }
    >
      <p className="font-inter text-[13px] text-brand-black">{t.summary}</p>
      <p className="mt-1 font-inter text-xs text-brand-hint">{t.agreed ? 'Agreed with this company.' : `Standard terms: ${t.standard}`}</p>
      {edit && (
        <div className="mt-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="t-adv" hint="blank: standard">
                Advance %
              </Label>
              <Input
                id="t-adv"
                type="number"
                min={0}
                max={100}
                value={form.advancePct}
                onChange={(e) => setForm({ ...form, advancePct: e.target.value })}
              />
            </div>
            <div>
              <Label htmlFor="t-days" hint="after invoice">
                Balance in days
              </Label>
              <Input
                id="t-days"
                type="number"
                min={1}
                max={180}
                placeholder="Before dispatch"
                value={form.paymentDays}
                onChange={(e) => setForm({ ...form, paymentDays: e.target.value })}
              />
            </div>
          </div>
          <div>
            <Label htmlFor="t-note" hint="shown to the customer; blank writes it from the numbers">
              Wording
            </Label>
            <Input id="t-note" maxLength={300} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </div>
          {error && <Notice kind="error">{error}</Notice>}
          <div className="flex flex-wrap gap-2">
            <Button className="!px-3 !py-1.5 text-xs" busy={busy} onClick={() => void save()}>
              Save terms
            </Button>
            {t.agreed && (
              <Button variant="secondary" className="!px-3 !py-1.5 text-xs" disabled={busy} onClick={() => void save(true)}>
                Use standard terms
              </Button>
            )}
            <Button variant="ghost" className="!px-3 !py-1.5 text-xs" onClick={() => setEdit(false)}>
              Cancel
            </Button>
          </div>
          <p className="font-inter text-xs text-brand-hint">New orders use these terms. Orders already placed keep theirs.</p>
        </div>
      )}
    </Panel>
  );
}

function Detail({ id }: { id: string }) {
  const me = useMe();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<any>(`/customers/${id}`)
      .then(setData)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the customer.'));
  }, [id]);
  if (!data) return error ? <Notice kind="error">{error}</Notice> : <Spinner className="h-4 w-4" />;
  const c = data.customer;
  return (
    <>
      <a href="/customers/" className="font-inter text-[13px] font-semibold text-brand-muted hover:text-brand-black">
        ← Customers
      </a>
      <div className="mb-6 mt-2">
        <h1 className="font-poppins text-[28px] font-extrabold tracking-[-0.8px] text-brand-black">{c.name}</h1>
        <p className="font-inter text-[13px] text-brand-muted">
          {[
            c.country ? countryName(c.country) : null,
            c.taxId ? `Tax number ${c.taxId}` : null,
            c.website,
            `Customer since ${date(c.createdAt)}`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-6">
          <Panel title={`Jobs (${data.jobs.length})`}>
            {data.jobs.length === 0 ? (
              <p className="font-inter text-[13px] text-brand-muted">No submitted requests yet.</p>
            ) : (
              <ul className="divide-y divide-brand-border">
                {data.jobs.map((j: any) => (
                  <li key={j.id} className="grid gap-1 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-4">
                    <a
                      href={j.order ? `/orders/?id=${j.order.id}` : `/request/?id=${j.id}`}
                      className="min-w-0 font-inter text-[14px] font-semibold text-brand-black hover:text-brand-red"
                    >
                      <span className="block truncate">
                        {j.reference} · {j.title}
                      </span>
                      <span className="block truncate text-xs font-normal text-brand-hint">
                        {j.service.name}
                        {j.project ? ` · ${j.project.name}` : ''} · {staffTrack(j.track)}
                      </span>
                    </a>
                    <span className="font-inter text-[13px] text-brand-body">
                      {j.order
                        ? `${j.order.reference} · ${money(j.order.grandTotal, j.order.currency)}`
                        : j.quote
                          ? money(j.quote.grandTotal, j.quote.currency)
                          : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          {data.support.length > 0 && (
            <Panel title="Support conversations">
              <ul className="divide-y divide-brand-border">
                {data.support.map((t: any) => (
                  <li key={t.id} className="flex items-center justify-between gap-3 py-2.5">
                    <a
                      href={`/support/thread/?id=${t.id}`}
                      className="font-inter text-[14px] font-semibold text-brand-black hover:text-brand-red"
                    >
                      {t.reference} · {t.subject}
                    </a>
                    <Pill kind={t.status === 'OPEN' ? 'bad' : t.status === 'CLOSED' ? 'neutral' : 'dark'}>
                      {t.status === 'OPEN' ? 'Waiting for us' : t.status === 'CLOSED' ? 'Closed' : 'Waiting for customer'}
                    </Pill>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
        <div className="space-y-6">
          <Panel title={`People (${data.members.length})`}>
            <ul className="space-y-3">
              {data.members.map((m: any) => (
                <li key={m.userId} className="font-inter text-[13px] text-brand-body">
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-brand-black">{m.name}</span>
                    <Pill kind="neutral">{COMPANY_ROLE_LABEL[m.role as CompanyRoleName] ?? m.role}</Pill>
                  </span>
                  <span className="block text-brand-muted">
                    {m.email}
                    {m.phone ? ` · ${m.phone}` : ''}
                  </span>
                  <span className="block text-xs text-brand-hint">
                    {m.emailVerified ? 'Email confirmed' : 'Email not confirmed'} ·{' '}
                    {m.lastSignInAt ? `last signed in ${date(m.lastSignInAt)}` : 'never signed in'}
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
          <Panel title="Account">
            <dl className="space-y-1.5 font-inter text-[13px] text-brand-body">
              <div className="flex justify-between">
                <dt>Projects</dt>
                <dd>{data.projects.length}</dd>
              </div>
              <div className="flex justify-between">
                <dt>Repeat parts with agreed prices</dt>
                <dd>{data.repeatParts}</dd>
              </div>
              <div className="flex justify-between">
                <dt>Saved addresses</dt>
                <dd>{data.addresses.length}</dd>
              </div>
            </dl>
            {data.leads.length > 0 && (
              <p className="mt-3 font-inter text-xs text-brand-hint">
                Lead:{' '}
                {data.leads.map((l: any) => (
                  <a key={l.id} href={`/lead/?id=${l.id}`} className="font-semibold text-brand-black hover:underline">
                    {l.name}
                  </a>
                ))}
              </p>
            )}
          </Panel>
          {data.terms && <TermsPanel id={c.id} terms={data.terms} canEdit={can(me, 'payments:record')} />}
          {data.addresses.length > 0 && (
            <Panel title="Addresses">
              <ul className="space-y-2.5 font-inter text-[13px] text-brand-body">
                {data.addresses.map((a: any) => (
                  <li key={a.id}>
                    <span className="font-semibold text-brand-black">{a.label || (a.isDefault ? 'Default' : 'Address')}</span>
                    <span className="block">
                      {[a.line1, a.line2, a.city, a.region, a.postalCode, countryName(a.country)].filter(Boolean).join(', ')}
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}

export default function Customers() {
  const id = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('id') : null;
  return <StaffFrame active="Customers">{() => (id ? <Detail id={id} /> : <List />)}</StaffFrame>;
}
