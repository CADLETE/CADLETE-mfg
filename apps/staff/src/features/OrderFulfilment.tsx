import { useEffect, useRef, useState } from 'react';
import type { OrderAddress, OrderBilling, OrderDocumentDto, OrderSampleDto, ShipmentDto, StaffToolDto } from '@cadlete/shared';
import { bytes, countryName, date, money } from '@cadlete/shared';
import { Button, Input, Label, Notice, Pill, Select, Textarea } from '@cadlete/ui';
import { api, downloadUrl, photoUrl, uploadFile } from '../lib/api';
import { Panel } from './frame';
import { AgreementFields, agreementBody, blankAgreement, type AgreementValues } from './RepeatParts';

/**
 * What staff do on an order besides moving its status: file its documents,
 * show the first sample for sign-off, record shipments and set payment terms.
 */

export type OrderExtras = {
  documents: OrderDocumentDto[];
  /** Photos and videos posted with stage updates, by update (order event) id. */
  stageMedia: Record<string, OrderDocumentDto[]>;
  samples: OrderSampleDto[];
  shipments: ShipmentDto[];
  company: { id: string; name: string; country: string | null } | null;
  placedBy: { name: string; email: string; phone: string | null } | null;
  request: { id: string; reference: string; items: { id: string; name: string }[] } | null;
};

const KINDS: [string, string][] = [
  ['INVOICE', 'Invoice'],
  ['PROFORMA_INVOICE', 'Proforma invoice'],
  ['PACKING_LIST', 'Packing list'],
  ['FIRST_ARTICLE_INSPECTION', 'First article inspection (FAI) report'],
  ['CMM_REPORT', 'CMM report'],
  ['DIMENSION_REPORT', 'Dimension report'],
  ['INSPECTION_REPORT', 'Inspection report'],
  ['MATERIAL_CERTIFICATE', 'Material certificate'],
  ['CONFORMANCE_CERTIFICATE', 'Certificate of conformance'],
  ['SHIPPING_DOCUMENT', 'Shipping document'],
  ['OTHER', 'Other'],
];

type Run = (key: string, fn: () => Promise<unknown>) => Promise<void>;

/** Uploads a file into the customer's company for this order and returns its id. */
async function uploadFor(orderId: string, file: File, onProgress: (n: number) => void): Promise<string> {
  const r = await uploadFile(file, onProgress, { orderId });
  return r.file.id as string;
}

export function CustomerPanel({
  extras,
  shipping,
  billing,
  deliveryNote,
  paymentRoute,
}: {
  extras: OrderExtras;
  shipping: OrderAddress | null;
  billing: OrderBilling | null;
  deliveryNote: string | null;
  paymentRoute: string | null;
}) {
  const route =
    paymentRoute === 'ONLINE'
      ? 'Online payment'
      : paymentRoute === 'BANK_TRANSFER'
        ? 'Bank transfer'
        : paymentRoute === 'PURCHASE_ORDER'
          ? 'Against purchase order'
          : 'Not stated';
  const cell = 'font-inter text-[13px] leading-relaxed text-brand-body';
  const head = 'mb-1 font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint';
  return (
    <Panel title="Customer, delivery and billing">
      <div className="grid gap-5 sm:grid-cols-3">
        <div>
          <p className={head}>Customer</p>
          <p className={cell}>
            <span className="font-semibold text-brand-black">{extras.company?.name ?? '-'}</span>
            <br />
            {extras.placedBy?.name}
            <br />
            {extras.placedBy?.email}
            {extras.placedBy?.phone ? ` · ${extras.placedBy.phone}` : ''}
          </p>
        </div>
        <div>
          <p className={head}>Deliver to</p>
          {shipping ? (
            <p className={cell}>
              {shipping.name}
              <br />
              {[shipping.line1, shipping.line2].filter(Boolean).join(', ')}
              <br />
              {[shipping.city, shipping.region, shipping.postalCode].filter(Boolean).join(', ')}
              <br />
              {countryName(shipping.country)}
              {shipping.phone ? ` · ${shipping.phone}` : ''}
            </p>
          ) : (
            <p className="font-inter text-[13px] font-semibold text-brand-red">No delivery address yet. Ask the customer before packing.</p>
          )}
          {deliveryNote && <p className="mt-1 font-inter text-xs text-brand-muted">Note: {deliveryNote}</p>}
        </div>
        <div>
          <p className={head}>Bill to</p>
          <p className={cell}>
            {billing?.companyName ?? extras.company?.name ?? '-'}
            {billing?.taxId && (
              <>
                <br />
                Tax number {billing.taxId}
              </>
            )}
            {billing?.address && (
              <>
                <br />
                <span className="whitespace-pre-wrap">{billing.address}</span>
              </>
            )}
            {billing?.email && (
              <>
                <br />
                Invoices to {billing.email}
              </>
            )}
            <br />
            <span className="text-brand-muted">Payment: {route}</span>
          </p>
        </div>
      </div>
    </Panel>
  );
}

export function DocumentsPanel({
  orderId,
  documents,
  canManage,
  run,
  busy,
}: {
  orderId: string;
  documents: OrderDocumentDto[];
  canManage: boolean;
  run: Run;
  busy: string | null;
}) {
  const [kind, setKind] = useState('INVOICE');
  const [title, setTitle] = useState('');
  const [visible, setVisible] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  return (
    <Panel title={`Documents (${documents.length})`}>
      {documents.length === 0 && <p className="font-inter text-[13px] text-brand-muted">No documents on this order yet.</p>}
      <ul className="divide-y divide-brand-border">
        {documents.map((d) => (
          <li key={d.id} className="flex items-center justify-between gap-3 py-2.5">
            <span className="min-w-0">
              <span className="block truncate font-inter text-[13px] font-semibold text-brand-black">{d.title}</span>
              <span className="font-inter text-xs text-brand-hint">
                {d.label} · {d.fileName} · {bytes(d.sizeBytes)} · {date(d.createdAt)}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-3">
              {d.fromCustomer && <Pill kind="dark">From customer</Pill>}
              {!d.visibleToCustomer && <Pill kind="warn">Internal</Pill>}
              <a href={downloadUrl(d.fileId)} className="font-inter text-xs font-semibold text-brand-red hover:underline">
                Download
              </a>
              {canManage && !d.fromCustomer && (
                <button
                  type="button"
                  disabled={busy === d.id}
                  onClick={() => run(d.id, () => api(`/documents/${d.id}`, { method: 'DELETE' }))}
                  className="font-inter text-xs font-semibold text-brand-muted hover:text-brand-black"
                >
                  Remove
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {canManage && (
        <div className="mt-4 space-y-3 rounded-lg bg-brand-surface p-4">
          <p className="font-inter text-xs font-semibold text-brand-black">Add a document</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="doc-kind">Kind</Label>
              <Select id="doc-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
                {KINDS.map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="doc-title">Title the customer sees</Label>
              <Input
                id="doc-title"
                value={title}
                maxLength={160}
                placeholder="For example Invoice INV-0042"
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" className="!px-3 !py-2 !text-xs" onClick={() => input.current?.click()}>
              {file ? file.name : 'Choose file'}
            </Button>
            <input
              ref={input}
              type="file"
              className="sr-only"
              aria-label="Document file"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            <label className="flex items-center gap-2 font-inter text-[13px] text-brand-body">
              <input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} /> Visible to the customer
            </label>
            <Button
              variant="dark"
              className="ml-auto !px-3 !py-2 !text-xs"
              busy={busy === 'doc'}
              disabled={!file || title.trim().length < 2}
              onClick={() =>
                run('doc', async () => {
                  const fileId = await uploadFor(orderId, file!, setProgress);
                  setProgress(null);
                  await api(`/orders/${orderId}/documents`, {
                    method: 'POST',
                    body: { fileId, kind, title: title.trim(), visibleToCustomer: visible },
                  });
                  setFile(null);
                  setTitle('');
                  if (input.current) input.current.value = '';
                })
              }
            >
              {progress !== null ? `Uploading ${progress}%` : 'Add to order'}
            </Button>
          </div>
        </div>
      )}
    </Panel>
  );
}

export function SamplePanel({
  orderId,
  samples,
  canManage,
  run,
  busy,
}: {
  orderId: string;
  samples: OrderSampleDto[];
  canManage: boolean;
  run: Run;
  busy: string | null;
}) {
  const [note, setNote] = useState('');
  const [video, setVideo] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const waiting = samples.at(-1)?.status === 'WAITING';
  return (
    <Panel
      title="First-sample sign-off"
      actions={
        canManage && !open && !waiting ? (
          <button type="button" onClick={() => setOpen(true)} className="font-inter text-xs font-semibold text-brand-red hover:underline">
            {samples.length ? 'Show a new sample' : 'Show the first sample'}
          </button>
        ) : undefined
      }
    >
      {samples.length === 0 && !open && (
        <p className="font-inter text-[13px] leading-relaxed text-brand-muted">
          Before the production run, show the customer the first sample (a video, photos). The order then waits for their approval.
        </p>
      )}
      <ul className="space-y-3">
        {[...samples].reverse().map((s) => (
          <li key={s.id} className="rounded-lg border border-brand-border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-poppins text-[13px] font-semibold text-brand-black">
                Sample {s.round} <span className="font-inter font-normal text-brand-hint">· {date(s.createdAt)}</span>
              </p>
              <Pill kind={s.status === 'WAITING' ? 'warn' : s.status === 'APPROVED' ? 'good' : 'bad'}>
                {s.status === 'WAITING' ? 'Waiting for customer' : s.status === 'APPROVED' ? 'Approved' : 'Changes requested'}
              </Pill>
            </div>
            <p className="mt-1 whitespace-pre-wrap font-inter text-[13px] text-brand-body">{s.note}</p>
            <p className="mt-1 font-inter text-xs text-brand-hint">
              {s.videoUrl ? 'Video link' : ''}
              {s.videoUrl && s.media.length ? ' · ' : ''}
              {s.media.length ? `${s.media.length} ${s.media.length === 1 ? 'file' : 'files'}` : ''}
            </p>
            {s.customerNote && (
              <p className="mt-2 rounded bg-brand-surface px-2.5 py-1.5 font-inter text-[13px] text-brand-body">
                <span className="font-semibold text-brand-black">Customer:</span> {s.customerNote}
              </p>
            )}
          </li>
        ))}
      </ul>
      {open && (
        <div className="mt-4 space-y-3 rounded-lg bg-brand-surface p-4">
          <div>
            <Label htmlFor="s-note" hint="What should the customer look at and confirm?">
              Note to the customer
            </Label>
            <Textarea id="s-note" className="min-h-[80px]" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="s-video" hint="An https link to the sample video, if it is hosted elsewhere.">
              Video link
            </Label>
            <Input id="s-video" value={video} placeholder="https://" onChange={(e) => setVideo(e.target.value)} />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" className="!px-3 !py-2 !text-xs" onClick={() => input.current?.click()}>
              {files.length ? `${files.length} ${files.length === 1 ? 'file' : 'files'} chosen` : 'Add photos or video'}
            </Button>
            <input
              ref={input}
              type="file"
              multiple
              accept=".png,.jpg,.jpeg,.webp,.mp4,.mov,.webm"
              className="sr-only"
              aria-label="Sample photos or video"
              onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, 12))}
            />
            <Button
              variant="dark"
              className="ml-auto !px-3 !py-2 !text-xs"
              busy={busy === 'sample'}
              disabled={note.trim().length < 3 || (!video.trim() && files.length === 0)}
              onClick={() =>
                run('sample', async () => {
                  const fileIds: string[] = [];
                  for (const f of files) fileIds.push(await uploadFor(orderId, f, () => {}));
                  await api(`/orders/${orderId}/samples`, {
                    method: 'POST',
                    body: { note: note.trim(), ...(video.trim() ? { videoUrl: video.trim() } : {}), fileIds },
                  });
                  setNote('');
                  setVideo('');
                  setFiles([]);
                  setOpen(false);
                })
              }
            >
              Send for approval
            </Button>
            <Button variant="ghost" className="!px-3 !py-2 !text-xs" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </Panel>
  );
}

export function ShipmentsPanel({
  orderId,
  shipments,
  canManage,
  run,
  busy,
}: {
  orderId: string;
  shipments: ShipmentDto[];
  canManage: boolean;
  run: Run;
  busy: string | null;
}) {
  const [f, setF] = useState({ carrier: '', trackingNumber: '', trackingUrl: '', note: '' });
  const [error, setError] = useState<string | null>(null);
  return (
    <Panel title={`Shipments (${shipments.length})`}>
      <ul className="space-y-2">
        {shipments.map((s) => (
          <li key={s.id} className="rounded-lg border border-brand-border p-3 font-inter text-[13px] text-brand-body">
            <p className="font-semibold text-brand-black">
              {s.carrier}
              {s.trackingNumber ? ` · ${s.trackingNumber}` : ''}
            </p>
            <p className="text-xs text-brand-hint">
              Dispatched {date(s.shippedAt)}
              {s.deliveredAt ? ` · delivered ${date(s.deliveredAt)}` : ''}
              {s.note ? ` · ${s.note}` : ''}
            </p>
            {canManage && !s.deliveredAt && (
              <button
                type="button"
                disabled={busy === s.id}
                onClick={() =>
                  run(s.id, () => api(`/shipments/${s.id}`, { method: 'PATCH', body: { deliveredAt: new Date().toISOString() } }))
                }
                className="mt-1.5 font-inter text-xs font-semibold text-brand-red hover:underline"
              >
                Mark this shipment delivered today
              </button>
            )}
          </li>
        ))}
      </ul>
      {canManage && (
        <div className="mt-4 space-y-3">
          {error && <Notice kind="error">{error}</Notice>}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label htmlFor="sh-carrier">Carrier</Label>
              <Input id="sh-carrier" value={f.carrier} maxLength={80} onChange={(e) => setF({ ...f, carrier: e.target.value })} />
            </div>
            <div>
              <Label htmlFor="sh-no">Tracking number</Label>
              <Input id="sh-no" value={f.trackingNumber} maxLength={80} onChange={(e) => setF({ ...f, trackingNumber: e.target.value })} />
            </div>
          </div>
          <Input
            aria-label="Tracking link"
            placeholder="Tracking link (https://)"
            value={f.trackingUrl}
            onChange={(e) => setF({ ...f, trackingUrl: e.target.value })}
          />
          <Input
            aria-label="Note"
            placeholder="Note, for example 2 cartons"
            value={f.note}
            maxLength={500}
            onChange={(e) => setF({ ...f, note: e.target.value })}
          />
          <Button
            variant="dark"
            className="w-full"
            busy={busy === 'ship'}
            disabled={f.carrier.trim().length < 2}
            onClick={() => {
              setError(null);
              if (f.trackingUrl.trim() && !f.trackingUrl.trim().startsWith('https://')) {
                setError('The tracking link must start with https://');
                return;
              }
              void run('ship', async () => {
                await api(`/orders/${orderId}/shipments`, {
                  method: 'POST',
                  body: {
                    carrier: f.carrier.trim(),
                    ...(f.trackingNumber.trim() ? { trackingNumber: f.trackingNumber.trim() } : {}),
                    ...(f.trackingUrl.trim() ? { trackingUrl: f.trackingUrl.trim() } : {}),
                    ...(f.note.trim() ? { note: f.note.trim() } : {}),
                  },
                });
                setF({ carrier: '', trackingNumber: '', trackingUrl: '', note: '' });
              });
            }}
          >
            Record shipment and mark shipped
          </Button>
        </div>
      )}
    </Panel>
  );
}

/** Finance only: what must be received before production starts on this order. */
export function TermsForm({
  orderId,
  currency,
  dueNow,
  run,
  busy,
}: {
  orderId: string;
  currency: string;
  dueNow: string;
  run: Run;
  busy: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(dueNow);
  const [note, setNote] = useState('');
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-3 font-inter text-xs font-semibold text-brand-red hover:underline">
        Change what is due before production
      </button>
    );
  }
  return (
    <div className="mt-4 space-y-3 border-t border-brand-border pt-4">
      <div>
        <Label htmlFor="t-amt" hint={`0 lets production start without an advance (credit terms). Now ${money(dueNow, currency)}.`}>
          Due before production ({currency})
        </Label>
        <Input id="t-amt" type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </div>
      <div>
        <Label htmlFor="t-note" hint="The customer sees this on the order.">
          Reason
        </Label>
        <Input
          id="t-note"
          value={note}
          maxLength={500}
          placeholder="For example Net 30 against PO, agreed by email"
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <div className="flex gap-3">
        <Button
          variant="dark"
          className="!px-3 !py-2 !text-xs"
          busy={busy === 'terms'}
          disabled={amount === '' || Number(amount) < 0 || note.trim().length < 3}
          onClick={() =>
            run('terms', async () => {
              await api(`/orders/${orderId}/terms`, { method: 'PATCH', body: { amountDueNow: Number(amount), note: note.trim() } });
              setOpen(false);
              setNote('');
            })
          }
        >
          Save terms
        </Button>
        <Button variant="ghost" className="!px-3 !py-2 !text-xs" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/** Agree a price for ordering a part of this order again. Needs the right to approve quotations. */
export function RepeatPricePanel({
  extras,
  currency,
  mayPrice,
  run,
  busy,
}: {
  extras: OrderExtras;
  currency: string;
  mayPrice: boolean;
  run: Run;
  busy: string | null;
}) {
  const items = extras.request?.items ?? [];
  const [open, setOpen] = useState(false);
  const [itemId, setItemId] = useState(items[0]?.id ?? '');
  const [form, setForm] = useState<AgreementValues>(blankAgreement());
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  if (items.length === 0) return null;
  return (
    <Panel
      title="Repeat price"
      actions={
        mayPrice && !open ? (
          <button type="button" onClick={() => setOpen(true)} className="font-inter text-xs font-semibold text-brand-red hover:underline">
            Agree a repeat price
          </button>
        ) : undefined
      }
    >
      {done && (
        <div className="mb-3">
          <Notice>
            Saved. The customer can now order this part again from their Parts page.{' '}
            <a href="/repeat-parts/" className="font-semibold underline underline-offset-2">
              See all repeat parts
            </a>
          </Notice>
        </div>
      )}
      {!open && (
        <p className="font-inter text-[13px] leading-relaxed text-brand-muted">
          When the customer will order this part again, agree a price list for it. They then reorder without waiting for a quotation.
          {mayPrice ? '' : ' Setting a repeat price needs the right to approve quotations (finance or an administrator).'}
        </p>
      )}
      {open && (
        <div className="space-y-4">
          {error && <Notice kind="error">{error}</Notice>}
          {items.length > 1 && (
            <div>
              <Label htmlFor="rp-item">Part</Label>
              <Select id="rp-item" value={itemId} onChange={(e) => setItemId(e.target.value)}>
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </Select>
            </div>
          )}
          <AgreementFields value={form} set={setForm} currency={currency} />
          <div className="flex gap-3">
            <Button
              variant="dark"
              busy={busy === 'repeat'}
              onClick={() => {
                const out = agreementBody(form);
                if ('error' in out) {
                  setError(out.error);
                  return;
                }
                setError(null);
                void run('repeat', async () => {
                  await api('/repeat-parts', { method: 'POST', body: { requestItemId: itemId, currency, ...out.body } });
                  setOpen(false);
                  setDone(true);
                  setForm(blankAgreement());
                });
              }}
            >
              Save repeat price
            </Button>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </Panel>
  );
}

const isPhoto = (name: string) => /\.(png|jpe?g|webp)$/i.test(name);

/** Photos and a video link posted with a stage update. */
export function StageMedia({ media, videoUrl }: { media: OrderDocumentDto[]; videoUrl?: string | null }) {
  if (!media.length && !videoUrl) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      {media.map((m) =>
        isPhoto(m.fileName) ? (
          <a
            key={m.id}
            href={photoUrl(m.fileId)}
            target="_blank"
            rel="noopener"
            className="block overflow-hidden rounded-md border border-brand-border"
          >
            <img src={photoUrl(m.fileId)} alt={m.title} className="h-16 w-16 object-cover" loading="lazy" />
          </a>
        ) : (
          <a
            key={m.id}
            href={downloadUrl(m.fileId)}
            className="rounded-md border border-brand-border px-2.5 py-1.5 font-inter text-xs font-semibold text-brand-red hover:underline"
          >
            {m.fileName}
          </a>
        ),
      )}
      {videoUrl && (
        <a
          href={videoUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="font-inter text-xs font-semibold text-brand-red hover:underline"
        >
          Watch the video
        </a>
      )}
    </div>
  );
}

/** Staff post what the customer should see from production: a title, a note, photos, a video link. */
export function StageUpdatePanel({ orderId, run, busy }: { orderId: string; run: Run; busy: string | null }) {
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [video, setVideo] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const input = useRef<HTMLInputElement>(null);
  return (
    <Panel title="Post a production update">
      <p className="mb-3 font-inter text-[13px] leading-relaxed text-brand-muted">
        The customer sees it on their order and gets an email. Post one at every stage: tooling, first parts, production, assembly, packing.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="u-title">What happened</Label>
          <Input
            id="u-title"
            value={title}
            maxLength={160}
            placeholder="For example Mold T1 shots"
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="u-video">Video link (optional)</Label>
          <Input id="u-video" value={video} placeholder="https://" onChange={(e) => setVideo(e.target.value)} />
        </div>
      </div>
      <div className="mt-3">
        <Label htmlFor="u-note">Note (optional)</Label>
        <Textarea id="u-note" className="min-h-[70px]" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button variant="secondary" className="!px-3 !py-2 !text-xs" onClick={() => input.current?.click()}>
          {files.length ? `${files.length} ${files.length === 1 ? 'file' : 'files'} chosen` : 'Add photos or video'}
        </Button>
        <input
          ref={input}
          type="file"
          multiple
          accept=".png,.jpg,.jpeg,.webp,.mp4,.mov,.webm"
          className="sr-only"
          aria-label="Update photos or video"
          onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, 12))}
        />
        <Button
          variant="dark"
          className="ml-auto !px-3 !py-2 !text-xs"
          busy={busy === 'update'}
          disabled={title.trim().length < 2 || (!note.trim() && !video.trim() && files.length === 0)}
          onClick={() =>
            run('update', async () => {
              const fileIds: string[] = [];
              for (const f of files) fileIds.push(await uploadFor(orderId, f, () => {}));
              await api(`/orders/${orderId}/updates`, {
                method: 'POST',
                body: {
                  title: title.trim(),
                  ...(note.trim() ? { note: note.trim() } : {}),
                  ...(video.trim() ? { videoUrl: video.trim() } : {}),
                  fileIds,
                },
              });
              setTitle('');
              setNote('');
              setVideo('');
              setFiles([]);
              if (input.current) input.current.value = '';
            })
          }
        >
          Post update
        </Button>
      </div>
    </Panel>
  );
}

const TOOL_KINDS: [string, string][] = [
  ['INJECTION_MOLD', 'Injection mold'],
  ['DIE_CASTING_DIE', 'Die casting die'],
  ['OTHER', 'Other tool'],
];

/** Molds and dies paid for by this order, and opening a new mold passport. */
export function ToolsPanel({ orderId, items, canManage }: { orderId: string; items: string[]; canManage: boolean }) {
  const [tools, setTools] = useState<StaffToolDto[] | null>(null);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({
    kind: 'INJECTION_MOLD',
    name: '',
    parts: items.join(', '),
    material: '',
    cavities: '',
    life: '',
    storage: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = () =>
    api<{ tools: StaffToolDto[] }>(`/tools?orderId=${orderId}`)
      .then((r) => setTools(r.tools))
      .catch(() => setTools([]));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);
  async function create() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ id: string }>('/tools', {
        method: 'POST',
        body: {
          orderId,
          kind: f.kind,
          name: f.name.trim(),
          partNames: f.parts
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean),
          material: f.material.trim() || null,
          cavities: f.cavities ? Number(f.cavities) : null,
          expectedLifeShots: f.life ? Number(f.life) : null,
          storageLocation: f.storage.trim() || null,
        },
      });
      window.location.href = `/tool/?id=${r.id}`;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open the passport.');
      setBusy(false);
    }
  }
  return (
    <Panel
      title="Molds and dies"
      actions={
        canManage && !open ? (
          <button type="button" onClick={() => setOpen(true)} className="font-inter text-xs font-semibold text-brand-red hover:underline">
            Open a mold passport
          </button>
        ) : undefined
      }
    >
      {tools?.length === 0 && !open && (
        <p className="font-inter text-[13px] leading-relaxed text-brand-muted">
          A mold or die made for this order belongs to the customer. Open its passport as soon as the toolroom starts, so the customer can
          follow it.
        </p>
      )}
      <ul className="space-y-2">
        {tools?.map((t) => (
          <li key={t.id} className="flex items-center justify-between gap-3 rounded-lg border border-brand-border px-3 py-2.5">
            <span>
              <a href={`/tool/?id=${t.id}`} className="font-poppins text-[14px] font-semibold text-brand-black hover:text-brand-red">
                {t.name}
              </a>
              <span className="block font-inter text-xs text-brand-hint">
                {t.reference} · {t.kindLabel} · {t.shotCount.toLocaleString('en-GB')} shots
              </span>
            </span>
            <Pill kind="dark">{t.statusLabel}</Pill>
          </li>
        ))}
      </ul>
      {open && (
        <div className="mt-3 space-y-3 rounded-lg bg-brand-surface p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="t-kind">Kind</Label>
              <Select id="t-kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
                {TOOL_KINDS.map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="t-name">Name</Label>
              <Input
                id="t-name"
                value={f.name}
                placeholder="For example Housing mold"
                onChange={(e) => setF({ ...f, name: e.target.value })}
              />
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="t-parts" hint="Separate parts with commas.">
                Parts it makes
              </Label>
              <Input id="t-parts" value={f.parts} onChange={(e) => setF({ ...f, parts: e.target.value })} />
            </div>
            <div>
              <Label htmlFor="t-mat">Steel or material</Label>
              <Input
                id="t-mat"
                value={f.material}
                placeholder="P20, H13, NAK80, aluminium 7075"
                onChange={(e) => setF({ ...f, material: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="t-cav">Cavities</Label>
                <Input id="t-cav" type="number" min={1} value={f.cavities} onChange={(e) => setF({ ...f, cavities: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="t-life">Life (shots)</Label>
                <Input id="t-life" type="number" min={1} value={f.life} onChange={(e) => setF({ ...f, life: e.target.value })} />
              </div>
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="t-store">Stored at</Label>
              <Input
                id="t-store"
                value={f.storage}
                placeholder="Rajkot, toolroom rack B2"
                onChange={(e) => setF({ ...f, storage: e.target.value })}
              />
            </div>
          </div>
          {error && <Notice kind="error">{error}</Notice>}
          <div className="flex gap-2">
            <Button variant="dark" className="!px-3 !py-2 !text-xs" busy={busy} disabled={f.name.trim().length < 2} onClick={create}>
              Open passport
            </Button>
            <Button variant="ghost" className="!px-3 !py-2 !text-xs" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </Panel>
  );
}
