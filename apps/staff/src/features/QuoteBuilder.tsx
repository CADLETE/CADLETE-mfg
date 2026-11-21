import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError, apiBase } from '../lib/api';
import { Button, Input, Label, Notice, Pill, Select, Spinner, Textarea, cx } from '@cadlete/ui';
import { STATUS_LABEL, date, money } from '@cadlete/shared';
import StaffFrame, { Panel, can, useMe } from './frame';
import { statusKind } from '@cadlete/shared';
import type { Fx, Saved } from './CostEstimates';
import { DeliveredPricePanel, type QuoteLineOut } from './Delivery';

type Line = {
  kind: string;
  title: string;
  description?: string;
  quantity: number;
  unitPrice: number;
  unitCost?: number;
  fileId?: string | null;
  requestItemId?: string | null;
  specs?: Record<string, string>;
};
type Draft = {
  version: number;
  kind: 'FIRM' | 'PRELIMINARY_ESTIMATE';
  currency: string;
  validUntil: string;
  leadTimeDays: number | null;
  tax: { label: string; ratePct: number } | null;
  assumptions: string[];
  exclusions: string[];
  terms: string | null;
  customerNotes: string | null;
  internalNotes: string | null;
  lineItems: Line[];
};
/** Estimate details that are for CADLETE only and stay off the customer's quotation. */
const INTERNAL_SPECS = new Set(['Machining time', 'Cycle', 'Press', 'Machine', 'Labour per unit']);

const KINDS = ['PART', 'TOOLING', 'ENGINEERING', 'FINISHING', 'INSPECTION', 'PACKAGING', 'SERVICE', 'SHIPPING', 'DISCOUNT', 'CUSTOM'];

function Body() {
  const me = useMe();
  const canCost = can(me, 'pricing:view_costs');
  const id = new URLSearchParams(window.location.search).get('id') ?? '';
  const [q, setQ] = useState<any>(null);
  const [d, setD] = useState<Draft | null>(null);
  const [serverTotals, setServerTotals] = useState<any>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; details?: { path: string; message: string }[] } | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [estimates, setEstimates] = useState<{ fx: Fx; estimates: Saved[] } | null>(null);
  const [added, setAdded] = useState<Set<string>>(new Set());

  const load = useCallback(() => {
    api<any>(`/quotes/${id}`).then((x) => {
      setQ(x.quote);
      setD(x.quote.draft ? { ...x.quote.draft, validUntil: x.quote.draft.validUntil.slice(0, 10) } : null);
    });
  }, [id]);
  useEffect(load, [load]);
  const requestId: string | undefined = q?.request?.id;

  /** Delivery lines from the calculator. Running it again replaces the earlier delivery lines and terms. */
  function addDelivery(lines: QuoteLineOut[], terms: string[], code: string) {
    // What the delivery now covers must not also be listed as "not included".
    const covered =
      code === 'DDP' ? /shipping|freight|insurance|dut(y|ies)|customs|import/i : code === 'DAP' ? /shipping|freight|insurance/i : null;
    const isDelivery = (l: Line) => l.kind === 'SHIPPING' || (l.kind === 'CUSTOM' && l.title.startsWith('Import duty and taxes'));
    const isTerms = (a: string) => /^(Delivered duty paid|Delivered at place|Free on board|Ex works)/.test(a);
    setD(
      (x) =>
        x && {
          ...x,
          lineItems: [...x.lineItems.filter((l) => !isDelivery(l)), ...lines],
          assumptions: [...x.assumptions.filter((a) => a.trim() && !isTerms(a)), ...terms],
          exclusions: covered ? x.exclusions.filter((e) => !covered.test(e)) : x.exclusions,
        },
    );
    setError(null);
    setInfo('Delivery added to the quote. Check it, then save the draft.');
  }
  useEffect(() => {
    if (!canCost || !requestId) return;
    api<{ fx: Fx; estimates: Saved[] }>(`/quote-requests/${requestId}/estimates`)
      .then(setEstimates)
      .catch(() => setEstimates(null));
  }, [canCost, requestId]);

  /** Turns a saved estimate into quotation lines, in the quote's currency. Tooling goes on its own lines. */
  function addEstimate(s: Saved): boolean {
    if (!d) return false;
    const fx = estimates?.fx;
    const rate = d.currency === 'INR' ? 1 : (fx?.[d.currency as 'USD' | 'EUR' | 'GBP'] ?? null);
    if (!rate) {
      setError({ message: `The rate card has no exchange rate for ${d.currency}. Quote in INR or add the rate to the card.` });
      return false;
    }
    const k = d.currency === 'INR' ? 1 : (1 + (fx?.bufferPct ?? 0) / 100) / rate;
    const conv = (n: number) => Math.round(n * k * 100) / 100;
    const e = s.result;
    const specs = Object.fromEntries(Object.entries(e.specs).filter(([key]) => !INTERNAL_SPECS.has(key)));
    const lines: Line[] = [
      {
        kind: 'PART',
        title: s.itemName ?? e.processName,
        description: `${e.processName.replace(/ \(preliminary\)$/, '')}. Lead time: ${e.leadTime}.`,
        quantity: e.quantity,
        unitPrice: conv(e.unitPrice),
        unitCost: conv(e.unitCost),
        requestItemId: s.itemId,
        fileId: s.fileId,
        specs,
      },
      ...e.tooling.map((t) => ({
        kind: 'TOOLING',
        title: t.label,
        quantity: 1,
        unitPrice: conv(t.amount * (1 + e.marginPct / 100)),
        unitCost: conv(t.amount),
        requestItemId: s.itemId,
      })),
    ];
    const days = e.leadTime.match(/^(\d+) working days/);
    setD(
      (x) =>
        x && {
          ...x,
          leadTimeDays: x.leadTimeDays ?? (days ? Number(days[1]) : null),
          // Empty lines and the unpriced placeholder for this part make way for the estimate's lines.
          lineItems: [
            ...x.lineItems.filter(
              (l) => (l.title.trim() || l.unitPrice) && !(l.kind === 'PART' && !l.unitPrice && s.itemId && l.requestItemId === s.itemId),
            ),
            ...lines,
          ],
        },
    );
    setError(null);
    setInfo(`Added ${lines.length} line${lines.length === 1 ? '' : 's'} from "${s.label}". Check them, then save the draft.`);
    return true;
  }

  // Preview only; the server recalculates every total with decimal arithmetic on save.
  const preview = useMemo(() => {
    if (!d) return null;
    const total = (l: Line) => Math.round(l.quantity * l.unitPrice * 100) / 100;
    const sub = d.lineItems.filter((l) => l.kind !== 'DISCOUNT' && l.kind !== 'SHIPPING').reduce((s, l) => s + total(l), 0);
    const disc = d.lineItems.filter((l) => l.kind === 'DISCOUNT').reduce((s, l) => s + total(l), 0);
    const ship = d.lineItems.filter((l) => l.kind === 'SHIPPING').reduce((s, l) => s + total(l), 0);
    const tax = d.tax ? ((sub - disc + ship) * d.tax.ratePct) / 100 : 0;
    return { sub, disc, ship, tax, grand: sub - disc + ship + tax };
  }, [d]);

  const setLine = (i: number, patch: Partial<Line>) =>
    setD((x) => x && { ...x, lineItems: x.lineItems.map((l, k) => (k === i ? { ...l, ...patch } : l)) });

  async function save(): Promise<boolean> {
    if (!d) return false;
    setError(null);
    try {
      const body = {
        ...d,
        validUntil: new Date(`${d.validUntil}T23:59:59`).toISOString(),
        assumptions: d.assumptions.filter((x) => x.trim()),
        exclusions: d.exclusions.filter((x) => x.trim()),
        lineItems: d.lineItems.map((l) => ({
          ...l,
          description: l.description?.trim() || undefined,
          ...(canCost && l.unitCost !== undefined && !Number.isNaN(l.unitCost) ? {} : { unitCost: undefined }),
        })),
      };
      const r = await api<any>(`/quotes/${id}/draft`, { method: 'PUT', body });
      setServerTotals(r.totals);
      return true;
    } catch (e) {
      setError(e instanceof ApiError ? { message: e.message, details: e.details } : { message: 'Could not save.' });
      return false;
    }
  }

  async function act(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setInfo(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError ? { message: e.message } : { message: 'Action failed.' });
    } finally {
      setBusy(null);
    }
  }

  if (!q)
    return (
      <div className="flex items-center gap-2 font-inter text-sm text-brand-muted">
        <Spinner className="h-4 w-4" /> Loading
      </div>
    );
  const cur = d?.currency ?? q.version?.currency ?? 'INR';
  const pending = q.approvals.filter((a: any) => a.status === 'PENDING');

  return (
    <>
      <a
        href={q.request ? `/request/?id=${q.request.id}` : '/'}
        className="font-inter text-[13px] font-semibold text-brand-muted hover:text-brand-black"
      >
        ← {q.request?.reference ?? 'Requests'}
      </a>
      <div className="mb-6 mt-2 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-poppins text-[28px] font-extrabold tracking-[-0.8px] text-brand-black">{q.reference}</h1>
          <p className="font-inter text-[13px] text-brand-muted">
            {d ? `Editing draft version ${d.version}` : `Version ${q.versions[0].version} is issued`}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Pill kind={statusKind(q.status)}>{STATUS_LABEL[q.status] ?? q.status}</Pill>
          <a
            href={`${apiBase()}/quotes/${id}/pdf`}
            target="_blank"
            rel="noopener"
            className="font-inter text-[13px] font-semibold text-brand-black underline-offset-2 hover:underline"
          >
            Preview PDF
          </a>
        </div>
      </div>

      {error && (
        <div className="mb-4">
          <Notice kind="error" title={error.message}>
            {error.details?.length ? (
              <ul className="mt-1 list-disc pl-5">
                {error.details.map((x) => (
                  <li key={x.path}>
                    {x.path}: {x.message}
                  </li>
                ))}
              </ul>
            ) : null}
          </Notice>
        </div>
      )}
      {info && (
        <div className="mb-4">
          <Notice>{info}</Notice>
        </div>
      )}
      {pending.length > 0 && (
        <div className="mb-4">
          <Notice kind="warn" title="Waiting for approval">
            {pending[0].reasons.join(' ')}
          </Notice>
        </div>
      )}

      {d && q.status !== 'PENDING_APPROVAL' ? (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-6">
            <Panel title="Line items">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-left">
                  <thead>
                    <tr className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">
                      <th className="pb-2 pr-2">Type</th>
                      <th className="pb-2 pr-2">Title and description</th>
                      <th className="w-24 pb-2 pr-2 text-right">Qty</th>
                      <th className="w-32 pb-2 pr-2 text-right">Unit price</th>
                      {canCost && <th className="w-32 pb-2 pr-2 text-right">Unit cost</th>}
                      <th className="w-28 pb-2 text-right">Amount</th>
                      <th className="w-8" />
                    </tr>
                  </thead>
                  <tbody>
                    {d.lineItems.map((l, i) => (
                      <tr key={i} className="align-top">
                        <td className="py-1.5 pr-2">
                          <Select
                            aria-label="Line type"
                            className="!py-2 text-[13px]"
                            value={l.kind}
                            onChange={(e) => setLine(i, { kind: e.target.value })}
                          >
                            {KINDS.map((k) => (
                              <option key={k} value={k}>
                                {k.charAt(0) + k.slice(1).toLowerCase()}
                              </option>
                            ))}
                          </Select>
                        </td>
                        <td className="space-y-1.5 py-1.5 pr-2">
                          <Input
                            aria-label="Title"
                            className="!py-2 text-[13px]"
                            value={l.title}
                            onChange={(e) => setLine(i, { title: e.target.value })}
                          />
                          <Input
                            aria-label="Description"
                            className="!py-2 text-xs"
                            placeholder="Description / specification"
                            value={l.description ?? ''}
                            onChange={(e) => setLine(i, { description: e.target.value })}
                          />
                        </td>
                        <td className="py-1.5 pr-2">
                          <Input
                            aria-label="Quantity"
                            type="number"
                            min={0}
                            className="!py-2 text-right text-[13px]"
                            value={l.quantity}
                            onChange={(e) => setLine(i, { quantity: Number(e.target.value) })}
                          />
                        </td>
                        <td className="py-1.5 pr-2">
                          <Input
                            aria-label="Unit price"
                            type="number"
                            min={0}
                            step="0.01"
                            className="!py-2 text-right text-[13px]"
                            value={l.unitPrice}
                            onChange={(e) => setLine(i, { unitPrice: Number(e.target.value) })}
                          />
                        </td>
                        {canCost && (
                          <td className="py-1.5 pr-2">
                            <Input
                              aria-label="Unit cost"
                              type="number"
                              min={0}
                              step="0.01"
                              className="!py-2 text-right text-[13px]"
                              value={l.unitCost ?? ''}
                              onChange={(e) => setLine(i, { unitCost: e.target.value === '' ? undefined : Number(e.target.value) })}
                            />
                          </td>
                        )}
                        <td
                          className={cx(
                            'py-3.5 text-right font-inter text-[13px] font-semibold',
                            l.kind === 'DISCOUNT' ? 'text-brand-red' : 'text-brand-black',
                          )}
                        >
                          {l.kind === 'DISCOUNT' ? '−' : ''}
                          {money(l.quantity * l.unitPrice, cur)}
                        </td>
                        <td className="py-2 text-right">
                          <button
                            type="button"
                            aria-label="Remove line"
                            className="rounded p-1.5 text-brand-hint hover:bg-brand-surface hover:text-brand-black"
                            onClick={() => setD({ ...d, lineItems: d.lineItems.filter((_, k) => k !== i) })}
                          >
                            ×
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Button
                variant="secondary"
                className="mt-3 !py-2 text-xs"
                onClick={() => setD({ ...d, lineItems: [...d.lineItems, { kind: 'PART', title: '', quantity: 1, unitPrice: 0 }] })}
              >
                Add line
              </Button>
            </Panel>

            <Panel title="Terms shown to the customer">
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <Label htmlFor="assume" hint="One per line">
                    Assumptions
                  </Label>
                  <Textarea
                    id="assume"
                    value={d.assumptions.join('\n')}
                    onChange={(e) => setD({ ...d, assumptions: e.target.value.split('\n') })}
                  />
                </div>
                <div>
                  <Label htmlFor="excl" hint="One per line">
                    Not included
                  </Label>
                  <Textarea
                    id="excl"
                    value={d.exclusions.join('\n')}
                    onChange={(e) => setD({ ...d, exclusions: e.target.value.split('\n') })}
                  />
                </div>
                <div>
                  <Label htmlFor="terms">Terms</Label>
                  <Textarea id="terms" value={d.terms ?? ''} onChange={(e) => setD({ ...d, terms: e.target.value })} />
                </div>
                <div>
                  <Label htmlFor="cnotes">Note to customer</Label>
                  <Textarea id="cnotes" value={d.customerNotes ?? ''} onChange={(e) => setD({ ...d, customerNotes: e.target.value })} />
                </div>
              </div>
              <div className="mt-4">
                <Label htmlFor="inotes" hint="Never shown to the customer">
                  Internal notes
                </Label>
                <Textarea
                  id="inotes"
                  className="min-h-[70px]"
                  value={d.internalNotes ?? ''}
                  onChange={(e) => setD({ ...d, internalNotes: e.target.value })}
                />
              </div>
            </Panel>
          </div>

          <div className="space-y-6">
            <Panel title="Quotation">
              <div className="space-y-4">
                <div>
                  <Label htmlFor="kind">Type</Label>
                  <Select id="kind" value={d.kind} onChange={(e) => setD({ ...d, kind: e.target.value as Draft['kind'] })}>
                    <option value="FIRM">Firm quotation (can be accepted)</option>
                    <option value="PRELIMINARY_ESTIMATE">Preliminary estimate</option>
                  </Select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label htmlFor="valid">Valid until</Label>
                    <Input id="valid" type="date" value={d.validUntil} onChange={(e) => setD({ ...d, validUntil: e.target.value })} />
                  </div>
                  <div>
                    <Label htmlFor="lead">Lead time (days)</Label>
                    <Input
                      id="lead"
                      type="number"
                      min={1}
                      value={d.leadTimeDays ?? ''}
                      onChange={(e) => setD({ ...d, leadTimeDays: e.target.value ? Number(e.target.value) : null })}
                    />
                  </div>
                  <div>
                    <Label htmlFor="cur">Currency</Label>
                    <Select id="cur" value={d.currency} onChange={(e) => setD({ ...d, currency: e.target.value })}>
                      {['INR', 'USD', 'EUR', 'GBP'].map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="tax">Tax %</Label>
                    <Input
                      id="tax"
                      type="number"
                      min={0}
                      max={50}
                      step="0.01"
                      placeholder="None"
                      value={d.tax?.ratePct ?? ''}
                      onChange={(e) =>
                        setD({
                          ...d,
                          tax: e.target.value === '' ? null : { label: d.tax?.label ?? 'GST', ratePct: Number(e.target.value) },
                        })
                      }
                    />
                  </div>
                </div>
              </div>
              {preview && (
                <dl className="mt-5 space-y-1.5 border-t border-brand-border pt-4 font-inter text-[13px] text-brand-body">
                  <div className="flex justify-between">
                    <dt>Subtotal</dt>
                    <dd>{money(preview.sub, cur)}</dd>
                  </div>
                  {preview.disc > 0 && (
                    <div className="flex justify-between">
                      <dt>Discount</dt>
                      <dd>−{money(preview.disc, cur)}</dd>
                    </div>
                  )}
                  {preview.ship > 0 && (
                    <div className="flex justify-between">
                      <dt>Shipping</dt>
                      <dd>{money(preview.ship, cur)}</dd>
                    </div>
                  )}
                  {d.tax && (
                    <div className="flex justify-between">
                      <dt>
                        {d.tax.label} ({d.tax.ratePct}%)
                      </dt>
                      <dd>{money(preview.tax, cur)}</dd>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-brand-border pt-2 font-poppins text-base font-bold text-brand-black">
                    <dt>Total</dt>
                    <dd>{money(preview.grand, cur)}</dd>
                  </div>
                  {serverTotals?.marginPct != null && (
                    <p className="pt-1 text-xs text-brand-muted">
                      Saved. Internal cost {money(serverTotals.internalCost, cur)}, margin {serverTotals.marginPct}%.
                    </p>
                  )}
                </dl>
              )}
              <div className="mt-5 flex flex-col gap-2">
                <Button
                  variant="secondary"
                  busy={busy === 'save'}
                  onClick={() =>
                    act('save', async () => {
                      if (await save()) setInfo('Draft saved.');
                    })
                  }
                >
                  Save draft
                </Button>
                <Button
                  busy={busy === 'issue'}
                  onClick={() =>
                    act('issue', async () => {
                      if (!(await save())) return;
                      const r = await api<any>(`/quotes/${id}/issue`, { method: 'POST' });
                      setInfo(
                        r.status === 'issued' ? 'Issued. The customer has been emailed.' : `Sent for approval: ${r.reasons.join(' ')}`,
                      );
                      load();
                    })
                  }
                >
                  Save and issue
                </Button>
              </div>
            </Panel>

            {requestId && can(me, 'quotes:build') && (
              <DeliveredPricePanel
                requestId={requestId}
                currency={d.currency}
                goodsValue={d.lineItems
                  .filter((l) => ['PART', 'FINISHING', 'PACKAGING'].includes(l.kind))
                  .reduce((t, l) => t + l.quantity * l.unitPrice, 0)}
                onAdd={addDelivery}
              />
            )}

            {canCost && estimates && estimates.estimates.length > 0 && (
              <Panel title="From cost estimates">
                <ul className="space-y-2">
                  {estimates.estimates.map((s) => (
                    <li key={s.id} className="rounded-lg border border-brand-border p-3">
                      <p className="font-poppins text-[13px] font-semibold text-brand-black">{s.label}</p>
                      <p className="font-inter text-xs text-brand-hint">
                        {s.quantity.toLocaleString('en-IN')} x {money(s.result.unitPrice, 'INR')}
                        {s.result.toolingPrice ? ` + tooling ${money(s.result.toolingPrice, 'INR')}` : ''}
                      </p>
                      {s.outdated && (
                        <p className="mt-1 font-inter text-xs font-semibold text-brand-warn">
                          Made with an older rate card (v{s.rateCardVersion}).
                        </p>
                      )}
                      <Button
                        variant="secondary"
                        className="mt-2 !px-3 !py-1.5 text-xs"
                        disabled={added.has(s.id)}
                        onClick={() => {
                          if (addEstimate(s)) setAdded((a) => new Set(a).add(s.id));
                        }}
                      >
                        {added.has(s.id) ? 'Added' : 'Add to quote'}
                      </Button>
                    </li>
                  ))}
                </ul>
                {d.currency !== 'INR' && (
                  <p className="mt-3 font-inter text-xs text-brand-muted">
                    Converted to {d.currency} at the rate card’s exchange rate plus {estimates.fx?.bufferPct ?? 0}% buffer.
                  </p>
                )}
              </Panel>
            )}
          </div>
        </div>
      ) : (
        <Panel
          title={`Version ${q.versions[0].version}`}
          actions={
            can(me, 'quotes:build') && ['SENT', 'EXPIRED', 'REJECTED'].includes(q.status) ? (
              <Button
                className="!px-3 !py-1.5 text-xs"
                busy={busy === 'revise'}
                onClick={() =>
                  act('revise', async () => {
                    await api(`/quotes/${id}/revise`, { method: 'POST' });
                    load();
                  })
                }
              >
                Start revision
              </Button>
            ) : null
          }
        >
          <p className="font-poppins text-2xl font-extrabold text-brand-black">{money(q.versions[0].grandTotal, cur)}</p>
          <p className="mt-1 font-inter text-[13px] text-brand-muted">
            {q.versions[0].kind.replace(/_/g, ' ').toLowerCase()} ·{' '}
            {q.versions[0].issuedAt ? `issued ${date(q.versions[0].issuedAt)}` : 'not issued'}
          </p>
        </Panel>
      )}

      {q.versions.length > 1 && (
        <Panel title="Version history" className="mt-6">
          <ul className="divide-y divide-brand-border">
            {q.versions.map((v: any) => (
              <li key={v.id} className="flex items-center justify-between py-2 font-inter text-[13px]">
                <span className="text-brand-black">
                  v{v.version} · {v.kind.replace(/_/g, ' ').toLowerCase()}
                </span>
                <span className="text-brand-muted">
                  {money(v.grandTotal, cur)} · {v.issuedAt ? `issued ${date(v.issuedAt)}` : 'draft'}
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </>
  );
}

export default function QuoteBuilder() {
  return <StaffFrame active="Requests">{() => <Body />}</StaffFrame>;
}
