import { useCallback, useEffect, useState } from 'react';
import type { StaffFindingDto } from '@cadlete/shared';
import { date } from '@cadlete/shared';
import { Button, Input, Label, Notice, Pill, Select, Textarea, cx } from '@cadlete/ui';
import { api, ApiError } from '../lib/api';
import { Panel } from './frame';

type Part = { id: string; name: string; revision: number };

const REPLY: Record<string, string> = {
  WILL_REVISE: 'Will send a revised file',
  KEEP_AS_IS: 'Keeps the design as it is',
  QUESTION: 'Asked a question',
};

function state(f: StaffFindingDto): { label: string; kind: 'neutral' | 'warn' | 'good' | 'dark' } {
  if (!f.sharedAt) return { label: 'Draft, not shared', kind: 'neutral' };
  if (f.status === 'RESOLVED') return { label: 'Resolved', kind: 'good' };
  if (f.status === 'WAIVED') return { label: 'Waived', kind: 'good' };
  if (f.awaitsYou) return { label: f.needsFile ? 'Waiting for revised file' : 'Waiting for customer', kind: 'warn' };
  return { label: 'Customer replied', kind: 'dark' };
}

/**
 * Engineer review of a job. Findings are written here as private drafts and
 * shared with the customer in one go. A shared "must change" finding holds the
 * firm quotation until it is resolved or waived.
 */
export default function ReviewPanel({
  requestId,
  parts,
  canManage,
  onChanged,
}: {
  requestId: string;
  parts: Part[];
  canManage: boolean;
  onChanged: () => void;
}) {
  const [findings, setFindings] = useState<StaffFindingDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ itemId: '', severity: 'MUST_FIX', title: '', detail: '' });
  const [closing, setClosing] = useState<{ id: string; outcome: 'RESOLVED' | 'WAIVED'; note: string } | null>(null);

  const load = useCallback(() => {
    api<{ findings: StaffFindingDto[] }>(`/quote-requests/${requestId}/findings`)
      .then((r) => setFindings(r.findings))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the review.'));
  }, [requestId]);
  useEffect(load, [load]);

  async function run(key: string, fn: () => Promise<unknown>, after?: () => void) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      after?.();
      load();
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Action failed.');
    } finally {
      setBusy(null);
    }
  }

  const list = findings ?? [];
  const drafts = list.filter((f) => !f.sharedAt);
  const holding = list.filter((f) => f.sharedAt && f.severity === 'MUST_FIX' && (f.status === 'OPEN' || f.status === 'ANSWERED'));
  const partName = (id: string | null) => parts.find((p) => p.id === id)?.name ?? 'Whole job';

  return (
    <Panel
      title={`Engineer review${list.length ? ` (${list.length})` : ''}`}
      actions={
        canManage ? (
          <div className="flex items-center gap-3">
            {drafts.length > 0 && (
              <Button
                className="!px-3 !py-1.5 !text-xs"
                busy={busy === 'share'}
                onClick={() => run('share', () => api(`/quote-requests/${requestId}/findings/share`, { method: 'POST' }))}
              >
                Share {drafts.length} with customer
              </Button>
            )}
            {!adding && (
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="font-inter text-xs font-semibold text-brand-red hover:underline"
              >
                Add finding
              </button>
            )}
          </div>
        ) : undefined
      }
    >
      {error && (
        <div className="mb-4">
          <Notice kind="error">{error}</Notice>
        </div>
      )}
      {holding.length > 0 && (
        <div className="mb-4">
          <Notice kind="warn">
            {holding.length} “must change” {holding.length === 1 ? 'finding is' : 'findings are'} open. A firm quotation cannot be issued
            until {holding.length === 1 ? 'it is' : 'they are'} resolved or waived.
          </Notice>
        </div>
      )}

      {list.length === 0 && !adding && (
        <p className="font-inter text-[13px] leading-relaxed text-brand-muted">
          No findings. Add one for anything the customer must change before the part can be made, or for advice that would lower cost or
          risk. Findings stay private until you share them.
        </p>
      )}

      <ul className="space-y-3">
        {list.map((f) => {
          const st = state(f);
          const open = f.sharedAt && (f.status === 'OPEN' || f.status === 'ANSWERED');
          return (
            <li key={f.id} className={cx('rounded-lg border p-4', f.sharedAt ? 'border-brand-border' : 'border-dashed border-brand-hint')}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-poppins text-[14px] font-semibold text-brand-black">{f.title}</p>
                  <p className="font-inter text-xs text-brand-hint">
                    {partName(f.itemId)}
                    {f.partRevision !== null && f.partRevision > f.raisedOnRevision
                      ? ` · raised on revision ${f.raisedOnRevision}, the part is now at revision ${f.partRevision}`
                      : ''}
                    {f.createdBy ? ` · ${f.createdBy}` : ''} · {date(f.createdAt)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Pill kind={f.severity === 'MUST_FIX' ? 'bad' : 'neutral'}>
                    {f.severity === 'MUST_FIX' ? 'Must change' : 'Suggestion'}
                  </Pill>
                  <Pill kind={st.kind}>{st.label}</Pill>
                </div>
              </div>
              <p className="mt-2 whitespace-pre-wrap font-inter text-[13px] leading-relaxed text-brand-body">{f.detail}</p>
              {f.reply && (
                <p className="mt-3 rounded-md bg-brand-surface px-3 py-2 font-inter text-[13px] text-brand-body">
                  <span className="font-semibold text-brand-black">Customer: {REPLY[f.reply]}.</span>
                  {f.replyNote ? ` ${f.replyNote}` : ''}
                  <span className="text-brand-hint"> {date(f.repliedAt)}</span>
                </p>
              )}
              {f.closedAt && (
                <p className="mt-2 font-inter text-xs text-brand-hint">
                  Closed {date(f.closedAt)}
                  {f.closedBy ? ` by ${f.closedBy}` : ''}
                  {f.closeNote ? `: ${f.closeNote}` : ''}
                </p>
              )}
              {canManage && !f.sharedAt && (
                <button
                  type="button"
                  disabled={busy === f.id}
                  onClick={() => run(f.id, () => api(`/findings/${f.id}`, { method: 'DELETE' }))}
                  className="mt-3 font-inter text-xs font-semibold text-brand-muted hover:text-brand-black"
                >
                  Delete draft
                </button>
              )}
              {canManage && open && closing?.id !== f.id && (
                <div className="mt-3 flex flex-wrap gap-4">
                  <button
                    type="button"
                    onClick={() => setClosing({ id: f.id, outcome: 'RESOLVED', note: '' })}
                    className="font-inter text-xs font-semibold text-brand-red hover:underline"
                  >
                    Mark resolved
                  </button>
                  <button
                    type="button"
                    onClick={() => setClosing({ id: f.id, outcome: 'WAIVED', note: '' })}
                    className="font-inter text-xs font-semibold text-brand-muted hover:text-brand-black"
                  >
                    Waive (accept the design as it is)
                  </button>
                </div>
              )}
              {closing?.id === f.id && (
                <div className="mt-3 space-y-2 rounded-md bg-brand-surface p-3">
                  <Label htmlFor={`close-${f.id}`} hint="The customer sees this note.">
                    {closing.outcome === 'RESOLVED' ? 'How was it resolved?' : 'Why is the design acceptable as it is?'}
                  </Label>
                  <Input
                    id={`close-${f.id}`}
                    value={closing.note}
                    maxLength={2000}
                    onChange={(e) => setClosing({ ...closing, note: e.target.value })}
                  />
                  <div className="flex gap-3">
                    <Button
                      variant="dark"
                      className="!px-3 !py-2 !text-xs"
                      busy={busy === f.id}
                      onClick={() =>
                        run(
                          f.id,
                          () =>
                            api(`/findings/${f.id}/close`, {
                              method: 'POST',
                              body: { outcome: closing.outcome, ...(closing.note.trim() ? { note: closing.note.trim() } : {}) },
                            }),
                          () => setClosing(null),
                        )
                      }
                    >
                      {closing.outcome === 'RESOLVED' ? 'Mark resolved' : 'Waive'}
                    </Button>
                    <Button variant="ghost" className="!px-3 !py-2 !text-xs" onClick={() => setClosing(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {adding && (
        <form
          className="mt-4 space-y-4 rounded-lg border border-brand-border bg-brand-surface p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void run(
              'add',
              () =>
                api(`/quote-requests/${requestId}/findings`, {
                  method: 'POST',
                  body: {
                    itemId: draft.itemId || null,
                    severity: draft.severity,
                    title: draft.title.trim(),
                    detail: draft.detail.trim(),
                  },
                }),
              () => {
                setDraft({ itemId: '', severity: 'MUST_FIX', title: '', detail: '' });
                setAdding(false);
              },
            );
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="f-part">About</Label>
              <Select id="f-part" value={draft.itemId} onChange={(e) => setDraft({ ...draft, itemId: e.target.value })}>
                <option value="">The whole job</option>
                {parts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="f-sev">Kind</Label>
              <Select id="f-sev" value={draft.severity} onChange={(e) => setDraft({ ...draft, severity: e.target.value })}>
                <option value="MUST_FIX">Must change before we can make it</option>
                <option value="SUGGESTION">Suggestion (customer may keep the design)</option>
              </Select>
            </div>
          </div>
          <div>
            <Label htmlFor="f-title" hint="One line the customer reads first.">
              Finding
            </Label>
            <Input id="f-title" value={draft.title} maxLength={160} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          </div>
          <div>
            <Label htmlFor="f-detail" hint="What is wrong, where on the part, and what would fix it.">
              Detail
            </Label>
            <Textarea
              id="f-detail"
              value={draft.detail}
              maxLength={4000}
              onChange={(e) => setDraft({ ...draft, detail: e.target.value })}
            />
          </div>
          <div className="flex gap-3">
            <Button
              type="submit"
              variant="dark"
              busy={busy === 'add'}
              disabled={draft.title.trim().length < 3 || draft.detail.trim().length < 3}
            >
              Save as draft
            </Button>
            <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </Panel>
  );
}
