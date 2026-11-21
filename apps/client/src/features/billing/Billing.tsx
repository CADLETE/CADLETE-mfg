import { useEffect, useState } from 'react';
import type { BillingData } from '@cadlete/shared';
import { date, money } from '@cadlete/shared';
import { EmptyState, LinkButton, Loading, Notice, PageHeader, Pill, Table, Td, Th } from '@cadlete/ui';
import { api, ApiError, downloadUrl } from '../../lib/api';
import ClientFrame from '../frame';

const METHOD: Record<string, string> = {
  bank_transfer: 'Bank transfer',
  upi: 'UPI',
  cheque: 'Cheque',
  card_offline: 'Card',
  card: 'Card',
  netbanking: 'Net banking',
  wallet: 'Wallet',
  other: 'Other',
};
const KIND: Record<string, string> = { INVOICE: 'Invoice', PROFORMA_INVOICE: 'Proforma invoice', PURCHASE_ORDER: 'Purchase order' };
const paid = (s: string) =>
  s === 'PAID' ? 'Paid' : s === 'PARTIALLY_PAID' ? 'Part paid' : s === 'REFUNDED' ? 'Refunded' : 'Awaiting payment';

function Body() {
  const [data, setData] = useState<BillingData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<BillingData>('/billing')
      .then(setData)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load your billing.'));
  }, []);

  return (
    <div className="space-y-6">
      <PageHeader
        label="Billing"
        title="Billing"
        sub="What you have ordered, paid and still owe, with every payment, invoice and purchase order in one place."
      />
      {error && <Notice kind="error">{error}</Notice>}
      {!data && !error && <Loading />}

      {data && data.orders.length === 0 && (
        <EmptyState title="No orders yet" action={<LinkButton href="/jobs/?view=you">See quotations waiting for you</LinkButton>}>
          Your payments and invoices appear here once you place an order.
        </EmptyState>
      )}

      {data &&
        data.totals.map((t) => (
          <dl key={t.currency} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {(
              [
                ['Ordered', t.ordered, false],
                ['Paid', t.paid, false],
                ['Due now', t.dueNow, Number(t.dueNow) > 0],
                ['Balance to pay', t.balance, false],
              ] as const
            ).map(([label, value, hot]) => (
              <div
                key={label}
                className={`rounded-xl border bg-brand-white px-4 py-3.5 ${hot ? 'border-brand-red' : 'border-brand-border'}`}
              >
                <dt className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">
                  {label}
                  {data.totals.length > 1 ? ` (${t.currency})` : ''}
                </dt>
                <dd className="mt-1 font-poppins text-[20px] font-extrabold leading-none text-brand-black">{money(value, t.currency)}</dd>
              </div>
            ))}
          </dl>
        ))}

      {data && data.orders.length > 0 && (
        <section aria-labelledby="b-orders">
          <h2 id="b-orders" className="mb-3 font-poppins text-lg font-bold text-brand-black">
            Orders
          </h2>
          <Table
            minWidth={720}
            head={
              <>
                <Th>Order</Th>
                <Th>Placed</Th>
                <Th>Payment</Th>
                <Th className="text-right">Total</Th>
                <Th className="text-right">Paid</Th>
                <Th className="text-right">Due now</Th>
              </>
            }
          >
            {data.orders.map((o) => (
              <tr key={o.id} className="hover:bg-brand-surface">
                <Td>
                  <a
                    href={`/order/?id=${o.id}`}
                    className="whitespace-nowrap font-poppins text-[14px] font-semibold text-brand-black hover:text-brand-red"
                  >
                    {o.reference}
                  </a>
                  {o.poNumber && <span className="block font-inter text-xs text-brand-hint">PO {o.poNumber}</span>}
                </Td>
                <Td className="whitespace-nowrap text-[13px] text-brand-muted">{date(o.createdAt)}</Td>
                <Td>
                  <Pill kind={o.paymentStatus === 'PAID' ? 'good' : 'warn'}>{paid(o.paymentStatus)}</Pill>
                </Td>
                <Td className="text-right font-semibold text-brand-black">{money(o.grandTotal, o.currency)}</Td>
                <Td className="text-right">{money(o.amountPaid, o.currency)}</Td>
                <Td className="text-right">
                  {Number(o.dueNow) > 0 ? (
                    <a href={`/order/?id=${o.id}`} className="font-semibold text-brand-red hover:underline">
                      {money(o.dueNow, o.currency)}
                    </a>
                  ) : (
                    <span className="text-brand-hint">-</span>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        </section>
      )}

      {data && data.payments.length > 0 && (
        <section aria-labelledby="b-pay">
          <h2 id="b-pay" className="mb-3 font-poppins text-lg font-bold text-brand-black">
            Payments
          </h2>
          <Table
            minWidth={640}
            head={
              <>
                <Th>Date</Th>
                <Th>Order</Th>
                <Th>Method</Th>
                <Th>Reference</Th>
                <Th className="text-right">Amount</Th>
              </>
            }
          >
            {data.payments.map((p) => (
              <tr key={p.id}>
                <Td className="whitespace-nowrap text-[13px] text-brand-muted">{date(p.at)}</Td>
                <Td>
                  <a href={`/order/?id=${p.order.id}`} className="font-semibold text-brand-black hover:text-brand-red">
                    {p.order.reference}
                  </a>
                </Td>
                <Td>{p.method ? (METHOD[p.method] ?? p.method) : '-'}</Td>
                <Td className="text-[13px] text-brand-muted">{p.reference ?? '-'}</Td>
                <Td className="text-right font-semibold text-brand-black">
                  {p.status === 'REFUNDED' ? '−' : ''}
                  {money(p.amount, p.currency)}
                </Td>
              </tr>
            ))}
          </Table>
        </section>
      )}

      {data && data.orders.length > 0 && (
        <section aria-labelledby="b-docs">
          <h2 id="b-docs" className="mb-3 font-poppins text-lg font-bold text-brand-black">
            Invoices and purchase orders
          </h2>
          {data.documents.length === 0 ? (
            <p className="rounded-xl border border-dashed border-brand-border px-5 py-6 font-inter text-[13px] text-brand-muted">
              No invoices yet. Our finance team adds each invoice to its order, and it shows here as well.
            </p>
          ) : (
            <ul className="divide-y divide-brand-border rounded-2xl border border-brand-border bg-brand-white">
              {data.documents.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-4 px-5 py-3.5">
                  <span className="min-w-0">
                    <span className="block truncate font-poppins text-[14px] font-semibold text-brand-black">{d.title}</span>
                    <span className="font-inter text-xs text-brand-hint">
                      {KIND[d.kind] ?? d.kind} · order {d.order.reference} · {date(d.createdAt)}
                    </span>
                  </span>
                  <a href={downloadUrl(d.fileId)} className="font-inter text-xs font-semibold text-brand-red hover:underline">
                    Download
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

export default function Billing() {
  return <ClientFrame active="Billing">{() => <Body />}</ClientFrame>;
}
