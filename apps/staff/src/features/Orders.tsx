import { useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { Button, Input, Label, Notice, Pill, Select, Spinner, Textarea, cx } from '@cadlete/ui';
import { date, money } from '@cadlete/shared';
import StaffFrame, { PageTitle, Panel, can, useMe } from './frame';
import { RoutingPanel } from './Suppliers';
import {
  CustomerPanel,
  DocumentsPanel,
  RepeatPricePanel,
  SamplePanel,
  ShipmentsPanel,
  StageMedia,
  StageUpdatePanel,
  ToolsPanel,
  TermsForm,
  type OrderExtras,
} from './OrderFulfilment';

const STATUS: Record<string, string> = {
  CONFIRMED: 'Order confirmed',
  ENGINEERING_REVIEW: 'Engineering review',
  PROCUREMENT: 'Procurement',
  PRODUCTION_SCHEDULED: 'Production scheduled',
  SAMPLE_APPROVAL: 'Sample approval',
  IN_PRODUCTION: 'In production',
  QUALITY_INSPECTION: 'Quality inspection',
  READY_TO_DISPATCH: 'Ready to dispatch',
  SHIPPED: 'Shipped',
  DELIVERED: 'Delivered',
  COMPLETED: 'Completed',
  ON_HOLD: 'On hold',
  CANCELLED: 'Cancelled',
};
const payKind = (p: string) => (p === 'PAID' ? 'good' : p === 'PARTIALLY_PAID' ? 'warn' : 'neutral');
const payLabel = (p: string) => (p === 'PAID' ? 'Paid' : p === 'PARTIALLY_PAID' ? 'Part paid' : p === 'REFUNDED' ? 'Refunded' : 'Unpaid');

function List() {
  const [rows, setRows] = useState<any[] | null>(null);
  const [status, setStatus] = useState('');
  useEffect(() => {
    setRows(null);
    api<any>(`/orders${status ? `?status=${status}` : ''}`).then((r) => setRows(r.orders));
  }, [status]);
  return (
    <>
      <PageTitle
        title="Orders"
        actions={
          <Select aria-label="Status" className="!w-auto" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {Object.entries(STATUS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        }
      />
      <div className="overflow-hidden rounded-xl border border-brand-border bg-brand-white">
        <table className="w-full text-left">
          <thead className="border-b border-brand-border bg-brand-surface">
            <tr className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">
              <th className="px-4 py-3">Order</th>
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">Stage</th>
              <th className="px-4 py-3">Payment</th>
              <th className="px-4 py-3 text-right">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-brand-border">
            {!rows && (
              <tr>
                <td colSpan={5} className="px-4 py-8">
                  <Spinner className="h-4 w-4" />
                </td>
              </tr>
            )}
            {rows?.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center font-inter text-sm text-brand-muted">
                  No orders yet.
                </td>
              </tr>
            )}
            {rows?.map((o) => (
              <tr
                key={o.id}
                className="cursor-pointer hover:bg-brand-surface"
                onClick={() => (window.location.href = `/order/?id=${o.id}`)}
              >
                <td className="px-4 py-3">
                  <a href={`/order/?id=${o.id}`} className="font-poppins text-[14px] font-semibold text-brand-black hover:text-brand-red">
                    {o.reference}
                  </a>
                  <p className="font-inter text-xs text-brand-hint">{date(o.createdAt)}</p>
                </td>
                <td className="px-4 py-3 font-inter text-[13px] text-brand-body">{o.company ?? '-'}</td>
                <td className="px-4 py-3 font-inter text-[13px] text-brand-body">{STATUS[o.status]}</td>
                <td className="px-4 py-3">
                  <Pill kind={payKind(o.paymentStatus)}>{payLabel(o.paymentStatus)}</Pill>
                </td>
                <td className="px-4 py-3 text-right font-inter text-[14px] font-semibold text-brand-black">
                  {money(o.grandTotal, o.currency)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Detail({ id }: { id: string }) {
  const me = useMe();
  const [o, setO] = useState<any>(null);
  const [extras, setExtras] = useState<OrderExtras | null>(null);
  const [routing, setRouting] = useState<any>(null);
  const [upd, setUpd] = useState({ status: '', note: '', internal: false, notify: true });
  const [pay, setPay] = useState({ amount: '', method: 'bank_transfer', reference: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = () =>
    api<any>(`/orders/${id}`).then((r) => {
      setO(r.order);
      setRouting(r.routing ?? null);
      setExtras({
        documents: r.documents,
        stageMedia: r.stageMedia ?? {},
        samples: r.samples,
        shipments: r.shipments,
        company: r.company,
        placedBy: r.placedBy,
        request: r.request,
      });
      setUpd((u) => ({ ...u, status: u.status || r.order.status }));
    });
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Action failed.');
    } finally {
      setBusy(null);
    }
  }
  if (!o || !extras) return <Spinner className="h-4 w-4" />;
  const manage = can(me, 'orders:manage');
  const outstanding = Number(o.grandTotal) - Number(o.amountPaid);

  return (
    <>
      <a href="/orders/" className="font-inter text-[13px] font-semibold text-brand-muted hover:text-brand-black">
        ← Orders
      </a>
      <div className="mb-6 mt-2 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-poppins text-[28px] font-extrabold tracking-[-0.8px] text-brand-black">{o.reference}</h1>
          <p className="font-inter text-[13px] text-brand-muted">
            Placed {date(o.createdAt)}
            {o.poNumber ? ` · PO ${o.poNumber}` : ''}
            {o.quoteRequestId && (
              <>
                {' · '}
                <a className="underline-offset-2 hover:underline" href={`/request/?id=${o.quoteRequestId}`}>
                  request
                </a>
              </>
            )}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Pill kind="dark">{STATUS[o.status]}</Pill>
          <Pill kind={payKind(o.paymentStatus)}>{payLabel(o.paymentStatus)}</Pill>
        </div>
      </div>
      {error && (
        <div className="mb-4">
          <Notice kind="error">{error}</Notice>
        </div>
      )}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-6">
          <CustomerPanel
            extras={extras}
            shipping={o.shippingAddress}
            billing={o.billing}
            deliveryNote={o.deliveryNote}
            paymentRoute={o.paymentRoute}
          />
          <SamplePanel orderId={id} samples={extras.samples} canManage={manage} run={run} busy={busy} />
          <DocumentsPanel orderId={id} documents={extras.documents} canManage={manage} run={run} busy={busy} />
          {manage && <StageUpdatePanel orderId={id} run={run} busy={busy} />}
          <Panel title="Timeline">
            <ol className="space-y-3">
              {[...o.events].reverse().map((e: any) => (
                <li key={e.id} className={cx('rounded-lg px-3 py-2.5', e.isInternal ? 'bg-brand-warn-bg' : 'bg-brand-surface')}>
                  <p className="font-inter text-[11px] font-semibold text-brand-hint">
                    {e.isInternal ? 'Internal · ' : ''}
                    {new Date(e.createdAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
                  </p>
                  <p className="font-poppins text-[14px] font-semibold text-brand-black">{e.title}</p>
                  {e.note && <p className="font-inter text-[13px] text-brand-body">{e.note}</p>}
                  <StageMedia media={extras.stageMedia[e.id] ?? []} videoUrl={e.videoUrl} />
                </li>
              ))}
            </ol>
          </Panel>
          <Panel title="Items">
            <ul className="divide-y divide-brand-border">
              {o.items.map((i: any) => (
                <li key={i.id} className="flex justify-between gap-4 py-2.5 font-inter text-[13px]">
                  <span>
                    <span className="block font-semibold text-brand-black">{i.title}</span>
                    {i.description && <span className="text-xs text-brand-muted">{i.description}</span>}
                  </span>
                  <span className="shrink-0 text-right text-brand-body">
                    {i.quantity} × {money(i.unitPrice, o.currency)}
                    <span className="block font-semibold text-brand-black">{money(i.total, o.currency)}</span>
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
          <ToolsPanel orderId={id} items={(extras.request?.items ?? []).map((i) => i.name)} canManage={manage} />
          {routing && (
            <RoutingPanel
              key={id}
              orderId={id}
              routing={routing}
              service={(extras.request as { service?: { slug: string } } | null)?.service?.slug ?? null}
              canManage={manage}
              canSeeCosts={can(me, 'pricing:view_costs')}
            />
          )}
        </div>
        <div className="space-y-6">
          {manage && (
            <Panel title="Update progress">
              <div className="space-y-3">
                <Select aria-label="New status" value={upd.status} onChange={(e) => setUpd({ ...upd, status: e.target.value })}>
                  {Object.entries(STATUS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </Select>
                <Textarea
                  aria-label="Note"
                  placeholder="Note for the timeline"
                  className="min-h-[80px]"
                  value={upd.note}
                  onChange={(e) => setUpd({ ...upd, note: e.target.value })}
                />
                <label className="flex items-center gap-2 font-inter text-[13px] text-brand-body">
                  <input type="checkbox" checked={upd.internal} onChange={(e) => setUpd({ ...upd, internal: e.target.checked })} /> Internal
                  only (hidden from customer)
                </label>
                {!upd.internal && (
                  <label className="flex items-center gap-2 font-inter text-[13px] text-brand-body">
                    <input type="checkbox" checked={upd.notify} onChange={(e) => setUpd({ ...upd, notify: e.target.checked })} /> Email the
                    customer
                  </label>
                )}
                <Button
                  busy={busy === 'status'}
                  className="w-full"
                  onClick={() =>
                    run('status', async () => {
                      await api(`/orders/${id}/status`, {
                        method: 'PATCH',
                        body: { status: upd.status, note: upd.note.trim() || undefined, internal: upd.internal, notify: upd.notify },
                      });
                      setUpd({ ...upd, note: '' });
                    })
                  }
                >
                  Add update
                </Button>
              </div>
            </Panel>
          )}
          <Panel title="Payments">
            <dl className="space-y-1.5 font-inter text-[13px] text-brand-body">
              <div className="flex justify-between">
                <dt>Order total</dt>
                <dd>{money(o.grandTotal, o.currency)}</dd>
              </div>
              <div className="flex justify-between">
                <dt>Due before production</dt>
                <dd>{money(o.amountDueNow, o.currency)}</dd>
              </div>
              <div className="flex justify-between font-semibold text-brand-black">
                <dt>Received</dt>
                <dd>{money(o.amountPaid, o.currency)}</dd>
              </div>
            </dl>
            {o.payments.length > 0 && (
              <ul className="mt-3 space-y-1 border-t border-brand-border pt-3">
                {o.payments.map((p: any) => (
                  <li key={p.id} className="flex justify-between font-inter text-xs text-brand-muted">
                    <span>
                      {p.provider} · {p.method ?? '-'} · {p.status.toLowerCase()}
                      {p.reference ? ` · ${p.reference}` : ''}
                    </span>
                    <span>{money(p.amount, p.currency)}</span>
                  </li>
                ))}
              </ul>
            )}
            {can(me, 'payments:record') && outstanding > 0 && (
              <div className="mt-4 space-y-3 border-t border-brand-border pt-4">
                <p className="font-inter text-xs font-semibold text-brand-black">Record an offline payment</p>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label htmlFor="amt">Amount</Label>
                    <Input
                      id="amt"
                      type="number"
                      min={0}
                      step="0.01"
                      value={pay.amount}
                      onChange={(e) => setPay({ ...pay, amount: e.target.value })}
                    />
                  </div>
                  <div>
                    <Label htmlFor="mth">Method</Label>
                    <Select id="mth" value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>
                      <option value="bank_transfer">Bank transfer</option>
                      <option value="upi">UPI</option>
                      <option value="cheque">Cheque</option>
                      <option value="card_offline">Card (offline)</option>
                      <option value="other">Other</option>
                    </Select>
                  </div>
                </div>
                <Input
                  aria-label="Reference"
                  placeholder="UTR / reference"
                  value={pay.reference}
                  onChange={(e) => setPay({ ...pay, reference: e.target.value })}
                />
                <Button
                  variant="dark"
                  className="w-full"
                  busy={busy === 'pay'}
                  disabled={!(Number(pay.amount) > 0)}
                  onClick={() =>
                    run('pay', async () => {
                      await api(`/orders/${id}/payments`, {
                        method: 'POST',
                        body: { amount: Number(pay.amount), method: pay.method, reference: pay.reference.trim() || undefined },
                      });
                      setPay({ amount: '', method: 'bank_transfer', reference: '' });
                    })
                  }
                >
                  Record payment
                </Button>
              </div>
            )}
            {can(me, 'payments:record') && !['COMPLETED', 'CANCELLED'].includes(o.status) && (
              <TermsForm orderId={id} currency={o.currency} dueNow={o.amountDueNow} run={run} busy={busy} />
            )}
          </Panel>
          <ShipmentsPanel orderId={id} shipments={extras.shipments} canManage={manage} run={run} busy={busy} />
          <RepeatPricePanel extras={extras} currency={o.currency} mayPrice={can(me, 'quotes:approve')} run={run} busy={busy} />
        </div>
      </div>
    </>
  );
}

export default function Orders() {
  const id = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('id') : null;
  return <StaffFrame active="Orders">{() => (id ? <Detail id={id} /> : <List />)}</StaffFrame>;
}
