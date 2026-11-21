import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, apiBase, downloadUrl } from '../../lib/api';
import type { JobEngineer, QuoteDto, RequestDto } from '@cadlete/shared';
import { Button, Label, LinkButton, Notice, Pill, SectionLabel, Spinner, Textarea, cx } from '@cadlete/ui';
import { ORDER_ROLES, STATUS_LABEL, bytes, date, money } from '@cadlete/shared';
import FileInspector, { readinessPill } from '@cadlete/ui/viewers';
import { JobWeightLine, PartWeightCard, weightLabel } from '@cadlete/ui/weight';
import { statusKind } from '@cadlete/shared';
import ClientFrame, { useMe, type Me } from '../frame';
import { JobTrack } from '../track';
import ReviewSection from './ReviewSection';
import DeliverySection from './DeliverySection';

type Msg = { id: string; from: 'cadlete' | 'customer'; body: string; createdAt: string };
type Full = RequestDto & { messages: Msg[] };

function QuoteCard({ q, me, onChanged }: { q: QuoteDto; me: Me; onChanged: () => void }) {
  const v = q.version!;
  const [mode, setMode] = useState<'none' | 'changes' | 'decline'>('none');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = q.status === 'SENT';
  const acceptable = open && v.kind !== 'PRELIMINARY_ESTIMATE';
  // Members prepare jobs; buyers, admins and owners confirm orders.
  const mayOrder = ORDER_ROLES.includes(me.companies[0]?.role ?? 'MEMBER');
  const [handoffNote, setHandoffNote] = useState('');
  const [handing, setHanding] = useState(false);
  const [handed, setHanded] = useState<string | null>(null);

  async function act(path: string, body: object) {
    setBusy(true);
    setError(null);
    try {
      await api(`/quotes/${q.id}/${path}`, { method: 'POST', body });
      setMode('none');
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-brand-border">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-brand-border p-6">
        <div>
          <p className="font-inter text-xs font-semibold uppercase tracking-[0.08em] text-brand-hint">
            {q.reference} · version {v.version}
          </p>
          <p className="mt-1 font-poppins text-[30px] font-extrabold leading-none tracking-[-1px] text-brand-black">
            {v.kind === 'PRELIMINARY_ESTIMATE' && v.estimateRange
              ? `${money(v.estimateRange.low, v.currency)} to ${money(v.estimateRange.high, v.currency)}`
              : money(v.grandTotal, v.currency)}
          </p>
          <p className="mt-2 font-inter text-[13px] text-brand-muted">
            {v.kind === 'PRELIMINARY_ESTIMATE' ? 'Preliminary estimate, not a binding price' : `Valid until ${date(v.validUntil)}`}
            {v.leadTimeDays ? ` · ${v.leadTimeDays} working days production` : ''}
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <Pill kind={v.kind === 'PRELIMINARY_ESTIMATE' ? 'warn' : statusKind(q.status)}>
            {v.kind === 'INSTANT' ? 'Instant quote' : v.kind === 'FIRM' ? 'Confirmed quotation' : 'Preliminary estimate'}
            {q.status !== 'SENT' ? ` · ${STATUS_LABEL[q.status] ?? q.status}` : ''}
          </Pill>
          <a
            href={`${apiBase()}/quotes/${q.id}/pdf`}
            className="font-inter text-[13px] font-semibold text-brand-black underline-offset-2 hover:underline"
          >
            Download PDF
          </a>
        </div>
      </div>
      {v.isDemoPricing && (
        <p className="border-b border-brand-border bg-brand-warn-bg px-6 py-2.5 font-inter text-xs text-brand-warn-ink">
          Demonstration pricing for testing. These are not CADLETE's real prices.
        </p>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-left">
          <thead>
            <tr className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">
              <th className="px-6 pb-2 pt-4">Item</th>
              <th className="px-3 pb-2 pt-4 text-right">Qty</th>
              <th className="px-3 pb-2 pt-4 text-right">Unit price</th>
              <th className="px-6 pb-2 pt-4 text-right">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-brand-border border-t border-brand-border">
            {v.lineItems.map((l) => (
              <tr key={l.id} className="align-top">
                <td className="px-6 py-3">
                  <p className="font-poppins text-[14px] font-semibold text-brand-black">{l.title}</p>
                  {l.description && <p className="mt-0.5 max-w-xl font-inter text-xs leading-relaxed text-brand-muted">{l.description}</p>}
                </td>
                <td className="px-3 py-3 text-right font-inter text-[14px] text-brand-body">{l.quantity}</td>
                <td className="px-3 py-3 text-right font-inter text-[14px] text-brand-body">{money(l.unitPrice, v.currency)}</td>
                <td className="px-6 py-3 text-right font-inter text-[14px] font-semibold text-brand-black">
                  {l.kind === 'DISCOUNT' ? '−' : ''}
                  {money(l.total, v.currency)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="ml-auto max-w-xs space-y-1.5 border-t border-brand-border px-6 py-4 font-inter text-[14px] text-brand-body">
        <div className="flex justify-between">
          <dt>Subtotal</dt>
          <dd>{money(v.subtotal, v.currency)}</dd>
        </div>
        {Number(v.discountTotal) > 0 && (
          <div className="flex justify-between">
            <dt>Discount</dt>
            <dd>−{money(v.discountTotal, v.currency)}</dd>
          </div>
        )}
        {Number(v.shippingTotal) > 0 && (
          <div className="flex justify-between">
            <dt>Shipping</dt>
            <dd>{money(v.shippingTotal, v.currency)}</dd>
          </div>
        )}
        {Number(v.taxTotal) > 0 && (
          <div className="flex justify-between">
            <dt>{v.taxLabel ?? 'Tax'}</dt>
            <dd>{money(v.taxTotal, v.currency)}</dd>
          </div>
        )}
        <div className="flex justify-between border-t border-brand-border pt-2 font-poppins text-base font-bold text-brand-black">
          <dt>Total</dt>
          <dd>{money(v.grandTotal, v.currency)}</dd>
        </div>
      </dl>

      {(v.assumptions.length > 0 || v.exclusions.length > 0 || v.terms) && (
        <div className="grid gap-6 border-t border-brand-border px-6 py-5 md:grid-cols-3">
          {[
            ['Assumptions', v.assumptions],
            ['Not included', v.exclusions],
            ['Terms', [v.terms, v.customerNotes].filter(Boolean) as string[]],
          ].map(([t, list]) =>
            (list as string[]).length ? (
              <div key={t as string}>
                <p className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">{t as string}</p>
                <ul className="mt-2 space-y-1.5">
                  {(list as string[]).map((x) => (
                    <li key={x} className="font-inter text-[13px] leading-relaxed text-brand-body">
                      {x}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null,
          )}
        </div>
      )}

      {q.handoff && open && (
        <p className="border-t border-brand-border bg-brand-warn-bg px-6 py-3 font-inter text-[13px] text-brand-warn-ink">
          <strong className="font-semibold">{q.handoff.by ?? 'A colleague'}</strong> asked a buyer to confirm this on {date(q.handoff.at)}
          {q.handoff.note ? `: “${q.handoff.note}”` : '.'}
        </p>
      )}

      {open && (
        <div className="border-t border-brand-border bg-brand-surface px-6 py-5">
          {error && (
            <div className="mb-4">
              <Notice kind="error">{error}</Notice>
            </div>
          )}
          {mode === 'none' && (
            <div className="flex flex-wrap items-center gap-3">
              {acceptable &&
                mayOrder &&
                (me.user.emailVerified ? (
                  <LinkButton href={`/confirm/?quote=${q.id}`}>Approve and confirm order</LinkButton>
                ) : (
                  <Button disabled>Approve and confirm order</Button>
                ))}
              {acceptable && !mayOrder && !handing && <Button onClick={() => setHanding(true)}>Ask a buyer to confirm</Button>}
              <Button variant="secondary" onClick={() => setMode('changes')}>
                Request changes
              </Button>
              <Button variant="ghost" onClick={() => setMode('decline')}>
                Decline
              </Button>
              {!acceptable && (
                <p className="w-full font-inter text-[13px] text-brand-muted">
                  An engineer will confirm this estimate before it can be approved.
                </p>
              )}
              {handing && (
                <div className="w-full space-y-3">
                  <Label htmlFor={`ho-${q.id}`}>Note for your buyer (optional)</Label>
                  <Textarea
                    id={`ho-${q.id}`}
                    className="min-h-[70px]"
                    value={handoffNote}
                    maxLength={1000}
                    onChange={(e) => setHandoffNote(e.target.value)}
                  />
                  <div className="flex gap-3">
                    <Button
                      busy={busy}
                      onClick={async () => {
                        setBusy(true);
                        setError(null);
                        try {
                          const r = await api<{ notified: number }>(`/quotes/${q.id}/handoff`, {
                            method: 'POST',
                            body: handoffNote.trim() ? { note: handoffNote.trim() } : {},
                          });
                          setHanded(`We emailed ${r.notified} ${r.notified === 1 ? 'person' : 'people'} who can confirm orders.`);
                          setHanding(false);
                          onChanged();
                        } catch (e) {
                          setError(e instanceof ApiError ? e.message : 'Something went wrong.');
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      Send to buyers
                    </Button>
                    <Button variant="ghost" onClick={() => setHanding(false)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              )}
              {handed && <p className="w-full font-inter text-[13px] text-brand-ok">{handed}</p>}
              {acceptable && !me.user.emailVerified && mayOrder && (
                <p className="w-full font-inter text-[13px] text-brand-warn-ink">
                  Confirm your email address to approve this quotation. We sent you a link when you created your account.
                </p>
              )}
            </div>
          )}
          {(mode === 'changes' || mode === 'decline') && (
            <div className="space-y-3">
              <Label htmlFor="msg">{mode === 'changes' ? 'What should change?' : 'Reason (optional)'}</Label>
              <Textarea id="msg" value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} />
              <div className="flex gap-3">
                <Button
                  variant={mode === 'decline' ? 'dark' : 'primary'}
                  busy={busy}
                  disabled={mode === 'changes' && text.trim().length < 3}
                  onClick={() =>
                    act(
                      mode === 'changes' ? 'request-changes' : 'reject',
                      mode === 'changes' ? { message: text.trim() } : text.trim() ? { reason: text.trim() } : {},
                    )
                  }
                >
                  {mode === 'changes' ? 'Send to engineer' : 'Decline quotation'}
                </Button>
                <Button variant="ghost" onClick={() => setMode('none')}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Messages({ requestId, messages, onSent }: { requestId: string; messages: Msg[]; onSent: () => void }) {
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <section>
      <h2 className="mb-3 font-poppins text-lg font-bold text-brand-black">Messages</h2>
      {messages.length === 0 && (
        <p className="mb-4 font-inter text-[13px] text-brand-muted">Questions about your request? Write to the engineer here.</p>
      )}
      <ul className="mb-4 space-y-3">
        {messages.map((m) => (
          <li
            key={m.id}
            className={cx(
              'max-w-[85%] rounded-xl px-4 py-3',
              m.from === 'cadlete' ? 'bg-brand-surface' : 'ml-auto bg-brand-black text-white',
            )}
          >
            <p className={cx('font-inter text-[11px] font-semibold', m.from === 'cadlete' ? 'text-brand-hint' : 'text-white/60')}>
              {m.from === 'cadlete' ? 'CADLETE engineer' : 'You'} · {date(m.createdAt)}
            </p>
            <p className="mt-1 whitespace-pre-wrap font-inter text-[14px] leading-relaxed">{m.body}</p>
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex-1">
          <Label htmlFor="newmsg">New message</Label>
          <Textarea id="newmsg" className="min-h-[80px]" value={body} onChange={(e) => setBody(e.target.value)} maxLength={4000} />
        </div>
        <Button
          variant="dark"
          busy={busy}
          disabled={!body.trim()}
          onClick={async () => {
            setBusy(true);
            try {
              await api(`/quote-requests/${requestId}/messages`, { method: 'POST', body: { body: body.trim() } });
              setBody('');
              onSent();
            } finally {
              setBusy(false);
            }
          }}
        >
          Send
        </Button>
      </div>
    </section>
  );
}

/** The named DFM engineer who owns the job, from quote to delivery. */
function EngineerCard({ engineer, submitted }: { engineer: JobEngineer | null | undefined; submitted: boolean }) {
  if (!submitted) return null;
  if (!engineer)
    return (
      <div className="rounded-2xl border border-dashed border-brand-border px-5 py-4 font-inter text-[13px] text-brand-muted">
        We are choosing the engineer for this job. Their name and contact details will appear here.
      </div>
    );
  const initials = engineer.name
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-brand-border bg-brand-white px-5 py-4">
      <span
        aria-hidden="true"
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-red-light font-poppins text-sm font-bold text-brand-red"
      >
        {initials}
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">
          {engineer.covering ? 'Covering while your engineer is away' : 'Your engineer for this job'}
        </p>
        <p className="font-poppins text-[15px] font-bold text-brand-black">
          {engineer.name} <span className="font-inter text-[13px] font-normal text-brand-muted">· {engineer.title}</span>
        </p>
        <p className="font-inter text-xs text-brand-muted">Your contact from quote to delivery.</p>
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 font-inter text-[13px] font-semibold">
        <a href={`mailto:${engineer.email}`} className="text-brand-black hover:text-brand-red">
          {engineer.email}
        </a>
        {engineer.phone && (
          <a href={`tel:${engineer.phone.replace(/[^+\d]/g, '')}`} className="text-brand-black hover:text-brand-red">
            {engineer.phone}
          </a>
        )}
      </div>
    </div>
  );
}

function Body() {
  const me = useMe();
  const id = new URLSearchParams(window.location.search).get('id') ?? '';
  const [r, setR] = useState<Full | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(() => {
    api<{ request: Full }>(`/quote-requests/${id}`)
      .then((x) => {
        setR(x.request);
        setOpen((o) => o ?? x.request.items[0]?.id ?? null);
      })
      .catch((e) =>
        setError(
          e instanceof ApiError && e.status === 404 ? 'We could not find this request in your account.' : 'Could not load this request.',
        ),
      );
  }, [id]);
  useEffect(load, [load]);

  if (error) return <Notice kind="error">{error}</Notice>;
  if (!r)
    return (
      <div className="flex items-center gap-2 font-inter text-sm text-brand-muted">
        <Spinner className="h-4 w-4" /> Loading
      </div>
    );

  return (
    <div className="space-y-10">
      <div className="space-y-5">
        <a href="/jobs/" className="block w-fit font-inter text-[13px] font-semibold text-brand-muted hover:text-brand-black">
          ← Jobs
        </a>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <SectionLabel>{r.service.name}</SectionLabel>
            <h1 className="font-poppins text-[26px] font-extrabold tracking-[-1px] text-brand-black md:text-[32px]">
              {r.items.length === 0
                ? r.service.name
                : r.items.length === 1
                  ? r.items[0]!.name
                  : `${r.items[0]!.name} and ${r.items.length - 1} more`}
            </h1>
            <p className="mt-1 font-inter text-[14px] text-brand-muted">
              {r.reference} · sent {date(r.submittedAt)}
              {r.project && (
                <>
                  {' · '}
                  <a href={`/project/?id=${r.project.id}`} className="font-semibold text-brand-black hover:text-brand-red hover:underline">
                    {r.project.name}
                  </a>
                </>
              )}
            </p>
          </div>
          {r.order && (
            <a
              href={`/order/?id=${r.order.id}`}
              className="inline-flex rounded-md bg-brand-black px-5 py-3 font-poppins text-sm font-bold text-white hover:bg-brand-dark-hover"
            >
              Open order {r.order.reference}
            </a>
          )}
        </div>
        <JobTrack track={r.track} />
        <EngineerCard engineer={r.engineer} submitted={!!r.submittedAt} />
      </div>

      <ReviewSection request={r} onChanged={load} />

      {r.quotes.map((q) => q.version && <QuoteCard key={q.id} q={q} me={me} onChanged={load} />)}

      {r.submittedAt && (
        <DeliverySection
          requestId={r.id}
          delivery={r.delivery}
          answeredAt={r.deliveryAnsweredAt}
          closed={['CONVERTED', 'CANCELLED'].includes(r.status)}
          onSaved={load}
        />
      )}

      {r.items.length > 0 && (
        <section>
          <h2 className="mb-3 font-poppins text-lg font-bold text-brand-black">Parts</h2>
          <ul className="divide-y divide-brand-border rounded-2xl border border-brand-border">
            {r.items.map((it) => (
              <li key={it.id}>
                <button
                  type="button"
                  aria-expanded={open === it.id}
                  onClick={() => setOpen(open === it.id ? null : it.id)}
                  className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left"
                >
                  <span>
                    <span className="block font-poppins text-[15px] font-semibold text-brand-black">{it.name}</span>
                    <span className="font-inter text-xs text-brand-hint">
                      Quantity {it.quantity.toLocaleString('en-GB')}
                      {it.file ? ` · ${it.file.name}` : ''}
                      {it.revision > 1 ? ` · revision ${it.revision}` : ''}
                      {weightLabel(it.weight) ? ` · ${weightLabel(it.weight)}` : ''}
                      {it.note ? ` · ${it.note}` : ''}
                    </span>
                  </span>
                  {it.file && readinessPill(it.file)}
                </button>
                {open === it.id && it.file && (
                  <div className="grid grid-cols-[minmax(0,1fr)] gap-5 border-t border-brand-border p-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                    <FileInspector f={it.file} weight={it.weight} />
                    <PartWeightCard weight={it.weight} className="self-start" />
                  </div>
                )}
              </li>
            ))}
          </ul>
          <JobWeightLine weight={r.weight} className="mt-3" />
        </section>
      )}

      {r.attachments.length > 0 && (
        <section>
          <h2 className="mb-3 font-poppins text-lg font-bold text-brand-black">Supporting files</h2>
          <ul className="space-y-2">
            {r.attachments.map((a) => (
              <li key={a.file.id} className="flex items-center justify-between gap-4 rounded-lg border border-brand-border px-4 py-3">
                <span className="truncate font-inter text-sm text-brand-black">
                  {a.file.name}{' '}
                  <span className="text-brand-hint">
                    · {bytes(a.file.sizeBytes)}
                    {a.role === 'superseded' ? ' · earlier revision, replaced' : ''}
                  </span>
                </span>
                <a href={downloadUrl(a.file.id)} className="font-inter text-xs font-semibold text-brand-red hover:underline">
                  Download
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      {r.description && (
        <section>
          <h2 className="mb-2 font-poppins text-lg font-bold text-brand-black">Your notes</h2>
          <p className="whitespace-pre-wrap font-inter text-[14px] leading-relaxed text-brand-body">{r.description}</p>
        </section>
      )}

      <Messages requestId={r.id} messages={r.messages} onSent={load} />
    </div>
  );
}

export default function RequestDetail() {
  return <ClientFrame active="Jobs">{() => <Body />}</ClientFrame>;
}
