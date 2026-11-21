import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { Button, Input, Label, Notice, Pill, Select, Spinner, Table, Td, Th } from '@cadlete/ui';
import { STATUS_LABEL, date } from '@cadlete/shared';
import StaffFrame, { PageTitle, Panel, can, useMe } from './frame';
import { DeadlineChip, nextDeadline, type Deadline } from './deadline';

type JobRow = {
  id: string;
  reference: string;
  status: string;
  service: string;
  customer: string | null;
  owner: { id: string; name: string } | null;
  submittedAt: string;
  reply: Deadline;
  quote: Deadline;
  overdue: boolean;
};
type Engineer = {
  id: string;
  name: string;
  staffRole: string;
  profile: {
    title: string;
    services: string[];
    maxOpenJobs: number;
    autoAssign: boolean;
    awayFrom: string | null;
    awayUntil: string | null;
    cover: { id: string; name: string } | null;
    customerPhone: string | null;
  } | null;
  away: boolean;
  open: number;
  theirMove: number;
  overdue: number;
  dueSoon: number;
};
type Workload = {
  settings: { autoAssign: boolean; keepCustomerEngineer: boolean; replyHours: number; quoteHours: number };
  engineers: Engineer[];
  unassigned: JobRow[];
  overdue: JobRow[];
};

const day = (v: string | null) => (v ? v.slice(0, 10) : '');

/** The signed-in person's own leave and cover. */
function MyAvailability({ staff }: { staff: { id: string; name: string }[] }) {
  const me = useMe();
  const [v, setV] = useState<{ awayFrom: string; awayUntil: string; coverUserId: string } | null>(null);
  const [away, setAway] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  useEffect(() => {
    api<{ availability: { awayFrom: string | null; awayUntil: string | null; coverUserId: string | null; away: boolean } }>(
      '/me/availability',
    )
      .then((r) => {
        setV({
          awayFrom: day(r.availability.awayFrom),
          awayUntil: day(r.availability.awayUntil),
          coverUserId: r.availability.coverUserId ?? '',
        });
        setAway(r.availability.away);
      })
      .catch(() => setV({ awayFrom: '', awayUntil: '', coverUserId: '' }));
  }, []);
  if (!v) return null;
  async function save(clear = false) {
    setBusy(true);
    setMsg(null);
    try {
      const body = clear
        ? { awayFrom: null, awayUntil: null, coverUserId: null }
        : {
            // Leave runs from the start of the first day to the end of the last.
            awayFrom: v!.awayFrom ? new Date(`${v!.awayFrom}T00:00:00`).toISOString() : null,
            awayUntil: v!.awayUntil ? new Date(`${v!.awayUntil}T23:59:59`).toISOString() : null,
            coverUserId: v!.coverUserId || null,
          };
      await api('/me/availability', { method: 'PUT', body });
      if (clear) setV({ awayFrom: '', awayUntil: '', coverUserId: '' });
      setMsg({
        kind: 'info',
        text: clear
          ? 'You are back. New jobs can come to you again.'
          : 'Saved. While you are away, new jobs skip you and customers see your cover.',
      });
    } catch (e) {
      setMsg({ kind: 'error', text: e instanceof ApiError ? e.message : 'Could not save.' });
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel title="My leave and cover">
      <p className="mb-4 font-inter text-[13px] text-brand-muted">
        {away ? 'You are marked away now. ' : ''}While you are away, new jobs go to others, your customers see your cover person, and your
        cover gets your deadline alerts.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <Label htmlFor="away-from">Away from</Label>
          <Input id="away-from" type="date" value={v.awayFrom} onChange={(e) => setV({ ...v, awayFrom: e.target.value })} />
        </div>
        <div>
          <Label htmlFor="away-until">Back after</Label>
          <Input id="away-until" type="date" value={v.awayUntil} onChange={(e) => setV({ ...v, awayUntil: e.target.value })} />
        </div>
        <div>
          <Label htmlFor="cover">Covered by</Label>
          <Select id="cover" value={v.coverUserId} onChange={(e) => setV({ ...v, coverUserId: e.target.value })}>
            <option value="">Nobody</option>
            {staff
              .filter((s) => s.id !== me.id)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </Select>
        </div>
      </div>
      {msg && (
        <div className="mt-3">
          <Notice kind={msg.kind}>{msg.text}</Notice>
        </div>
      )}
      <div className="mt-4 flex gap-2">
        <Button busy={busy} onClick={() => save()} disabled={!v.awayFrom && !v.awayUntil}>
          Save leave
        </Button>
        <Button variant="secondary" disabled={busy} onClick={() => save(true)}>
          I am back
        </Button>
      </div>
    </Panel>
  );
}

function JobTable({
  rows,
  staff,
  manage,
  onAssign,
  empty,
}: {
  rows: JobRow[];
  staff: { id: string; name: string }[];
  manage: boolean;
  onAssign: (id: string, to: string) => void;
  empty: string;
}) {
  if (!rows.length) return <p className="font-inter text-[13px] text-brand-muted">{empty}</p>;
  return (
    <Table
      head={
        <>
          <Th>Job</Th>
          <Th>Customer</Th>
          <Th>Status</Th>
          <Th>Deadline</Th>
          <Th>Owner</Th>
        </>
      }
    >
      {rows.map((r) => {
        const next = nextDeadline(r.reply, r.quote);
        return (
          <tr key={r.id}>
            <Td>
              <a
                href={`/request/?id=${r.id}`}
                className="whitespace-nowrap font-poppins text-[14px] font-semibold text-brand-black hover:text-brand-red"
              >
                {r.reference}
              </a>
              <p className="font-inter text-xs text-brand-hint">
                {r.service} · {date(r.submittedAt)}
              </p>
            </Td>
            <Td>{r.customer ?? '-'}</Td>
            <Td>
              <Pill kind="neutral">{STATUS_LABEL[r.status] ?? r.status}</Pill>
            </Td>
            <Td>
              <DeadlineChip d={next.d} what={next.what} />
            </Td>
            <Td>
              {manage ? (
                <Select
                  aria-label={`Owner of ${r.reference}`}
                  className="!w-auto !py-1.5 text-[13px]"
                  value={r.owner?.id ?? ''}
                  onChange={(e) => onAssign(r.id, e.target.value)}
                >
                  <option value="">Nobody</option>
                  {staff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              ) : (
                (r.owner?.name ?? 'Nobody')
              )}
            </Td>
          </tr>
        );
      })}
    </Table>
  );
}

function Body() {
  const me = useMe();
  const [w, setW] = useState<Workload | null>(null);
  const [staff, setStaff] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<Workload>('/workload')
      .then(setW)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the workload.'));
  }, []);
  useEffect(() => {
    load();
    api<{ staff: { id: string; name: string }[] }>('/staff')
      .then((s) => setStaff(s.staff))
      .catch(() => {});
  }, [load]);
  const manage = can(me, 'requests:manage');
  async function assign(id: string, to: string) {
    setError(null);
    try {
      await api(`/quote-requests/${id}`, { method: 'PATCH', body: { assignedToId: to || null } });
      load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not change the owner.');
    }
  }

  return (
    <>
      <PageTitle
        title="Job owners"
        sub={
          w
            ? `Every job has one named DFM engineer from request to delivery. First reply within ${w.settings.replyHours} h, quote within ${w.settings.quoteHours} h. Automatic assignment is ${w.settings.autoAssign ? 'on' : 'off'}.`
            : 'Every job has one named DFM engineer from request to delivery.'
        }
      />
      {error && (
        <div className="mb-4">
          <Notice kind="error">{error}</Notice>
        </div>
      )}
      {!w ? (
        <div className="flex items-center gap-2 font-inter text-sm text-brand-muted">
          <Spinner className="h-4 w-4" /> Loading
        </div>
      ) : (
        <div className="space-y-6">
          <div className="space-y-6">
            <Panel title={`Needs an owner (${w.unassigned.length})`}>
              <JobTable rows={w.unassigned} staff={staff} manage={manage} onAssign={assign} empty="Every open job has an owner." />
            </Panel>
            <Panel title={`Overdue (${w.overdue.length})`}>
              <JobTable rows={w.overdue} staff={staff} manage={manage} onAssign={assign} empty="Nothing is overdue." />
            </Panel>
          </div>

          <Panel title="Engineers">
            <Table
              minWidth={760}
              head={
                <>
                  <Th>Engineer</Th>
                  <Th>Open jobs</Th>
                  <Th>Their move</Th>
                  <Th>Due within 4 h</Th>
                  <Th>Overdue</Th>
                  <Th>Status</Th>
                </>
              }
            >
              {w.engineers.map((e) => (
                <tr key={e.id}>
                  <Td>
                    <span className="block font-semibold text-brand-black">{e.name}</span>
                    <span className="text-xs text-brand-hint">
                      {e.profile
                        ? `${e.profile.title} · ${e.profile.services.length ? `${e.profile.services.length} services` : 'all services'}`
                        : 'No owner profile: jobs by hand only'}
                    </span>
                  </Td>
                  <Td>
                    {e.open}
                    {e.profile ? <span className="text-brand-hint"> / {e.profile.maxOpenJobs}</span> : null}
                  </Td>
                  <Td>{e.theirMove}</Td>
                  <Td>{e.dueSoon ? <Pill kind="warn">{e.dueSoon}</Pill> : 0}</Td>
                  <Td>{e.overdue ? <Pill kind="bad">{e.overdue}</Pill> : 0}</Td>
                  <Td>
                    {e.away ? (
                      <Pill kind="warn">
                        Away{e.profile?.awayUntil ? ` until ${date(e.profile.awayUntil)}` : ''}
                        {e.profile?.cover ? ` · ${e.profile.cover.name} covers` : ''}
                      </Pill>
                    ) : !e.profile || !e.profile.autoAssign ? (
                      <Pill kind="neutral">By hand only</Pill>
                    ) : (
                      <Pill kind="good">Taking jobs</Pill>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
            <p className="mt-3 font-inter text-xs text-brand-hint">
              Services, capacity and the phone number customers see are set by an administrator in the admin console (Staff).
            </p>
          </Panel>

          <MyAvailability staff={staff} />
        </div>
      )}
    </>
  );
}

export default function Owners() {
  return <StaffFrame active="Owners">{() => <Body />}</StaffFrame>;
}
