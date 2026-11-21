import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { Button, Input, Label, Notice, Pill, Select, Spinner, cx } from '@cadlete/ui';
import { date, money } from '@cadlete/shared';
import { Panel } from './frame';

/**
 * Engineers' cost estimates on a request: choose a part and a process, answer
 * a few questions, and the platform works out cost lines from CADLETE's
 * published rate card. Internal only. "Add to quote" in the quote builder
 * turns a saved estimate into quotation lines.
 */

export type Field =
  | { key: string; label: string; type: 'number'; unit?: string; min?: number; step?: number; default?: number; help?: string }
  | { key: string; label: string; type: 'select'; options: { value: string; label: string }[]; default?: string; help?: string }
  | { key: string; label: string; type: 'boolean'; default?: boolean; help?: string };
type Process = { key: string; name: string; services: string[]; fields: Field[] };
type Line = { code: string; label: string; group: string; amount: number; basis: string };
export type Worked = {
  process: string;
  processName: string;
  quantity: number;
  perPart: Line[];
  oneTime: Line[];
  tooling: Line[];
  assumptions: string[];
  warnings: string[];
  confidence: 'high' | 'medium' | 'low';
  leadTime: string;
  specs: Record<string, string>;
  unitCost: number;
  unitPrice: number;
  marginPct: number;
  discountPct: number;
  expressPct: number;
  partsTotal: number;
  toolingCost: number;
  toolingPrice: number;
  total: number;
  breaks: { quantity: number; unitPrice: number }[];
  rateCardVersion: number;
  geometry: { volumeCm3: number | null; areaCm2: number | null; sizeMm: [number, number, number] | null; cutLengthMm?: number | null };
  approximateRates: { code: string; item: string; note: string }[];
};
export type Saved = {
  id: string;
  itemId: string | null;
  itemName: string | null;
  fileId: string | null;
  process: string;
  label: string;
  quantity: number;
  express: boolean;
  rateCardVersion: number;
  outdated: boolean;
  createdAt: string;
  createdBy: string | null;
  result: Worked;
};
export type Fx = { USD: number | null; EUR: number | null; GBP: number | null; bufferPct: number } | null;
type Part = { id: string; name: string; quantity: number; file: { name: string } | null; configuration?: Record<string, unknown> };

const INR = (n: number) => money(n, 'INR');
const confidenceKind = (c: string) => (c === 'high' ? 'good' : c === 'medium' ? 'neutral' : 'warn');
const n1 = (n: number) => (Math.round(n * 10) / 10).toLocaleString('en-IN');

/** Starting answers: what the customer already chose (e.g. "ABS"), else the estimator's default, else the first option. */
function defaults(fields: Field[], said: string[] = []) {
  const v: Record<string, string | number | boolean> = {};
  for (const f of fields) {
    const hit =
      f.type === 'select'
        ? f.options.find((o) => {
            const label = o.label.toLowerCase();
            return said.some((a) => a === label || a === o.value.toLowerCase() || label.startsWith(`${a} `));
          })
        : undefined;
    if (hit) v[f.key] = hit.value;
    else if (f.default !== undefined) v[f.key] = f.default;
    else if (f.type === 'select' && f.options[0]) v[f.key] = f.options[0].value;
  }
  return v;
}

function FieldInput({ f, value, onChange }: { f: Field; value: unknown; onChange: (v: string | number | boolean | null) => void }) {
  const id = `est-${f.key}`;
  if (f.type === 'boolean')
    return (
      <label className="flex items-center gap-2 self-end pb-2.5 font-inter text-[13px] text-brand-body" title={f.help}>
        <input id={id} type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />
        {f.label}
      </label>
    );
  return (
    <div>
      <Label htmlFor={id} hint={f.type === 'number' ? f.unit : undefined}>
        {f.label}
      </Label>
      {f.type === 'select' ? (
        <Select id={id} className="!py-2 text-[13px]" value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
          {f.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      ) : (
        <Input
          id={id}
          type="number"
          min={f.min}
          step={f.step ?? 'any'}
          className="!py-2 text-[13px]"
          value={value === undefined || value === null ? '' : String(value)}
          onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
        />
      )}
      {f.help && <p className="mt-1 font-inter text-[11px] text-brand-hint">{f.help}</p>}
    </div>
  );
}

function Lines({ title, lines }: { title: string; lines: Line[] }) {
  if (!lines.length) return null;
  return (
    <div>
      <p className="mb-1 font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">{title}</p>
      <ul className="divide-y divide-brand-border rounded-lg border border-brand-border">
        {lines.map((l) => (
          <li key={l.code} className="flex items-start justify-between gap-3 px-3 py-2">
            <span className="min-w-0">
              <span className="block font-inter text-[13px] font-semibold text-brand-black">{l.label}</span>
              <span className="block break-words font-inter text-[11px] text-brand-hint">{l.basis}</span>
            </span>
            <span className="shrink-0 font-inter text-[13px] font-semibold text-brand-black">{INR(l.amount)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The worked estimate: price, cost lines, assumptions and warnings. */
export function EstimateResult({ e }: { e: Worked }) {
  const g = e.geometry;
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 gap-3 rounded-lg bg-brand-surface p-4 md:grid-cols-4">
        <div>
          <dt className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">Unit price</dt>
          <dd className="font-poppins text-xl font-extrabold text-brand-black">{INR(e.unitPrice)}</dd>
          <dd className="font-inter text-[11px] text-brand-hint">cost {INR(e.unitCost)}</dd>
        </div>
        <div>
          <dt className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">{e.quantity} parts</dt>
          <dd className="font-poppins text-xl font-extrabold text-brand-black">{INR(e.partsTotal)}</dd>
          <dd className="font-inter text-[11px] text-brand-hint">
            margin {e.marginPct}%{e.discountPct ? `, discount ${e.discountPct}%` : ''}
            {e.expressPct ? `, express +${e.expressPct}%` : ''}
          </dd>
        </div>
        <div>
          <dt className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">Tooling</dt>
          <dd className="font-poppins text-xl font-extrabold text-brand-black">{e.toolingPrice ? INR(e.toolingPrice) : 'None'}</dd>
          {e.toolingPrice > 0 && <dd className="font-inter text-[11px] text-brand-hint">cost {INR(e.toolingCost)}</dd>}
        </div>
        <div>
          <dt className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">Total</dt>
          <dd className="font-poppins text-xl font-extrabold text-brand-red">{INR(e.total)}</dd>
          <dd className="font-inter text-[11px] text-brand-hint">{e.leadTime}</dd>
        </div>
      </dl>

      <div className="flex flex-wrap items-center gap-2 font-inter text-xs text-brand-muted">
        <Pill kind={confidenceKind(e.confidence)}>{e.confidence} confidence</Pill>
        <span>Rate card v{e.rateCardVersion}</span>
        {g.sizeMm && <span>· {g.sizeMm.map((v) => n1(v)).join(' x ')} mm</span>}
        {g.volumeCm3 !== null && <span>· {n1(g.volumeCm3)} cm³</span>}
        {g.areaCm2 !== null && <span>· {n1(g.areaCm2)} cm² surface</span>}
        {g.cutLengthMm ? <span>· {n1(g.cutLengthMm / 1000)} m cut</span> : null}
      </div>

      {e.warnings.length > 0 && (
        <Notice kind="warn" title="Check before quoting">
          <ul className="list-disc pl-5">
            {e.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Notice>
      )}
      {e.approximateRates.length > 0 && (
        <Notice title="Uses rates marked approximate">{e.approximateRates.map((r) => `${r.item} (${r.note})`).join('; ')}</Notice>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Lines title="Per part" lines={e.perPart} />
        <div className="space-y-4">
          <Lines title="Once per order (spread over the parts)" lines={e.oneTime} />
          <Lines title="Tooling, quoted on its own line" lines={e.tooling} />
        </div>
      </div>

      {e.breaks.length > 1 && (
        <div>
          <p className="mb-1 font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">Unit price by quantity</p>
          <div className="flex flex-wrap gap-2">
            {e.breaks.map((b) => (
              <span
                key={b.quantity}
                className={cx(
                  'rounded-md border px-2.5 py-1.5 font-inter text-xs',
                  b.quantity === e.quantity ? 'border-brand-black text-brand-black' : 'border-brand-border text-brand-muted',
                )}
              >
                {b.quantity.toLocaleString('en-IN')}: <span className="font-semibold">{INR(b.unitPrice)}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      {e.assumptions.length > 0 && (
        <details className="rounded-lg border border-brand-border px-3 py-2">
          <summary className="cursor-pointer font-inter text-xs font-semibold text-brand-black">How it was worked out</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 font-inter text-xs text-brand-body">
            {e.assumptions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export default function CostEstimates({
  requestId,
  serviceSlug,
  parts,
  answers,
  canBuild,
}: {
  requestId: string;
  serviceSlug: string;
  parts: Part[];
  /** The customer's answers on the request; they pre-fill matching choices. */
  answers?: Record<string, unknown> | null;
  canBuild: boolean;
}) {
  const said = useMemo(
    () =>
      [...Object.values(answers ?? {}), ...parts.flatMap((p) => Object.values(p.configuration ?? {}))]
        .filter((a): a is string => typeof a === 'string')
        .map((a) => a.trim().toLowerCase()),
    [answers, parts],
  );
  // Read when the form starts, so reloading the request does not reset what the engineer typed.
  const saidRef = useRef(said);
  saidRef.current = said;
  const [catalog, setCatalog] = useState<{ rateCard: { version: number } | null; processes: Process[] } | null>(null);
  const [saved, setSaved] = useState<Saved[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState(false);
  const [itemId, setItemId] = useState<string>(parts[0]?.id ?? '');
  const [processKey, setProcessKey] = useState<string>('');
  const [quantity, setQuantity] = useState<number>(parts[0]?.quantity ?? 1);
  const [inputs, setInputs] = useState<Record<string, string | number | boolean | null>>({});
  const [size, setSize] = useState({ l: '', w: '', h: '', volume: '', area: '' });
  const [result, setResult] = useState<Worked | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; details?: { path: string; message: string }[] } | null>(null);

  const loadSaved = useCallback(
    () =>
      api<{ estimates: Saved[] }>(`/quote-requests/${requestId}/estimates`)
        .then((r) => setSaved(r.estimates))
        .catch(() => setSaved([])),
    [requestId],
  );
  useEffect(() => {
    api<{ rateCard: { version: number } | null; processes: Process[] }>('/costing/processes')
      .then((c) => {
        setCatalog(c);
        const first = c.processes.find((p) => p.services.includes(serviceSlug)) ?? c.processes[0];
        if (first) {
          setProcessKey(first.key);
          setInputs(defaults(first.fields, saidRef.current));
        }
      })
      .catch(() => setCatalog({ rateCard: null, processes: [] }));
    void loadSaved();
  }, [loadSaved, serviceSlug]);

  const process = useMemo(() => catalog?.processes.find((p) => p.key === processKey) ?? null, [catalog, processKey]);
  // Processes that suit this request's service first.
  const ordered = useMemo(
    () =>
      catalog
        ? [
            ...catalog.processes.filter((p) => p.services.includes(serviceSlug)),
            ...catalog.processes.filter((p) => !p.services.includes(serviceSlug)),
          ]
        : [],
    [catalog, serviceSlug],
  );

  function body() {
    const num = (v: string) => (v.trim() === '' ? undefined : Number(v));
    const dims = [num(size.l), num(size.w), num(size.h)];
    const geometry = {
      ...(dims.every((d) => d !== undefined) ? { sizeMm: dims as [number, number, number] } : {}),
      ...(num(size.volume) !== undefined ? { volumeCm3: num(size.volume) } : {}),
      ...(num(size.area) !== undefined ? { areaCm2: num(size.area) } : {}),
    };
    const clean = Object.fromEntries(Object.entries(inputs).filter(([, v]) => v !== null && v !== ''));
    return {
      process: processKey,
      itemId: itemId || null,
      quantity,
      express: inputs.express === true,
      inputs: clean,
      ...(Object.keys(geometry).length ? { geometry } : {}),
    };
  }

  async function act(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(
        e instanceof ApiError
          ? { message: e.message, details: e.details }
          : {
              message:
                key === 'save'
                  ? 'Could not save the estimate.'
                  : key.startsWith('del-')
                    ? 'Could not delete the estimate.'
                    : 'Could not work out the estimate.',
            },
      );
    } finally {
      setBusy(null);
    }
  }

  if (!catalog)
    return (
      <Panel title="Cost estimates">
        <Spinner className="h-4 w-4" />
      </Panel>
    );

  return (
    <Panel
      title="Cost estimates"
      actions={
        canBuild && catalog.rateCard && !form ? (
          <Button className="!px-3 !py-1.5 text-xs" onClick={() => setForm(true)}>
            New estimate
          </Button>
        ) : null
      }
    >
      {!catalog.rateCard ? (
        <Notice>No rate card is published yet. An administrator uploads and publishes it in the admin console under Rates.</Notice>
      ) : (
        <p className="mb-4 font-inter text-[13px] leading-relaxed text-brand-muted">
          Internal. Worked out from rate card v{catalog.rateCard.version}. Check every estimate before you add it to a quotation.
        </p>
      )}

      {form && process && (
        <div className="mb-5 space-y-4 rounded-xl border border-brand-border p-4">
          <div className="grid gap-3 md:grid-cols-3">
            <div>
              <Label htmlFor="est-part">Part</Label>
              <Select
                id="est-part"
                className="!py-2 text-[13px]"
                value={itemId}
                onChange={(e) => {
                  setItemId(e.target.value);
                  const p = parts.find((x) => x.id === e.target.value);
                  if (p) setQuantity(p.quantity);
                  setResult(null);
                }}
              >
                {parts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.file ? '' : ' (no file)'}
                  </option>
                ))}
                <option value="">No part: enter sizes</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="est-process">Process</Label>
              <Select
                id="est-process"
                className="!py-2 text-[13px]"
                value={processKey}
                onChange={(e) => {
                  const p = catalog.processes.find((x) => x.key === e.target.value);
                  setProcessKey(e.target.value);
                  if (p) setInputs(defaults(p.fields, said));
                  setResult(null);
                }}
              >
                {ordered.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="est-qty">Quantity</Label>
              <Input
                id="est-qty"
                type="number"
                min={1}
                className="!py-2 text-[13px]"
                value={quantity}
                onChange={(e) => setQuantity(Math.max(1, Math.round(Number(e.target.value) || 1)))}
              />
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            {process.fields.map((f) => (
              <FieldInput key={f.key} f={f} value={inputs[f.key]} onChange={(v) => setInputs((x) => ({ ...x, [f.key]: v }))} />
            ))}
          </div>

          <details className="rounded-lg bg-brand-surface px-3 py-2" open={!itemId}>
            <summary className="cursor-pointer font-inter text-xs font-semibold text-brand-black">
              {itemId ? 'Sizes are measured from the file. Enter them yourself instead' : 'Part sizes'}
            </summary>
            <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-5">
              {(
                [
                  ['l', 'Length', 'mm'],
                  ['w', 'Width', 'mm'],
                  ['h', 'Height', 'mm'],
                  ['volume', 'Volume', 'cm³'],
                  ['area', 'Surface', 'cm²'],
                ] as const
              ).map(([k, label, unit]) => (
                <div key={k}>
                  <Label htmlFor={`est-size-${k}`} hint={unit}>
                    {label}
                  </Label>
                  <Input
                    id={`est-size-${k}`}
                    type="number"
                    min={0}
                    step="any"
                    className="!py-2 text-[13px]"
                    value={size[k]}
                    onChange={(e) => setSize((s) => ({ ...s, [k]: e.target.value }))}
                  />
                </div>
              ))}
            </div>
          </details>

          {error && (
            <Notice kind="error" title={error.message}>
              {error.details?.length ? (
                <ul className="mt-1 list-disc pl-5">
                  {error.details.map((d) => (
                    <li key={d.path}>{d.message}</li>
                  ))}
                </ul>
              ) : null}
            </Notice>
          )}

          <div className="flex flex-wrap gap-2">
            <Button
              variant="dark"
              busy={busy === 'work'}
              onClick={() =>
                act('work', async () => {
                  const r = await api<{ estimate: Worked }>(`/quote-requests/${requestId}/estimates/preview`, {
                    method: 'POST',
                    body: body(),
                  });
                  setResult(r.estimate);
                })
              }
            >
              Work it out
            </Button>
            {result && (
              <Button
                busy={busy === 'save'}
                onClick={() =>
                  act('save', async () => {
                    await api(`/quote-requests/${requestId}/estimates`, { method: 'POST', body: body() });
                    setResult(null);
                    setForm(false);
                    await loadSaved();
                  })
                }
              >
                Save estimate
              </Button>
            )}
            <Button
              variant="ghost"
              onClick={() => {
                setForm(false);
                setResult(null);
                setError(null);
              }}
            >
              Cancel
            </Button>
          </div>

          {result && <EstimateResult e={result} />}
        </div>
      )}

      {error && !form && (
        <div className="mb-3">
          <Notice kind="error">{error.message}</Notice>
        </div>
      )}
      {saved === null ? (
        <Spinner className="h-4 w-4" />
      ) : saved.length === 0 ? (
        !form && <p className="font-inter text-[13px] text-brand-muted">No saved estimates.</p>
      ) : (
        <ul className="space-y-2">
          {saved.map((s) => (
            <li key={s.id} className="rounded-lg border border-brand-border">
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <button
                  type="button"
                  className="min-w-0 text-left"
                  onClick={() => setOpen(open === s.id ? null : s.id)}
                  aria-expanded={open === s.id}
                >
                  <span className="block font-poppins text-[14px] font-semibold text-brand-black">{s.label}</span>
                  <span className="block font-inter text-xs text-brand-hint">
                    {s.quantity.toLocaleString('en-IN')} x {INR(s.result.unitPrice)}
                    {s.result.toolingPrice ? ` + tooling ${INR(s.result.toolingPrice)}` : ''} · {s.createdBy ?? 'Staff'},{' '}
                    {date(s.createdAt)}
                  </span>
                </button>
                <span className="flex items-center gap-2">
                  {s.outdated && <Pill kind="warn">older rate card v{s.rateCardVersion}</Pill>}
                  <span className="font-poppins text-[15px] font-bold text-brand-black">{INR(s.result.total)}</span>
                  {canBuild && (
                    <button
                      type="button"
                      aria-label={`Delete ${s.label}`}
                      className="rounded p-1.5 text-brand-hint hover:bg-brand-surface hover:text-brand-black"
                      onClick={() =>
                        act(`del-${s.id}`, async () => {
                          await api(`/quote-requests/${requestId}/estimates/${s.id}`, { method: 'DELETE' });
                          await loadSaved();
                        })
                      }
                    >
                      ×
                    </button>
                  )}
                </span>
              </div>
              {open === s.id && (
                <div className="border-t border-brand-border p-4">
                  <EstimateResult e={s.result} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
