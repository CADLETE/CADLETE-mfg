import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import type { FileDto, PricingOutcome, RequirementField, ServiceDetail } from '@cadlete/shared';
import { money } from '@cadlete/shared';
import { cx, Spinner } from '@cadlete/ui';
import { ServiceIcon, SiteIcon } from '@cadlete/ui/icons';
import { api, ApiError, uploadFile } from '../../lib/api';
import { baseName, draftStore, isPart, roleFor } from '../wizard/parts';

/**
 * The homepage quote bar: a row of service tabs; under the active tab, that
 * service's few essential choices and a drop zone; beside them, what the price
 * looks like (an instant price, a PCB estimate from typed specs, or an
 * engineer's quotation). "Get my quote" uploads the files into a draft (a
 * guest workspace when the visitor has no account) and opens the full quote
 * flow on that draft. Prices always come from the API.
 */

export interface QuoteTab {
  slug: string;
  short: string;
  quoting: 'instant' | 'engineer';
  figures: { label: string; value: string }[];
  files: string;
}

type Board = {
  layers: number;
  widthMm: number;
  heightMm: number;
  thicknessMm: number;
  copperOz: number;
  surfaceFinish: string;
  solderMask: string;
  silkscreen: string;
  electricalTest: boolean;
};
type Estimate = { state: 'priced'; outcome: PricingOutcome } | { state: 'unavailable'; reason: string };

const PCB = 'pcb-fabrication';
const MAX_QUICK = 3;

/** The few required questions that decide the process, shown as quick picks. */
function quickFields(service: ServiceDetail | undefined): RequirementField[] {
  if (!service) return [];
  return service.requirements
    .filter((f) => f.required && (f.section ?? 'essentials') === 'essentials' && !f.showIf && (f.type === 'select' || f.type === 'number'))
    .slice(0, MAX_QUICK);
}

function defaultBoard(o: Record<string, any> | null): Board | null {
  if (!o) return null;
  const layers: number = o.layers?.includes(2) ? 2 : o.layers?.[0];
  const th = (o.thicknesses as { mm: number; layers: number[] }[]).filter((t) => t.layers.includes(layers));
  return {
    layers,
    widthMm: 100,
    heightMm: 100,
    thicknessMm: (th.find((t) => t.mm === 1.6) ?? th[0])?.mm ?? 1.6,
    copperOz: o.copperWeights?.[0] ?? 1,
    surfaceFinish: o.surfaceFinishes?.[0]?.code ?? '',
    solderMask: o.solderMaskColors?.[0]?.code ?? '',
    silkscreen: o.silkscreenColors?.[0]?.code ?? '',
    electricalTest: true,
  };
}

const fieldCls =
  'w-full rounded-md border border-brand-border bg-white px-3 py-2.5 font-inter text-[14px] text-brand-black outline-none focus:border-brand-black';
const labelCls = 'mb-1.5 block font-inter text-[12px] font-semibold text-brand-muted';

export default function QuoteBar({ tabs, initial }: { tabs: QuoteTab[]; initial?: string }) {
  const [active, setActive] = useState(initial && tabs.some((t) => t.slug === initial) ? initial : tabs[0]!.slug);
  const [details, setDetails] = useState<Record<string, ServiceDetail>>({});
  const [loadError, setLoadError] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [quantity, setQuantity] = useState(1);
  const [answers, setAnswers] = useState<Record<string, Record<string, unknown>>>({});
  const [board, setBoard] = useState<Board | null>(null);
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const tab = tabs.find((t) => t.slug === active)!;
  const service = details[active];
  const isPcb = active === PCB;

  // Load a service's formats and questions the first time its tab opens.
  useEffect(() => {
    if (details[active]) return;
    let live = true;
    api<{ service: ServiceDetail }>(`/services/${active}`)
      .then(({ service: s }) => {
        if (!live) return;
        setDetails((d) => ({ ...d, [active]: s }));
        if (active === PCB) setBoard((b) => b ?? defaultBoard(s.options));
      })
      .catch(() => live && setLoadError(true));
    return () => {
      live = false;
    };
  }, [active, details]);

  function choose(slug: string) {
    if (slug === active) return;
    setActive(slug);
    setFiles([]);
    setError(null);
    setQuantity(slug === PCB ? 5 : 1);
  }

  // PCB: price the typed board on the server, debounced.
  useEffect(() => {
    if (!isPcb || !board || !service?.instantAvailable) return;
    let live = true;
    setEstimating(true);
    const t = setTimeout(() => {
      api<Estimate>(`/services/${PCB}/estimate`, { method: 'POST', body: { quantity, config: board } })
        .then((r) => live && setEstimate(r))
        .catch(() => live && setEstimate({ state: 'unavailable', reason: 'Estimates are unavailable right now.' }))
        .finally(() => live && setEstimating(false));
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [isPcb, board, quantity, service?.instantAvailable]);

  const accept = useMemo(() => service?.acceptedFormats.flatMap((f) => f.extensions.map((e) => `.${e}`)).join(',') ?? '', [service]);

  const addFiles = useCallback(
    (list: FileList | File[]) => {
      if (!service) return;
      setError(null);
      const ok: File[] = [];
      const problems: string[] = [];
      for (const f of Array.from(list)) {
        const ext = f.name.split('.').pop()?.toLowerCase() ?? '';
        const fmt = service.acceptedFormats.find((x) => x.extensions.includes(ext));
        if (!fmt) problems.push(`${f.name}: .${ext} files are not accepted for ${tab.short}.`);
        else if (f.size > fmt.maxMb * 1024 * 1024) problems.push(`${f.name} is larger than ${fmt.maxMb} MB.`);
        else ok.push(f);
      }
      if (problems.length) setError(problems.join(' '));
      if (ok.length) setFiles((cur) => [...cur, ...ok].slice(0, 20));
    },
    [service, tab.short],
  );

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
  };

  const fields = quickFields(service);
  const mine = answers[active] ?? {};
  const setAnswer = (key: string, value: unknown) => setAnswers((a) => ({ ...a, [active]: { ...(a[active] ?? {}), [key]: value } }));
  const needsFile = service?.fileRequired ?? true;
  const canGo = !!service && (files.length > 0 || !needsFile);

  async function go() {
    if (!service) return;
    if (needsFile && files.length === 0) {
      input.current?.click();
      return;
    }
    setError(null);
    setBusy('Starting your quote');
    try {
      const { request } = await api<{ request: { id: string } }>('/quote-requests', {
        method: 'POST',
        body: { serviceSlug: active, source: 'website', attribution: { cta: 'home-quote-bar' } },
      });
      const uploaded: FileDto[] = [];
      for (const [i, f] of files.entries()) {
        setBusy(files.length > 1 ? `Uploading ${i + 1} of ${files.length}` : 'Uploading your file');
        const { file } = await uploadFile(f, () => {});
        uploaded.push(file as FileDto);
      }
      setBusy('Opening your quote');
      // Board specs other than size and layers carry over; size and layers are read from the Gerbers.
      const pcbChoices =
        isPcb && board
          ? {
              thicknessMm: board.thicknessMm,
              copperOz: board.copperOz,
              surfaceFinish: board.surfaceFinish,
              solderMask: board.solderMask,
              silkscreen: board.silkscreen,
              electricalTest: board.electricalTest,
            }
          : {};
      const options = Object.fromEntries(Object.entries(mine).filter(([, v]) => v !== '' && v !== undefined && v !== null));
      await api(`/quote-requests/${request.id}`, {
        method: 'PATCH',
        body: {
          items: uploaded.filter(isPart).map((f) => ({ fileId: f.id, name: baseName(f.name), quantity, configuration: pcbChoices, note: null })),
          attachments: uploaded.filter((f) => !isPart(f)).map((f) => ({ fileId: f.id, role: roleFor(f) })),
          options,
        },
      });
      draftStore.set(request.id);
      window.location.href = `/quote/?draft=${encodeURIComponent(request.id)}`;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        // Guest quotes are switched off: an account is needed first.
        window.location.href = `/register/?next=${encodeURIComponent(`/quote/?service=${active}`)}`;
        return;
      }
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
      setBusy(null);
    }
  }

  const outcome = estimate?.state === 'priced' ? estimate.outcome : null;
  const estItem = outcome?.items[0];
  const pcbOpts = service?.options ?? null;

  return (
    <div className="overflow-hidden rounded-2xl border border-brand-border bg-white shadow-[0_30px_60px_-30px_rgba(17,17,17,0.35)]">
      {/* Service tabs */}
      <div
        role="tablist"
        aria-label="Choose a service"
        className="flex gap-1 overflow-x-auto border-b border-brand-border bg-brand-surface/70 px-2 pt-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((t) => {
          const on = t.slug === active;
          return (
            <button
              key={t.slug}
              type="button"
              role="tab"
              aria-selected={on}
              aria-controls="quote-bar-panel"
              onClick={() => choose(t.slug)}
              className={cx(
                'group relative flex w-[92px] shrink-0 flex-col items-center gap-1.5 rounded-t-xl px-2 pb-3 pt-3 text-center transition-colors sm:w-[100px]',
                on ? 'bg-white text-brand-black' : 'text-brand-muted hover:bg-white/60 hover:text-brand-black',
              )}
            >
              <span
                className={cx(
                  'flex h-10 w-10 items-center justify-center rounded-xl transition-colors',
                  on ? 'bg-brand-red text-white' : 'bg-white text-brand-black group-hover:text-brand-red',
                )}
              >
                <ServiceIcon slug={t.slug} className="h-[22px] w-[22px]" />
              </span>
              <span className="font-inter text-[11.5px] font-semibold leading-tight">{t.short}</span>
              {on && <span className="absolute inset-x-3 -bottom-px h-[3px] rounded-full bg-brand-red" aria-hidden="true" />}
            </button>
          );
        })}
      </div>

      <div id="quote-bar-panel" role="tabpanel" className="grid lg:grid-cols-[minmax(0,1fr)_330px]">
        {/* Choices and files */}
        <div className="min-w-0 p-5 md:p-6">
          {!service && !loadError && (
            <div className="flex h-[220px] items-center justify-center text-brand-hint">
              <Spinner className="h-6 w-6" />
            </div>
          )}
          {loadError && !service && (
            <p className="py-10 text-center font-inter text-[14px] text-brand-muted">
              The quote service is not reachable right now.{' '}
              <a className="font-semibold text-brand-red underline" href={`/quote/?service=${active}`}>
                Open the quote page
              </a>
            </p>
          )}

          {service && isPcb && board && pcbOpts && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="col-span-2 sm:col-span-4">
                <span className={labelCls}>Layers</span>
                <div className="flex flex-wrap gap-2">
                  {(pcbOpts.layers as number[]).map((l) => (
                    <button
                      key={l}
                      type="button"
                      onClick={() => {
                        const th = (pcbOpts.thicknesses as { mm: number; layers: number[] }[]).filter((t) => t.layers.includes(l));
                        setBoard({ ...board, layers: l, thicknessMm: th.some((t) => t.mm === board.thicknessMm) ? board.thicknessMm : (th[0]?.mm ?? board.thicknessMm) });
                      }}
                      aria-pressed={board.layers === l}
                      className={cx(
                        'min-w-[52px] rounded-md border px-3 py-2 font-inter text-[13px] font-semibold',
                        board.layers === l ? 'border-brand-red bg-brand-red-light text-brand-red' : 'border-brand-border text-brand-black hover:border-brand-black',
                      )}
                    >
                      {l}
                    </button>
                  ))}
                </div>
              </div>
              <label>
                <span className={labelCls}>Width (mm)</span>
                <input
                  type="number"
                  min={1}
                  className={fieldCls}
                  value={board.widthMm}
                  onChange={(e) => setBoard({ ...board, widthMm: Math.max(1, Number(e.target.value) || 1) })}
                />
              </label>
              <label>
                <span className={labelCls}>Height (mm)</span>
                <input
                  type="number"
                  min={1}
                  className={fieldCls}
                  value={board.heightMm}
                  onChange={(e) => setBoard({ ...board, heightMm: Math.max(1, Number(e.target.value) || 1) })}
                />
              </label>
              <label>
                <span className={labelCls}>Quantity</span>
                <input
                  type="number"
                  min={1}
                  className={fieldCls}
                  value={quantity}
                  onChange={(e) => setQuantity(Math.max(1, Math.min(1_000_000, Math.round(Number(e.target.value) || 1))))}
                />
              </label>
              <label>
                <span className={labelCls}>Thickness</span>
                <select
                  className={fieldCls}
                  value={board.thicknessMm}
                  onChange={(e) => setBoard({ ...board, thicknessMm: Number(e.target.value) })}
                >
                  {(pcbOpts.thicknesses as { mm: number; layers: number[] }[])
                    .filter((t) => t.layers.includes(board.layers))
                    .map((t) => (
                      <option key={t.mm} value={t.mm}>
                        {t.mm} mm
                      </option>
                    ))}
                </select>
              </label>
              <label className="col-span-2 sm:col-span-1">
                <span className={labelCls}>Surface finish</span>
                <select className={fieldCls} value={board.surfaceFinish} onChange={(e) => setBoard({ ...board, surfaceFinish: e.target.value })}>
                  {(pcbOpts.surfaceFinishes as { code: string; name: string }[]).map((f) => (
                    <option key={f.code} value={f.code}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className={labelCls}>Solder mask</span>
                <select className={fieldCls} value={board.solderMask} onChange={(e) => setBoard({ ...board, solderMask: e.target.value })}>
                  {(pcbOpts.solderMaskColors as { code: string; name: string }[]).map((f) => (
                    <option key={f.code} value={f.code}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className={labelCls}>Copper</span>
                <select className={fieldCls} value={board.copperOz} onChange={(e) => setBoard({ ...board, copperOz: Number(e.target.value) })}>
                  {(pcbOpts.copperWeights as number[]).map((w) => (
                    <option key={w} value={w}>
                      {w} oz
                    </option>
                  ))}
                </select>
              </label>
              <label className="col-span-2 flex items-center gap-2 self-end pb-2.5 sm:col-span-1">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[var(--red)]"
                  checked={board.electricalTest}
                  onChange={(e) => setBoard({ ...board, electricalTest: e.target.checked })}
                />
                <span className="font-inter text-[13px] text-brand-black">Electrical test</span>
              </label>
            </div>
          )}

          {service && isPcb && !pcbOpts && (
            <p className="mb-4 rounded-lg bg-brand-surface px-4 py-3 font-inter text-[13px] text-brand-muted">
              Upload your Gerber ZIP and an engineer prices your boards.
            </p>
          )}

          {service && (
            <div className={cx(isPcb && pcbOpts ? 'mt-4' : '')}>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDrag(true);
                }}
                onDragLeave={() => setDrag(false)}
                onDrop={onDrop}
                className={cx(
                  'relative flex flex-col items-center justify-center rounded-xl border-2 border-dashed text-center transition-colors',
                  isPcb && pcbOpts ? 'px-4 py-4' : 'px-4 py-8 md:py-10',
                  drag ? 'border-brand-red bg-brand-red-light/50' : 'border-brand-border bg-brand-surface/50 hover:border-brand-hint',
                )}
              >
                <input
                  ref={input}
                  type="file"
                  multiple
                  accept={accept}
                  className="sr-only"
                  id="quote-bar-files"
                  onChange={(e: ChangeEvent<HTMLInputElement>) => {
                    if (e.target.files) addFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                {!(isPcb && pcbOpts) && (
                  <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-white text-brand-red shadow-sm">
                    <SiteIcon name="upload" className="h-6 w-6" strokeWidth={1.8} />
                  </span>
                )}
                <p className="font-poppins text-[15px] font-bold text-brand-black">
                  {isPcb && pcbOpts ? (
                    <>
                      Add your Gerber ZIP for a firm price{' '}
                      <label htmlFor="quote-bar-files" className="cursor-pointer text-brand-red underline underline-offset-2">
                        browse
                      </label>
                    </>
                  ) : (
                    <>
                      Drop your {needsFile ? 'files' : 'artwork (optional)'} here or{' '}
                      <label htmlFor="quote-bar-files" className="cursor-pointer text-brand-red underline underline-offset-2">
                        browse
                      </label>
                    </>
                  )}
                </p>
                <p className="mt-1 max-w-[520px] font-inter text-[12px] leading-relaxed text-brand-hint">{tab.files}</p>
              </div>

              {files.length > 0 && (
                <ul className="mt-3 space-y-1.5">
                  {files.map((f, i) => (
                    <li
                      key={`${f.name}-${i}`}
                      className="flex items-center justify-between gap-3 rounded-lg border border-brand-border px-3 py-2 font-inter text-[13px]"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <SiteIcon name="doc" className="h-4 w-4 shrink-0 text-brand-hint" />
                        <span className="truncate text-brand-black">{f.name}</span>
                        <span className="shrink-0 text-brand-hint">{(f.size / 1024 / 1024).toFixed(f.size > 1024 * 1024 ? 1 : 2)} MB</span>
                      </span>
                      <button
                        type="button"
                        className="shrink-0 text-brand-hint hover:text-brand-red"
                        aria-label={`Remove ${f.name}`}
                        onClick={() => setFiles((cur) => cur.filter((_, j) => j !== i))}
                      >
                        <SiteIcon name="close" className="h-4 w-4" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {!isPcb && (
                <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {needsFile && (
                    <label>
                      <span className={labelCls}>{service.quantityLabel || 'Quantity'}</span>
                      <input
                        type="number"
                        min={1}
                        className={fieldCls}
                        value={quantity}
                        onChange={(e) => setQuantity(Math.max(1, Math.min(1_000_000, Math.round(Number(e.target.value) || 1))))}
                      />
                    </label>
                  )}
                  {fields.map((f) => (
                    <label key={f.key} className={f.type === 'select' ? 'sm:col-span-1' : ''}>
                      <span className={labelCls}>
                        {f.label}
                        {f.unit ? ` (${f.unit})` : ''}
                      </span>
                      {f.type === 'select' ? (
                        <select className={fieldCls} value={String(mine[f.key] ?? '')} onChange={(e) => setAnswer(f.key, e.target.value)}>
                          <option value="">Choose</option>
                          {f.options?.map((o) => (
                            <option key={o}>{o}</option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="number"
                          min={f.min ?? 0}
                          className={fieldCls}
                          placeholder={f.placeholder}
                          value={String(mine[f.key] ?? '')}
                          onChange={(e) => setAnswer(f.key, e.target.value === '' ? '' : Number(e.target.value))}
                        />
                      )}
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}
          {error && (
            <p role="alert" className="mt-3 rounded-lg border border-brand-error-border bg-brand-red-light px-3 py-2 font-inter text-[13px] text-brand-error-ink">
              {error}
            </p>
          )}
        </div>

        {/* What the price looks like */}
        <aside className="flex flex-col border-t border-brand-border bg-brand-black p-5 text-white md:p-6 lg:border-l lg:border-t-0">
          <div className="flex items-center justify-between gap-3">
            <p className="font-poppins text-[16px] font-bold">{tab.short}</p>
            <span
              className={cx(
                'rounded-full px-2.5 py-1 font-inter text-[10.5px] font-bold uppercase tracking-[0.08em]',
                tab.quoting === 'instant' ? 'bg-brand-red text-white' : 'bg-white/10 text-white/80',
              )}
            >
              {tab.quoting === 'instant' ? 'Instant price' : 'Engineer quote'}
            </span>
          </div>

          {isPcb && pcbOpts ? (
            <div className="mt-5" aria-live="polite">
              <p className="font-inter text-[11px] font-semibold uppercase tracking-[0.1em] text-white/50">
                Estimate for {quantity.toLocaleString('en-US')} {quantity === 1 ? 'board' : 'boards'}
              </p>
              {estimating && !outcome && <Spinner className="mt-3 h-5 w-5 text-white/70" />}
              {outcome?.estimateRange && (
                <div className={cx('transition-opacity', estimating && 'opacity-50')}>
                  <p className="mt-1 font-poppins text-[26px] font-extrabold leading-tight tracking-[-0.5px]">
                    {money(outcome.estimateRange.low, outcome.currency)}
                    <span className="text-white/50"> – </span>
                    {money(outcome.estimateRange.high, outcome.currency)}
                  </p>
                  {estItem?.unitPrice && (
                    <p className="mt-1 font-inter text-[13px] text-white/65">
                      About {money(estItem.unitPrice, outcome.currency)} per board
                      {outcome.leadTime ? ` · ${outcome.leadTime.days} working days` : ''}
                    </p>
                  )}
                  {estItem && estItem.quantityBreaks.length > 1 && (
                    <dl className="mt-4 grid grid-cols-3 gap-2">
                      {estItem.quantityBreaks.slice(0, 3).map((b) => (
                        <div key={b.quantity} className="rounded-lg bg-white/5 px-2.5 py-2">
                          <dt className="font-inter text-[11px] text-white/50">{b.quantity.toLocaleString('en-US')} pcs</dt>
                          <dd className="font-inter text-[13px] font-semibold">{money(b.unitPrice, outcome.currency)}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </div>
              )}
              {outcome && !outcome.estimateRange && (
                <p className="mt-2 font-inter text-[13px] leading-relaxed text-white/75">
                  {outcome.mode === 'INCOMPLETE'
                    ? 'Choose the board options to see an estimate.'
                    : 'This board needs an engineer to price it. Upload your Gerbers and we reply within 24 hours.'}
                </p>
              )}
              {estimate?.state === 'unavailable' && <p className="mt-2 font-inter text-[13px] text-white/75">{estimate.reason}</p>}
              {outcome?.isDemoPricing && (
                <p className="mt-3 inline-block rounded bg-white/10 px-2 py-1 font-inter text-[11px] text-white/70">Demonstration pricing</p>
              )}
              <p className="mt-3 font-inter text-[12px] leading-relaxed text-white/50">
                Estimated from the specifications you typed. Upload your Gerbers for a firm price. Shipping and taxes are confirmed on your
                quote.
              </p>
            </div>
          ) : (
            <div className="mt-5">
              <p className="font-inter text-[14px] leading-relaxed text-white/80">
                {tab.quoting === 'instant'
                  ? 'Your price appears as soon as your file is measured. Clean files get an instant quote you can approve straight away.'
                  : 'An engineer reviews your files and requirements and sends a quotation. We respond to every enquiry within 24 hours.'}
              </p>
              {tab.figures.length > 0 && (
                <dl className="mt-5 space-y-2.5 border-t border-white/10 pt-4">
                  {tab.figures.map((f) => (
                    <div key={f.label} className="flex justify-between gap-3 font-inter text-[12.5px]">
                      <dt className="shrink-0 text-white/50">{f.label}</dt>
                      <dd className="text-right text-white/85">{f.value}</dd>
                    </div>
                  ))}
                  <p className="pt-1 font-inter text-[11px] text-white/40">Typical; confirmed on your quote.</p>
                </dl>
              )}
            </div>
          )}

          <div className="mt-auto pt-6">
            <button
              type="button"
              onClick={go}
              disabled={!!busy || !service}
              className="flex w-full items-center justify-center gap-2 rounded-md bg-brand-red px-5 py-3.5 font-poppins text-[14px] font-bold text-white hover:bg-brand-red-hover disabled:opacity-60"
            >
              {busy ? <Spinner className="h-4 w-4" /> : <SiteIcon name={canGo ? 'arrow' : 'upload'} className="h-4 w-4" strokeWidth={2} />}
              {busy ??
                (canGo
                  ? tab.quoting === 'instant' && !isPcb
                    ? 'Get my instant price'
                    : isPcb
                      ? 'Get firm price'
                      : 'Continue to quote'
                  : isPcb
                    ? 'Upload Gerbers'
                    : 'Upload files')}
            </button>
            <p className="mt-3 flex items-center justify-center gap-1.5 font-inter text-[11.5px] text-white/50">
              <SiteIcon name="lock" className="h-3.5 w-3.5" />
              Files stay private. No account needed to see prices.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
