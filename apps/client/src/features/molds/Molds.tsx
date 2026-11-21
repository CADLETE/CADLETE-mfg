import { useCallback, useEffect, useState } from 'react';
import type { ToolDto } from '@cadlete/shared';
import { ORDER_ROLES, date } from '@cadlete/shared';
import { Button, Card, EmptyState, Input, Label, Loading, Notice, PageHeader, Pill, Textarea } from '@cadlete/ui';
import { api, ApiError, apiBase, photoUrl } from '../../lib/api';
import ClientFrame, { useMe } from '../frame';

/**
 * The customer's molds and dies. Each is theirs from the day it was made;
 * this is its passport: what it is, where it is, how many shots it has made,
 * its maintenance and photos, and the right to have it moved.
 */

const statusKind = (s: string) =>
  s === 'TRANSFER_REQUESTED'
    ? 'warn'
    : s === 'ACTIVE' || s === 'STORED'
      ? 'good'
      : s === 'RETIRED' || s === 'TRANSFERRED'
        ? 'neutral'
        : 'dark';
const num = (n: number) => n.toLocaleString('en-GB');

function List() {
  const [tools, setTools] = useState<ToolDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ tools: ToolDto[] }>('/tools')
      .then((r) => setTools(r.tools))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load your molds.'));
  }, []);
  return (
    <div className="space-y-6">
      <PageHeader
        label="Molds"
        title="Your molds and dies"
        sub="Every mold or die we make for you is yours from the day it is made. Each one has a passport: its specification, shot count, maintenance, photos and your right to move it."
      />
      {error && <Notice kind="error">{error}</Notice>}
      {!tools && !error && <Loading />}
      {tools?.length === 0 && (
        <EmptyState title="No molds yet">
          When we make a mold or die for one of your orders, its passport appears here, from the first day in the toolroom.
        </EmptyState>
      )}
      <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {tools?.map((t) => (
          <li key={t.id}>
            <a
              href={`/mold/?id=${t.id}`}
              className="group block h-full overflow-hidden rounded-2xl border border-brand-border bg-brand-white transition hover:border-brand-red"
            >
              <div className="aspect-[16/9] bg-brand-surface">
                {t.photos[0] ? (
                  <img
                    src={photoUrl(t.photos[0].fileId)}
                    alt={t.photos[0].caption ?? t.name}
                    className="h-full w-full object-cover"
                    loading="lazy"
                  />
                ) : (
                  <div
                    className="flex h-full items-center justify-center font-inter text-xs text-brand-hint"
                    role="img"
                    aria-label="No photo yet"
                  >
                    No photo yet
                  </div>
                )}
              </div>
              <div className="space-y-2 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-poppins text-[15px] font-bold text-brand-black group-hover:text-brand-red">{t.name}</p>
                    <p className="font-inter text-xs text-brand-hint">
                      {t.reference} · {t.kindLabel}
                    </p>
                  </div>
                  <Pill kind={statusKind(t.status)}>{t.statusLabel}</Pill>
                </div>
                <p className="font-inter text-[13px] text-brand-body">
                  {num(t.shotCount)} shots
                  {t.lifeUsedPct !== null ? ` · ${t.lifeUsedPct}% of its expected life` : ''}
                </p>
                {t.storageLocation && <p className="font-inter text-xs text-brand-muted">Stored at {t.storageLocation}</p>}
              </div>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

function MoveRequest({ tool, onDone }: { tool: ToolDto; onDone: () => void }) {
  const me = useMe();
  const [open, setOpen] = useState(false);
  const [destination, setDestination] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const role = me.companies[0]?.role;
  const mayAsk = !role || ORDER_ROLES.includes(role);
  if (tool.status === 'TRANSFER_REQUESTED')
    return <Notice>You asked us to move this tool. Your engineer will confirm the details with you before it leaves.</Notice>;
  if (tool.status === 'TRANSFERRED' || tool.status === 'RETIRED') return null;
  if (!open)
    return (
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Ask to move this tool
      </Button>
    );
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await api(`/tools/${tool.id}/transfer-request`, {
            method: 'POST',
            body: { destination: destination.trim(), ...(note.trim() ? { note: note.trim() } : {}) },
          });
          onDone();
        } catch (err) {
          setError(err instanceof ApiError ? err.message : 'Could not send the request.');
        } finally {
          setBusy(false);
        }
      }}
    >
      {!mayAsk && <Notice kind="warn">Only an owner, admin or buyer on your company account can ask for a tool to be moved.</Notice>}
      <div>
        <Label htmlFor="m-dest" hint="An address, another factory, or collection from our Rajkot production house." required>
          Where should it go?
        </Label>
        <Input id="m-dest" value={destination} maxLength={500} onChange={(e) => setDestination(e.target.value)} />
      </div>
      <div>
        <Label htmlFor="m-note">Anything else we should know?</Label>
        <Textarea id="m-note" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
      </div>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="flex gap-2">
        <Button type="submit" busy={busy} disabled={!mayAsk || destination.trim().length < 5}>
          Send request
        </Button>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Passport({ id }: { id: string }) {
  const [t, setT] = useState<ToolDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<{ tool: ToolDto }>(`/tools/${id}`)
      .then((r) => setT(r.tool))
      .catch((e) =>
        setError(
          e instanceof ApiError && e.status === 404 ? 'We could not find this tool in your account.' : 'Could not load the passport.',
        ),
      );
  }, [id]);
  useEffect(load, [load]);
  if (error) return <Notice kind="error">{error}</Notice>;
  if (!t) return <Loading />;
  const specs: [string, string | null][] = [
    ['Material', t.material],
    ['Cavities', t.cavities ? String(t.cavities) : null],
    ['Size', t.size],
    ['Weight', t.weightKg ? `${t.weightKg} kg` : null],
    ['Press', t.pressTonnage ? `${num(t.pressTonnage)} t` : null],
    ['Runner', t.runner],
    ['Stored at', t.storageLocation],
    ['Condition', t.condition],
  ];
  return (
    <div className="space-y-6">
      <a href="/molds/" className="block w-fit font-inter text-[13px] font-semibold text-brand-muted hover:text-brand-black">
        ← Molds
      </a>
      <PageHeader
        label={`Mold passport · ${t.kindLabel}`}
        title={t.name}
        sub={`${t.reference} · yours since ${date(t.ownedSince)}${t.partNames.length ? ` · makes ${t.partNames.join(', ')}` : ''}`}
        actions={
          <a
            href={`${apiBase()}/tools/${t.id}/passport.pdf`}
            className="inline-flex rounded-md border border-brand-border bg-brand-white px-4 py-2.5 font-poppins text-sm font-bold text-brand-black hover:border-brand-red"
          >
            Download passport (PDF)
          </a>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          <Card className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Pill kind={statusKind(t.status)}>{t.statusLabel}</Pill>
              <p className="font-inter text-xs text-brand-hint">Updated {date(t.updatedAt)}</p>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
              {specs.map(([k, v]) => (
                <div key={k}>
                  <dt className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">{k}</dt>
                  <dd className="font-inter text-[14px] text-brand-black">{v ?? 'Not recorded'}</dd>
                </div>
              ))}
            </dl>
          </Card>

          {t.photos.length > 0 && (
            <section>
              <h2 className="mb-3 font-poppins text-lg font-bold text-brand-black">Photos</h2>
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {t.photos.map((p) => (
                  <li key={p.fileId}>
                    <a
                      href={photoUrl(p.fileId)}
                      target="_blank"
                      rel="noopener"
                      className="block overflow-hidden rounded-xl border border-brand-border"
                    >
                      <img
                        src={photoUrl(p.fileId)}
                        alt={p.caption ?? t.name}
                        className="aspect-square w-full object-cover"
                        loading="lazy"
                      />
                    </a>
                    {p.caption && <p className="mt-1 font-inter text-xs text-brand-muted">{p.caption}</p>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section>
            <h2 className="mb-3 font-poppins text-lg font-bold text-brand-black">Log</h2>
            <ol className="relative space-y-5 border-l border-brand-border pl-6">
              {t.log.map((e) => (
                <li key={e.id} className="relative">
                  <span
                    className="absolute -left-[29px] top-1.5 h-2.5 w-2.5 rounded-full bg-brand-black ring-4 ring-brand-surface"
                    aria-hidden="true"
                  />
                  <p className="font-poppins text-[15px] font-semibold text-brand-black">
                    {e.title}
                    {e.shots ? <span className="font-inter text-[13px] font-normal text-brand-muted"> · {num(e.shots)} shots</span> : null}
                  </p>
                  <p className="font-inter text-xs text-brand-hint">
                    {new Date(e.createdAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
                  </p>
                  {e.note && (
                    <p className="mt-1 max-w-2xl whitespace-pre-wrap font-inter text-[14px] leading-relaxed text-brand-body">{e.note}</p>
                  )}
                </li>
              ))}
            </ol>
          </section>
        </div>

        <div className="space-y-6">
          <Card className="p-5">
            <p className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">Shots made</p>
            <p className="font-poppins text-3xl font-extrabold text-brand-black">{num(t.shotCount)}</p>
            {t.expectedLifeShots ? (
              <>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-brand-surface">
                  <div className="h-full bg-brand-red" style={{ width: `${Math.min(100, t.lifeUsedPct ?? 0)}%` }} />
                </div>
                <p className="mt-1 font-inter text-xs text-brand-muted">
                  {t.lifeUsedPct}% of an expected {num(t.expectedLifeShots)} shots
                </p>
              </>
            ) : null}
          </Card>
          <Card className="border-brand-red p-5">
            <p className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-red">Ownership and right to move</p>
            <p className="mt-2 font-inter text-[14px] leading-relaxed text-brand-body">{t.statement}</p>
            <div className="mt-4">
              <MoveRequest tool={t} onDone={load} />
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function Molds() {
  const id = new URLSearchParams(window.location.search).get('id');
  return <ClientFrame active="Molds">{() => (id ? <Passport id={id} /> : <List />)}</ClientFrame>;
}
