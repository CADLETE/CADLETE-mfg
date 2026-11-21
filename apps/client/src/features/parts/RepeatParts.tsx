import { useEffect, useState } from 'react';
import type { RepeatPartDto } from '@cadlete/shared';
import { date, dims, money } from '@cadlete/shared';
import { Button, Input, Notice, Pill, cx } from '@cadlete/ui';
import { api, ApiError } from '../../lib/api';

/**
 * Repeat parts: parts with a price agreed for ordering them again. The
 * customer types a quantity, sees the price for it, and goes straight to
 * confirming the order. No quotation to wait for.
 */

function priceFor(part: RepeatPartDto, qty: number): number | null {
  let price: number | null = null;
  for (const b of part.priceBreaks) if (qty >= b.minQty) price = Number(b.unitPrice);
  return price;
}

function Card({ part }: { part: RepeatPartDto }) {
  const [qty, setQty] = useState(String(part.minQuantity));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = Math.round(Number(qty) || 0);
  const unit = priceFor(part, n);
  const row = part.priceBreaks.reduce((at, b, i) => (n >= b.minQty ? i : at), -1);

  async function order() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ quoteId: string }>(`/repeat-parts/${part.id}/order`, { method: 'POST', body: { quantity: n } });
      window.location.href = `/confirm/?quote=${r.quoteId}`;
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not start the order.');
      setBusy(false);
    }
  }

  return (
    <li className="flex flex-col rounded-2xl border border-brand-border bg-brand-white p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-poppins text-[16px] font-bold text-brand-black">{part.name}</p>
          <p className="truncate font-inter text-xs text-brand-hint">
            {[part.partNumber, part.service.name, part.file?.sizeMm ? dims(part.file.sizeMm, 0) : null].filter(Boolean).join(' · ')}
          </p>
        </div>
        {part.expired ? <Pill kind="warn">Price ran out</Pill> : <Pill kind="good">Agreed price</Pill>}
      </div>

      <table className="mt-4 w-full text-left font-inter text-[13px]">
        <thead>
          <tr className="text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">
            <th className="pb-1.5 font-semibold">Quantity</th>
            <th className="pb-1.5 text-right font-semibold">Price per part</th>
          </tr>
        </thead>
        <tbody>
          {part.priceBreaks.map((b, i) => (
            <tr
              key={b.minQty}
              className={cx(
                'border-t border-brand-border',
                i === row && !part.expired && 'bg-brand-red-light font-semibold text-brand-black',
              )}
            >
              <td className="px-2 py-1.5">
                {b.minQty.toLocaleString('en-GB')}
                {part.priceBreaks[i + 1] ? ` to ${(part.priceBreaks[i + 1]!.minQty - 1).toLocaleString('en-GB')}` : ' or more'}
              </td>
              <td className="px-2 py-1.5 text-right">{money(b.unitPrice, part.currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <p className="mt-3 font-inter text-xs leading-relaxed text-brand-hint">
        {part.expired ? `This price ran until ${date(part.validUntil)}.` : `Price agreed until ${date(part.validUntil)}.`}
        {part.leadTimeDays ? ` Production time ${part.leadTimeDays} working days.` : ''} Tax and shipping are added on the order.
      </p>
      {part.notes && <p className="mt-2 font-inter text-[13px] leading-relaxed text-brand-body">{part.notes}</p>}

      {error && (
        <div className="mt-3">
          <Notice kind="error">{error}</Notice>
        </div>
      )}

      <div className="mt-auto pt-4">
        {part.expired ? (
          <a href="/support/" className="font-poppins text-[13px] font-bold text-brand-red hover:underline">
            Ask us for an updated price
          </a>
        ) : (
          <div className="space-y-3">
            <div className="flex items-end justify-between gap-3">
              <label className="font-inter text-[12px] font-semibold text-brand-black">
                Quantity
                <Input
                  type="number"
                  min={part.minQuantity}
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                  className="mt-1 block !w-[120px]"
                  aria-label={`Quantity of ${part.name}`}
                />
              </label>
              <div className="min-w-0 text-right">
                {unit === null ? (
                  <p className="font-inter text-[13px] text-brand-warn-ink">Smallest order {part.minQuantity.toLocaleString('en-GB')}</p>
                ) : (
                  <p className="font-inter text-[13px] text-brand-body">
                    <strong className="font-poppins text-[16px] font-bold text-brand-black">{money(unit * n, part.currency)}</strong>
                    <span className="block text-xs text-brand-hint">before tax</span>
                  </p>
                )}
              </div>
            </div>
            <Button className="w-full" busy={busy} disabled={unit === null} onClick={order}>
              Order again
            </Button>
          </div>
        )}
      </div>
    </li>
  );
}

export default function RepeatParts() {
  const [parts, setParts] = useState<RepeatPartDto[] | null>(null);
  useEffect(() => {
    api<{ parts: RepeatPartDto[] }>('/repeat-parts')
      .then((r) => setParts(r.parts))
      .catch(() => setParts([]));
  }, []);
  if (!parts || parts.length === 0) return null;
  return (
    <section aria-labelledby="repeat-h">
      <h2 id="repeat-h" className="font-poppins text-lg font-bold text-brand-black">
        Repeat parts
      </h2>
      <p className="mb-3 mt-1 max-w-3xl font-inter text-[14px] leading-relaxed text-brand-muted">
        Parts we have made for you, with a price agreed for ordering again. Enter a quantity and confirm: there is no quotation to wait for.
      </p>
      <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {parts.map((p) => (
          <Card key={p.id} part={p} />
        ))}
      </ul>
    </section>
  );
}
