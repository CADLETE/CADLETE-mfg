import { useEffect, useRef, useState } from 'react';
import type { AccountData, CheckoutInfo, FileDto, PaymentRoute, QuoteDto } from '@cadlete/shared';
import { countryName, date, money } from '@cadlete/shared';
import { Button, Card, FieldError, Input, Label, Loading, Notice, SectionLabel, Textarea, cx } from '@cadlete/ui';
import { Icon } from '@cadlete/ui/shell';
import { api, ApiError, uploadFile } from '../../lib/api';
import ClientFrame, { useMe } from '../frame';
import { CountrySelect } from '../settings/Settings';

/**
 * Confirming an order from a quotation. Three short blocks on one page: where
 * it goes, who is billed, how it is paid. Everything is prefilled from the
 * account, so most customers only choose an address and a way to pay.
 */

type Quote = QuoteDto & { request: { id: string; reference: string } | null };
type Where = 'saved' | 'typed' | 'later';

const blank = { name: '', line1: '', line2: '', city: '', region: '', postalCode: '', country: '', phone: '' };

function Block({ n, title, sub, children }: { n: string; title: string; sub?: string; children: React.ReactNode }) {
  return (
    <Card className="p-5 md:p-6">
      <div className="mb-4 flex gap-3">
        <span className="font-poppins text-[13px] font-extrabold text-brand-red">{n}</span>
        <div>
          <h2 className="font-poppins text-[17px] font-bold leading-tight text-brand-black">{title}</h2>
          {sub && <p className="mt-0.5 font-inter text-[13px] text-brand-muted">{sub}</p>}
        </div>
      </div>
      {children}
    </Card>
  );
}

function Choice({
  on,
  onClick,
  title,
  sub,
  disabled,
}: {
  on: boolean;
  onClick: () => void;
  title: string;
  sub?: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      disabled={disabled}
      onClick={onClick}
      className={cx(
        'flex w-full items-start gap-3 rounded-lg border px-4 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-brand-black disabled:cursor-not-allowed disabled:opacity-50',
        on ? 'border-brand-black bg-brand-surface' : 'border-brand-border bg-brand-white hover:border-brand-black',
      )}
    >
      <span
        className={cx(
          'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2',
          on ? 'border-brand-red' : 'border-brand-hint',
        )}
        aria-hidden="true"
      >
        {on && <span className="h-2 w-2 rounded-full bg-brand-red" />}
      </span>
      <span className="min-w-0">
        <span className="block font-poppins text-[14px] font-semibold text-brand-black">{title}</span>
        {sub && <span className="mt-0.5 block font-inter text-[13px] leading-relaxed text-brand-muted">{sub}</span>}
      </span>
    </button>
  );
}

function Body() {
  const me = useMe();
  const quoteId = new URLSearchParams(window.location.search).get('quote') ?? '';
  const [quote, setQuote] = useState<Quote | null>(null);
  const [checkout, setCheckout] = useState<CheckoutInfo | null>(null);
  const [account, setAccount] = useState<AccountData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [where, setWhere] = useState<Where>('later');
  const [addressId, setAddressId] = useState('');
  const [typed, setTyped] = useState(blank);
  const [note, setNote] = useState('');
  const [bill, setBill] = useState({ companyName: '', taxId: '', email: '', address: '' });
  const [route, setRoute] = useState<PaymentRoute>('BANK_TRANSFER');
  const [po, setPo] = useState('');
  const [poFile, setPoFile] = useState<{ id: string; name: string } | null>(null);
  const [uploading, setUploading] = useState<number | null>(null);
  const [accept, setAccept] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    Promise.all([api<{ quote: Quote; checkout: CheckoutInfo }>(`/quotes/${quoteId}`), api<AccountData>('/account')])
      .then(([q, a]) => {
        setQuote(q.quote);
        setCheckout(q.checkout);
        setAccount(a);
        const first = a.addresses.find((x) => x.isDefault) ?? a.addresses[0];
        if (first) {
          setWhere('saved');
          setAddressId(first.id);
        }
        setTyped((t) => ({ ...t, name: a.user.name, phone: a.user.phone ?? '', country: a.company.country ?? '' }));
        setBill({
          companyName: a.company.isPersonal ? a.user.name : a.company.name,
          taxId: a.company.taxId ?? '',
          email: a.user.email,
          address: '',
        });
        setRoute(q.checkout.paymentsEnabled ? 'ONLINE' : 'BANK_TRANSFER');
      })
      .catch((e) =>
        setLoadError(
          e instanceof ApiError && e.status === 404 ? 'We could not find this quotation in your account.' : 'Could not load the quotation.',
        ),
      );
  }, [quoteId]);

  if (loadError) return <Notice kind="error">{loadError}</Notice>;
  if (!quote || !checkout || !account) return <Loading />;
  const v = quote.version;
  const back = quote.request ? `/request/?id=${quote.request.id}` : '/jobs/';
  if (!v || quote.status !== 'SENT' || v.kind === 'PRELIMINARY_ESTIMATE') {
    return (
      <Notice kind="warn">
        This quotation cannot be ordered right now.{' '}
        <a href={back} className="font-semibold underline underline-offset-2">
          Go back to the job
        </a>
      </Notice>
    );
  }

  async function onPoFile(file: File) {
    setError(null);
    setUploading(0);
    try {
      const { file: dto } = (await uploadFile(file, setUploading)) as { file: FileDto };
      setPoFile({ id: dto.id, name: dto.name });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not upload the purchase order.');
    } finally {
      setUploading(null);
    }
  }

  async function place() {
    const found: Record<string, string> = {};
    if (where === 'typed') {
      if (typed.name.trim().length < 2) found.name = 'Enter who receives the delivery.';
      if (typed.line1.trim().length < 2) found.line1 = 'Enter the street address.';
      if (!typed.city.trim()) found.city = 'Enter the city.';
      if (typed.country.length !== 2) found.country = 'Choose a country.';
    }
    if (bill.companyName.trim().length < 2) found.companyName = 'Enter who the invoice is for.';
    if (route === 'PURCHASE_ORDER' && !po.trim()) found.po = 'Enter your purchase order number.';
    if (!accept) found.accept = 'Please accept the quotation and its terms.';
    setErrors(found);
    if (Object.keys(found).length) return;

    setBusy(true);
    setError(null);
    try {
      const trimmed = Object.fromEntries(
        Object.entries(typed)
          .map(([k, val]) => [k, val.trim()])
          .filter(([, val]) => val),
      );
      const r = await api<{ order: { id: string } }>(`/quotes/${quote!.id}/accept`, {
        method: 'POST',
        body: {
          acceptTerms: true,
          paymentRoute: route,
          ...(po.trim() ? { poNumber: po.trim() } : {}),
          ...(poFile ? { poFileId: poFile.id } : {}),
          ...(where === 'saved' && addressId ? { shippingAddressId: addressId } : {}),
          ...(where === 'typed' ? { shippingAddress: trimmed } : {}),
          ...(note.trim() ? { deliveryNote: note.trim() } : {}),
          billing: {
            companyName: bill.companyName.trim(),
            ...(bill.taxId.trim() ? { taxId: bill.taxId.trim() } : {}),
            ...(bill.email.trim() ? { email: bill.email.trim() } : {}),
            ...(bill.address.trim() ? { address: bill.address.trim() } : {}),
          },
        },
      });
      window.location.href = `/order/?id=${r.order.id}&placed=1`;
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'The order could not be placed. Please try again.');
      setBusy(false);
    }
  }

  const due = Number(checkout.dueNow);
  const setT = (k: keyof typeof blank) => (e: React.ChangeEvent<HTMLInputElement>) => setTyped({ ...typed, [k]: e.target.value });

  return (
    <div className="space-y-6">
      <a href={back} className="block w-fit font-inter text-[13px] font-semibold text-brand-muted hover:text-brand-black">
        ← Back to the quotation
      </a>
      <div>
        <SectionLabel>Confirm order</SectionLabel>
        <h1 className="font-poppins text-[26px] font-extrabold tracking-[-1px] text-brand-black md:text-[32px]">
          Three things, then it is ordered
        </h1>
        <p className="mt-1 font-inter text-[14px] text-brand-muted">
          Quotation {quote.reference}
          {quote.request ? ` for job ${quote.request.reference}` : ''}. Nothing is charged on this page.
        </p>
      </div>

      {!me.user.emailVerified && (
        <Notice kind="warn">Please confirm your email address first. We sent you a link when you created your account.</Notice>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          <Block n="01" title="Where should it go?" sub="You can change this until the goods are packed.">
            <div className="space-y-2" role="radiogroup" aria-label="Delivery address">
              {account.addresses.map((a) => (
                <Choice
                  key={a.id}
                  on={where === 'saved' && addressId === a.id}
                  onClick={() => {
                    setWhere('saved');
                    setAddressId(a.id);
                  }}
                  title={a.label || a.line1}
                  sub={[a.label ? a.line1 : null, a.line2, a.city, a.region, a.postalCode, countryName(a.country)]
                    .filter(Boolean)
                    .join(', ')}
                />
              ))}
              <Choice on={where === 'typed'} onClick={() => setWhere('typed')} title="Another address" sub="For this order only." />
              <Choice
                on={where === 'later'}
                onClick={() => setWhere('later')}
                title="I will give the address later"
                sub="We ask for it before the goods are packed."
              />
            </div>
            {where === 'typed' && (
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div>
                  <Label htmlFor="d-name" required>
                    Who receives it
                  </Label>
                  <Input id="d-name" value={typed.name} maxLength={120} aria-invalid={!!errors.name} onChange={setT('name')} />
                  <FieldError>{errors.name}</FieldError>
                </div>
                <div>
                  <Label htmlFor="d-phone">Phone for the courier</Label>
                  <Input id="d-phone" value={typed.phone} maxLength={40} onChange={setT('phone')} />
                </div>
                <div className="sm:col-span-2">
                  <Label htmlFor="d-line1" required>
                    Street address
                  </Label>
                  <Input id="d-line1" value={typed.line1} maxLength={200} aria-invalid={!!errors.line1} onChange={setT('line1')} />
                  <FieldError>{errors.line1}</FieldError>
                </div>
                <div className="sm:col-span-2">
                  <Label htmlFor="d-line2">Building, floor, area</Label>
                  <Input id="d-line2" value={typed.line2} maxLength={200} onChange={setT('line2')} />
                </div>
                <div>
                  <Label htmlFor="d-city" required>
                    City
                  </Label>
                  <Input id="d-city" value={typed.city} maxLength={100} aria-invalid={!!errors.city} onChange={setT('city')} />
                  <FieldError>{errors.city}</FieldError>
                </div>
                <div>
                  <Label htmlFor="d-region">State or region</Label>
                  <Input id="d-region" value={typed.region} maxLength={100} onChange={setT('region')} />
                </div>
                <div>
                  <Label htmlFor="d-post">Postal code</Label>
                  <Input id="d-post" value={typed.postalCode} maxLength={20} onChange={setT('postalCode')} />
                </div>
                <div>
                  <Label htmlFor="d-country" required>
                    Country
                  </Label>
                  <CountrySelect
                    id="d-country"
                    value={typed.country}
                    invalid={!!errors.country}
                    onChange={(c) => setTyped({ ...typed, country: c })}
                  />
                  <FieldError>{errors.country}</FieldError>
                </div>
              </div>
            )}
            {where !== 'later' && (
              <div className="mt-4">
                <Label htmlFor="d-note">Delivery instructions (optional)</Label>
                <Input
                  id="d-note"
                  value={note}
                  maxLength={500}
                  placeholder="For example gate number or receiving hours"
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
            )}
          </Block>

          <Block n="02" title="Who do we bill?" sub="This goes on the invoice.">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="b-co" required>
                  Company or name
                </Label>
                <Input
                  id="b-co"
                  value={bill.companyName}
                  maxLength={160}
                  aria-invalid={!!errors.companyName}
                  onChange={(e) => setBill({ ...bill, companyName: e.target.value })}
                />
                <FieldError>{errors.companyName}</FieldError>
              </div>
              <div>
                <Label htmlFor="b-tax">Tax number (GSTIN, VAT ID)</Label>
                <Input id="b-tax" value={bill.taxId} maxLength={40} onChange={(e) => setBill({ ...bill, taxId: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="b-mail">Send invoices to</Label>
                <Input
                  id="b-mail"
                  type="email"
                  value={bill.email}
                  maxLength={254}
                  onChange={(e) => setBill({ ...bill, email: e.target.value })}
                />
              </div>
              <div className="sm:col-span-2">
                <Label htmlFor="b-addr">Billing address, if different from delivery</Label>
                <Textarea
                  id="b-addr"
                  className="min-h-[72px]"
                  value={bill.address}
                  maxLength={500}
                  onChange={(e) => setBill({ ...bill, address: e.target.value })}
                />
              </div>
            </div>
          </Block>

          <Block
            n="03"
            title="How will you pay?"
            sub={
              due > 0
                ? `${money(checkout.dueNow, v.currency)} is due before production starts.`
                : 'Nothing is due before production starts.'
            }
          >
            <div className="space-y-2" role="radiogroup" aria-label="Payment">
              <Choice
                on={route === 'ONLINE'}
                disabled={!checkout.paymentsEnabled}
                onClick={() => setRoute('ONLINE')}
                title="Pay online"
                sub={checkout.paymentsEnabled ? 'Card, UPI or net banking, from the order page.' : 'Not available yet.'}
              />
              <Choice
                on={route === 'BANK_TRANSFER'}
                onClick={() => setRoute('BANK_TRANSFER')}
                title="Bank transfer"
                sub="The bank details are on the order page once the order is placed."
              />
              <Choice
                on={route === 'PURCHASE_ORDER'}
                onClick={() => setRoute('PURCHASE_ORDER')}
                title="Against a purchase order"
                sub="For companies that buy on a PO. Our finance team confirms your payment terms before production starts."
              />
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="po" required={route === 'PURCHASE_ORDER'}>
                  Your purchase order number{route === 'PURCHASE_ORDER' ? '' : ' (optional)'}
                </Label>
                <Input id="po" value={po} maxLength={80} aria-invalid={!!errors.po} onChange={(e) => setPo(e.target.value)} />
                <FieldError>{errors.po}</FieldError>
              </div>
              <div>
                <Label>Purchase order document (optional)</Label>
                {poFile ? (
                  <p className="flex items-center justify-between gap-3 rounded-md border border-brand-border px-3 py-2.5 font-inter text-sm text-brand-black">
                    <span className="truncate">{poFile.name}</span>
                    <button
                      type="button"
                      onClick={() => setPoFile(null)}
                      className="font-inter text-xs font-semibold text-brand-red hover:underline"
                    >
                      Remove
                    </button>
                  </p>
                ) : (
                  <Button variant="secondary" className="w-full" busy={uploading !== null} onClick={() => fileInput.current?.click()}>
                    <Icon name="upload" className="h-4 w-4" />
                    {uploading !== null ? `Uploading ${uploading}%` : 'Attach PDF'}
                  </Button>
                )}
                <input
                  ref={fileInput}
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg"
                  className="sr-only"
                  aria-label="Purchase order document"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (fileInput.current) fileInput.current.value = '';
                    if (f) void onPoFile(f);
                  }}
                />
              </div>
            </div>
          </Block>
        </div>

        <aside>
          <Card className="space-y-4 p-5 md:p-6 lg:sticky lg:top-6">
            <h2 className="font-poppins text-sm font-bold text-brand-black">Your order</h2>
            <ul className="divide-y divide-brand-border border-y border-brand-border">
              {v.lineItems.map((l) => (
                <li key={l.id} className="flex items-start justify-between gap-3 py-2.5 font-inter text-[13px]">
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-brand-black">{l.title}</span>
                    <span className="text-brand-hint">
                      {l.quantity} × {money(l.unitPrice, v.currency)}
                    </span>
                  </span>
                  <span className="shrink-0 font-semibold text-brand-black">{money(l.total, v.currency)}</span>
                </li>
              ))}
            </ul>
            <dl className="space-y-1.5 font-inter text-[13px] text-brand-body">
              <div className="flex justify-between">
                <dt>Subtotal</dt>
                <dd>{money(v.subtotal, v.currency)}</dd>
              </div>
              {Number(v.taxTotal) > 0 && (
                <div className="flex justify-between">
                  <dt>{v.taxLabel ?? 'Tax'}</dt>
                  <dd>{money(v.taxTotal, v.currency)}</dd>
                </div>
              )}
              {Number(v.shippingTotal) > 0 && (
                <div className="flex justify-between">
                  <dt>Shipping</dt>
                  <dd>{money(v.shippingTotal, v.currency)}</dd>
                </div>
              )}
              <div className="flex justify-between border-t border-brand-border pt-2 font-poppins text-base font-bold text-brand-black">
                <dt>Total</dt>
                <dd>{money(v.grandTotal, v.currency)}</dd>
              </div>
              <div className="flex justify-between text-brand-black">
                <dt>Due before production</dt>
                <dd className="font-semibold">{money(checkout.dueNow, v.currency)}</dd>
              </div>
            </dl>
            <p className="font-inter text-xs leading-relaxed text-brand-hint">
              {checkout.termsNote} Quotation valid until {date(v.validUntil)}.
              {v.leadTimeDays ? ` Production time ${v.leadTimeDays} working days.` : ''}
            </p>
            {v.isDemoPricing && (
              <p className="rounded-md border border-brand-warn-border bg-brand-warn-bg px-3 py-2 font-inter text-xs text-brand-warn-ink">
                Demonstration pricing for testing. These are not CADLETE’s real prices.
              </p>
            )}
            <label className="flex items-start gap-2.5 font-inter text-[13px] text-brand-body">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-[var(--black)]"
                checked={accept}
                onChange={(e) => setAccept(e.target.checked)}
              />
              <span>I accept quotation {quote.reference} and its terms, and place this order.</span>
            </label>
            <FieldError>{errors.accept}</FieldError>
            {error && <Notice kind="error">{error}</Notice>}
            <Button className="w-full" busy={busy} disabled={!me.user.emailVerified} onClick={place}>
              Place order
            </Button>
          </Card>
        </aside>
      </div>
    </div>
  );
}

export default function ConfirmOrder() {
  return <ClientFrame active="Jobs">{() => <Body />}</ClientFrame>;
}
