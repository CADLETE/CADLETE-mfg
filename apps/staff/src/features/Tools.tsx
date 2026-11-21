import { useCallback, useEffect, useRef, useState } from 'react';
import type { StaffToolDto } from '@cadlete/shared';
import { date } from '@cadlete/shared';
import { Button, Input, Label, Notice, Pill, Select, Spinner, Table, Td, Textarea, Th, cx } from '@cadlete/ui';
import { api, ApiError, apiBase, photoUrl, uploadFile } from '../lib/api';
import StaffFrame, { PageTitle, Panel, can, useMe } from './frame';

/**
 * Mold passports: every mold and die CADLETE has made for a customer, which
 * the customer owns. Staff keep the record, shot counter, log and photos up
 * to date; the customer reads it in their account.
 */

const STATUSES: [string, string][] = [
  ['IN_MANUFACTURE', 'Being made'],
  ['TRIAL', 'Trial and sample approval'],
  ['ACTIVE', 'In production'],
  ['MAINTENANCE', 'In maintenance'],
  ['STORED', 'Stored, ready for the next run'],
  ['TRANSFER_REQUESTED', 'Move requested'],
  ['TRANSFERRED', 'Moved to the owner’s chosen location'],
  ['RETIRED', 'Retired'],
];
const EVENTS: [string, string][] = [
  ['PRODUCTION_RUN', 'Production run (adds shots)'],
  ['TRIAL', 'Trial shots'],
  ['SAMPLES_APPROVED', 'Samples approved'],
  ['MAINTENANCE', 'Maintenance'],
  ['REPAIR', 'Repair'],
  ['MOVED', 'Moved within CADLETE'],
  ['TRANSFERRED', 'Handed over to the owner'],
  ['RETIRED', 'Retired'],
  ['NOTE', 'Note'],
];
const statusKind = (s: string) =>
  s === 'TRANSFER_REQUESTED'
    ? 'warn'
    : s === 'ACTIVE' || s === 'STORED'
      ? 'good'
      : s === 'RETIRED' || s === 'TRANSFERRED'
        ? 'neutral'
        : 'dark';

function List() {
  const [tools, setTools] = useState<StaffToolDto[] | null>(null);
  const [search, setSearch] = useState('');
  useEffect(() => {
    const t = setTimeout(
      () => {
        api<{ tools: StaffToolDto[] }>(`/tools${search ? `?search=${encodeURIComponent(search)}` : ''}`)
          .then((r) => setTools(r.tools))
          .catch(() => setTools([]));
      },
      search ? 300 : 0,
    );
    return () => clearTimeout(t);
  }, [search]);
  return (
    <>
      <PageTitle
        title="Molds and dies"
        sub="Every tool made for a customer belongs to that customer. Open a passport from the order that paid for the tool."
      />
      <Input
        className="mb-4 max-w-sm"
        placeholder="Search reference, name or customer"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        aria-label="Search"
      />
      {!tools ? (
        <Spinner className="h-4 w-4" />
      ) : tools.length === 0 ? (
        <p className="font-inter text-[13px] text-brand-muted">No passports yet.</p>
      ) : (
        <Table
          head={
            <>
              <Th>Tool</Th>
              <Th>Owner</Th>
              <Th>Shots</Th>
              <Th>Stored at</Th>
              <Th>Status</Th>
            </>
          }
        >
          {tools.map((t) => (
            <tr key={t.id}>
              <Td>
                <a href={`/tool/?id=${t.id}`} className="font-poppins text-[14px] font-semibold text-brand-black hover:text-brand-red">
                  {t.name}
                </a>
                <span className="block text-xs text-brand-hint">
                  {t.reference} · {t.kindLabel}
                </span>
              </Td>
              <Td>{t.owner}</Td>
              <Td>
                {t.shotCount.toLocaleString('en-GB')}
                {t.lifeUsedPct !== null && <span className="text-brand-hint"> ({t.lifeUsedPct}%)</span>}
              </Td>
              <Td>{t.storageLocation ?? '-'}</Td>
              <Td>
                <Pill kind={statusKind(t.status)}>{t.statusLabel}</Pill>
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}

type SpecForm = {
  name: string;
  partNames: string;
  material: string;
  cavities: string;
  size: string;
  weightKg: string;
  pressTonnage: string;
  runner: string;
  expectedLifeShots: string;
  storageLocation: string;
  condition: string;
  internalNotes: string;
  status: string;
};
const toForm = (t: StaffToolDto): SpecForm => ({
  name: t.name,
  partNames: t.partNames.join(', '),
  material: t.material ?? '',
  cavities: t.cavities?.toString() ?? '',
  size: t.size ?? '',
  weightKg: t.weightKg ?? '',
  pressTonnage: t.pressTonnage?.toString() ?? '',
  runner: t.runner ?? '',
  expectedLifeShots: t.expectedLifeShots?.toString() ?? '',
  storageLocation: t.storageLocation ?? '',
  condition: t.condition ?? '',
  internalNotes: t.internalNotes ?? '',
  status: t.status,
});
const nOrNull = (v: string) => (v.trim() ? Number(v) : null);
const sOrNull = (v: string) => (v.trim() ? v.trim() : null);

function Detail({ id }: { id: string }) {
  const me = useMe();
  const manage = can(me, 'orders:manage');
  const [t, setT] = useState<StaffToolDto | null>(null);
  const [f, setF] = useState<SpecForm | null>(null);
  const [ev, setEv] = useState({ kind: 'PRODUCTION_RUN', title: '', note: '', shots: '', internal: false });
  const [caption, setCaption] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const photo = useRef<HTMLInputElement>(null);
  const load = useCallback(
    () =>
      api<{ tool: StaffToolDto }>(`/tools/${id}`)
        .then((r) => {
          setT(r.tool);
          setF(toForm(r.tool));
        })
        .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the passport.')),
    [id],
  );
  useEffect(() => {
    void load();
  }, [load]);
  async function run(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key);
    setError(null);
    setNote(null);
    try {
      await fn();
      if (done) setNote(done);
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Action failed.');
    } finally {
      setBusy(null);
    }
  }
  if (!t || !f) return error ? <Notice kind="error">{error}</Notice> : <Spinner className="h-4 w-4" />;
  const field = (k: keyof SpecForm, label: string, extra: Record<string, unknown> = {}) => (
    <div>
      <Label htmlFor={`f-${k}`}>{label}</Label>
      <Input id={`f-${k}`} value={f[k]} readOnly={!manage} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...extra} />
    </div>
  );

  return (
    <>
      <a href="/tools/" className="font-inter text-[13px] font-semibold text-brand-muted hover:text-brand-black">
        ← Molds and dies
      </a>
      <div className="mb-6 mt-2 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-inter text-xs font-semibold uppercase tracking-[0.08em] text-brand-red">Mold passport · {t.kindLabel}</p>
          <h1 className="font-poppins text-[28px] font-extrabold tracking-[-0.8px] text-brand-black">{t.name}</h1>
          <p className="font-inter text-[13px] text-brand-muted">
            {t.reference} · owned by {t.owner} since {date(t.ownedSince)}
            {t.orderId && (
              <>
                {' · '}
                <a className="underline-offset-2 hover:underline" href={`/order/?id=${t.orderId}`}>
                  order
                </a>
              </>
            )}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Pill kind={statusKind(t.status)}>{t.statusLabel}</Pill>
          <a href={`${apiBase()}/tools/${t.id}/passport.pdf`} className="font-inter text-xs font-semibold text-brand-red hover:underline">
            Passport PDF
          </a>
        </div>
      </div>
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
      {t.status === 'TRANSFER_REQUESTED' && (
        <div className="mb-4">
          <Notice kind="warn" title="The owner asked to move this tool">
            {t.log.find((e) => e.kind === 'TRANSFER_REQUESTED')?.note}. Confirm the move with the customer, then record “Handed over to the
            owner” in the log.
          </Notice>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-6">
          <Panel title="Passport">
            <div className="grid gap-3 sm:grid-cols-2">
              {field('name', 'Name')}
              {field('partNames', 'Parts it makes (comma separated)')}
              {field('material', 'Steel or material')}
              {field('cavities', 'Cavities', { type: 'number', min: 1 })}
              {field('size', 'Size')}
              {field('weightKg', 'Weight (kg)', { type: 'number', min: 0, step: 0.1 })}
              {field('pressTonnage', 'Press (tonnes)', { type: 'number', min: 1 })}
              {field('runner', 'Runner and gate')}
              {field('expectedLifeShots', 'Expected life (shots)', { type: 'number', min: 1 })}
              {field('storageLocation', 'Stored at')}
              {field('condition', 'Condition')}
              <div>
                <Label htmlFor="f-status">Status</Label>
                <Select id="f-status" value={f.status} disabled={!manage} onChange={(e) => setF({ ...f, status: e.target.value })}>
                  {STATUSES.map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <div className="mt-3">
              <Label htmlFor="f-internal" hint="Never shown to the customer.">
                Internal notes
              </Label>
              <Textarea
                id="f-internal"
                readOnly={!manage}
                value={f.internalNotes}
                onChange={(e) => setF({ ...f, internalNotes: e.target.value })}
              />
            </div>
            {manage && (
              <Button
                className="mt-4"
                busy={busy === 'spec'}
                disabled={f.name.trim().length < 2}
                onClick={() =>
                  run(
                    'spec',
                    () =>
                      api(`/tools/${t.id}`, {
                        method: 'PATCH',
                        body: {
                          name: f.name.trim(),
                          partNames: f.partNames
                            .split(',')
                            .map((x) => x.trim())
                            .filter(Boolean),
                          material: sOrNull(f.material),
                          cavities: nOrNull(f.cavities),
                          size: sOrNull(f.size),
                          weightKg: nOrNull(f.weightKg),
                          pressTonnage: nOrNull(f.pressTonnage),
                          runner: sOrNull(f.runner),
                          expectedLifeShots: nOrNull(f.expectedLifeShots),
                          storageLocation: sOrNull(f.storageLocation),
                          condition: sOrNull(f.condition),
                          internalNotes: sOrNull(f.internalNotes),
                          status: f.status,
                        },
                      }),
                    'Passport saved. The customer sees the update in their account.',
                  )
                }
              >
                Save passport
              </Button>
            )}
          </Panel>

          <Panel title="Log">
            {manage && (
              <div className="mb-4 space-y-3 rounded-lg bg-brand-surface p-4">
                <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_120px]">
                  <div>
                    <Label htmlFor="e-kind">Entry</Label>
                    <Select id="e-kind" value={ev.kind} onChange={(e) => setEv({ ...ev, kind: e.target.value })}>
                      {EVENTS.map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="e-title">Title</Label>
                    <Input
                      id="e-title"
                      value={ev.title}
                      maxLength={160}
                      placeholder="For example Batch 3 for order ORD-..."
                      onChange={(e) => setEv({ ...ev, title: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label htmlFor="e-shots">Shots</Label>
                    <Input id="e-shots" type="number" min={1} value={ev.shots} onChange={(e) => setEv({ ...ev, shots: e.target.value })} />
                  </div>
                </div>
                <Textarea
                  aria-label="Entry note"
                  placeholder="Note (optional)"
                  value={ev.note}
                  onChange={(e) => setEv({ ...ev, note: e.target.value })}
                />
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-2 font-inter text-[13px] text-brand-body">
                    <input type="checkbox" checked={ev.internal} onChange={(e) => setEv({ ...ev, internal: e.target.checked })} /> Internal
                    only
                  </label>
                  <Button
                    variant="dark"
                    className="ml-auto !px-3 !py-2 !text-xs"
                    busy={busy === 'event'}
                    disabled={ev.title.trim().length < 2 || (ev.kind === 'PRODUCTION_RUN' && !ev.shots)}
                    onClick={() =>
                      run('event', async () => {
                        await api(`/tools/${t.id}/events`, {
                          method: 'POST',
                          body: {
                            kind: ev.kind,
                            title: ev.title.trim(),
                            ...(ev.note.trim() ? { note: ev.note.trim() } : {}),
                            ...(ev.shots ? { shots: Number(ev.shots) } : {}),
                            isInternal: ev.internal,
                          },
                        });
                        setEv({ kind: ev.kind, title: '', note: '', shots: '', internal: false });
                      })
                    }
                  >
                    Add to log
                  </Button>
                </div>
              </div>
            )}
            <ol className="space-y-2">
              {t.log.map((e) => (
                <li key={e.id} className={cx('rounded-lg px-3 py-2.5', e.isInternal ? 'bg-brand-warn-bg' : 'bg-brand-surface')}>
                  <p className="font-inter text-[11px] font-semibold text-brand-hint">
                    {e.isInternal ? 'Internal · ' : ''}
                    {new Date(e.createdAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
                    {e.shots ? ` · ${e.shots.toLocaleString('en-GB')} shots` : ''}
                  </p>
                  <p className="font-poppins text-[14px] font-semibold text-brand-black">{e.title}</p>
                  {e.note && <p className="whitespace-pre-wrap font-inter text-[13px] text-brand-body">{e.note}</p>}
                </li>
              ))}
            </ol>
          </Panel>
        </div>

        <div className="space-y-6">
          <Panel title="Shots">
            <p className="font-poppins text-3xl font-extrabold text-brand-black">{t.shotCount.toLocaleString('en-GB')}</p>
            {t.expectedLifeShots ? (
              <>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-brand-surface">
                  <div className="h-full bg-brand-red" style={{ width: `${Math.min(100, t.lifeUsedPct ?? 0)}%` }} />
                </div>
                <p className="mt-1 font-inter text-xs text-brand-hint">
                  {t.lifeUsedPct}% of an expected {t.expectedLifeShots.toLocaleString('en-GB')} shots
                </p>
              </>
            ) : (
              <p className="font-inter text-xs text-brand-hint">No expected life recorded.</p>
            )}
          </Panel>
          <Panel title={`Photos (${t.photos.length})`}>
            <div className="grid grid-cols-3 gap-2">
              {t.photos.map((p) => (
                <figure key={p.fileId} className="relative">
                  <img
                    src={photoUrl(p.fileId)}
                    alt={p.caption ?? t.name}
                    className="aspect-square w-full rounded-md border border-brand-border object-cover"
                    loading="lazy"
                  />
                  {manage && (
                    <button
                      type="button"
                      onClick={() => run(`rm-${p.fileId}`, () => api(`/tools/${t.id}/photos/${p.fileId}`, { method: 'DELETE' }))}
                      className="absolute right-1 top-1 rounded bg-white/90 px-1.5 font-inter text-[11px] font-semibold text-brand-muted hover:text-brand-black"
                    >
                      Remove
                    </button>
                  )}
                  {p.caption && <figcaption className="mt-1 truncate font-inter text-[11px] text-brand-hint">{p.caption}</figcaption>}
                </figure>
              ))}
            </div>
            {manage && (
              <div className="mt-3 space-y-2">
                <Input
                  aria-label="Photo caption"
                  placeholder="Caption (optional)"
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                />
                <Button variant="secondary" className="w-full" busy={busy === 'photo'} onClick={() => photo.current?.click()}>
                  Add a photo
                </Button>
                <input
                  ref={photo}
                  type="file"
                  accept=".png,.jpg,.jpeg,.webp"
                  className="sr-only"
                  aria-label="Tool photo"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    void run('photo', async () => {
                      const up = await uploadFile(file, () => {}, { toolId: t.id });
                      await api(`/tools/${t.id}/photos`, {
                        method: 'POST',
                        body: { fileId: up.file.id, ...(caption.trim() ? { caption: caption.trim() } : {}) },
                      });
                      setCaption('');
                      if (photo.current) photo.current.value = '';
                    });
                  }}
                />
              </div>
            )}
          </Panel>
          <Panel title="Ownership statement">
            <p className="font-inter text-[13px] leading-relaxed text-brand-body">{t.statement}</p>
            <p className="mt-2 font-inter text-xs text-brand-hint">The wording is set in the admin console (Settings, Tooling).</p>
          </Panel>
        </div>
      </div>
    </>
  );
}

export default function Tools() {
  const id = new URLSearchParams(window.location.search).get('id');
  return <StaffFrame active="Molds">{() => (id ? <Detail id={id} /> : <List />)}</StaffFrame>;
}
