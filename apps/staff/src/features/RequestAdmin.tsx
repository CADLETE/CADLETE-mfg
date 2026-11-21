import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, apiBase, downloadUrl } from '../lib/api';
import { Button, Notice, Pill, Select, Spinner, Stat, Textarea, cx } from '@cadlete/ui';
import { STATUS_LABEL, bytes, date, money } from '@cadlete/shared';
import FileInspector, { readinessPill } from '@cadlete/ui/viewers';
import { JobWeightLine, PartWeightCard, weightLabel } from '@cadlete/ui/weight';
import StaffFrame, { Panel, can, useMe } from './frame';
import ReviewPanel from './ReviewPanel';
import AiReviewPanel from './AiReview';
import CostEstimates from './CostEstimates';
import { DeliveryAnswersPanel } from './Delivery';
import { statusKind } from '@cadlete/shared';
import { DeadlineChip } from './deadline';

const STATUSES = [
  'NEW',
  'NEEDS_INFO',
  'UNDER_ENGINEERING_REVIEW',
  'COSTING',
  'APPROVAL_REQUIRED',
  'QUOTE_SENT',
  'NEGOTIATION',
  'ACCEPTED',
  'REJECTED',
  'EXPIRED',
  'CONVERTED',
  'CANCELLED',
];

function Trace({ data }: { data: any }) {
  const items = data?.trace?.items ?? [];
  const outcome = data?.outcome;
  if (!items.length) return null;
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-3 gap-3">
        <Stat label="Outcome" value={outcome?.mode?.replace(/_/g, ' ').toLowerCase()} />
        <Stat label="Confidence" value={`${data.trace.confidenceScore} / 100`} />
        <Stat label="Margin" value={`${data.trace.marginPct}%`} />
      </dl>
      {items.map((it: any, i: number) => (
        <div key={it.itemId} className="rounded-lg bg-brand-surface p-3">
          <p className="font-inter text-xs font-semibold text-brand-black">
            Item {i + 1} · {it.status}
            {it.unitCost ? ` · unit cost ${money(it.unitCost, outcome?.currency)}` : ''}
          </p>
          <ul className="mt-2 space-y-1">
            {[...it.costLines, ...it.oneTime].map((l: any) => (
              <li key={l.code + l.label} className="font-inter text-[11px] leading-relaxed text-brand-muted">
                <span className="font-semibold text-brand-body">{l.label}</span> {money(l.perUnit, outcome?.currency)}: {l.basis}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {outcome?.pricingVersion && (
        <p className="font-inter text-[11px] text-brand-hint">
          Pricing rules v{outcome.pricingVersion}
          {outcome.isDemoPricing ? ' (demo data)' : ''}
        </p>
      )}
    </div>
  );
}

function Body() {
  const me = useMe();
  const id = new URLSearchParams(window.location.search).get('id') ?? '';
  const [r, setR] = useState<any>(null);
  const [staff, setStaff] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [openItem, setOpenItem] = useState<string | null>(null);
  // Bumped when AI findings are added, so the review panel reloads its list.
  const [reviewKey, setReviewKey] = useState(0);

  const load = useCallback(() => {
    api<any>(`/quote-requests/${id}`)
      .then((x) => {
        setR(x.request);
        setOpenItem((o) => o ?? x.request.items[0]?.id ?? null);
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the request.'));
  }, [id]);
  useEffect(() => {
    load();
    api<any>('/staff')
      .then((s) => setStaff(s.staff))
      .catch(() => {});
  }, [load]);

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Action failed.');
    } finally {
      setBusy(null);
    }
  }

  if (!r)
    return error ? (
      <Notice kind="error">{error}</Notice>
    ) : (
      <div className="flex items-center gap-2 font-inter text-sm text-brand-muted">
        <Spinner className="h-4 w-4" /> Loading
      </div>
    );

  const manage = can(me, 'requests:manage');
  const submitted = r.activities.find((a: any) => a.type === 'request.submitted');
  const firm = r.quotes.find((q: any) => q.versions.some((v: any) => v.kind === 'FIRM'));
  const answers = r.service.requirements.filter((f: any) => r.options?.[f.key] !== undefined);

  return (
    <>
      <a href="/" className="font-inter text-[13px] font-semibold text-brand-muted hover:text-brand-black">
        ← Requests
      </a>
      <div className="mb-6 mt-2 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-inter text-xs font-semibold uppercase tracking-[0.08em] text-brand-red">{r.service.name}</p>
          <h1 className="font-poppins text-[28px] font-extrabold tracking-[-0.8px] text-brand-black">{r.reference}</h1>
          <p className="font-inter text-[13px] text-brand-muted">
            Submitted {date(r.submittedAt)} ·{' '}
            {r.mode === 'INSTANT' ? 'Instant quote issued' : r.mode === 'MANUAL' ? 'Manual quotation' : 'Engineering review'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {!manage && <Pill kind={statusKind(r.status)}>{STATUS_LABEL[r.status] ?? r.status}</Pill>}
          {manage && (
            <>
              <Select
                aria-label="Status"
                className="!w-auto !py-2 text-[13px]"
                value={r.status}
                onChange={(e) => run('status', () => api(`/quote-requests/${id}`, { method: 'PATCH', body: { status: e.target.value } }))}
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABEL[s] ?? s}
                  </option>
                ))}
              </Select>
              <Select
                aria-label="Owner"
                className="!w-auto !py-2 text-[13px]"
                value={r.assignedTo?.id ?? ''}
                onChange={(e) =>
                  run('assign', () => api(`/quote-requests/${id}`, { method: 'PATCH', body: { assignedToId: e.target.value || null } }))
                }
              >
                <option value="">No owner</option>
                {staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </>
          )}
        </div>
      </div>
      {error && (
        <div className="mb-4">
          <Notice kind="error">{error}</Notice>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-6">
          {r.routingReason && <Notice title="Why it was routed here">{r.routingReason}</Notice>}
          <Panel title={`Parts (${r.items.length})`}>
            {r.items.length === 0 && (
              <p className="font-inter text-[13px] text-brand-muted">No parts uploaded. See the description and attachments.</p>
            )}
            <ul className="space-y-3">
              {r.items.map((it: any) => (
                <li key={it.id} className="rounded-lg border border-brand-border">
                  <button
                    type="button"
                    onClick={() => setOpenItem(openItem === it.id ? null : it.id)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
                    aria-expanded={openItem === it.id}
                  >
                    <span>
                      <span className="block font-poppins text-[14px] font-semibold text-brand-black">
                        {it.name} <span className="font-inter font-normal text-brand-hint">× {it.quantity}</span>
                        {it.revision > 1 && (
                          <span className="ml-2 font-inter text-xs font-semibold text-brand-red">revision {it.revision}</span>
                        )}
                      </span>
                      <span className="font-inter text-xs text-brand-hint">
                        {it.file ? `${it.file.name} · ${bytes(it.file.sizeBytes)}` : 'No file'}
                        {weightLabel(it.weight) ? ` · ${weightLabel(it.weight)}` : ''}
                        {Object.keys(it.configuration ?? {}).length
                          ? ` · ${Object.entries(it.configuration)
                              .filter(([k]) => k !== 'unitsConfirmed')
                              .map(([k, v]) => `${k}: ${v}`)
                              .join(', ')}`
                          : ''}
                      </span>
                      {it.note && <span className="mt-0.5 block font-inter text-xs text-brand-body">Customer note: {it.note}</span>}
                    </span>
                    {it.file && readinessPill(it.file)}
                  </button>
                  {openItem === it.id && it.file && (
                    <div className="space-y-3 border-t border-brand-border p-4">
                      <FileInspector f={it.file} weight={it.weight} />
                      <PartWeightCard weight={it.weight} />
                      <a
                        href={downloadUrl(it.file.id)}
                        className="inline-block font-inter text-xs font-semibold text-brand-red hover:underline"
                      >
                        Download original file
                      </a>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <JobWeightLine weight={r.weight} className="mt-3" />
          </Panel>

          <ReviewPanel key={reviewKey} requestId={id} parts={r.items} canManage={manage} onChanged={load} />

          <AiReviewPanel
            requestId={id}
            canManage={manage}
            onApplied={() => {
              setReviewKey((k) => k + 1);
              load();
            }}
          />

          {can(me, 'pricing:view_costs') && (
            <CostEstimates
              requestId={id}
              serviceSlug={r.service.slug}
              parts={r.items}
              answers={r.options}
              canBuild={can(me, 'quotes:build')}
            />
          )}

          {(answers.length > 0 || r.description) && (
            <Panel title="Requirements and notes">
              {answers.length > 0 && (
                <dl className="mb-4 grid gap-3 sm:grid-cols-2">
                  {answers.map((f: any) => (
                    <div key={f.key}>
                      <dt className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">{f.label}</dt>
                      <dd className="font-inter text-[14px] text-brand-black">
                        {Array.isArray(r.options[f.key])
                          ? r.options[f.key].join(', ')
                          : String(r.options[f.key] === true ? 'Yes' : r.options[f.key] === false ? 'No' : r.options[f.key])}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              {r.description && (
                <p className="whitespace-pre-wrap font-inter text-[14px] leading-relaxed text-brand-body">{r.description}</p>
              )}
            </Panel>
          )}

          {r.attachments.length > 0 && (
            <Panel title="Supporting files">
              <ul className="space-y-2">
                {r.attachments.map((a: any) => (
                  <li key={a.file?.id} className="flex items-center justify-between gap-3 font-inter text-[13px]">
                    <span className="truncate text-brand-black">
                      {a.file?.name} <span className="text-brand-hint">· {a.role}</span>
                    </span>
                    {a.file && (
                      <a href={downloadUrl(a.file.id)} className="font-semibold text-brand-red hover:underline">
                        Download
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          <Panel title="Activity">
            <ol className="space-y-3">
              {r.activities.map((a: any) => (
                <li
                  key={a.id}
                  className={cx(
                    'rounded-lg px-3 py-2.5',
                    a.type === 'note' ? 'bg-brand-warn-bg' : a.type.startsWith('message.') ? 'bg-brand-red-light' : 'bg-brand-surface',
                  )}
                >
                  <p className="font-inter text-[11px] font-semibold text-brand-hint">
                    {a.type === 'note'
                      ? 'Internal note'
                      : a.type === 'message.customer'
                        ? 'Customer message'
                        : a.type === 'message.staff'
                          ? 'Message to customer'
                          : a.type}{' '}
                    · {new Date(a.createdAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
                  </p>
                  <p className="mt-0.5 whitespace-pre-wrap font-inter text-[13px] leading-relaxed text-brand-body">{a.summary}</p>
                </li>
              ))}
            </ol>
            {manage && (
              <div className="mt-5 grid gap-4 md:grid-cols-2">
                <div>
                  <Textarea
                    aria-label="Internal note"
                    placeholder="Internal note (never shown to the customer)"
                    className="min-h-[80px]"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                  />
                  <Button
                    variant="secondary"
                    className="mt-2"
                    busy={busy === 'note'}
                    disabled={!note.trim()}
                    onClick={() =>
                      run('note', async () => {
                        await api(`/quote-requests/${id}/notes`, { method: 'POST', body: { summary: note.trim() } });
                        setNote('');
                      })
                    }
                  >
                    Add note
                  </Button>
                </div>
                <div>
                  <Textarea
                    aria-label="Message to customer"
                    placeholder="Message to the customer (emailed and shown in their account)"
                    className="min-h-[80px]"
                    value={msg}
                    onChange={(e) => setMsg(e.target.value)}
                  />
                  <Button
                    variant="dark"
                    className="mt-2"
                    busy={busy === 'msg'}
                    disabled={!msg.trim()}
                    onClick={() =>
                      run('msg', async () => {
                        await api(`/quote-requests/${id}/messages`, { method: 'POST', body: { body: msg.trim() } });
                        setMsg('');
                      })
                    }
                  >
                    Send to customer
                  </Button>
                </div>
              </div>
            )}
          </Panel>
        </div>

        <div className="space-y-6">
          <Panel title="Owner and deadlines">
            <p className="font-inter text-[13px] text-brand-body">
              {r.assignedTo ? (
                <>
                  <span className="font-semibold text-brand-black">{r.assignedTo.name}</span> owns this job from request to delivery
                  {r.ownership?.assignedAt ? ` (since ${date(r.ownership.assignedAt)})` : ''}.
                </>
              ) : (
                'Nobody owns this job yet. Choose an owner at the top of the page.'
              )}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <DeadlineChip d={r.ownership?.reply} what="Reply" />
              <DeadlineChip d={r.ownership?.quote} what="Quote" />
            </div>
          </Panel>

          <Panel title="Customer">
            {r.lead ? (
              <dl className="space-y-2 font-inter text-[13px]">
                <div>
                  <dt className="text-brand-hint">Name</dt>
                  <dd className="font-semibold text-brand-black">{r.lead.name}</dd>
                </div>
                <div>
                  <dt className="text-brand-hint">Email</dt>
                  <dd>
                    <a href={`mailto:${r.lead.email}`} className="text-brand-black underline-offset-2 hover:underline">
                      {r.lead.email}
                    </a>
                  </dd>
                </div>
                {r.lead.phone && (
                  <div>
                    <dt className="text-brand-hint">Phone</dt>
                    <dd className="text-brand-black">{r.lead.phone}</dd>
                  </div>
                )}
                {r.lead.companyName && (
                  <div>
                    <dt className="text-brand-hint">Company</dt>
                    <dd className="text-brand-black">{r.lead.companyName}</dd>
                  </div>
                )}
                <div>
                  <dt className="text-brand-hint">Country · lead status</dt>
                  <dd className="text-brand-black">
                    {r.lead.country ?? '-'} · {r.lead.status.toLowerCase()}
                  </dd>
                </div>
                {r.project && (
                  <div>
                    <dt className="text-brand-hint">Customer project</dt>
                    <dd className="text-brand-black">
                      {r.project.name}
                      {r.project.customerReference ? ` (ref ${r.project.customerReference})` : ''}
                    </dd>
                  </div>
                )}
                {r.source && (
                  <div>
                    <dt className="text-brand-hint">Source</dt>
                    <dd className="text-brand-black">
                      {r.source}
                      {r.attribution && Object.keys(r.attribution).length ? ` (${Object.values(r.attribution).join(' / ')})` : ''}
                    </dd>
                  </div>
                )}
              </dl>
            ) : (
              <p className="font-inter text-[13px] text-brand-muted">No contact details.</p>
            )}
          </Panel>

          <DeliveryAnswersPanel delivery={r.delivery ?? null} answeredAt={r.deliveryAnsweredAt ?? null} />

          <Panel
            title="Quotations"
            actions={
              can(me, 'quotes:build') && !firm && !['CONVERTED', 'CANCELLED'].includes(r.status) ? (
                <Button
                  className="!px-3 !py-1.5 text-xs"
                  busy={busy === 'firm'}
                  onClick={() =>
                    run('firm', async () => {
                      const q = await api<any>(`/quote-requests/${id}/quotes`, { method: 'POST' });
                      window.location.href = `/quote/?id=${q.quoteId}`;
                    })
                  }
                >
                  Prepare firm quote
                </Button>
              ) : null
            }
          >
            {r.quotes.length === 0 && <p className="font-inter text-[13px] text-brand-muted">No quotation yet.</p>}
            <ul className="space-y-3">
              {r.quotes.map((q: any) => {
                const v = q.versions[0];
                return (
                  <li key={q.id} className="rounded-lg border border-brand-border p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <a
                          href={`/quote/?id=${q.id}`}
                          className="font-poppins text-[14px] font-semibold text-brand-black hover:text-brand-red"
                        >
                          {q.reference}
                        </a>
                        <p className="font-inter text-xs text-brand-hint">
                          v{v.version} · {v.kind.replace(/_/g, ' ').toLowerCase()} · {v.issuedAt ? `issued ${date(v.issuedAt)}` : 'draft'}
                        </p>
                      </div>
                      <Pill kind={statusKind(q.status)}>{STATUS_LABEL[q.status] ?? q.status}</Pill>
                    </div>
                    <p className="mt-2 font-poppins text-lg font-bold text-brand-black">
                      {money(v.grandTotal, q.version?.currency ?? 'INR')}
                    </p>
                    {v.internalCostTotal && (
                      <p className="font-inter text-xs text-brand-muted">
                        Internal cost {money(v.internalCostTotal, q.version?.currency ?? 'INR')} · confidence {v.confidence.toLowerCase()}
                      </p>
                    )}
                    <a
                      href={`${apiBase()}/quotes/${q.id}/pdf`}
                      target="_blank"
                      rel="noopener"
                      className="mt-2 inline-block font-inter text-xs font-semibold text-brand-red hover:underline"
                    >
                      PDF
                    </a>
                  </li>
                );
              })}
            </ul>
          </Panel>

          {submitted?.data && (
            <Panel title="Automatic pricing attempt">
              <Trace data={submitted.data} />
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}

export default function RequestAdmin() {
  return <StaffFrame active="Requests">{() => <Body />}</StaffFrame>;
}
