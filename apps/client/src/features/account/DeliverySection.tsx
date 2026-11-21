import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import {
  COMMON_COUNTRY_CODES,
  DELIVERY_SPEED_LABEL,
  DELIVERY_TERMS,
  DELIVERY_TERMS_LABEL,
  IMPORTER_LABEL,
  countryName,
  countryOptions,
  date,
  importQuestions,
  type DeliveryAnswersDto,
  type YesNo,
} from '@cadlete/shared';
import { Button, Input, Label, Notice, Select, Textarea, cx } from '@cadlete/ui';

/**
 * Where the parts go and how the customer imports them. The engineer prices
 * delivery from these answers (to the door with duty paid, or to the port),
 * so the customer is not asked for any of it again later.
 */

const YES_NO: [YesNo, string][] = [
  ['YES', 'Yes'],
  ['NO', 'No'],
  ['NOT_SURE', 'Not sure'],
];

function Choice<T extends string>({
  name,
  value,
  options,
  onChange,
}: {
  name: string;
  value: T | undefined;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={name} className="flex flex-wrap gap-2">
      {options.map(([v, label]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={cx(
            'rounded-full border px-3.5 py-1.5 font-inter text-[13px] font-semibold transition-colors',
            value === v
              ? 'border-brand-black bg-brand-black text-brand-white'
              : 'border-brand-border text-brand-body hover:border-brand-black',
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function Summary({ d }: { d: DeliveryAnswersDto }) {
  const q = importQuestions(d.country);
  const rows: [string, string | undefined][] = [
    ['Delivery', DELIVERY_TERMS_LABEL[d.terms]],
    ['To', [d.city, d.postalCode, countryName(d.country)].filter(Boolean).join(', ')],
    ['Address', d.addressType === 'RESIDENTIAL' ? 'Home' : d.addressType === 'BUSINESS' ? 'Business' : undefined],
    ['Importer of record', d.importer ? IMPORTER_LABEL[d.importer] : undefined],
    ['Continuous customs bond', d.customsBond ? YES_NO.find(([v]) => v === d.customsBond)?.[1] : undefined],
    [q.idLabel, d.importId],
    [
      q.taxLabel ? `Registered for ${q.taxLabel}` : 'Tax registered',
      d.taxRegistered ? YES_NO.find(([v]) => v === d.taxRegistered)?.[1] : undefined,
    ],
    ['HS code', d.hsCode],
    ['Speed', d.speed && d.speed !== 'NOT_SURE' ? DELIVERY_SPEED_LABEL[d.speed] : undefined],
    ['Needed by', d.neededBy ? date(d.neededBy) : undefined],
    ['Notes', d.notes],
  ];
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      {rows
        .filter(([, v]) => v)
        .map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">{k}</dt>
            <dd className="break-words font-inter text-[14px] text-brand-black">{v}</dd>
          </div>
        ))}
    </dl>
  );
}

export default function DeliverySection({
  requestId,
  delivery,
  answeredAt,
  closed,
  onSaved,
}: {
  requestId: string;
  delivery: DeliveryAnswersDto | null | undefined;
  answeredAt: string | null | undefined;
  closed: boolean;
  onSaved: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [d, setD] = useState<DeliveryAnswersDto>(delivery ?? { terms: 'DDP', country: '', speed: 'NOT_SURE' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; details?: { path: string; message: string }[] } | null>(null);
  const set = (patch: Partial<DeliveryAnswersDto>) => setD((x) => ({ ...x, ...patch }));

  if (closed && !delivery) return null;
  const q = importQuestions(d.country || 'XX');
  const asksImport = d.terms === 'DDP' || d.terms === 'DAP' || d.terms === 'NOT_SURE';
  const all = countryOptions();
  const common = COMMON_COUNTRY_CODES.map((c) => [c, countryName(c)] as [string, string]);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      // Drop empty answers so optional fields stay unanswered.
      const body = Object.fromEntries(Object.entries(d).filter(([, v]) => v !== '' && v !== undefined));
      await api(`/quote-requests/${requestId}/delivery`, { method: 'PUT', body });
      setEditing(false);
      onSaved();
    } catch (e) {
      setError(e instanceof ApiError ? { message: e.message, details: e.details } : { message: 'Could not save your delivery details.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="delivery-h">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="delivery-h" className="font-poppins text-lg font-bold text-brand-black">
            Delivery and import
          </h2>
          <p className="font-inter text-[13px] text-brand-muted">
            Where the parts go and how you import them. Your engineer prices delivery from this, including duty if you choose duty paid.
          </p>
        </div>
        {delivery && !editing && !closed && (
          <Button
            variant="secondary"
            className="!px-3 !py-1.5 text-xs"
            onClick={() => {
              setD(delivery);
              setEditing(true);
            }}
          >
            Change
          </Button>
        )}
      </div>

      {delivery && !editing ? (
        <div className="rounded-2xl border border-brand-border bg-brand-white p-5">
          <Summary d={delivery} />
          {answeredAt && <p className="mt-4 font-inter text-xs text-brand-hint">Saved {date(answeredAt)}</p>}
        </div>
      ) : !editing ? (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="flex w-full items-center justify-between gap-4 rounded-2xl border border-dashed border-brand-border px-5 py-4 text-left hover:border-brand-black"
        >
          <span>
            <span className="block font-poppins text-[15px] font-semibold text-brand-black">Add delivery details</span>
            <span className="font-inter text-[13px] text-brand-muted">
              A few questions, about a minute. Optional for parts you collect.
            </span>
          </span>
          <span aria-hidden="true" className="font-poppins text-lg text-brand-red">
            →
          </span>
        </button>
      ) : (
        <div className="space-y-6 rounded-2xl border border-brand-border bg-brand-white p-5">
          <fieldset>
            <legend className="mb-2 font-inter text-[13px] font-semibold text-brand-black">How should we deliver?</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {DELIVERY_TERMS.map((t) => (
                <label
                  key={t.value}
                  className={cx(
                    'flex cursor-pointer gap-3 rounded-xl border px-4 py-3',
                    d.terms === t.value ? 'border-brand-black bg-brand-surface' : 'border-brand-border hover:border-brand-black',
                  )}
                >
                  <input
                    type="radio"
                    name="terms"
                    className="mt-1"
                    checked={d.terms === t.value}
                    onChange={() => set({ terms: t.value })}
                  />
                  <span>
                    <span className="block font-inter text-[14px] font-semibold text-brand-black">{t.label}</span>
                    <span className="block font-inter text-xs leading-relaxed text-brand-muted">{t.hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <Label htmlFor="dl-country" required>
                Country
              </Label>
              <Select id="dl-country" value={d.country} onChange={(e) => set({ country: e.target.value })}>
                <option value="">Choose</option>
                <optgroup label="Most often">
                  {common.map(([c, n]) => (
                    <option key={`c-${c}`} value={c}>
                      {n}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="All countries">
                  {all.map(([c, n]) => (
                    <option key={c} value={c}>
                      {n}
                    </option>
                  ))}
                </optgroup>
              </Select>
            </div>
            <div>
              <Label htmlFor="dl-city">City</Label>
              <Input id="dl-city" value={d.city ?? ''} maxLength={80} onChange={(e) => set({ city: e.target.value })} />
            </div>
            <div>
              <Label htmlFor="dl-zip">Postal code</Label>
              <Input id="dl-zip" value={d.postalCode ?? ''} maxLength={20} onChange={(e) => set({ postalCode: e.target.value })} />
            </div>
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <p className="mb-2 font-inter text-[13px] font-semibold text-brand-black">Delivering to</p>
              <Choice
                name="Delivering to"
                value={d.addressType}
                options={[
                  ['BUSINESS', 'A business'],
                  ['RESIDENTIAL', 'A home'],
                ]}
                onChange={(v) => set({ addressType: v })}
              />
            </div>
            <div>
              <p className="mb-2 font-inter text-[13px] font-semibold text-brand-black">Speed</p>
              <Choice
                name="Speed"
                value={d.speed}
                options={Object.entries(DELIVERY_SPEED_LABEL) as [NonNullable<DeliveryAnswersDto['speed']>, string][]}
                onChange={(v) => set({ speed: v })}
              />
            </div>
          </div>

          {asksImport && d.country && (
            <div className="space-y-5 rounded-xl bg-brand-surface p-4">
              <p className="font-inter text-[13px] font-semibold text-brand-black">Importing into {countryName(d.country)}</p>
              {d.terms !== 'DAP' && (
                <div>
                  <p className="mb-2 font-inter text-[13px] text-brand-body">Who will be the importer of record?</p>
                  <Choice
                    name="Importer of record"
                    value={d.importer}
                    options={Object.entries(IMPORTER_LABEL) as [NonNullable<DeliveryAnswersDto['importer']>, string][]}
                    onChange={(v) => set({ importer: v })}
                  />
                </div>
              )}
              {q.bond && (
                <div>
                  <p className="mb-2 font-inter text-[13px] text-brand-body">Does your company have a continuous customs bond?</p>
                  <Choice name="Customs bond" value={d.customsBond} options={YES_NO} onChange={(v) => set({ customsBond: v })} />
                </div>
              )}
              {q.taxLabel && (
                <div>
                  <p className="mb-2 font-inter text-[13px] text-brand-body">
                    Is your company registered for {q.taxLabel} in {countryName(d.country)}?
                  </p>
                  <Choice name="Tax registration" value={d.taxRegistered} options={YES_NO} onChange={(v) => set({ taxRegistered: v })} />
                </div>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="dl-id" hint={q.idHint}>
                    {q.idLabel}
                  </Label>
                  <Input id="dl-id" value={d.importId ?? ''} maxLength={40} onChange={(e) => set({ importId: e.target.value })} />
                </div>
                <div>
                  <Label htmlFor="dl-hs" hint="If you know it. Your engineer can suggest one.">
                    HS code
                  </Label>
                  <Input
                    id="dl-hs"
                    inputMode="decimal"
                    value={d.hsCode ?? ''}
                    maxLength={16}
                    placeholder="e.g. 3926.90"
                    onChange={(e) => set({ hsCode: e.target.value })}
                  />
                </div>
              </div>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-[200px_minmax(0,1fr)]">
            <div>
              <Label htmlFor="dl-by">Needed by</Label>
              <Input id="dl-by" type="date" value={d.neededBy ?? ''} onChange={(e) => set({ neededBy: e.target.value })} />
            </div>
            <div>
              <Label htmlFor="dl-notes">Anything else about delivery</Label>
              <Textarea
                id="dl-notes"
                className="min-h-[44px]"
                value={d.notes ?? ''}
                maxLength={1000}
                placeholder="Dock hours, a forwarder you use, labelling…"
                onChange={(e) => set({ notes: e.target.value })}
              />
            </div>
          </div>

          <p className="font-inter text-xs text-brand-hint">We use these details only for shipping and customs paperwork.</p>
          {error && (
            <Notice kind="error" title={error.message}>
              {error.details?.length ? (
                <ul className="mt-1 list-disc pl-5">
                  {error.details.map((x) => (
                    <li key={x.path}>{x.message}</li>
                  ))}
                </ul>
              ) : null}
            </Notice>
          )}
          <div className="flex flex-wrap gap-2">
            <Button busy={busy} disabled={!d.country} onClick={() => void save()}>
              Save delivery details
            </Button>
            <Button variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
