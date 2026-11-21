import type { PriceResult, ServiceDetail } from '@cadlete/shared';
import { money } from '@cadlete/shared';
import { Pill, Spinner, cx } from '@cadlete/ui';

/** The quote rail. Always states plainly whether a number is an instant
 * price, a preliminary estimate or not available until an engineer reviews. */
export default function Summary({
  service,
  price,
  pricing,
  itemCount,
  footer,
  compact,
}: {
  service: ServiceDetail;
  price: PriceResult | null;
  pricing: boolean;
  itemCount: number;
  footer?: React.ReactNode;
  compact?: boolean;
}) {
  const instantService = service.defaultMode === 'INSTANT';
  let headline: React.ReactNode;
  let badge: React.ReactNode = null;
  let body: React.ReactNode = null;

  if (!instantService || price?.state === 'review_only') {
    badge = <Pill kind="dark">Engineer quote</Pill>;
    headline = <p className="font-poppins text-lg font-bold leading-snug text-brand-black">Quoted by an engineer</p>;
    body = (
      <p className="font-inter text-[13px] leading-relaxed text-brand-muted">
        {price?.state === 'review_only' ? price.reason : 'This service is priced after an engineer reviews your files and requirements.'} We
        respond to every enquiry within 24 hours.
      </p>
    );
  } else if (itemCount === 0) {
    headline = <p className="font-inter text-sm text-brand-muted">Upload a file to see a price.</p>;
  } else if (!price || price.state === 'files_processing') {
    headline = (
      <p className="flex items-center gap-2 font-inter text-sm text-brand-muted">
        <Spinner className="h-4 w-4" /> Measuring your files
      </p>
    );
  } else {
    const o = price.outcome;
    const cur = o.currency;
    if (o.mode === 'INSTANT') {
      badge = <Pill kind="good">Instant price</Pill>;
      headline = (
        <p className="font-poppins text-[30px] font-extrabold leading-none tracking-[-1px] text-brand-black">{money(o.total, cur)}</p>
      );
    } else if (o.mode === 'PRELIMINARY_ESTIMATE' && o.estimateRange) {
      badge = <Pill kind="warn">Preliminary estimate</Pill>;
      headline = (
        <p className="font-poppins text-[22px] font-extrabold leading-tight tracking-[-0.5px] text-brand-black">
          {money(o.estimateRange.low, cur)} <span className="text-brand-hint">to</span> {money(o.estimateRange.high, cur)}
        </p>
      );
    } else if (o.mode === 'REVIEW_REQUIRED') {
      badge = <Pill kind="dark">Engineer review</Pill>;
      headline = <p className="font-poppins text-lg font-bold leading-snug text-brand-black">An engineer will price this</p>;
    } else {
      headline = <p className="font-inter text-sm text-brand-muted">Choose the options for each part to see a price.</p>;
    }
    body = (
      <>
        {o.mode !== 'INCOMPLETE' && (
          <ul className="divide-y divide-brand-border border-y border-brand-border">
            {o.items.map((it) => (
              <li key={it.itemId} className="flex items-start justify-between gap-3 py-2.5 font-inter text-[13px]">
                <span className="min-w-0">
                  <span className="block truncate font-semibold text-brand-black">{it.name}</span>
                  <span className="text-brand-hint">
                    {it.quantity} × {it.unitPrice ? money(it.unitPrice, cur) : 'to be quoted'}
                  </span>
                </span>
                <span className="shrink-0 font-semibold text-brand-black">{it.total ? money(it.total, cur) : '-'}</span>
              </li>
            ))}
          </ul>
        )}
        {o.mode !== 'INCOMPLETE' && o.subtotal && (
          <dl className="space-y-1 font-inter text-[13px] text-brand-body">
            {o.minimumOrderAdjustment && (
              <div className="flex justify-between">
                <dt>Minimum order adjustment</dt>
                <dd>{money(o.minimumOrderAdjustment, cur)}</dd>
              </div>
            )}
            {o.tax && (
              <div className="flex justify-between">
                <dt>
                  {o.tax.label} ({o.tax.ratePct}%)
                </dt>
                <dd>{money(o.tax.amount, cur)}</dd>
              </div>
            )}
            {o.leadTime && (
              <div className="flex justify-between">
                <dt>Production time</dt>
                <dd>{o.leadTime.days} working days</dd>
              </div>
            )}
          </dl>
        )}
        {o.reasons.length > 0 && <p className="font-inter text-[13px] leading-relaxed text-brand-muted">{o.reasons[0]}</p>}
        <ul className="space-y-1">
          {o.notes.map((n) => (
            <li key={n} className="font-inter text-xs leading-relaxed text-brand-hint">
              {n}
            </li>
          ))}
        </ul>
        {o.isDemoPricing && (
          <p className="rounded-md border border-brand-warn-border bg-brand-warn-bg px-3 py-2 font-inter text-xs leading-relaxed text-brand-warn-ink">
            Demonstration pricing for testing. These are not CADLETE's real prices.
          </p>
        )}
      </>
    );
  }

  return (
    <div className={cx('space-y-4', compact ? '' : 'p-6')} aria-live="polite">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-poppins text-sm font-bold text-brand-black">Your quote</h2>
        <span className="flex items-center gap-2">
          {pricing && <Spinner className="h-3.5 w-3.5 text-brand-hint" />}
          {badge}
        </span>
      </div>
      {headline}
      {body}
      {footer}
    </div>
  );
}
