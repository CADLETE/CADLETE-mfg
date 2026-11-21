import { useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { Button, Input, Label, Notice, Select, Spinner, cx } from '@cadlete/ui';
import {
  DELIVERY_SPEED_LABEL,
  DELIVERY_TERMS_LABEL,
  IMPORTER_LABEL,
  countryName,
  date,
  importQuestions,
  money,
  type DeliveryAnswersDto,
} from '@cadlete/shared';
import { Panel } from './frame';
import type { Fx } from './CostEstimates';

/**
 * Delivery on the staff side: the customer's answers on the request page,
 * and the delivered price in the quote builder (packing, export, freight,
 * insurance, broker and duty, from the rate card and the dated duty table).
 */

const YN: Record<string, string> = { YES: 'Yes', NO: 'No', NOT_SURE: 'Not sure' };

export function DeliveryAnswersPanel({ delivery, answeredAt }: { delivery: DeliveryAnswersDto | null; answeredAt: string | null }) {
  if (!delivery)
    return (
      <Panel title="Delivery and import">
        <p className="font-inter text-[13px] text-brand-muted">
          The customer has not given delivery details yet. They can add them on the job page.
        </p>
      </Panel>
    );
  const q = importQuestions(delivery.country);
  const rows: [string, string | undefined][] = [
    ['Terms', DELIVERY_TERMS_LABEL[delivery.terms]],
    ['To', [delivery.city, delivery.postalCode, countryName(delivery.country)].filter(Boolean).join(', ')],
    ['Address', delivery.addressType === 'RESIDENTIAL' ? 'Home' : delivery.addressType === 'BUSINESS' ? 'Business' : undefined],
    ['Importer of record', delivery.importer ? IMPORTER_LABEL[delivery.importer] : undefined],
    ['Customs bond', delivery.customsBond ? YN[delivery.customsBond] : undefined],
    [q.idLabel, delivery.importId],
    [q.taxLabel ? `${q.taxLabel} registered` : 'Tax registered', delivery.taxRegistered ? YN[delivery.taxRegistered] : undefined],
    ['HS code', delivery.hsCode],
    ['Speed', delivery.speed ? DELIVERY_SPEED_LABEL[delivery.speed] : undefined],
    ['Needed by', delivery.neededBy ? date(delivery.neededBy) : undefined],
    ['Notes', delivery.notes],
  ];
  return (
    <Panel title="Delivery and import">
      <dl className="space-y-2 font-inter text-[13px]">
        {rows
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4">
              <dt className="text-brand-muted">{k}</dt>
              <dd className="break-words text-right font-semibold text-brand-black">{v}</dd>
            </div>
          ))}
      </dl>
      {answeredAt && <p className="mt-3 font-inter text-xs text-brand-hint">Answered {date(answeredAt)}</p>}
    </Panel>
  );
}

type Defaults = {
  answers: DeliveryAnswersDto | null;
  country: string | null;
  destination: string | null;
  modes: string[];
  size: { grossKg: number | null; cbm: number | null; cartons: number; pallets: number; measuredParts: number; parts: number };
  dutyCountries: string[];
  fx: Fx;
  rateCardVersion: number;
};
type DLine = { code: string; label: string; group: string; amount: number; basis: string };
type Delivered = {
  terms: string;
  mode: string;
  modeLabel: string;
  destination: string;
  lines: DLine[];
  shipping: number;
  duties: number;
  total: number;
  dutyRule: { asOf: string; source: string; dutyPct: number; taxPct: number; manual: boolean } | null;
  assumptions: string[];
  warnings: string[];
};
export type QuoteLineOut = {
  kind: string;
  title: string;
  description?: string;
  quantity: number;
  unitPrice: number;
  unitCost?: number;
};

const MODE_LABEL: Record<string, string> = {
  COURIER: 'Courier',
  AIR: 'Air cargo',
  LCL: 'Sea, shared container',
  FCL20: 'Sea, 20 ft container',
  FCL40: 'Sea, 40 ft container',
};
const TERMS = ['DDP', 'DAP', 'FOB', 'EXW'] as const;
const INR = (n: number) => money(n, 'INR');

export function DeliveredPricePanel({
  requestId,
  currency,
  goodsValue,
  onAdd,
}: {
  requestId: string;
  currency: string;
  /** Value of the goods on the quote, in the quote's currency. */
  goodsValue: number;
  onAdd: (lines: QuoteLineOut[], assumptions: string[], terms: string) => void;
}) {
  const [def, setDef] = useState<Defaults | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [f, setF] = useState({
    terms: 'DDP' as string,
    country: '',
    mode: 'AIR',
    usCoast: 'EAST',
    grossKg: '',
    cbm: '',
    cartons: '1',
    pallets: '1',
    containers: '1',
    hsCode: '',
    doorDelivery: true,
    freightOverride: '',
    dutyPctOverride: '',
    taxPctOverride: '',
  });
  const [result, setResult] = useState<Delivered | null>(null);
  /** The same delivery priced by every freight mode the card covers, to pick the best. */
  const [compare, setCompare] = useState<Record<string, Delivered>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Defaults>(`/quote-requests/${requestId}/delivered-price/defaults`)
      .then((d) => {
        setDef(d);
        const a = d.answers;
        setF((x) => ({
          ...x,
          terms: a && a.terms !== 'NOT_SURE' ? a.terms : 'DDP',
          country: d.country ?? '',
          mode: d.modes.includes('AIR') ? 'AIR' : (d.modes[0] ?? 'AIR'),
          grossKg: d.size.grossKg !== null ? String(d.size.grossKg) : '',
          cbm: d.size.cbm !== null ? String(d.size.cbm) : '',
          cartons: String(d.size.cartons),
          pallets: String(d.size.pallets),
          hsCode: a?.hsCode ?? '',
          doorDelivery: true,
        }));
      })
      .catch((e) => setFailed(e instanceof ApiError ? e.message : 'Could not load delivery details.'));
  }, [requestId]);

  const fx = def?.fx;
  const rate = currency === 'INR' ? 1 : (fx?.[currency as 'USD' | 'EUR' | 'GBP'] ?? null);
  const toQuote = (inr: number) =>
    rate ? Math.round(((inr * (1 + (currency === 'INR' ? 0 : (fx?.bufferPct ?? 0)) / 100)) / rate) * 100) / 100 : 0;
  // The goods value goes to the server in rupees.
  const goodsInr = rate ? Math.round((goodsValue * rate) / (1 + (currency === 'INR' ? 0 : (fx?.bufferPct ?? 0)) / 100)) : 0;

  const num = (v: string) => (v.trim() === '' ? undefined : Number(v));
  const bodyFor = (mode: string) => ({
    terms: f.terms,
    country: f.country,
    mode,
    usCoast: f.usCoast,
    grossKg: num(f.grossKg) ?? 0,
    cbm: num(f.cbm) ?? 0,
    cartons: num(f.cartons) ?? 1,
    pallets: num(f.pallets) ?? 0,
    containers: num(f.containers) ?? 1,
    goodsValue: goodsInr,
    doorDelivery: f.doorDelivery,
    ...(f.hsCode.trim() ? { hsCode: f.hsCode.trim() } : {}),
    ...(num(f.freightOverride) !== undefined ? { freightOverride: num(f.freightOverride) } : {}),
    ...(num(f.dutyPctOverride) !== undefined ? { dutyPctOverride: num(f.dutyPctOverride) } : {}),
    ...(num(f.taxPctOverride) !== undefined ? { taxPctOverride: num(f.taxPctOverride) } : {}),
  });
  const price = (mode: string) =>
    api<{ delivered: Delivered }>(`/quote-requests/${requestId}/delivered-price`, { method: 'POST', body: bodyFor(mode) }).then(
      (r) => r.delivered,
    );

  async function work() {
    setBusy(true);
    setError(null);
    setCompare({});
    try {
      const r = { delivered: await price(f.mode) };
      setResult(r.delivered);
      // Freight only matters when CADLETE ships it; a typed forwarder quote has no alternatives.
      if ((f.terms === 'DDP' || f.terms === 'DAP') && num(f.freightOverride) === undefined && f.country === def?.country) {
        const others = def.modes.filter((m) => m !== f.mode);
        const done = await Promise.allSettled(others.map((m) => price(m)));
        const all: Record<string, Delivered> = { [f.mode]: r.delivered };
        done.forEach((d, i) => {
          if (d.status === 'fulfilled' && !d.value.warnings.some((w) => w.includes('no ') && w.includes(' rate to ')))
            all[others[i]!] = d.value;
        });
        setCompare(all);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not work out the delivered price.');
    } finally {
      setBusy(false);
    }
  }

  function add() {
    if (!result) return;
    const shipping = result.lines.filter((l) => l.group !== 'duty');
    const duties = result.lines.filter((l) => l.group === 'duty');
    // "EU (DE)" says which member state; a country the card names needs no code.
    const to = result.destination === 'EU' ? `EU (${f.country})` : result.destination;
    // Freight and duty are passed through, so they carry no unit cost and stay out of the margin check.
    const lines: QuoteLineOut[] = [];
    if (shipping.length)
      lines.push({
        kind: 'SHIPPING',
        title: `${result.terms === 'EXW' ? 'Export packing' : result.terms === 'FOB' ? 'Packing and export to the Indian port' : `Delivery to ${to}, ${result.modeLabel.toLowerCase()}`} (${result.terms})`,
        description: shipping.map((l) => l.label).join(', '),
        quantity: 1,
        unitPrice: toQuote(result.shipping),
      });
    if (duties.length)
      lines.push({
        kind: 'CUSTOM',
        title: `Import duty and taxes, estimated${result.dutyRule ? ` (rates as of ${result.dutyRule.asOf})` : ''}`,
        description: duties.map((l) => `${l.label}: ${l.basis}`).join('; '),
        quantity: 1,
        unitPrice: toQuote(result.duties),
      });
    const terms =
      result.terms === 'DDP'
        ? `Delivered duty paid (DDP) to ${to}. Duty and import taxes are estimates${result.dutyRule ? ` using rates as of ${result.dutyRule.asOf}` : ''}; customs sets the final amount.`
        : result.terms === 'DAP'
          ? `Delivered at place (DAP) to ${to}. Import duty, taxes and customs clearance are paid by the buyer.`
          : result.terms === 'FOB'
            ? 'Free on board (FOB) Indian port or airport. Freight onward, insurance and import costs are the buyer’s.'
            : 'Ex works (EXW) CADLETE. Collection, freight and import costs are the buyer’s.';
    onAdd(lines, [terms], result.terms);
  }

  if (failed)
    return (
      <Panel title="Delivered price">
        <Notice>{failed}</Notice>
      </Panel>
    );
  if (!def)
    return (
      <Panel title="Delivered price">
        <Spinner className="h-4 w-4" />
      </Panel>
    );

  const set = (patch: Partial<typeof f>) => {
    setF((x) => ({ ...x, ...patch }));
    setResult(null);
    setCompare({});
  };
  const sea = f.mode === 'LCL' || f.mode.startsWith('FCL');
  return (
    <Panel title="Delivered price">
      {def.answers ? (
        <p className="mb-3 font-inter text-xs text-brand-muted">
          Customer chose: {DELIVERY_TERMS_LABEL[def.answers.terms]}, {countryName(def.answers.country)}.
        </p>
      ) : (
        <p className="mb-3 font-inter text-xs text-brand-muted">The customer has not given delivery details yet.</p>
      )}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="dp-terms">Terms</Label>
          <Select id="dp-terms" className="!py-2 text-[13px]" value={f.terms} onChange={(e) => set({ terms: e.target.value })}>
            {TERMS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="dp-country">Country</Label>
          <Input
            id="dp-country"
            className="!py-2 text-[13px] uppercase"
            maxLength={2}
            value={f.country}
            onChange={(e) => set({ country: e.target.value.toUpperCase() })}
          />
        </div>
        {f.terms !== 'EXW' && f.terms !== 'FOB' && (
          <div className="col-span-2">
            <Label htmlFor="dp-mode">Freight</Label>
            <Select id="dp-mode" className="!py-2 text-[13px]" value={f.mode} onChange={(e) => set({ mode: e.target.value })}>
              {Object.entries(MODE_LABEL).map(([m, l]) => (
                <option key={m} value={m}>
                  {l}
                  {f.country === def.country && def.modes.length && !def.modes.includes(m) ? ' (no rate on the card)' : ''}
                </option>
              ))}
            </Select>
          </div>
        )}
        {f.country === 'US' && f.mode === 'LCL' && (
          <div className="col-span-2">
            <Label htmlFor="dp-coast">US coast</Label>
            <Select id="dp-coast" className="!py-2 text-[13px]" value={f.usCoast} onChange={(e) => set({ usCoast: e.target.value })}>
              <option value="EAST">East coast</option>
              <option value="WEST">West coast</option>
            </Select>
          </div>
        )}
        <div>
          <Label htmlFor="dp-kg" hint="packed">
            Gross kg
          </Label>
          <Input
            id="dp-kg"
            type="number"
            min={0}
            step="any"
            className="!py-2 text-[13px]"
            value={f.grossKg}
            onChange={(e) => set({ grossKg: e.target.value })}
          />
        </div>
        <div>
          <Label htmlFor="dp-cbm" hint="packed">
            Volume m³
          </Label>
          <Input
            id="dp-cbm"
            type="number"
            min={0}
            step="any"
            className="!py-2 text-[13px]"
            value={f.cbm}
            onChange={(e) => set({ cbm: e.target.value })}
          />
        </div>
        <div>
          <Label htmlFor="dp-cartons">Cartons</Label>
          <Input
            id="dp-cartons"
            type="number"
            min={0}
            className="!py-2 text-[13px]"
            value={f.cartons}
            onChange={(e) => set({ cartons: e.target.value })}
          />
        </div>
        {f.mode !== 'COURIER' ? (
          <div>
            <Label htmlFor="dp-pallets">{f.mode.startsWith('FCL') ? 'Containers' : 'Pallets'}</Label>
            <Input
              id="dp-pallets"
              type="number"
              min={f.mode.startsWith('FCL') ? 1 : 0}
              className="!py-2 text-[13px]"
              value={f.mode.startsWith('FCL') ? f.containers : f.pallets}
              onChange={(e) => set(f.mode.startsWith('FCL') ? { containers: e.target.value } : { pallets: e.target.value })}
            />
          </div>
        ) : (
          <div />
        )}
        {f.terms === 'DDP' && (
          <>
            <div>
              <Label htmlFor="dp-hs">HS code</Label>
              <Input id="dp-hs" className="!py-2 text-[13px]" value={f.hsCode} onChange={(e) => set({ hsCode: e.target.value })} />
            </div>
            <div>
              <Label htmlFor="dp-duty" hint="if not in the table">
                Duty %
              </Label>
              <Input
                id="dp-duty"
                type="number"
                min={0}
                step="any"
                className="!py-2 text-[13px]"
                value={f.dutyPctOverride}
                onChange={(e) => set({ dutyPctOverride: e.target.value })}
              />
            </div>
          </>
        )}
        {(f.terms === 'DDP' || f.terms === 'DAP') && (
          <>
            <div className={cx(f.terms === 'DDP' ? '' : 'col-span-2')}>
              <Label htmlFor="dp-freight" hint="forwarder quote, ₹">
                Freight
              </Label>
              <Input
                id="dp-freight"
                type="number"
                min={0}
                step="any"
                placeholder="From the card"
                className="!py-2 text-[13px]"
                value={f.freightOverride}
                onChange={(e) => set({ freightOverride: e.target.value })}
              />
            </div>
            {f.terms === 'DDP' && (
              <div>
                <Label htmlFor="dp-tax" hint="VAT / GST">
                  Import tax %
                </Label>
                <Input
                  id="dp-tax"
                  type="number"
                  min={0}
                  step="any"
                  className="!py-2 text-[13px]"
                  value={f.taxPctOverride}
                  onChange={(e) => set({ taxPctOverride: e.target.value })}
                />
              </div>
            )}
            {!sea && f.mode === 'COURIER' ? null : (
              <label className="col-span-2 flex items-center gap-2 font-inter text-[13px] text-brand-body">
                <input type="checkbox" checked={f.doorDelivery} onChange={(e) => set({ doorDelivery: e.target.checked })} />
                Deliver from the port or airport to the door
              </label>
            )}
          </>
        )}
      </div>
      <p className="mt-3 font-inter text-xs text-brand-hint">
        Goods value {money(goodsValue, currency)} from the quote lines.{' '}
        {def.size.measuredParts < def.size.parts ? `Size measured for ${def.size.measuredParts} of ${def.size.parts} parts.` : ''}
        {f.country && f.terms === 'DDP' && !def.dutyCountries.includes(f.country)
          ? ` No duty rates for ${f.country} in the table yet.`
          : ''}
      </p>
      {!rate && <Notice kind="warn">The rate card has no exchange rate for {currency}.</Notice>}
      {error && (
        <div className="mt-3">
          <Notice kind="error">{error}</Notice>
        </div>
      )}
      <Button variant="dark" className="mt-3 w-full !py-2 text-xs" busy={busy} disabled={!f.country || !rate} onClick={() => void work()}>
        Work out delivered price
      </Button>

      {result && (
        <div className="mt-4 space-y-3">
          {Object.keys(compare).length > 1 && (
            <div>
              <p className="mb-1.5 font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">Total by freight</p>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(compare)
                  .sort(([, a], [, b]) => a.total - b.total)
                  .map(([m, d]) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setF((x) => ({ ...x, mode: m }));
                        setResult(d);
                      }}
                      className={cx(
                        'rounded-md border px-2.5 py-1.5 text-left font-inter text-xs',
                        m === f.mode
                          ? 'border-brand-black text-brand-black'
                          : 'border-brand-border text-brand-muted hover:border-brand-black',
                      )}
                    >
                      {MODE_LABEL[m] ?? m}: <span className="font-semibold">{INR(d.total)}</span>
                    </button>
                  ))}
              </div>
            </div>
          )}
          {result.warnings.length > 0 && (
            <Notice kind="warn">
              <ul className="list-disc pl-4">
                {result.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </Notice>
          )}
          <ul className="divide-y divide-brand-border rounded-lg border border-brand-border">
            {result.lines.map((l) => (
              <li key={l.code} className="flex items-start justify-between gap-3 px-3 py-2">
                <span className="min-w-0">
                  <span className="block font-inter text-[13px] font-semibold text-brand-black">{l.label}</span>
                  <span className="block break-words font-inter text-[11px] text-brand-hint">{l.basis}</span>
                </span>
                <span className="shrink-0 font-inter text-[13px] font-semibold text-brand-black">{INR(l.amount)}</span>
              </li>
            ))}
          </ul>
          <dl className="space-y-1 font-inter text-[13px]">
            <div className="flex justify-between">
              <dt className="text-brand-muted">Shipping</dt>
              <dd className="font-semibold text-brand-black">
                {INR(result.shipping)}
                {currency !== 'INR' ? ` · ${money(toQuote(result.shipping), currency)}` : ''}
              </dd>
            </div>
            {result.duties > 0 && (
              <div className="flex justify-between">
                <dt className="text-brand-muted">Duty and import tax</dt>
                <dd className="font-semibold text-brand-black">
                  {INR(result.duties)}
                  {currency !== 'INR' ? ` · ${money(toQuote(result.duties), currency)}` : ''}
                </dd>
              </div>
            )}
          </dl>
          <details className="rounded-lg border border-brand-border px-3 py-2">
            <summary className="cursor-pointer font-inter text-xs font-semibold text-brand-black">How it was worked out</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5 font-inter text-xs text-brand-body">
              {result.assumptions.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </details>
          <Button variant="secondary" className="w-full !py-2 text-xs" onClick={add}>
            Add to quote
          </Button>
        </div>
      )}
    </Panel>
  );
}
