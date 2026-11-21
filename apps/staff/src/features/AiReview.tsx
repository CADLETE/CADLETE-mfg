import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { Button, Notice, Pill, Spinner, cx } from '@cadlete/ui';
import { date } from '@cadlete/shared';
import { Panel } from './frame';

/**
 * AI-drafted DFM review on the staff request page. Claude reads the parts'
 * measurements and the customer's answers (never the files or contact
 * details) and drafts findings; the engineer ticks the ones they agree with,
 * which become private draft findings in the engineer review above.
 */

type Finding = {
  part: string | null;
  severity: 'MUST_FIX' | 'SUGGESTION';
  title: string;
  detail: string;
  basis: string;
  confidence: 'low' | 'medium' | 'high';
};
type Review = {
  id: string;
  model: string;
  createdAt: string;
  createdBy: string | null;
  output: { summary: string; findings: Finding[]; questions: string[] };
  applied: number[];
};

export default function AiReviewPanel({
  requestId,
  canManage,
  onApplied,
}: {
  requestId: string;
  canManage: boolean;
  onApplied: () => void;
}) {
  const [state, setState] = useState<{ enabled: boolean; reviews: Review[] } | null>(null);
  const [pick, setPick] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api<{ enabled: boolean; reviews: Review[] }>(`/quote-requests/${requestId}/ai-reviews`)
        .then(setState)
        .catch(() => setState({ enabled: false, reviews: [] })),
    [requestId],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setError(null);
    setNote(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong.');
    } finally {
      setBusy(null);
    }
  }

  if (!state)
    return (
      <Panel title="AI review draft">
        <Spinner className="h-4 w-4" />
      </Panel>
    );
  const latest = state.reviews[0];
  return (
    <Panel
      title="AI review draft"
      actions={
        canManage && state.enabled ? (
          <Button
            variant={latest ? 'secondary' : 'primary'}
            className="!px-3 !py-1.5 text-xs"
            busy={busy === 'draft'}
            onClick={() =>
              run('draft', async () => {
                await api(`/quote-requests/${requestId}/ai-reviews`, { method: 'POST' });
                setPick(new Set());
                await load();
              })
            }
          >
            {latest ? 'Draft again' : 'Draft with AI'}
          </Button>
        ) : null
      }
    >
      <p className="mb-3 font-inter text-xs leading-relaxed text-brand-muted">
        Claude reads the parts&rsquo; measurements and the customer&rsquo;s answers, never the files or contact details, and drafts
        findings. Nothing reaches the customer: tick what you agree with to add it to your review as a private draft, then edit and share it
        as usual.
      </p>
      {!state.enabled && (
        <div className="mb-3">
          <Notice>AI review is not set up. Add ANTHROPIC_API_KEY to the API settings to turn it on.</Notice>
        </div>
      )}
      {error && (
        <div className="mb-3">
          <Notice kind="error">{error}</Notice>
        </div>
      )}
      {note && (
        <div className="mb-3">
          <Notice>{note}</Notice>
        </div>
      )}
      {busy === 'draft' && (
        <p className="flex items-center gap-2 font-inter text-[13px] text-brand-muted">
          <Spinner className="h-4 w-4" /> Reading the measurements. This takes up to a minute.
        </p>
      )}
      {latest && (
        <div className="space-y-4">
          <div className="rounded-lg bg-brand-surface p-3">
            <p className="font-inter text-[13px] leading-relaxed text-brand-body">{latest.output.summary}</p>
            <p className="mt-1 font-inter text-[11px] text-brand-hint">
              {latest.model} · {latest.createdBy ?? 'Staff'}, {date(latest.createdAt)}
            </p>
          </div>
          {latest.output.findings.length === 0 ? (
            <p className="font-inter text-[13px] text-brand-muted">No findings drafted.</p>
          ) : (
            <ul className="space-y-2">
              {latest.output.findings.map((f, i) => {
                const added = latest.applied.includes(i);
                return (
                  <li key={i} className={cx('rounded-lg border border-brand-border p-3', added && 'opacity-60')}>
                    <label className="flex gap-3">
                      <input
                        type="checkbox"
                        className="mt-1"
                        disabled={added || !canManage}
                        checked={added || pick.has(i)}
                        onChange={(e) =>
                          setPick((p) => {
                            const n = new Set(p);
                            if (e.target.checked) n.add(i);
                            else n.delete(i);
                            return n;
                          })
                        }
                      />
                      <span className="min-w-0">
                        <span className="flex flex-wrap items-center gap-2">
                          <Pill kind={f.severity === 'MUST_FIX' ? 'bad' : 'neutral'}>
                            {f.severity === 'MUST_FIX' ? 'Must change' : 'Suggestion'}
                          </Pill>
                          {f.part && <span className="font-inter text-xs text-brand-hint">{f.part}</span>}
                          <span className="font-inter text-[11px] text-brand-hint">{f.confidence} confidence</span>
                          {added && <Pill kind="good">added</Pill>}
                        </span>
                        <span className="mt-1 block font-poppins text-[14px] font-semibold text-brand-black">{f.title}</span>
                        <span className="mt-0.5 block whitespace-pre-wrap font-inter text-[13px] leading-relaxed text-brand-body">
                          {f.detail}
                        </span>
                        <span className="mt-1 block font-inter text-[11px] text-brand-hint">Based on: {f.basis}</span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
          {canManage && pick.size > 0 && (
            <Button
              className="!py-2 text-xs"
              busy={busy === 'apply'}
              onClick={() =>
                run('apply', async () => {
                  const r = await api<{ created: string[] }>(`/quote-requests/${requestId}/ai-reviews/${latest.id}/apply`, {
                    method: 'POST',
                    body: { indexes: [...pick] },
                  });
                  setPick(new Set());
                  setNote(`${r.created.length} added to your review as private drafts. Edit them there, then share.`);
                  await load();
                  onApplied();
                })
              }
            >
              Add {pick.size} to my review
            </Button>
          )}
          {latest.output.questions.length > 0 && (
            <div>
              <p className="mb-1 font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">
                Questions to ask the customer
              </p>
              <ul className="list-disc space-y-1 pl-5 font-inter text-[13px] text-brand-body">
                {latest.output.questions.map((q) => (
                  <li key={q}>{q}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}
