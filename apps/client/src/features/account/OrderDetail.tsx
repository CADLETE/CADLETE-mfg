import { useCallback, useEffect, useRef, useState } from 'react';
import type { AddressDto, FileDto, OrderPage, OrderSampleDto } from '@cadlete/shared';
import { bytes, countryName, date, money } from '@cadlete/shared';
import { Button, Card, Label, Notice, Pill, SectionLabel, Select, Spinner, Textarea, Input } from '@cadlete/ui';
import { Icon } from '@cadlete/ui/shell';
import { api, ApiError, apiBase, downloadUrl, photoUrl, uploadFile } from '../../lib/api';
import ClientFrame, { useMe } from '../frame';
import { JobTrack } from '../track';

declare global {
  interface Window {
    Razorpay?: new (opts: Record<string, unknown>) => { open: () => void; on: (e: string, cb: (r: any) => void) => void };
  }
}

function loadCheckout(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Payment page could not load.'));
    document.head.appendChild(s);
  });
}

const ROUTE: Record<string, string> = {
  ONLINE: 'Online payment',
  BANK_TRANSFER: 'Bank transfer',
  PURCHASE_ORDER: 'Against purchase order',
};

const h2 = 'mb-3 font-poppins text-lg font-bold text-brand-black';

/** First-sample sign-off: the customer looks at the sample and approves it or asks for changes. */
function Sample({
  orderId,
  sample,
  canDecide,
  onChanged,
}: {
  orderId: string;
  sample: OrderSampleDto;
  canDecide: boolean;
  onChanged: () => void;
}) {
  const [mode, setMode] = useState<'none' | 'changes'>('none');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const waiting = sample.status === 'WAITING';

  async function decide(decision: 'approve' | 'changes') {
    setBusy(decision);
    setError(null);
    try {
      await api(`/orders/${orderId}/samples/${sample.id}/decision`, {
        method: 'POST',
        body: { decision, ...(note.trim() ? { note: note.trim() } : {}) },
      });
      setMode('none');
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save your answer.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className={`rounded-2xl border bg-brand-white p-5 md:p-6 ${waiting ? 'border-brand-red' : 'border-brand-border'}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-poppins text-[16px] font-bold text-brand-black">
            {sample.round === 1 ? 'First sample' : `Sample ${sample.round}`}
          </p>
          <p className="font-inter text-xs text-brand-hint">Shown {date(sample.createdAt)}</p>
        </div>
        <Pill kind={waiting ? 'bad' : sample.status === 'APPROVED' ? 'good' : 'neutral'}>
          {waiting ? 'Waiting for your approval' : sample.status === 'APPROVED' ? 'Approved' : 'Changes requested'}
        </Pill>
      </div>
      <p className="mt-3 whitespace-pre-wrap font-inter text-[14px] leading-relaxed text-brand-body">{sample.note}</p>
      <ul className="mt-4 flex flex-wrap gap-2">
        {sample.videoUrl && (
          <li>
            <a
              href={sample.videoUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-md bg-brand-black px-4 py-2.5 font-poppins text-[13px] font-bold text-white hover:bg-brand-dark-hover"
            >
              Watch the sample video
              <Icon name="arrow" className="h-3.5 w-3.5" />
            </a>
          </li>
        )}
        {sample.media.map((m) => (
          <li key={m.id}>
            <a
              href={downloadUrl(m.fileId)}
              className="inline-flex items-center gap-2 rounded-md border border-brand-border px-3 py-2.5 font-inter text-[13px] font-semibold text-brand-black hover:border-brand-black"
            >
              <Icon name="download" className="h-4 w-4" />
              {m.fileName}
            </a>
          </li>
        ))}
      </ul>
      {sample.customerNote && (
        <p className="mt-4 rounded-md bg-brand-surface px-3 py-2 font-inter text-[13px] text-brand-body">
          <span className="font-semibold text-brand-black">You wrote:</span> {sample.customerNote}
        </p>
      )}
      {error && (
        <div className="mt-4">
          <Notice kind="error">{error}</Notice>
        </div>
      )}
      {waiting && (
        <div className="mt-5 border-t border-brand-border pt-4">
          {!canDecide && (
            <div className="mb-3">
              <Notice kind="warn">Please confirm your email address before approving a sample.</Notice>
            </div>
          )}
          {mode === 'none' ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button busy={busy === 'approve'} disabled={!canDecide} onClick={() => decide('approve')}>
                Approve sample, start production
              </Button>
              <Button variant="secondary" disabled={!canDecide} onClick={() => setMode('changes')}>
                Ask for changes
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              <Label htmlFor={`s-${sample.id}`}>What should change?</Label>
              <Textarea
                id={`s-${sample.id}`}
                className="min-h-[90px]"
                value={note}
                maxLength={2000}
                onChange={(e) => setNote(e.target.value)}
              />
              <div className="flex gap-3">
                <Button variant="dark" busy={busy === 'changes'} disabled={note.trim().length < 3} onClick={() => decide('changes')}>
                  Send to production team
                </Button>
                <Button variant="ghost" onClick={() => setMode('none')}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
          <p className="mt-3 font-inter text-xs leading-relaxed text-brand-hint">
            The full quantity is made only after you approve the sample.
          </p>
        </div>
      )}
    </div>
  );
}

function Body() {
  const me = useMe();
  const params = new URLSearchParams(window.location.search);
  const id = params.get('id') ?? '';
  const [page, setPage] = useState<OrderPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [payError, setPayError] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const [editing, setEditing] = useState(false);
  const [addresses, setAddresses] = useState<AddressDto[]>([]);
  const [addressId, setAddressId] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);
  const [uploading, setUploading] = useState<number | null>(null);
  const poInput = useRef<HTMLInputElement>(null);

  const load = useCallback(
    () =>
      api<OrderPage>(`/orders/${id}`)
        .then(setPage)
        .catch((e) =>
          setError(
            e instanceof ApiError && e.status === 404 ? 'We could not find this order in your account.' : 'Could not load this order.',
          ),
        ),
    [id],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function pay() {
    setPaying(true);
    setPayError(null);
    try {
      const intent = await api<any>(`/orders/${id}/payments`, { method: 'POST' });
      await loadCheckout();
      const rz = new window.Razorpay!({
        key: intent.keyId,
        order_id: intent.providerOrderId,
        amount: intent.amountMinor,
        currency: intent.currency,
        name: 'CADLETE Designs',
        description: `Order ${intent.reference}`,
        prefill: { name: intent.customer.name, email: intent.customer.email },
        theme: { color: getComputedStyle(document.documentElement).getPropertyValue('--red').trim() || undefined },
        // The server verifies the signature and re-checks the payment with Razorpay before anything is marked paid.
        handler: async (resp: any) => {
          try {
            await api(`/orders/${id}/payments/verify`, { method: 'POST', body: resp });
          } catch (e) {
            setPayError(
              e instanceof ApiError ? e.message : 'We could not confirm the payment yet. It will update automatically once confirmed.',
            );
          }
          await load();
          setPaying(false);
        },
        modal: { ondismiss: () => setPaying(false) },
      });
      rz.on('payment.failed', () => setPayError('The payment did not go through. You have not been charged; please try again.'));
      rz.open();
    } catch (e) {
      setPayError(e instanceof ApiError ? e.message : 'Could not start the payment.');
      setPaying(false);
    }
  }

  async function startEdit() {
    setEditing(true);
    setNote(page?.order.deliveryNote ?? '');
    try {
      const a = await api<{ addresses: AddressDto[] }>('/account');
      setAddresses(a.addresses);
      setAddressId((cur) => cur || a.addresses.find((x) => x.isDefault)?.id || a.addresses[0]?.id || '');
    } catch {
      /* the note can still be edited */
    }
  }

  async function saveDelivery() {
    setSaving(true);
    setError(null);
    try {
      await api(`/orders/${id}/delivery`, {
        method: 'PATCH',
        body: { ...(addressId ? { shippingAddressId: addressId } : {}), deliveryNote: note.trim() },
      });
      setEditing(false);
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the delivery details.');
    } finally {
      setSaving(false);
    }
  }

  async function addPo(file: File) {
    setDocError(null);
    setUploading(0);
    try {
      const { file: dto } = (await uploadFile(file, setUploading)) as { file: FileDto };
      await api(`/orders/${id}/documents`, { method: 'POST', body: { fileId: dto.id, kind: 'PURCHASE_ORDER' } });
      await load();
    } catch (e) {
      setDocError(e instanceof ApiError ? e.message : 'Could not add the document.');
    } finally {
      setUploading(null);
    }
  }

  if (error && !page) return <Notice kind="error">{error}</Notice>;
  if (!page)
    return (
      <div className="flex items-center gap-2 font-inter text-sm text-brand-muted">
        <Spinner className="h-4 w-4" /> Loading
      </div>
    );

  const { order: o, job, track, samples, shipments, documents } = page;
  const due = Math.max(0, Number(o.amountDueNow) - Number(o.amountPaid));
  const balance = Math.max(0, Number(o.grandTotal) - Number(o.amountPaid));
  const a = o.shippingAddress;
  const closed = o.status === 'CANCELLED' || o.status === 'COMPLETED';

  return (
    <div className="space-y-8">
      <div className="space-y-5">
        <a href="/jobs/" className="block w-fit font-inter text-[13px] font-semibold text-brand-muted hover:text-brand-black">
          ← Jobs
        </a>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <SectionLabel>{job ? job.service.name : 'Order'}</SectionLabel>
            <h1 className="font-poppins text-[26px] font-extrabold tracking-[-1px] text-brand-black md:text-[32px]">
              {job?.title ?? o.reference}
            </h1>
            <p className="mt-1 font-inter text-[14px] text-brand-muted">
              Order {o.reference} · placed {date(o.createdAt)}
              {o.poNumber ? ` · PO ${o.poNumber}` : ''}
              {job?.project && (
                <>
                  {' · '}
                  <a
                    href={`/project/?id=${job.project.id}`}
                    className="font-semibold text-brand-black hover:text-brand-red hover:underline"
                  >
                    {job.project.name}
                  </a>
                </>
              )}
            </p>
          </div>
          <Pill kind={o.paymentStatus === 'PAID' ? 'good' : o.paymentStatus === 'PARTIALLY_PAID' ? 'warn' : 'neutral'}>
            {o.paymentStatus === 'PAID' ? 'Paid' : o.paymentStatus === 'PARTIALLY_PAID' ? 'Part paid' : 'Awaiting payment'}
          </Pill>
        </div>
        {params.get('placed') && <Notice>Your order is placed. We sent a confirmation to {me.user.email}.</Notice>}
        <JobTrack track={track} />
      </div>

      {samples.length > 0 && (
        <section aria-labelledby="samples">
          <h2 id="samples" className={h2}>
            Sample sign-off
          </h2>
          <div className="space-y-3">
            {[...samples].reverse().map((s) => (
              <Sample key={s.id} orderId={o.id} sample={s} canDecide={me.user.emailVerified} onChanged={load} />
            ))}
          </div>
        </section>
      )}

      {!closed && balance > 0 && (
        <section aria-labelledby="pay" className="rounded-2xl border border-brand-border bg-brand-white p-5 md:p-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 id="pay" className="font-inter text-xs font-semibold uppercase tracking-[0.08em] text-brand-hint">
                {due > 0 ? 'Due before production starts' : 'Nothing is due right now'}
              </h2>
              <p className="mt-1 font-poppins text-[28px] font-extrabold tracking-[-0.8px] text-brand-black">{money(due, o.currency)}</p>
              <p className="mt-1 font-inter text-[13px] text-brand-muted">
                Order total {money(o.grandTotal, o.currency)} · paid {money(o.amountPaid, o.currency)} · balance{' '}
                {money(balance, o.currency)}
                {o.paymentRoute ? ` · ${ROUTE[o.paymentRoute]}` : ''}
              </p>
              {o.paymentDays ? (
                <p className="mt-1 font-inter text-[13px] font-semibold text-brand-black">
                  Agreed terms: the balance is due within {o.paymentDays} days of the invoice.
                </p>
              ) : null}
            </div>
            {due > 0 && page.paymentsEnabled && (
              <Button busy={paying} onClick={pay}>
                Pay {money(due, o.currency)} online
              </Button>
            )}
          </div>
          {payError && (
            <div className="mt-4">
              <Notice kind="error">{payError}</Notice>
            </div>
          )}
          {due > 0 && o.paymentRoute === 'PURCHASE_ORDER' && (
            <p className="mt-4 font-inter text-[13px] leading-relaxed text-brand-body">
              You chose to pay against purchase order {o.poNumber}. Our finance team confirms your payment terms with you; until then the
              amount above shows as due.
            </p>
          )}
          {(due > 0 || !!o.paymentDays) && (o.paymentRoute !== 'ONLINE' || !page.paymentsEnabled) && (
            <div className="mt-4 rounded-lg bg-brand-surface p-4">
              <p className="font-poppins text-[13px] font-bold text-brand-black">Bank transfer</p>
              {page.bankDetails ? (
                <>
                  <pre className="mt-2 whitespace-pre-wrap font-inter text-[13px] leading-relaxed text-brand-body">{page.bankDetails}</pre>
                  <p className="mt-2 font-inter text-[13px] text-brand-body">
                    Please quote <strong className="font-semibold text-brand-black">{o.reference}</strong> as the payment reference.
                  </p>
                </>
              ) : (
                <p className="mt-1 font-inter text-[13px] leading-relaxed text-brand-body">
                  Our team sends you the bank details for this order. Please quote {o.reference} as the payment reference.
                </p>
              )}
            </div>
          )}
        </section>
      )}

      {shipments.length > 0 && (
        <section aria-labelledby="ship">
          <h2 id="ship" className={h2}>
            Shipments
          </h2>
          <ul className="divide-y divide-brand-border rounded-2xl border border-brand-border bg-brand-white">
            {shipments.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                <span className="flex items-start gap-3">
                  <Icon name="truck" className="mt-0.5 h-5 w-5 text-brand-black" />
                  <span>
                    <span className="block font-poppins text-[14px] font-semibold text-brand-black">
                      {s.carrier}
                      {s.trackingNumber ? ` · ${s.trackingNumber}` : ''}
                    </span>
                    <span className="font-inter text-xs text-brand-hint">
                      Dispatched {date(s.shippedAt)}
                      {s.deliveredAt ? ` · delivered ${date(s.deliveredAt)}` : ''}
                      {s.note ? ` · ${s.note}` : ''}
                    </span>
                  </span>
                </span>
                {s.trackingUrl && (
                  <a
                    href={s.trackingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 font-poppins text-[13px] font-bold text-brand-red hover:underline"
                  >
                    Track shipment
                    <Icon name="arrow" className="h-3.5 w-3.5" />
                  </a>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="updates">
        <h2 id="updates" className={h2}>
          Updates
        </h2>
        <ol className="relative space-y-6 border-l border-brand-border pl-6">
          {[...o.timeline].reverse().map((e) => (
            <li key={e.id} className="relative">
              <span
                className="absolute -left-[29px] top-1.5 h-2.5 w-2.5 rounded-full bg-brand-black ring-4 ring-brand-surface"
                aria-hidden="true"
              />
              <p className="font-poppins text-[15px] font-semibold text-brand-black">{e.title}</p>
              <p className="font-inter text-xs text-brand-hint">
                {new Date(e.createdAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
              </p>
              {e.note && (
                <p className="mt-1 max-w-2xl whitespace-pre-wrap font-inter text-[14px] leading-relaxed text-brand-body">{e.note}</p>
              )}
              {((e.media?.length ?? 0) > 0 || e.videoUrl) && (
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  {(e.media ?? []).map((m) =>
                    /\.(png|jpe?g|webp)$/i.test(m.fileName) ? (
                      <a
                        key={m.id}
                        href={photoUrl(m.fileId)}
                        target="_blank"
                        rel="noopener"
                        className="block overflow-hidden rounded-lg border border-brand-border"
                      >
                        <img
                          src={photoUrl(m.fileId)}
                          alt={`${e.title}: photo`}
                          className="h-24 w-24 object-cover sm:h-28 sm:w-28"
                          loading="lazy"
                        />
                      </a>
                    ) : (
                      <a
                        key={m.id}
                        href={downloadUrl(m.fileId)}
                        className="rounded-lg border border-brand-border px-3 py-2 font-inter text-xs font-semibold text-brand-red hover:underline"
                      >
                        {m.fileName}
                      </a>
                    ),
                  )}
                  {e.videoUrl && (
                    <a
                      href={e.videoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-lg border border-brand-border px-3 py-2 font-inter text-xs font-semibold text-brand-black hover:border-brand-red hover:text-brand-red"
                    >
                      ▶ Watch the video
                    </a>
                  )}
                </div>
              )}
            </li>
          ))}
        </ol>
      </section>

      <section aria-label="Delivery and billing" className="grid gap-4 md:grid-cols-2">
        <Card className="p-5">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h2 className="font-poppins text-[15px] font-bold text-brand-black">Deliver to</h2>
            {page.deliveryEditable && !editing && (
              <button type="button" onClick={startEdit} className="font-inter text-xs font-semibold text-brand-red hover:underline">
                {a ? 'Change' : 'Add address'}
              </button>
            )}
          </div>
          {!editing &&
            (a ? (
              <p className="font-inter text-[14px] leading-relaxed text-brand-body">
                {a.name}
                <br />
                {[a.line1, a.line2].filter(Boolean).join(', ')}
                <br />
                {[a.city, a.region, a.postalCode].filter(Boolean).join(', ')}
                <br />
                {countryName(a.country)}
                {a.phone ? ` · ${a.phone}` : ''}
              </p>
            ) : (
              <p className="font-inter text-[14px] leading-relaxed text-brand-muted">
                No delivery address yet. {page.deliveryEditable ? 'Please add one before the goods are packed.' : ''}
              </p>
            ))}
          {!editing && o.deliveryNote && <p className="mt-2 font-inter text-[13px] text-brand-muted">Note: {o.deliveryNote}</p>}
          {editing && (
            <div className="space-y-4">
              {error && <Notice kind="error">{error}</Notice>}
              {addresses.length > 0 ? (
                <div>
                  <Label htmlFor="e-addr">Saved address</Label>
                  <Select id="e-addr" value={addressId} onChange={(e) => setAddressId(e.target.value)}>
                    {addresses.map((x) => (
                      <option key={x.id} value={x.id}>
                        {[x.label, x.line1, x.city, countryName(x.country)].filter(Boolean).join(', ')}
                      </option>
                    ))}
                  </Select>
                </div>
              ) : (
                <p className="font-inter text-[13px] text-brand-muted">You have no saved addresses yet.</p>
              )}
              <a href="/settings/#addresses" className="block font-inter text-xs font-semibold text-brand-red hover:underline">
                Add a new address in Settings
              </a>
              <div>
                <Label htmlFor="e-note">Delivery instructions</Label>
                <Input id="e-note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
              </div>
              <div className="flex gap-3">
                <Button variant="dark" busy={saving} onClick={saveDelivery}>
                  Save
                </Button>
                <Button variant="ghost" onClick={() => setEditing(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </Card>
        <Card className="p-5">
          <h2 className="mb-2 font-poppins text-[15px] font-bold text-brand-black">Bill to</h2>
          {o.billing ? (
            <p className="font-inter text-[14px] leading-relaxed text-brand-body">
              {o.billing.companyName}
              {o.billing.taxId && (
                <>
                  <br />
                  Tax number {o.billing.taxId}
                </>
              )}
              {o.billing.address && (
                <>
                  <br />
                  <span className="whitespace-pre-wrap">{o.billing.address}</span>
                </>
              )}
              {o.billing.email && (
                <>
                  <br />
                  <span className="text-brand-muted">Invoices to {o.billing.email}</span>
                </>
              )}
            </p>
          ) : (
            <p className="font-inter text-[14px] text-brand-muted">Billed to the company on your account.</p>
          )}
          <a href="/billing/" className="mt-3 inline-block font-inter text-xs font-semibold text-brand-red hover:underline">
            Payments and invoices
          </a>
        </Card>
      </section>

      <section aria-labelledby="docs">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 id="docs" className="font-poppins text-lg font-bold text-brand-black">
            Documents
          </h2>
          {!closed && (
            <>
              <Button
                variant="secondary"
                className="!px-4 !py-2 !text-xs"
                busy={uploading !== null}
                onClick={() => poInput.current?.click()}
              >
                <Icon name="upload" className="h-4 w-4" />
                {uploading !== null ? `Uploading ${uploading}%` : 'Add your purchase order'}
              </Button>
              <input
                ref={poInput}
                type="file"
                accept=".pdf,.png,.jpg,.jpeg"
                className="sr-only"
                aria-label="Purchase order document"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (poInput.current) poInput.current.value = '';
                  if (f) void addPo(f);
                }}
              />
            </>
          )}
        </div>
        {docError && (
          <div className="mb-3">
            <Notice kind="error">{docError}</Notice>
          </div>
        )}
        <ul className="divide-y divide-brand-border rounded-2xl border border-brand-border bg-brand-white">
          <li className="flex items-center justify-between gap-4 px-5 py-3.5">
            <span className="min-w-0">
              <span className="block truncate font-poppins text-[14px] font-semibold text-brand-black">
                Quotation this order was placed from
              </span>
              <span className="font-inter text-xs text-brand-hint">PDF</span>
            </span>
            <a href={`${apiBase()}/quotes/${o.quoteId}/pdf`} className="font-inter text-xs font-semibold text-brand-red hover:underline">
              Download
            </a>
          </li>
          {documents.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-4 px-5 py-3.5">
              <span className="min-w-0">
                <span className="block truncate font-poppins text-[14px] font-semibold text-brand-black">{d.title}</span>
                <span className="font-inter text-xs text-brand-hint">
                  {d.label} · {d.fileName} · {bytes(d.sizeBytes)} · {date(d.createdAt)}
                  {d.fromCustomer ? ' · sent by you' : ''}
                </span>
              </span>
              <a href={downloadUrl(d.fileId)} className="font-inter text-xs font-semibold text-brand-red hover:underline">
                Download
              </a>
            </li>
          ))}
        </ul>
        <p className="mt-2 font-inter text-xs text-brand-hint">
          Invoices, inspection reports and certificates appear here when our team adds them.
        </p>
      </section>

      <section aria-labelledby="items">
        <h2 id="items" className={h2}>
          Items
        </h2>
        <ul className="divide-y divide-brand-border rounded-2xl border border-brand-border bg-brand-white">
          {o.items.map((i) => (
            <li key={i.id} className="flex items-start justify-between gap-4 px-5 py-4">
              <div className="min-w-0">
                <p className="font-poppins text-[14px] font-semibold text-brand-black">{i.title}</p>
                {i.description && <p className="mt-0.5 font-inter text-xs leading-relaxed text-brand-muted">{i.description}</p>}
              </div>
              <p className="shrink-0 text-right font-inter text-[14px] text-brand-body">
                {i.quantity} × {money(i.unitPrice, o.currency)}
                <span className="block font-semibold text-brand-black">{money(i.total, o.currency)}</span>
              </p>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-right font-poppins text-base font-bold text-brand-black">Order total {money(o.grandTotal, o.currency)}</p>
        {o.quoteRequestId && (
          <a
            href={`/request/?id=${o.quoteRequestId}`}
            className="mt-2 block text-right font-inter text-[13px] font-semibold text-brand-muted hover:text-brand-black"
          >
            Quotation, files and messages for this job
          </a>
        )}
      </section>
    </div>
  );
}

export default function OrderDetail() {
  return <ClientFrame active="Jobs">{() => <Body />}</ClientFrame>;
}
