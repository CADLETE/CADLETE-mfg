import { useCallback, useEffect, useState } from 'react';
import { date } from '@cadlete/shared';
import { Button, Input, Label, Notice, Pill, Select, Spinner } from '@cadlete/ui';
import { api, ApiError } from '../lib/api';
import AdminFrame, { PageTitle, Panel, can, useMe } from './frame';

/**
 * CADLETE's own team. A super administrator adds people (they choose their
 * own password from an emailed link), changes roles, switches accounts off,
 * resets a lost two-step sign-in, and can require two-step sign-in for all.
 */

type Row = {
  id: string;
  name: string;
  email: string;
  staffRole: string;
  isActive: boolean;
  lastLoginAt: string | null;
  passwordSet: boolean;
  mfaEnabled: boolean;
  createdAt: string;
  engineerProfile: Profile | null;
  away: boolean;
  openJobs: number;
};

/** How a person takes jobs as their named owner (see the staff console, Owners). */
type Profile = {
  title: string;
  services: string[];
  maxOpenJobs: number;
  autoAssign: boolean;
  awayFrom: string | null;
  awayUntil: string | null;
  coverUserId: string | null;
  customerPhone: string | null;
};

const day = (v: string | null) => (v ? v.slice(0, 10) : '');

function OwnerProfileEditor({
  user,
  services,
  staff,
  onDone,
  onClose,
}: {
  user: Row;
  services: { slug: string; name: string }[];
  staff: Row[];
  onDone: (note: string) => void;
  onClose: () => void;
}) {
  const p = user.engineerProfile;
  const [f, setF] = useState({
    title: p?.title ?? 'DFM Engineer',
    services: p?.services ?? [],
    maxOpenJobs: String(p?.maxOpenJobs ?? 12),
    autoAssign: p?.autoAssign ?? true,
    awayFrom: day(p?.awayFrom ?? null),
    awayUntil: day(p?.awayUntil ?? null),
    coverUserId: p?.coverUserId ?? '',
    customerPhone: p?.customerPhone ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function send(body: object, note: string) {
    setBusy(true);
    setError(null);
    try {
      await api(`/staff-users/${user.id}/engineer-profile`, { method: 'PUT', body });
      onDone(note);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }
  const toggle = (slug: string) =>
    setF({ ...f, services: f.services.includes(slug) ? f.services.filter((x) => x !== slug) : [...f.services, slug] });
  return (
    <Panel title={`Job owner: ${user.name}`}>
      <p className="mb-3 font-inter text-[12px] leading-relaxed text-brand-muted">
        A job owner is the named DFM engineer who runs a customer’s job from request to delivery. New jobs go to the least busy owner who
        takes the service.
      </p>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send(
            {
              enabled: true,
              title: f.title.trim(),
              services: f.services,
              maxOpenJobs: Number(f.maxOpenJobs) || 12,
              autoAssign: f.autoAssign,
              awayFrom: f.awayFrom ? new Date(`${f.awayFrom}T00:00:00`).toISOString() : null,
              awayUntil: f.awayUntil ? new Date(`${f.awayUntil}T23:59:59`).toISOString() : null,
              coverUserId: f.coverUserId || null,
              customerPhone: f.customerPhone.trim() || null,
            },
            `${user.name}’s owner profile is saved.`,
          );
        }}
      >
        <div>
          <Label htmlFor="op-title" hint="Customers see this next to the name.">
            Title
          </Label>
          <Input id="op-title" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        </div>
        <fieldset>
          <legend className="mb-1.5 font-inter text-[13px] font-semibold text-brand-black">Services</legend>
          <p className="mb-2 font-inter text-[11px] text-brand-hint">None ticked means every service.</p>
          <div className="grid max-h-[180px] gap-1 overflow-y-auto rounded-lg border border-brand-border p-2">
            {services.map((sv) => (
              <label key={sv.slug} className="flex items-center gap-2 font-inter text-[13px] text-brand-body">
                <input type="checkbox" checked={f.services.includes(sv.slug)} onChange={() => toggle(sv.slug)} />
                {sv.name}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="op-max" hint="No new jobs above this.">
              Open jobs at most
            </Label>
            <Input
              id="op-max"
              type="number"
              min={1}
              max={200}
              value={f.maxOpenJobs}
              onChange={(e) => setF({ ...f, maxOpenJobs: e.target.value })}
            />
          </div>
          <div>
            <Label htmlFor="op-phone">Phone customers see</Label>
            <Input id="op-phone" value={f.customerPhone} onChange={(e) => setF({ ...f, customerPhone: e.target.value })} />
          </div>
        </div>
        <label className="flex items-center gap-2 font-inter text-[13px] text-brand-body">
          <input type="checkbox" checked={f.autoAssign} onChange={(e) => setF({ ...f, autoAssign: e.target.checked })} />
          Give new jobs to this person automatically
        </label>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="op-from">Away from</Label>
            <Input id="op-from" type="date" value={f.awayFrom} onChange={(e) => setF({ ...f, awayFrom: e.target.value })} />
          </div>
          <div>
            <Label htmlFor="op-until">Back after</Label>
            <Input id="op-until" type="date" value={f.awayUntil} onChange={(e) => setF({ ...f, awayUntil: e.target.value })} />
          </div>
        </div>
        <div>
          <Label htmlFor="op-cover">Covered by while away</Label>
          <Select id="op-cover" value={f.coverUserId} onChange={(e) => setF({ ...f, coverUserId: e.target.value })}>
            <option value="">Nobody</option>
            {staff
              .filter((x) => x.isActive && x.id !== user.id)
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
          </Select>
        </div>
        {error && <Notice kind="error">{error}</Notice>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" busy={busy} disabled={f.title.trim().length < 2}>
            Save
          </Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
            Close
          </Button>
          {p && (
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => send({ enabled: false }, `${user.name} now gets jobs by hand only.`)}
            >
              Remove profile
            </Button>
          )}
        </div>
      </form>
    </Panel>
  );
}

function Body() {
  const me = useMe();
  const manage = can(me, 'users:manage');
  const [data, setData] = useState<{
    users: Row[];
    roles: { value: string; label: string }[];
    security: { requireStaffMfa: boolean };
    services: { slug: string; name: string }[];
  } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', email: '', role: 'ENGINEER' });
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    api<any>('/staff-users')
      .then(setData)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load staff.'));
  }, []);
  useEffect(load, [load]);

  async function run(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key);
    setError(null);
    setNote(null);
    try {
      await fn();
      if (done) setNote(done);
      load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Action failed.');
    } finally {
      setBusy(null);
    }
  }

  if (!data) return error ? <Notice kind="error">{error}</Notice> : <Spinner className="h-4 w-4" />;
  const label = (r: string) => data.roles.find((x) => x.value === r)?.label ?? r;

  return (
    <>
      <PageTitle title="Staff" sub="Who can sign in to the staff and admin consoles, with what role." />
      {error && (
        <div className="mb-4">
          <Notice kind="error">{error}</Notice>
        </div>
      )}
      {note && (
        <div className="mb-4">
          <Notice>{note}</Notice>
        </div>
      )}
      {!manage && (
        <div className="mb-4">
          <Notice>Only a super administrator can add staff or change roles.</Notice>
        </div>
      )}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="overflow-x-auto rounded-xl border border-brand-border bg-brand-white">
          <table className="w-full min-w-[760px] text-left">
            <thead className="bg-brand-surface font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">
              <tr>
                <th className="px-4 py-3">Person</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Job owner</th>
                <th className="px-4 py-3">Two-step</th>
                <th className="px-4 py-3">Last sign-in</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-border font-inter text-[13px] text-brand-body">
              {data.users.map((u) => (
                <tr key={u.id} className={u.isActive ? '' : 'opacity-60'}>
                  <td className="px-4 py-3">
                    <span className="block font-poppins text-[14px] font-semibold text-brand-black">{u.name}</span>
                    <span className="text-xs text-brand-hint">{u.email}</span>
                    {!u.isActive && <span className="ml-2 text-xs font-semibold text-brand-red">Switched off</span>}
                    {u.isActive && !u.passwordSet && (
                      <span className="ml-2 text-xs font-semibold text-brand-warn">Has not set a password yet</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {manage && u.id !== me.id ? (
                      <Select
                        aria-label={`Role of ${u.name}`}
                        className="!w-auto !py-1.5 text-[13px]"
                        value={u.staffRole}
                        onChange={(e) => run(u.id, () => api(`/staff-users/${u.id}`, { method: 'PATCH', body: { role: e.target.value } }))}
                      >
                        {data.roles.map((r) => (
                          <option key={r.value} value={r.value}>
                            {r.label}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      label(u.staffRole)
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {u.engineerProfile ? (
                      <span className="block">
                        {u.away ? (
                          <Pill kind="warn">Away</Pill>
                        ) : u.engineerProfile.autoAssign ? (
                          <Pill kind="good">Taking jobs</Pill>
                        ) : (
                          <Pill kind="neutral">By hand</Pill>
                        )}
                        <span className="mt-1 block text-xs text-brand-hint">
                          {u.openJobs} / {u.engineerProfile.maxOpenJobs} open ·{' '}
                          {u.engineerProfile.services.length ? `${u.engineerProfile.services.length} services` : 'all services'}
                        </span>
                      </span>
                    ) : (
                      <span className="text-xs text-brand-hint">Not an owner</span>
                    )}
                    {manage && u.isActive && (
                      <button
                        type="button"
                        className="mt-1 block text-xs font-semibold text-brand-red hover:underline"
                        onClick={() => setEditing(u.id)}
                      >
                        {u.engineerProfile ? 'Edit' : 'Set up'}
                      </button>
                    )}
                  </td>
                  <td className="px-4 py-3">{u.mfaEnabled ? <Pill kind="good">On</Pill> : <Pill kind="neutral">Off</Pill>}</td>
                  <td className="px-4 py-3 text-brand-hint">{u.lastLoginAt ? date(u.lastLoginAt) : 'Never'}</td>
                  <td className="px-4 py-3 text-right">
                    {manage && u.id !== me.id && (
                      <span className="flex flex-wrap justify-end gap-3">
                        {u.isActive && !u.passwordSet && (
                          <button
                            type="button"
                            className="font-semibold text-brand-red hover:underline"
                            onClick={() =>
                              run(
                                u.id,
                                () => api(`/staff-users/${u.id}/setup-link`, { method: 'POST' }),
                                `A new link was emailed to ${u.email}.`,
                              )
                            }
                          >
                            Resend link
                          </button>
                        )}
                        {u.mfaEnabled && (
                          <button
                            type="button"
                            className="font-semibold text-brand-muted hover:text-brand-black"
                            onClick={() =>
                              run(
                                u.id,
                                () => api(`/staff-users/${u.id}/reset-mfa`, { method: 'POST' }),
                                `${u.name} will set up two-step sign-in again at their next sign-in.`,
                              )
                            }
                          >
                            Reset two-step
                          </button>
                        )}
                        <button
                          type="button"
                          className="font-semibold text-brand-muted hover:text-brand-black"
                          onClick={() => run(u.id, () => api(`/staff-users/${u.id}`, { method: 'PATCH', body: { isActive: !u.isActive } }))}
                        >
                          {u.isActive ? 'Switch off' : 'Switch on'}
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="space-y-6">
          {manage && editing && data.users.find((u) => u.id === editing) && (
            <OwnerProfileEditor
              key={editing}
              user={data.users.find((u) => u.id === editing)!}
              services={data.services}
              staff={data.users}
              onClose={() => setEditing(null)}
              onDone={(n) => {
                setEditing(null);
                setNote(n);
                load();
              }}
            />
          )}
          {manage && (
            <Panel title="Add a staff member">
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(
                    'add',
                    async () => {
                      await api('/staff-users', {
                        method: 'POST',
                        body: { name: form.name.trim(), email: form.email.trim(), role: form.role },
                      });
                      setForm({ name: '', email: '', role: form.role });
                    },
                    `We emailed ${form.email.trim()} a link to choose a password. It works for 72 hours.`,
                  );
                }}
              >
                <div>
                  <Label htmlFor="n-name">Name</Label>
                  <Input id="n-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                </div>
                <div>
                  <Label htmlFor="n-email">Work email</Label>
                  <Input id="n-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
                </div>
                <div>
                  <Label htmlFor="n-role">Role</Label>
                  <Select id="n-role" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                    {data.roles.map((r) => (
                      <option key={r.value} value={r.value}>
                        {r.label}
                      </option>
                    ))}
                  </Select>
                </div>
                <Button
                  type="submit"
                  className="w-full"
                  busy={busy === 'add'}
                  disabled={form.name.trim().length < 2 || !form.email.includes('@')}
                >
                  Add and send link
                </Button>
              </form>
            </Panel>
          )}
          <Panel title="Two-step sign-in">
            <p className="font-inter text-[13px] leading-relaxed text-brand-body">
              {data.security.requireStaffMfa
                ? 'Required. Everyone signing in to the staff or admin console must enter a code from their phone; anyone without it sets it up at their next sign-in.'
                : 'Optional. Each person can turn it on from their own security page.'}
            </p>
            {manage && (
              <Button
                variant={data.security.requireStaffMfa ? 'secondary' : 'dark'}
                className="mt-3 w-full"
                busy={busy === 'mfa'}
                onClick={() =>
                  run('mfa', () => api('/settings/security', { method: 'PUT', body: { requireStaffMfa: !data.security.requireStaffMfa } }))
                }
              >
                {data.security.requireStaffMfa ? 'Make it optional' : 'Require it for all staff'}
              </Button>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}

export default function StaffUsers() {
  return <AdminFrame active="Staff">{() => <Body />}</AdminFrame>;
}
