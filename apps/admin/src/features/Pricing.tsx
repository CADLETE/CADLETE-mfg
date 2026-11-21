import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { Button, Input, Label, Notice, Pill, Spinner, Textarea, cx } from '@cadlete/ui';
import { date } from '@cadlete/shared';
import AdminFrame, { PageTitle, Panel, can, useMe } from './frame';

type Version = {
  id: string;
  version: number;
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  isDemo: boolean;
  currency: string;
  effectiveFrom: string;
  publishedAt: string | null;
  createdAt: string;
  notes: string | null;
};
type Svc = { slug: string; name: string; versions: Version[] };

function VersionEditor({ slug, v, onChanged, canManage }: { slug: string; v: Version; onChanged: () => void; canManage: boolean }) {
  const [text, setText] = useState('');
  const [notes, setNotes] = useState(v.notes ?? '');
  const [confirmReal, setConfirmReal] = useState(false);
  const [err, setErr] = useState<{ message: string; details?: { path: string; message: string }[] } | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    api<any>(`/pricing/${slug}/versions/${v.id}`).then((r) => setText(JSON.stringify(r.version.params, null, 2)));
    setConfirmReal(false);
    setErr(null);
    setOk(null);
    setNotes(v.notes ?? '');
  }, [slug, v.id, v.notes]);

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setErr(null);
    setOk(null);
    try {
      await fn();
    } catch (e) {
      setErr(
        e instanceof ApiError
          ? { message: e.message, details: e.details }
          : { message: e instanceof SyntaxError ? `Invalid JSON: ${e.message}` : 'Action failed.' },
      );
    } finally {
      setBusy(null);
    }
  }
  const editable = v.status === 'DRAFT' && canManage;

  return (
    <Panel
      title={`Version ${v.version}`}
      actions={
        <span className="flex items-center gap-2">
          {v.isDemo && <Pill kind="warn">Demo data</Pill>}
          <Pill kind={v.status === 'PUBLISHED' ? 'good' : v.status === 'DRAFT' ? 'neutral' : 'bad'}>{v.status.toLowerCase()}</Pill>
        </span>
      }
    >
      <p className="mb-3 font-inter text-xs text-brand-muted">
        {v.currency} · created {date(v.createdAt)}
        {v.publishedAt ? ` · published ${date(v.publishedAt)}, effective ${date(v.effectiveFrom)}` : ''}
      </p>
      {v.isDemo && (
        <div className="mb-3">
          <Notice kind="warn">
            These are demonstration numbers, not CADLETE rates. The server refuses to quote with them in production.
          </Notice>
        </div>
      )}
      {err && (
        <div className="mb-3">
          <Notice kind="error" title={err.message}>
            {err.details?.length ? (
              <ul className="mt-1 max-h-40 list-disc overflow-auto pl-5">
                {err.details.map((d) => (
                  <li key={d.path + d.message}>
                    <code>{d.path || '(root)'}</code>: {d.message}
                  </li>
                ))}
              </ul>
            ) : null}
          </Notice>
        </div>
      )}
      {ok && (
        <div className="mb-3">
          <Notice>{ok}</Notice>
        </div>
      )}
      <Label
        htmlFor={`p-${v.id}`}
        hint={
          editable
            ? 'Edit the parameters, then save. The server validates every field.'
            : 'Published versions are read-only. Create a new draft to change rates.'
        }
      >
        Parameters
      </Label>
      <Textarea
        id={`p-${v.id}`}
        spellCheck={false}
        readOnly={!editable}
        className="min-h-[420px] font-mono text-[12px] leading-relaxed"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {editable && (
        <div className="mt-3">
          <Label htmlFor={`n-${v.id}`}>Change notes</Label>
          <Input id={`n-${v.id}`} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="What changed and why" />
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        {editable && (
          <>
            <Button
              variant="secondary"
              busy={busy === 'save'}
              onClick={() =>
                run('save', async () => {
                  await api(`/pricing/${slug}/versions/${v.id}`, { method: 'PUT', body: { params: JSON.parse(text), notes } });
                  setOk('Draft saved and validated.');
                  onChanged();
                })
              }
            >
              Save draft
            </Button>
            {v.isDemo && (
              <label className="flex items-center gap-2 font-inter text-[13px] text-brand-body">
                <input type="checkbox" checked={confirmReal} onChange={(e) => setConfirmReal(e.target.checked)} /> I confirm every rate here
                is a real CADLETE rate
              </label>
            )}
            <Button
              busy={busy === 'publish'}
              onClick={() =>
                run('publish', async () => {
                  await api(`/pricing/${slug}/versions/${v.id}`, { method: 'PUT', body: { params: JSON.parse(text), notes } });
                  await api(`/pricing/${slug}/versions/${v.id}/publish`, { method: 'POST', body: { confirmRealRates: confirmReal } });
                  onChanged();
                })
              }
            >
              Publish
            </Button>
          </>
        )}
        {canManage && v.status !== 'DRAFT' && (
          <Button
            variant="secondary"
            busy={busy === 'draft'}
            onClick={() =>
              run('draft', async () => {
                await api(`/pricing/${slug}/versions`, { method: 'POST', body: { basedOnVersionId: v.id } });
                onChanged();
              })
            }
          >
            New draft from this version
          </Button>
        )}
        {canManage && v.status === 'PUBLISHED' && (
          <Button
            variant="ghost"
            busy={busy === 'archive'}
            onClick={() =>
              run('archive', async () => {
                await api(`/pricing/${slug}/versions/${v.id}/archive`, { method: 'POST' });
                onChanged();
              })
            }
          >
            Archive
          </Button>
        )}
      </div>
    </Panel>
  );
}

function Body() {
  const me = useMe();
  const canManage = can(me, 'pricing:manage');
  const [svcs, setSvcs] = useState<Svc[] | null>(null);
  const [sel, setSel] = useState<{ slug: string; id: string } | null>(null);
  const load = useCallback(() => {
    api<{ services: Svc[] }>('/pricing').then((r) => {
      setSvcs(r.services);
      setSel((s) => s ?? (r.services[0]?.versions[0] ? { slug: r.services[0].slug, id: r.services[0].versions[0].id } : null));
    });
  }, []);
  useEffect(load, [load]);
  if (!svcs) return <Spinner className="h-4 w-4" />;
  const svc = svcs.find((s) => s.slug === sel?.slug);
  const v = svc?.versions.find((x) => x.id === sel?.id);

  return (
    <>
      <PageTitle
        title="Pricing rules"
        sub="Versioned rates for the instant-quote services. Issued quotes always keep the version they were priced with."
      />
      <div className="grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        <nav className="space-y-5" aria-label="Pricing versions">
          {svcs.map((s) => (
            <div key={s.slug}>
              <p className="mb-1.5 font-poppins text-[13px] font-bold text-brand-black">{s.name}</p>
              <ul className="space-y-1">
                {s.versions.map((x) => (
                  <li key={x.id}>
                    <button
                      type="button"
                      onClick={() => setSel({ slug: s.slug, id: x.id })}
                      className={cx(
                        'flex w-full items-center justify-between rounded-md px-3 py-2 text-left font-inter text-[13px]',
                        sel?.id === x.id ? 'bg-brand-black text-white' : 'bg-brand-white text-brand-body hover:bg-brand-surface-2',
                      )}
                    >
                      <span>
                        v{x.version} · {x.status.toLowerCase()}
                      </span>
                      {x.isDemo && (
                        <span className={cx('text-[10px] font-bold uppercase', sel?.id === x.id ? 'text-white/70' : 'text-brand-warn')}>
                          demo
                        </span>
                      )}
                    </button>
                  </li>
                ))}
                {s.versions.length === 0 && <li className="font-inter text-xs text-brand-hint">No versions yet.</li>}
              </ul>
            </div>
          ))}
        </nav>
        <div>
          {svc && v ? <VersionEditor slug={svc.slug} v={v} onChanged={load} canManage={canManage} /> : <Notice>Select a version.</Notice>}
        </div>
      </div>
    </>
  );
}

export default function Pricing() {
  return <AdminFrame active="Pricing rules">{() => <Body />}</AdminFrame>;
}
