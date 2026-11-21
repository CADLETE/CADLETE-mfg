import type { ReactNode } from 'react';
import { formatWeight, type JobWeight, type PartWeight } from '@cadlete/shared';
import { cx } from './components';

/**
 * Part weight, as the quote flow, the job page and the staff console show it.
 * The number comes from `weighPart` in the shared package.
 */

/** A short label for lists: "12.4 g each". Empty when there is no weight. */
export function weightLabel(w: PartWeight | null | undefined): string {
  return w?.ok ? `${formatWeight(w.gramsEach)} each` : '';
}

const g3 = (d: number) => `${d.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} g/cm³`;

function Compare({ w, quantity, chosen }: { w: PartWeight; quantity: number; chosen: string | null }) {
  if (w.compare.length < 2 && w.ok) return null;
  if (!w.compare.length) return null;
  const infill = w.ok && w.infill ? ` at ${w.infill} infill` : '';
  return (
    <details className="group mt-3 border-t border-brand-border pt-3" open={!w.ok}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-inter text-[12px] font-semibold text-brand-black [&::-webkit-details-marker]:hidden">
        <span>
          {w.ok ? 'Compare materials' : 'Weight in each material'}
          <span className="font-normal text-brand-hint">{infill}</span>
        </span>
        <span aria-hidden="true" className="text-brand-hint transition-transform group-open:rotate-180">
          ▾
        </span>
      </summary>
      <div className="-mx-1 overflow-x-auto px-1">
        <table className="mt-2 w-full text-left font-inter text-[12px]">
          <caption className="sr-only">The same part in each material{infill}</caption>
          <thead className="text-[10px] font-semibold uppercase tracking-[0.08em] text-brand-hint">
            <tr>
              <th className="py-1 pr-2 font-semibold">Material</th>
              <th className="whitespace-nowrap py-1 pr-2 text-right font-semibold">Density</th>
              <th className="whitespace-nowrap py-1 pr-2 text-right font-semibold">Per part</th>
              <th className="whitespace-nowrap py-1 text-right font-semibold">For {quantity.toLocaleString('en-GB')}</th>
            </tr>
          </thead>
          <tbody className="text-brand-body">
            {w.compare.map((c) => {
              const on = c.material === chosen;
              return (
                <tr key={c.material} className={cx('border-t border-brand-border/70', on && 'font-semibold text-brand-black')}>
                  <td className="py-1.5 pr-2">
                    {on && <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-brand-red align-middle" aria-hidden="true" />}
                    {c.material}
                    {c.varies && <span className="text-brand-hint">*</span>}
                    {on && <span className="sr-only"> (chosen)</span>}
                  </td>
                  <td className="whitespace-nowrap py-1.5 pr-2 text-right tabular-nums text-brand-hint">
                    {c.density.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </td>
                  <td className="whitespace-nowrap py-1.5 pr-2 text-right tabular-nums">{formatWeight(c.gramsEach)}</td>
                  <td className="whitespace-nowrap py-1.5 text-right tabular-nums">{formatWeight(c.gramsEach * quantity)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {w.compare.some((c) => c.varies) && (
        <p className="mt-1.5 font-inter text-[11px] text-brand-hint">* Density depends on the grade or resin.</p>
      )}
    </details>
  );
}

/**
 * The weight of one part line: per part and for the quantity, the material and
 * density it assumes, what it leaves out, and the same part in other materials.
 */
export function PartWeightCard({
  weight,
  className,
  action,
}: {
  weight: PartWeight | null | undefined;
  className?: string;
  /** Shown next to the reason when there is no weight yet, for example a link to the material question. */
  action?: ReactNode;
}) {
  if (!weight) return null;
  const quantity = weight.quantity;
  return (
    <section aria-label="Part weight" className={cx('rounded-lg border border-brand-border bg-brand-white p-4', className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="font-inter text-[11px] font-bold uppercase tracking-[0.12em] text-brand-hint">Part weight</h3>
        {weight.ok && (
          <span className="font-inter text-[11px] text-brand-muted">
            {weight.material} · {g3(weight.density)}
          </span>
        )}
      </div>
      {weight.ok ? (
        <>
          <dl className="mt-2 grid grid-cols-2 gap-3">
            <div>
              <dt className="font-inter text-[11px] text-brand-hint">Per part</dt>
              <dd className="font-poppins text-[20px] font-extrabold tracking-[-0.5px] text-brand-black">
                {weight.approximate && <span className="mr-0.5 font-inter text-[13px] font-semibold text-brand-hint">≈</span>}
                {formatWeight(weight.gramsEach)}
              </dd>
            </div>
            <div>
              <dt className="font-inter text-[11px] text-brand-hint">For {weight.quantity.toLocaleString('en-GB')}</dt>
              <dd className="font-poppins text-[20px] font-extrabold tracking-[-0.5px] text-brand-black">
                {formatWeight(weight.totalGrams)}
              </dd>
            </div>
          </dl>
          <ul className="mt-2 space-y-1">
            {weight.notes.map((n) => (
              <li key={n} className="font-inter text-[12px] leading-relaxed text-brand-muted">
                {n}
              </li>
            ))}
            <li className="font-inter text-[12px] leading-relaxed text-brand-muted">Net weight from the file, packaging not included.</li>
          </ul>
        </>
      ) : (
        <p className="mt-2 font-inter text-[13px] leading-relaxed text-brand-muted">
          {weight.message} {action}
        </p>
      )}
      <Compare w={weight} quantity={quantity} chosen={weight.ok ? weight.material : null} />
    </section>
  );
}

/** The net weight of every part in the job, for shipping. */
export function JobWeightLine({ weight, className }: { weight: JobWeight | null | undefined; className?: string }) {
  if (!weight) return null;
  if (!weight.weighed) {
    return (
      <p className={cx('font-inter text-[12px] text-brand-hint', className)}>
        Net weight appears once each part has a measured file and a material.
      </p>
    );
  }
  return (
    <p className={cx('font-inter text-[13px] text-brand-body', className)}>
      <span className="font-semibold text-brand-black">Net weight of the parts: {formatWeight(weight.totalGrams)}</span>
      <span className="text-brand-muted">
        {' '}
        · packaging not included
        {weight.missing > 0 ? ` · ${weight.missing} ${weight.missing === 1 ? 'part is' : 'parts are'} not weighed yet` : ''}
      </span>
    </p>
  );
}
