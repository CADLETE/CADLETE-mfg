import { useRef, useState } from 'react';
import { WEBSITE_URL } from '../../lib/api';
import type { FileDto, PriceResult, PricedItem, RequestDto, ServiceDetail, ServiceSummary } from '@cadlete/shared';
import { Button, Input, Label, Notice, Pill, SectionLabel, Segmented, Select, Spinner, Textarea, cx } from '@cadlete/ui';
import { bytes, date, dims, money, weighJob, weighPart } from '@cadlete/shared';
import { JobWeightLine, PartWeightCard, weightLabel } from '@cadlete/ui/weight';
import { Icon } from '@cadlete/ui/shell';
import FileInspector, { readinessPill } from '@cadlete/ui/viewers';
import { PartOptions, RequirementsForm, visibleFields } from './ConfigForms';
import { accountLinks, useQuoteViewer } from './viewer';

export type LocalItem = {
  key: string;
  fileId: string | null;
  name: string;
  quantity: number;
  configuration: Record<string, any>;
  /** What is different about this part, in the customer's words. */
  note: string;
};
export type Upload = { key: string; name: string; size: number; progress: number; error?: string };
export type Attachment = { fileId: string; role: string };

const GROUPS: { category: ServiceSummary['category']; title: string; sub: string }[] = [
  { category: 'MANUFACTURING', title: 'Manufacturing', sub: 'Parts made from your design' },
  { category: 'ELECTRONICS', title: 'Electronics', sub: 'Boards, assembly and box builds' },
  { category: 'ENGINEERING', title: 'Design & engineering', sub: 'From idea to manufacture-ready files' },
];

export type Stage = 'prototype' | 'low' | 'production' | 'design';
/** Which group of services to show first: make parts, electronics or design. */
export type Family = 'make' | 'electronics' | 'design';
const FAMILY_CATEGORY: Record<Family, ServiceSummary['category']> = {
  make: 'MANUFACTURING',
  electronics: 'ELECTRONICS',
  design: 'ENGINEERING',
};
export const STAGES: { value: Stage; label: string; sub: string }[] = [
  { value: 'prototype', label: 'Prototype', sub: 'A few parts to test a design' },
  { value: 'low', label: 'Low volume', sub: 'A pilot run or first batch' },
  { value: 'production', label: 'Production', sub: 'Repeat supply at volume' },
  { value: 'design', label: 'Design help', sub: 'No production files yet' },
];
/** Which service lines usually suit each stage. Guidance only: every service stays selectable. */
const FITS: Record<Stage, string[]> = {
  prototype: ['3d-printing', 'cnc-machining', 'laser-cutting', 'vacuum-casting', 'pcb-fabrication', 'pcb-assembly'],
  low: [
    'cnc-machining',
    'sheet-metal-fabrication',
    'vacuum-casting',
    'injection-molding',
    'laser-cutting',
    'pcb-fabrication',
    'pcb-assembly',
  ],
  production: ['injection-molding', 'die-casting', 'sheet-metal-fabrication', 'cnc-machining', 'pcb-assembly', 'box-build', 'packaging'],
  design: ['product-development', 'mechanical-design', 'pcb-design', 'firmware-software', 'custom-project'],
};

export function ServiceStep({
  services,
  onSelect,
  busy,
  stage,
  setStage,
  family,
}: {
  services: ServiceSummary[];
  onSelect: (slug: string) => void;
  busy: string | null;
  stage: Stage | null;
  setStage: (s: Stage | null) => void;
  family?: Family | null;
}) {
  const fits = (s: ServiceSummary) => !!stage && FITS[stage].includes(s.slug);
  const row = (s: ServiceSummary) => (
    <li key={s.slug}>
      <button
        type="button"
        onClick={() => onSelect(s.slug)}
        disabled={!!busy}
        className={cx(
          'group flex w-full items-start justify-between gap-4 rounded-lg border bg-brand-white px-4 py-3.5 text-left transition-colors hover:border-brand-black focus-visible:outline-2 focus-visible:outline-brand-black disabled:opacity-60',
          fits(s) ? 'border-brand-black' : 'border-brand-border',
        )}
      >
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-2 font-poppins text-[15px] font-semibold text-brand-black">
            {s.name}
            {fits(s) && (
              <span className="rounded-full bg-brand-black px-2 py-0.5 font-inter text-[10px] font-semibold text-white">Good fit</span>
            )}
          </span>
          <span className="mt-0.5 block font-inter text-[13px] leading-relaxed text-brand-muted">{s.summary}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2 pt-0.5">
          {busy === s.slug ? (
            <Spinner className="h-4 w-4" />
          ) : s.instantAvailable ? (
            <span className="inline-flex items-center gap-1.5 font-inter text-xs font-semibold text-brand-red">
              <span className="h-1.5 w-1.5 rounded-full bg-brand-red" aria-hidden="true" />
              Instant price
            </span>
          ) : (
            <span className="font-inter text-xs font-semibold text-brand-hint">Engineer quote</span>
          )}
        </span>
      </button>
    </li>
  );
  const group = (g: (typeof GROUPS)[number]) => {
    // Services that suit the chosen stage come first within their group.
    const list = services.filter((s) => s.category === g.category).sort((a, b) => Number(fits(b)) - Number(fits(a)));
    if (!list.length) return null;
    return (
      <section key={g.category} aria-labelledby={`grp-${g.category}`}>
        <h3 id={`grp-${g.category}`} className="font-poppins text-base font-bold text-brand-black">
          {g.title}
        </h3>
        <p className="mb-3 font-inter text-[13px] text-brand-hint">{g.sub}</p>
        <ul className="space-y-2">{list.map(row)}</ul>
      </section>
    );
  };
  // The family the customer came for goes first; "design help" puts the engineering lines first.
  const lead = family ? FAMILY_CATEGORY[family] : stage === 'design' ? 'ENGINEERING' : 'MANUFACTURING';
  const order = [...GROUPS].sort((a, b) => Number(b.category === lead) - Number(a.category === lead));
  return (
    <div className="p-6 md:p-8">
      <SectionLabel>Step 1</SectionLabel>
      <h2 className="font-poppins text-[22px] font-extrabold tracking-[-0.5px] text-brand-black md:text-[26px]">What do you need?</h2>
      <p className="mt-2 max-w-2xl font-inter text-[15px] leading-relaxed text-brand-muted">
        Each service has its own short form. Services marked <span className="font-semibold text-brand-red">Instant price</span> are priced
        from your file; the rest are quoted by an engineer.
      </p>

      <div className="mt-6" role="radiogroup" aria-label="Where are you in your project?">
        <p className="mb-2 font-inter text-[13px] font-semibold text-brand-black">
          Where are you in your project?{' '}
          <span className="font-normal text-brand-hint">Optional: we point out the services that usually fit.</span>
        </p>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {STAGES.map((st) => {
            const on = stage === st.value;
            return (
              <button
                key={st.value}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setStage(on ? null : st.value)}
                className={cx(
                  'rounded-md border px-3 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-brand-black',
                  on
                    ? 'border-brand-black bg-brand-black text-white'
                    : 'border-brand-border bg-brand-white text-brand-black hover:border-brand-black',
                )}
              >
                <span className="block font-poppins text-[13px] font-semibold">{st.label}</span>
                <span className={cx('mt-0.5 block font-inter text-[11px] leading-snug', on ? 'text-white/70' : 'text-brand-hint')}>
                  {st.sub}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {services.length === 0 ? (
        <div className="mt-8 flex items-center gap-2 font-inter text-sm text-brand-muted">
          <Spinner className="h-4 w-4" /> Loading services
        </div>
      ) : (
        <div className="mt-7 grid gap-8 lg:grid-cols-2">
          {group(order[0]!)}
          <div className="space-y-8">
            {group(order[1]!)}
            {group(order[2]!)}
          </div>
        </div>
      )}
    </div>
  );
}

export function FilesStep({
  service,
  uploads,
  files,
  items,
  attachments,
  description,
  setDescription,
  onFiles,
  onRemove,
  rejectMessage,
}: {
  service: ServiceDetail;
  uploads: Upload[];
  files: Record<string, FileDto>;
  items: LocalItem[];
  attachments: Attachment[];
  description: string;
  setDescription: (v: string) => void;
  onFiles: (list: File[]) => void;
  onRemove: (fileId: string) => void;
  rejectMessage: string | null;
}) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const priced = service.acceptedFormats.filter((f) => f.priced);
  const others = service.acceptedFormats.filter((f) => !f.priced);
  const SHORT: Record<string, string> = {
    native_cad: 'native CAD',
    document: 'PDF and Word documents',
    image: 'photos and sketches',
    video: 'videos',
    electronics_data: 'BOM spreadsheets',
    archive: 'ZIP archives',
  };
  const pricedNames = priced.map((f) => f.label.replace(/ (mesh|drawing)$/i, ''));
  const otherNames = [...new Set(others.map((f) => SHORT[f.category] ?? f.label.replace(/ drawing$/i, '')))];
  const accept = [...new Set(service.acceptedFormats.flatMap((f) => f.extensions))].map((e) => `.${e}`).join(',');
  const maxMb = Math.max(...service.acceptedFormats.map((f) => f.maxMb));
  const allFileIds = [...items.map((i) => i.fileId).filter((x): x is string => !!x), ...attachments.map((a) => a.fileId)];

  return (
    <div className="space-y-6">
      <div>
        <SectionLabel>Step 2</SectionLabel>
        <h2 className="font-poppins text-[22px] font-extrabold tracking-[-0.5px] text-brand-black">Upload your files</h2>
        <p className="mt-2 font-inter text-[14px] leading-relaxed text-brand-muted">
          {priced.length > 0 && service.instantAvailable ? (
            <>
              Instant prices from <span className="font-semibold text-brand-black">{pricedNames.join(', ')}</span> files.{' '}
            </>
          ) : null}
          {otherNames.length > 0 && (
            <>
              {priced.length > 0 && service.instantAvailable ? 'Also accepted' : 'Accepted'}: {otherNames.join(', ')}.{' '}
            </>
          )}
          Up to {maxMb} MB per file.
        </p>
      </div>

      <label
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          onFiles(Array.from(e.dataTransfer.files));
        }}
        className={cx(
          'flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors focus-within:border-brand-black',
          over ? 'border-brand-red bg-brand-red-light' : 'border-brand-border bg-brand-surface hover:border-brand-black',
        )}
      >
        <svg
          width="34"
          height="34"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          className="text-brand-black"
          aria-hidden="true"
        >
          <path d="M12 16V4m0 0-4 4m4-4 4 4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" strokeLinecap="round" />
        </svg>
        <span className="mt-3 font-poppins text-[15px] font-semibold text-brand-black">Drag files here or browse</span>
        <span className="mt-1 font-inter text-[13px] text-brand-muted">
          Parts, drawings, BOMs and photos. Several files at once is fine.
        </span>
        <input
          ref={input}
          type="file"
          multiple
          accept={accept}
          className="sr-only"
          onChange={(e) => {
            onFiles(Array.from(e.target.files ?? []));
            if (input.current) input.current.value = '';
          }}
        />
      </label>
      {rejectMessage && <Notice kind="error">{rejectMessage}</Notice>}

      {(uploads.length > 0 || allFileIds.length > 0) && (
        <ul className="divide-y divide-brand-border rounded-lg border border-brand-border">
          {uploads.map((u) => (
            <li key={u.key} className="flex items-center gap-4 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate font-inter text-sm font-semibold text-brand-black">{u.name}</p>
                {u.error ? (
                  <p className="font-inter text-xs text-brand-red">{u.error}</p>
                ) : (
                  <div
                    className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-brand-surface-2"
                    role="progressbar"
                    aria-valuenow={u.progress}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={`Uploading ${u.name}`}
                  >
                    <div className="h-full bg-brand-black transition-[width]" style={{ width: `${u.progress}%` }} />
                  </div>
                )}
              </div>
              <span className="font-inter text-xs text-brand-hint">{u.error ? '' : `${u.progress}%`}</span>
            </li>
          ))}
          {allFileIds.map((id) => {
            const f = files[id];
            if (!f) return null;
            const isPart = items.some((i) => i.fileId === id);
            return (
              <li key={id} className="flex items-center gap-4 px-4 py-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-brand-surface font-inter text-[10px] font-bold uppercase text-brand-muted">
                  {f.extension}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-inter text-sm font-semibold text-brand-black">{f.name}</p>
                  <p className="font-inter text-xs text-brand-hint">
                    {bytes(f.sizeBytes)} · {isPart ? 'Part' : 'Supporting file'}
                    {f.format ? ` · ${f.format.label}` : ''}
                  </p>
                </div>
                {readinessPill(f)}
                <button
                  type="button"
                  onClick={() => onRemove(id)}
                  className="rounded p-1.5 text-brand-hint hover:bg-brand-surface hover:text-brand-black"
                  aria-label={`Remove ${f.name}`}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" />
                  </svg>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {!service.fileRequired && (
        <div>
          <Label htmlFor="desc" hint="No CAD yet? Describe what you want to make, the quantities and any deadlines.">
            Describe your project
          </Label>
          <Textarea id="desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={8000} />
        </div>
      )}
      <p className="font-inter text-xs leading-relaxed text-brand-hint">
        Files are stored privately. Only you and CADLETE engineers can open them, and we sign an NDA on request before any work starts.
      </p>
    </div>
  );
}

/** Answers that come from one file and must not be copied to another part. */
const FILE_SPECIFIC = ['units', 'unitsConfirmed', 'widthMm', 'heightMm', 'layers'];

/** Where a part stands before the brief is sent. */
export function partState(file: FileDto | null, priced?: PricedItem): { label: string; kind: 'good' | 'warn' | 'bad' | 'neutral' } {
  if (!file) return { label: 'No file', kind: 'neutral' };
  if (file.status === 'QUEUED' || file.status === 'PROCESSING') return { label: 'Measuring', kind: 'warn' };
  if (file.status === 'UNABLE_TO_PROCESS' || file.status === 'REJECTED') return { label: 'Could not read', kind: 'bad' };
  if (priced?.status === 'incomplete') return { label: 'Options needed', kind: 'warn' };
  if (file.status === 'READY_WITH_WARNINGS' || file.status === 'REVIEW_RECOMMENDED') return { label: 'Engineer will check', kind: 'warn' };
  return { label: 'Ready', kind: 'good' };
}

function sizeOf(file: FileDto | null): string {
  const m = file?.analysis?.metrics;
  if (!m) return '';
  if (Array.isArray(m.bboxMm?.size)) return dims(m.bboxMm.size, 0);
  if (m.boardWidthMm && m.boardHeightMm) return dims([m.boardWidthMm, m.boardHeightMm], 1);
  return '';
}

const clampQty = (v: string | number) => Math.max(1, Math.min(1_000_000, Math.round(Number(v) || 1)));

/** The weight of each part and of the whole job, from the measured files and the chosen material. */
export function weighItems(service: ServiceDetail, files: Record<string, FileDto>, items: LocalItem[], answers: Record<string, any>) {
  const parts = items.map((it) => {
    const f = it.fileId ? (files[it.fileId] ?? null) : null;
    return weighPart({
      service: service.slug,
      metrics: f?.analysis?.metrics ?? null,
      measuring: !f || f.status === 'QUEUED' || f.status === 'PROCESSING',
      config: it.configuration,
      answers,
      quantity: it.quantity,
      requirements: service.requirements,
      options: service.options,
    });
  });
  return { parts, job: weighJob(parts) };
}

/**
 * Step 3: the parts sheet. Every part of the job in one table, with the
 * details of the part that is open underneath. Several parts can be changed
 * at once, and a part can be listed twice (same file, another quantity or note).
 */
export function ConfigureStep({
  service,
  files,
  items,
  setItem,
  patchItems,
  removeItem,
  duplicateItem,
  onFiles,
  uploads,
  selected,
  setSelected,
  options,
  setOptions,
  attachments,
  setAttachmentRole,
  description,
  setDescription,
  price,
  errors,
}: {
  service: ServiceDetail;
  files: Record<string, FileDto>;
  items: LocalItem[];
  setItem: (key: string, patch: Partial<LocalItem>) => void;
  /** Applies one change to several parts. */
  patchItems: (keys: string[], patch: (item: LocalItem) => Partial<LocalItem>) => void;
  removeItem: (key: string) => void;
  duplicateItem: (key: string) => void;
  onFiles: (list: File[]) => void;
  uploads: Upload[];
  selected: string | null;
  setSelected: (key: string) => void;
  options: Record<string, any>;
  setOptions: (patch: Record<string, any>) => void;
  attachments: Attachment[];
  setAttachmentRole: (fileId: string, role: string) => void;
  description: string;
  setDescription: (v: string) => void;
  price: PriceResult | null;
  errors: Record<string, string>;
}) {
  const [checked, setChecked] = useState<string[]>([]);
  const [bulkQty, setBulkQty] = useState('');
  const [copyFrom, setCopyFrom] = useState('');
  const addInput = useRef<HTMLInputElement>(null);

  const idx = Math.max(
    0,
    items.findIndex((i) => i.key === selected),
  );
  const item = items[idx];
  const file = item?.fileId ? (files[item.fileId] ?? null) : null;
  const outcome = price?.state === 'priced' ? price.outcome : null;
  const priced = outcome?.items[idx];
  const itemErrors: Record<string, string> = {};
  for (const e of priced?.fieldErrors ?? []) itemErrors[e.path] = e.message;
  const cur = outcome?.currency ?? service.currency ?? 'INR';
  const accept = [...new Set(service.acceptedFormats.flatMap((f) => f.extensions))].map((e) => `.${e}`).join(',');

  // Parts that were removed stay out of the selection.
  const live = checked.filter((k) => items.some((i) => i.key === k));
  const allChecked = items.length > 0 && live.length === items.length;
  const toggle = (key: string) => setChecked(live.includes(key) ? live.filter((k) => k !== key) : [...live, key]);
  const source = items.find((i) => i.key === copyFrom);
  const weights = weighItems(service, files, items, options);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <SectionLabel>Step 3</SectionLabel>
          <h2 className="font-poppins text-[22px] font-extrabold tracking-[-0.5px] text-brand-black">
            {items.length ? `Your parts (${items.length})` : 'Tell us about the job'}
          </h2>
          {items.length > 1 && (
            <p className="mt-1 font-inter text-[13px] text-brand-muted">
              Tick several parts to change them together. Open a part to see it.
            </p>
          )}
        </div>
        {items.length > 0 && (
          <>
            <Button variant="secondary" onClick={() => addInput.current?.click()}>
              <Icon name="plus" className="h-4 w-4" />
              Add parts
            </Button>
            <input
              ref={addInput}
              type="file"
              multiple
              accept={accept}
              className="sr-only"
              aria-label="Add part files"
              onChange={(e) => {
                onFiles(Array.from(e.target.files ?? []));
                if (addInput.current) addInput.current.value = '';
              }}
            />
          </>
        )}
      </div>

      {items.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-brand-border">
          {live.length > 0 && (
            <div className="flex flex-wrap items-end gap-x-5 gap-y-3 border-b border-brand-border bg-brand-black px-4 py-3 text-white">
              <p className="self-center font-poppins text-[13px] font-bold">
                {live.length} {live.length === 1 ? 'part' : 'parts'} selected
              </p>
              <div className="flex items-end gap-2">
                <label className="font-inter text-[11px] font-semibold text-white/70">
                  {service.quantityLabel}
                  <Input
                    type="number"
                    min={1}
                    value={bulkQty}
                    onChange={(e) => setBulkQty(e.target.value)}
                    className="mt-1 block !w-[110px] !py-1.5"
                    aria-label={`${service.quantityLabel} for the selected parts`}
                  />
                </label>
                <button
                  type="button"
                  disabled={!bulkQty}
                  onClick={() => {
                    patchItems(live, () => ({ quantity: clampQty(bulkQty) }));
                    setBulkQty('');
                  }}
                  className="rounded-md bg-white px-3 py-2 font-poppins text-[12px] font-bold text-brand-black disabled:opacity-40"
                >
                  Set
                </button>
              </div>
              {items.length > 1 && (
                <div className="flex items-end gap-2">
                  <label className="font-inter text-[11px] font-semibold text-white/70">
                    Same {service.options ? 'options' : 'note'} as
                    <Select
                      value={copyFrom}
                      onChange={(e) => setCopyFrom(e.target.value)}
                      className="mt-1 block !w-[170px] !py-1.5"
                      aria-label="Part to copy from"
                    >
                      <option value="">Choose a part</option>
                      {items.map((i) => (
                        <option key={i.key} value={i.key}>
                          {i.name}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <button
                    type="button"
                    disabled={!source}
                    onClick={() => {
                      if (!source) return;
                      const shared = Object.fromEntries(Object.entries(source.configuration).filter(([k]) => !FILE_SPECIFIC.includes(k)));
                      patchItems(
                        live.filter((k) => k !== source.key),
                        (it) => ({ configuration: { ...it.configuration, ...shared }, note: source.note }),
                      );
                      setCopyFrom('');
                    }}
                    className="rounded-md bg-white px-3 py-2 font-poppins text-[12px] font-bold text-brand-black disabled:opacity-40"
                  >
                    Copy
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  live.forEach(removeItem);
                  setChecked([]);
                }}
                className="ml-auto self-center font-inter text-[13px] font-semibold text-white/80 underline-offset-2 hover:text-white hover:underline"
              >
                Remove selected
              </button>
            </div>
          )}

          <div className="hidden grid-cols-[28px_minmax(0,1fr)_120px_110px_110px_64px] items-center gap-3 bg-brand-surface px-4 py-2.5 font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint md:grid">
            <input
              type="checkbox"
              className="h-4 w-4 accent-[var(--black)]"
              checked={allChecked}
              onChange={() => setChecked(allChecked ? [] : items.map((i) => i.key))}
              aria-label="Select all parts"
            />
            <span>Part</span>
            <span>Status</span>
            <span>{service.quantityLabel}</span>
            <span className="text-right">{outcome ? 'Price each' : ''}</span>
            <span />
          </div>

          <ul className="divide-y divide-brand-border bg-brand-white">
            {items.map((it, i) => {
              const f = it.fileId ? (files[it.fileId] ?? null) : null;
              const p = outcome?.items[i];
              const st = partState(f, p);
              const open = it.key === item?.key;
              return (
                <li
                  key={it.key}
                  className={cx(
                    'grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 py-3 md:grid-cols-[28px_minmax(0,1fr)_120px_110px_110px_64px]',
                    open && 'bg-brand-red-light/50',
                  )}
                >
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-[var(--black)]"
                    checked={live.includes(it.key)}
                    onChange={() => toggle(it.key)}
                    aria-label={`Select ${it.name}`}
                  />
                  <button type="button" onClick={() => setSelected(it.key)} aria-pressed={open} className="min-w-0 text-left">
                    <span className="block truncate font-poppins text-[14px] font-semibold text-brand-black">{it.name || 'Part'}</span>
                    <span className="block truncate font-inter text-[12px] text-brand-hint">
                      {[f?.name, weightLabel(weights.parts[i]), sizeOf(f), it.note].filter(Boolean).join(' · ') || 'No file'}
                    </span>
                  </button>
                  <span className="justify-self-end md:justify-self-start">
                    <Pill kind={st.kind}>{st.label}</Pill>
                  </span>
                  <span className="col-start-2 flex items-center gap-2 md:col-start-auto">
                    <span className="font-inter text-[12px] text-brand-hint md:hidden">{service.quantityLabel}</span>
                    <Input
                      type="number"
                      min={1}
                      max={1000000}
                      value={it.quantity}
                      onChange={(e) => setItem(it.key, { quantity: clampQty(e.target.value) })}
                      className="!w-[100px] !py-1.5"
                      aria-label={`${service.quantityLabel} of ${it.name}`}
                    />
                  </span>
                  <span className="hidden text-right font-inter text-[13px] font-semibold text-brand-black md:block">
                    {p?.unitPrice ? money(p.unitPrice, cur) : ''}
                  </span>
                  <span className="flex items-center justify-end gap-1">
                    <button
                      type="button"
                      onClick={() => duplicateItem(it.key)}
                      className="rounded p-1.5 text-brand-hint hover:bg-brand-surface hover:text-brand-black"
                      aria-label={`List ${it.name} again`}
                      title="List this part again with another quantity or note"
                    >
                      <Icon name="copy" className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeItem(it.key)}
                      className="rounded p-1.5 text-brand-hint hover:bg-brand-surface hover:text-brand-black"
                      aria-label={`Remove ${it.name}`}
                    >
                      <Icon name="trash" className="h-4 w-4" />
                    </button>
                  </span>
                </li>
              );
            })}
            {uploads.map((u) => (
              <li key={u.key} className="flex items-center gap-3 px-4 py-3 font-inter text-[13px] text-brand-muted">
                <Spinner className="h-4 w-4" />
                <span className="min-w-0 flex-1 truncate">
                  {u.error ? `${u.name}: ${u.error}` : `Uploading ${u.name} (${u.progress}%)`}
                </span>
              </li>
            ))}
          </ul>
          {weights.job && (
            <div className="border-t border-brand-border bg-brand-surface px-4 py-2.5">
              <JobWeightLine weight={weights.job} />
            </div>
          )}
        </div>
      )}

      {item && (
        <section aria-label={`Details of ${item.name}`} className="rounded-xl border border-brand-border p-4 md:p-6">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-8 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
            <div>{file ? <FileInspector f={file} weight={weights.parts[idx]} /> : <Notice>No file attached to this part.</Notice>}</div>
            <div className="space-y-5">
              <div>
                <Label htmlFor="pname">Part name</Label>
                <Input id="pname" value={item.name} maxLength={200} onChange={(e) => setItem(item.key, { name: e.target.value })} />
              </div>
              {service.options && (
                <PartOptions
                  service={service}
                  cfg={item.configuration}
                  set={(patch) => setItem(item.key, { configuration: { ...item.configuration, ...patch } })}
                  file={file}
                  errors={itemErrors}
                />
              )}
              <div>
                <Label htmlFor="pnote" hint="Material, finish, colour or tolerance, if this part differs from the rest of the job.">
                  Anything different for this part? <span className="font-normal text-brand-hint">(optional)</span>
                </Label>
                <Textarea
                  id="pnote"
                  className="min-h-[72px]"
                  value={item.note}
                  maxLength={1000}
                  onChange={(e) => setItem(item.key, { note: e.target.value })}
                />
              </div>
              {priced && (priced.unitPrice || priced.reasons.length > 0) && (
                <div className="rounded-lg bg-brand-surface p-4">
                  {priced.unitPrice && (
                    <p className="font-inter text-[13px] text-brand-body">
                      <span className="font-poppins text-base font-bold text-brand-black">{money(priced.unitPrice, cur)}</span> per part ·{' '}
                      {money(priced.total, cur)} for {priced.quantity}
                    </p>
                  )}
                  {priced.quantityBreaks.length > 1 && (
                    <div className="mt-3">
                      <p className="mb-1.5 font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">
                        Price per part by quantity
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {priced.quantityBreaks.map((b) => (
                          <button
                            type="button"
                            key={b.quantity}
                            onClick={() => setItem(item.key, { quantity: b.quantity })}
                            className={cx(
                              'rounded-md border px-2.5 py-1.5 text-left font-inter text-xs',
                              b.quantity === item.quantity
                                ? 'border-brand-black bg-brand-white'
                                : 'border-transparent bg-brand-white hover:border-brand-border',
                            )}
                          >
                            <span className="block font-semibold text-brand-black">{b.quantity}+</span>
                            <span className="text-brand-muted">{money(b.unitPrice, cur)}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {priced.reasons.map((r) => (
                    <p key={r} className="mt-2 font-inter text-[13px] leading-relaxed text-brand-muted">
                      {r}
                    </p>
                  ))}
                </div>
              )}
              <PartWeightCard
                weight={weights.parts[idx]}
                action={
                  weights.parts[idx]?.ok === false && weights.parts[idx]?.reason === 'no-material' && !service.options ? (
                    <a href="#job-answers" className="font-semibold text-brand-red hover:underline">
                      Choose it below
                    </a>
                  ) : null
                }
              />
            </div>
          </div>
        </section>
      )}

      {service.requirements.length > 0 && (
        <section id="job-answers" className={items.length ? 'scroll-mt-28 border-t border-brand-border pt-7' : 'scroll-mt-28'}>
          {items.length > 1 && (
            <p className="mb-4 font-inter text-[13px] text-brand-muted">These answers apply to every part of the job.</p>
          )}
          <RequirementsForm fields={service.requirements} values={options} set={setOptions} errors={errors} />
        </section>
      )}

      {service.instantAvailable && service.leadTimes.length > 1 && (
        <section className="border-t border-brand-border pt-7">
          <Label hint="Production time, counted in working days after the order is confirmed. Shipping is separate.">Lead time</Label>
          <div className="max-w-md">
            <Segmented
              name="Lead time"
              value={options.leadTime ?? service.leadTimes[0]!.code}
              onChange={(v) => setOptions({ leadTime: v })}
              options={service.leadTimes.map((l) => ({ value: l.code, label: l.name, sub: `${l.days} working days` }))}
            />
          </div>
        </section>
      )}

      {attachments.length > 0 && (
        <section className="border-t border-brand-border pt-7">
          <h3 className="mb-3 font-poppins text-base font-bold text-brand-black">Supporting files</h3>
          <ul className="space-y-2">
            {attachments.map((a) => (
              <li key={a.fileId} className="flex items-center justify-between gap-4">
                <span className="truncate font-inter text-sm text-brand-black">{files[a.fileId]?.name}</span>
                <Select
                  aria-label={`Type of ${files[a.fileId]?.name}`}
                  className="max-w-[200px]"
                  value={a.role}
                  onChange={(e) => setAttachmentRole(a.fileId, e.target.value)}
                >
                  {['drawing', 'bom', 'pick-and-place', 'artwork', 'photo', 'specification', 'other'].map((r) => (
                    <option key={r} value={r}>
                      {r === 'bom' ? 'BOM' : r.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase())}
                    </option>
                  ))}
                </Select>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="border-t border-brand-border pt-7">
        <Label htmlFor="notes" hint="Tolerances, threads, finishes, deadlines or anything an engineer should know.">
          Notes for our engineers <span className="font-normal text-brand-hint">(optional)</span>
        </Label>
        <Textarea id="notes" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={8000} />
      </section>
    </div>
  );
}

const NEXT: Record<string, string[]> = {
  instant: [
    'Your instant quote is saved to your account.',
    'When you approve it, an engineer confirms the part can be made as drawn before production starts.',
    'You pay and follow production and delivery from your account.',
  ],
  review: [
    'An engineer reviews your files and answers.',
    'We send a confirmed quotation, or ask a question if anything is unclear.',
    'You approve, pay and follow production and delivery from your account.',
  ],
};

function show(v: unknown): string {
  if (Array.isArray(v)) return v.join(', ');
  if (v === true) return 'Yes';
  if (typeof v === 'number') return v.toLocaleString('en-GB');
  return String(v);
}

/** Last step: everything the customer told us, on one screen, before it is sent. */
export function ReviewStep({
  service,
  project,
  items,
  files,
  attachments,
  options,
  description,
  instant,
  onEdit,
  requestId = null,
}: {
  requestId?: string | null;
  service: ServiceDetail;
  project: string | null;
  items: LocalItem[];
  files: Record<string, FileDto>;
  attachments: Attachment[];
  options: Record<string, any>;
  description: string;
  instant: boolean;
  onEdit: (step: number) => void;
}) {
  const me = useQuoteViewer();
  const company = me?.companies.find((c) => !c.isPersonal);
  const weights = weighItems(service, files, items, options);
  const answers = visibleFields(service.requirements, options).filter((f) => {
    const v = options[f.key];
    return v !== undefined && v !== '' && v !== false && !(Array.isArray(v) && v.length === 0);
  });
  const edit = (step: number) => (
    <button type="button" onClick={() => onEdit(step)} className="font-inter text-xs font-semibold text-brand-red hover:underline">
      Change
    </button>
  );
  const block = (title: string, step: number | null, body: React.ReactNode) => (
    <section className="rounded-xl border border-brand-border p-5">
      <div className="mb-2 flex items-center justify-between gap-4">
        <h3 className="font-poppins text-[14px] font-bold text-brand-black">{title}</h3>
        {step !== null && edit(step)}
      </div>
      {body}
    </section>
  );
  return (
    <div className="space-y-5">
      <div>
        <SectionLabel>Step 4</SectionLabel>
        <h2 className="font-poppins text-[22px] font-extrabold tracking-[-0.5px] text-brand-black">Check and send</h2>
        <p className="mt-2 font-inter text-[14px] leading-relaxed text-brand-muted">
          Nothing is ordered at this point. You approve the quotation before any work starts.
        </p>
      </div>

      {block(
        'Service',
        0,
        <p className="font-inter text-[14px] text-brand-body">
          {service.name}
          <span className="text-brand-hint"> · {project ?? 'No project'}</span>
        </p>,
      )}

      {block(
        items.length ? `Parts (${items.length})` : 'Files',
        1,
        items.length ? (
          <ul className="space-y-1.5">
            {items.map((i, n) => (
              <li key={i.key} className="flex justify-between gap-4 font-inter text-[14px] text-brand-body">
                <span className="min-w-0">
                  <span className="block truncate">{i.name}</span>
                  {i.note.trim() && <span className="block truncate text-[12px] text-brand-hint">{i.note.trim()}</span>}
                </span>
                <span className="shrink-0 text-right text-brand-muted">
                  × {i.quantity.toLocaleString('en-GB')}
                  {weightLabel(weights.parts[n]) && (
                    <span className="block text-[12px] text-brand-hint">{weightLabel(weights.parts[n])}</span>
                  )}
                </span>
              </li>
            ))}
            {weights.job && (
              <li className="border-t border-brand-border pt-2">
                <JobWeightLine weight={weights.job} />
              </li>
            )}
            {attachments.length > 0 && (
              <li className="font-inter text-[13px] text-brand-hint">
                Plus {attachments.length} supporting {attachments.length === 1 ? 'file' : 'files'}
              </li>
            )}
          </ul>
        ) : (
          <p className="font-inter text-[14px] text-brand-body">
            {attachments.length
              ? `${attachments.length} supporting ${attachments.length === 1 ? 'file' : 'files'}`
              : 'No files attached. Your description is enough to start.'}
          </p>
        ),
      )}

      {(answers.length > 0 || description.trim()) &&
        block(
          'Your answers',
          2,
          <dl className="grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
            {answers.map((f) => (
              <div key={f.key} className="min-w-0">
                <dt className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">{f.label}</dt>
                <dd className="break-words font-inter text-[14px] text-brand-body">
                  {show(options[f.key])}
                  {f.unit && f.type === 'number' ? ` ${f.unit}` : ''}
                </dd>
              </div>
            ))}
            {description.trim() && (
              <div className="sm:col-span-2">
                <dt className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">Notes</dt>
                <dd className="whitespace-pre-wrap font-inter text-[14px] text-brand-body">{description.trim()}</dd>
              </div>
            )}
          </dl>,
        )}

      {!me ? (
        <section className="rounded-xl border-2 border-brand-red/70 bg-brand-red-light/40 p-5">
          <h3 className="font-poppins text-[15px] font-bold text-brand-black">Create a free account to send</h3>
          <p className="mt-1.5 font-inter text-[14px] leading-relaxed text-brand-body">
            Your files, parts and answers are saved. Create an account (or sign in) and you come straight back here to send them. Your
            account is where you approve the quotation, pay and follow the order.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <a
              href={accountLinks(requestId).register}
              className="inline-flex items-center rounded-md bg-brand-red px-5 py-2.5 font-poppins text-sm font-bold text-white hover:bg-brand-red-hover"
            >
              Create account
            </a>
            <a
              href={accountLinks(requestId).login}
              className="inline-flex items-center rounded-md border border-brand-border bg-white px-5 py-2.5 font-poppins text-sm font-bold text-brand-black hover:border-brand-black"
            >
              Sign in
            </a>
          </div>
        </section>
      ) : (
        block(
          'We will reply to',
          null,
          <p className="font-inter text-[14px] leading-relaxed text-brand-body">
            {me.user.name}
            {company ? `, ${company.name}` : ''}
            <br />
            <span className="text-brand-muted">{me.user.email}</span>
            <br />
            <a href="/settings/" className="font-inter text-xs font-semibold text-brand-red hover:underline">
              Change contact details
            </a>
          </p>,
        )
      )}

      <div className="rounded-xl bg-brand-surface p-5">
        <h3 className="mb-3 font-poppins text-[14px] font-bold text-brand-black">What happens next</h3>
        <ol className="space-y-2.5">
          {(instant ? NEXT.instant! : NEXT.review!).map((s, i) => (
            <li key={s} className="flex gap-3 font-inter text-[13px] leading-relaxed text-brand-body">
              <span className="w-5 shrink-0 font-poppins text-[12px] font-extrabold text-brand-red">{String(i + 1).padStart(2, '0')}</span>
              {s}
            </li>
          ))}
        </ol>
      </div>

      <p className="font-inter text-xs leading-relaxed text-brand-hint">
        Your files are stored privately and are opened only by you and the CADLETE engineers working on your request, as set out in our{' '}
        <a href={`${WEBSITE_URL}/privacy-policy/`} className="underline underline-offset-2" target="_blank" rel="noopener noreferrer">
          privacy policy
        </a>
        .
      </p>
    </div>
  );
}

export function DoneView({ request, onNew }: { request: RequestDto; onNew: () => void }) {
  const q = request.quotes[0];
  const v = q?.version;
  const instant = v?.kind === 'INSTANT';
  const steps = instant
    ? [
        'Your instant quote is saved. Review it any time from your request page.',
        'When you are ready, an engineer confirms manufacturability before production starts.',
        'You approve, pay and track production and delivery online.',
      ]
    : [
        'An engineer reviews your files and requirements.',
        'We send a confirmed quotation, or ask questions if anything is unclear.',
        'You approve, pay and track production and delivery online.',
      ];
  return (
    <div className="mx-auto max-w-3xl p-6 py-10 md:p-10">
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-brand-black text-white" aria-hidden="true">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
          <path d="m5 12 5 5L20 7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
      <h2 className="mt-5 font-poppins text-[26px] font-extrabold tracking-[-0.8px] text-brand-black">
        Request {request.reference} received
      </h2>
      <p className="mt-2 font-inter text-[15px] leading-relaxed text-brand-muted">
        We sent a confirmation to {request.contact?.email}. We respond to every enquiry within 24 hours. A real engineer reads your brief.
      </p>

      {q && v && (
        <div className="mt-7 rounded-xl border border-brand-border p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-inter text-xs font-semibold uppercase tracking-[0.08em] text-brand-hint">{q.reference}</p>
              <p className="mt-1 font-poppins text-2xl font-extrabold tracking-[-0.5px] text-brand-black">
                {instant
                  ? money(v.grandTotal, v.currency)
                  : v.estimateRange
                    ? `${money(v.estimateRange.low, v.currency)} to ${money(v.estimateRange.high, v.currency)}`
                    : money(v.grandTotal, v.currency)}
              </p>
            </div>
            <Pill kind={instant ? 'good' : 'warn'}>{instant ? 'Instant quote' : 'Preliminary estimate'}</Pill>
          </div>
          <p className="mt-2 font-inter text-[13px] text-brand-muted">
            {instant ? `Valid until ${date(v.validUntil)}` : 'Not a binding price. An engineer will confirm it.'}
            {v.leadTimeDays ? ` · ${v.leadTimeDays} working days production` : ''}
          </p>
          {v.isDemoPricing && (
            <p className="mt-3 font-inter text-xs text-brand-warn-ink">
              Demonstration pricing for testing. These are not CADLETE's real prices.
            </p>
          )}
        </div>
      )}

      <ol className="mt-8 space-y-4">
        {steps.map((s, i) => (
          <li key={s} className="flex gap-4">
            <span className="w-6 shrink-0 pt-px font-poppins text-[13px] font-extrabold text-brand-red">
              {String(i + 1).padStart(2, '0')}
            </span>
            <span className="font-inter text-[14px] leading-relaxed text-brand-body">{s}</span>
          </li>
        ))}
      </ol>

      <div className="mt-8 flex flex-wrap gap-3">
        <a
          href={`/request/?id=${request.id}`}
          className="inline-flex items-center rounded-md bg-brand-black px-5 py-3 font-poppins text-sm font-bold text-white hover:bg-brand-dark-hover"
        >
          View your request
        </a>
        <Button variant="ghost" onClick={onNew}>
          Start another quote
        </Button>
      </div>
    </div>
  );
}
