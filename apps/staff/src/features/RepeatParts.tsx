import { useCallback, useEffect, useState } from 'react';
import type { StaffRepeatPartDto } from '@cadlete/shared';
import { date, money } from '@cadlete/shared';
import { Button, Input, Label, Notice, Pill, Spinner, Textarea } from '@cadlete/ui';
import { api, ApiError } from '../lib/api';
import StaffFrame, { PageTitle, Panel, can, useMe } from './frame';

/**
 * Repeat parts: prices agreed with a customer for ordering a part again.
 * Anyone who works on requests can read them; only staff who may approve
 * quotations can set or change a price.
 */

type Row = { minQty: string; unitPrice: string };
export type AgreementValues = { partNumber: string; rows: Row[]; leadTimeDays: string; validUntil: string; notes: string };

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
export const blankAgreement = (): AgreementValues => ({
  partNumber: '',
  rows: [{ minQty: '', unitPrice: '' }],
  leadTimeDays: '',
  validUntil: inDays(180),
  notes: '',
});

/** Turns the form into the API body, or returns the first thing that is wrong with it. */
export function agreementBody(v: AgreementValues): { body: Record<string, unknown> } | { error: string } {
  const rows = v.rows.filter((r) => r.minQty !== '' || r.unitPrice !== '');
  if (rows.length === 0) return { error: 'Add at least one price.' };
  const breaks = rows.map((r) => ({ minQty: Math.round(Number(r.minQty)), unitPrice: Number(r.unitPrice) }));
  if (breaks.some((b) => !(b.minQty >= 1) || !(b.unitPrice > 0))) return { error: 'Every row needs a quantity and a price.' };
  for (let i = 1; i < breaks.length; i++) {
    if (breaks[i]!.minQty <= breaks[i - 1]!.minQty) return { error: 'Quantities must go up from one row to the next.' };
    if (breaks[i]!.unitPrice > breaks[i - 1]!.unitPrice) return { error: 'A larger quantity cannot cost more per part.' };
  }
  if (!v.validUntil) return { error: 'Choose the date the price runs to.' };
  return {
    body: {
      partNumber: v.partNumber.trim() || null,
      priceBreaks: breaks,
      leadTimeDays: v.leadTimeDays ? Math.round(Number(v.leadTimeDays)) : null,
      validUntil: new Date(`${v.validUntil}T23:59:59`).toISOString(),
      notes: v.notes.trim() || null,
    },
  };
}

export function AgreementFields({ value, set, currency }: { value: AgreementValues; set: (v: AgreementValues) => void; currency: string }) {
  const row = (i: number, patch: Partial<Row>) => set({ ...value, rows: value.rows.map((r, k) => (k === i ? { ...r, ...patch } : r)) });
  return (
    <div className="space-y-4">
      <div>
        <p className="mb-1.5 font-inter text-[13px] font-semibold text-brand-black">Price list ({currency}, before tax)</p>
        <ul className="space-y-2">
          {value.rows.map((r, i) => (
            <li key={i} className="flex items-center gap-2">
              <Input
                type="number"
                min={1}
                placeholder="From quantity"
                aria-label={`Row ${i + 1}: from quantity`}
                value={r.minQty}
                onChange={(e) => row(i, { minQty: e.target.value })}
              />
              <Input
                type="number"
                min={0}
                step="0.01"
                placeholder="Price per part"
                aria-label={`Row ${i + 1}: price per part`}
                value={r.unitPrice}
                onChange={(e) => row(i, { unitPrice: e.target.value })}
              />
              {value.rows.length > 1 && (
                <button
                  type="button"
                  onClick={() => set({ ...value, rows: value.rows.filter((_, k) => k !== i) })}
                  className="shrink-0 font-inter text-xs font-semibold text-brand-muted hover:text-brand-black"
                >
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
        {value.rows.length < 8 && (
          <button
            type="button"
            onClick={() => set({ ...value, rows: [...value.rows, { minQty: '', unitPrice: '' }] })}
            className="mt-2 font-inter text-xs font-semibold text-brand-red hover:underline"
          >
            Add a quantity break
          </button>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <Label htmlFor="rp-until">Price runs until</Label>
          <Input id="rp-until" type="date" value={value.validUntil} onChange={(e) => set({ ...value, validUntil: e.target.value })} />
        </div>
        <div>
          <Label htmlFor="rp-lead">Production time (working days)</Label>
          <Input
            id="rp-lead"
            type="number"
            min={1}
            value={value.leadTimeDays}
            onChange={(e) => set({ ...value, leadTimeDays: e.target.value })}
          />
        </div>
        <div>
          <Label htmlFor="rp-pn">Customer’s part number</Label>
          <Input id="rp-pn" value={value.partNumber} maxLength={80} onChange={(e) => set({ ...value, partNumber: e.target.value })} />
        </div>
      </div>
      <div>
        <Label htmlFor="rp-notes" hint="Conditions the customer sees with the price, for example the material and colour it applies to.">
          Conditions
        </Label>
        <Textarea
          id="rp-notes"
          className="min-h-[70px]"
          value={value.notes}
          maxLength={1000}
          onChange={(e) => set({ ...value, notes: e.target.value })}
        />
      </div>
    </div>
  );
}

function fromPart(p: StaffRepeatPartDto): AgreementValues {
  return {
    partNumber: p.partNumber ?? '',
    rows: p.priceBreaks.map((b) => ({ minQty: String(b.minQty), unitPrice: b.unitPrice })),
    leadTimeDays: p.leadTimeDays ? String(p.leadTimeDays) : '',
    validUntil: p.validUntil.slice(0, 10),
    notes: p.notes ?? '',
  };
}

function Body() {
  const me = useMe();
  const mayPrice = can(me, 'quotes:approve');
  const [parts, setParts] = useState<StaffRepeatPartDto[] | null>(null);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState<AgreementValues>(blankAgreement());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<{ parts: StaffRepeatPartDto[] }>(`/repeat-parts${search.trim() ? `?search=${encodeURIComponent(search.trim())}` : ''}`)
      .then((r) => setParts(r.parts))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load repeat parts.'));
  }, [search]);
  useEffect(load, [load]);

  async function save(id: string, body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    try {
      await api(`/repeat-parts/${id}`, { method: 'PATCH', body });
      setEditing(null);
      load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageTitle
        title="Repeat parts"
        sub="Prices agreed with customers for ordering a part again. A new one is set from the order the part was made on."
        actions={
          <Input
            aria-label="Search"
            className="!w-[240px]"
            placeholder="Part name or number"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        }
      />
      {error && (
        <div className="mb-4">
          <Notice kind="error">{error}</Notice>
        </div>
      )}
      {!parts && <Spinner className="h-4 w-4" />}
      {parts && parts.length === 0 && (
        <Panel>
          <p className="font-inter text-[13px] leading-relaxed text-brand-muted">
            No repeat parts yet. Open an order, and under “Repeat price” agree a price for a part of that order.
          </p>
        </Panel>
      )}
      <div className="space-y-4">
        {parts?.map((p) => (
          <Panel
            key={p.id}
            title={`${p.name}${p.partNumber ? ` · ${p.partNumber}` : ''}`}
            actions={
              <span className="flex items-center gap-3">
                {p.status === 'RETIRED' ? (
                  <Pill kind="neutral">Retired</Pill>
                ) : p.expired ? (
                  <Pill kind="warn">Ran out</Pill>
                ) : (
                  <Pill kind="good">Active</Pill>
                )}
                {mayPrice && editing !== p.id && (
                  <button
                    type="button"
                    onClick={() => {
                      setForm(fromPart(p));
                      setEditing(p.id);
                      setError(null);
                    }}
                    className="font-inter text-xs font-semibold text-brand-red hover:underline"
                  >
                    Change
                  </button>
                )}
              </span>
            }
          >
            <p className="font-inter text-[13px] text-brand-muted">
              {p.company?.name ?? 'Unknown customer'} · {p.service.name} · runs until {date(p.validUntil)}
              {p.leadTimeDays ? ` · ${p.leadTimeDays} working days` : ''}
            </p>
            {editing === p.id ? (
              <div className="mt-4 space-y-4">
                <AgreementFields value={form} set={setForm} currency={p.currency} />
                <div className="flex flex-wrap gap-3">
                  <Button
                    variant="dark"
                    busy={busy}
                    onClick={() => {
                      const out = agreementBody(form);
                      if ('error' in out) setError(out.error);
                      else void save(p.id, { ...out.body, status: 'ACTIVE' });
                    }}
                  >
                    Save price
                  </Button>
                  <Button variant="ghost" onClick={() => setEditing(null)}>
                    Cancel
                  </Button>
                  {p.status === 'ACTIVE' && (
                    <Button variant="ghost" className="ml-auto" busy={busy} onClick={() => save(p.id, { status: 'RETIRED' })}>
                      Retire this part
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <>
                <ul className="mt-3 flex flex-wrap gap-2">
                  {p.priceBreaks.map((b) => (
                    <li key={b.minQty} className="rounded-md bg-brand-surface px-3 py-1.5 font-inter text-[13px] text-brand-body">
                      <strong className="font-semibold text-brand-black">{b.minQty.toLocaleString('en-GB')}+</strong>{' '}
                      {money(b.unitPrice, p.currency)}
                    </li>
                  ))}
                </ul>
                {p.notes && <p className="mt-3 font-inter text-[13px] text-brand-body">{p.notes}</p>}
              </>
            )}
          </Panel>
        ))}
      </div>
    </>
  );
}

export default function RepeatParts() {
  return <StaffFrame active="Repeat parts">{() => <Body />}</StaffFrame>;
}
