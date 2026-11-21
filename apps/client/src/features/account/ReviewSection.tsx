import { useRef, useState } from 'react';
import type { FileDto, RequestDto, ReviewFindingDto } from '@cadlete/shared';
import { date } from '@cadlete/shared';
import { Button, Label, Notice, Pill, Textarea, cx } from '@cadlete/ui';
import { api, ApiError, uploadFile } from '../../lib/api';

/**
 * The engineer's review of a job, as the customer sees it. Points that must
 * change come first; each one can be answered here, and a revised file can be
 * sent for the part it is about.
 */

const REPLY_TEXT: Record<string, string> = {
  WILL_REVISE: 'You said you will send a revised file.',
  KEEP_AS_IS: 'You are keeping the design as it is.',
  QUESTION: 'You asked the engineer about this.',
};

/** Waits until an uploaded file has been measured, so the revision is accepted first time. */
async function whenMeasured(fileId: string): Promise<FileDto> {
  for (let i = 0; i < 80; i++) {
    const { file } = await api<{ file: FileDto }>(`/files/${fileId}`);
    if (file.status !== 'QUEUED' && file.status !== 'PROCESSING') return file;
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error('The file is taking longer than usual to measure. Please try again in a minute.');
}

function Finding({ f, request, onChanged }: { f: ReviewFindingDto; request: RequestDto; onChanged: () => void }) {
  const part = request.items.find((i) => i.id === f.itemId);
  const [asking, setAsking] = useState<null | 'QUESTION' | 'KEEP_AS_IS'>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const closed = f.status === 'RESOLVED' || f.status === 'WAIVED';
  const must = f.severity === 'MUST_FIX';

  async function reply(kind: 'WILL_REVISE' | 'KEEP_AS_IS' | 'QUESTION', text?: string) {
    setBusy(kind);
    setError(null);
    try {
      await api(`/quote-requests/${request.id}/findings/${f.id}/reply`, {
        method: 'POST',
        body: { reply: kind, ...(text?.trim() ? { note: text.trim() } : {}) },
      });
      setAsking(null);
      setNote('');
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not send your answer.');
    } finally {
      setBusy(null);
    }
  }

  async function sendRevision(file: File) {
    if (!part) return;
    setBusy('file');
    setError(null);
    setProgress(0);
    try {
      const { file: up } = (await uploadFile(file, setProgress)) as { file: FileDto };
      setProgress(null);
      await whenMeasured(up.id);
      // Saying "I will revise" and sending the file are one step for the customer.
      if (f.reply !== 'WILL_REVISE') {
        await api(`/quote-requests/${request.id}/findings/${f.id}/reply`, { method: 'POST', body: { reply: 'WILL_REVISE' } });
      }
      await api(`/quote-requests/${request.id}/items/${part.id}/revision`, { method: 'POST', body: { fileId: up.id } });
      onChanged();
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : 'Could not send the revised file.');
    } finally {
      setBusy(null);
      setProgress(null);
    }
  }

  return (
    <li className={cx('rounded-xl border bg-brand-white p-5', must && !closed ? 'border-brand-red' : 'border-brand-border')}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-poppins text-[15px] font-semibold text-brand-black">{f.title}</p>
          <p className="font-inter text-xs text-brand-hint">
            {part ? part.name : 'About the whole job'} · raised {date(f.sharedAt)}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Pill kind={must ? 'bad' : 'neutral'}>{must ? 'Must change' : 'Suggestion'}</Pill>
          {closed && <Pill kind="good">{f.status === 'WAIVED' ? 'Accepted as designed' : 'Resolved'}</Pill>}
          {!closed && !f.awaitsYou && <Pill kind="dark">With the engineer</Pill>}
        </div>
      </div>
      <p className="mt-3 whitespace-pre-wrap font-inter text-[14px] leading-relaxed text-brand-body">{f.detail}</p>

      {f.reply && !closed && (
        <p className="mt-3 rounded-md bg-brand-surface px-3 py-2 font-inter text-[13px] text-brand-body">
          <span className="font-semibold text-brand-black">{REPLY_TEXT[f.reply]}</span>
          {f.replyNote ? ` “${f.replyNote}”` : ''}
        </p>
      )}
      {closed && f.closeNote && (
        <p className="mt-3 rounded-md bg-brand-ok-bg px-3 py-2 font-inter text-[13px] text-brand-body">
          <span className="font-semibold text-brand-black">Engineer:</span> {f.closeNote}
        </p>
      )}

      {error && (
        <div className="mt-3">
          <Notice kind="error">{error}</Notice>
        </div>
      )}

      {!closed && (f.awaitsYou || f.reply === 'QUESTION') && (
        <div className="mt-4 border-t border-brand-border pt-4">
          {asking ? (
            <div className="space-y-3">
              <Label htmlFor={`note-${f.id}`}>
                {asking === 'QUESTION' ? 'Your question for the engineer' : 'Anything the engineer should know? (optional)'}
              </Label>
              <Textarea
                id={`note-${f.id}`}
                className="min-h-[80px]"
                value={note}
                maxLength={2000}
                onChange={(e) => setNote(e.target.value)}
              />
              <div className="flex flex-wrap gap-3">
                <Button
                  variant="dark"
                  busy={busy === asking}
                  disabled={asking === 'QUESTION' && note.trim().length < 3}
                  onClick={() => reply(asking, note)}
                >
                  {asking === 'QUESTION' ? 'Send question' : 'Keep my design'}
                </Button>
                <Button variant="ghost" onClick={() => setAsking(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              {part && (
                <>
                  <Button busy={busy === 'file'} onClick={() => input.current?.click()}>
                    {progress !== null ? `Uploading ${progress}%` : busy === 'file' ? 'Measuring the file' : 'Send a revised file'}
                  </Button>
                  <input
                    ref={input}
                    type="file"
                    className="sr-only"
                    aria-label={`Revised file for ${part.name}`}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (input.current) input.current.value = '';
                      if (file) void sendRevision(file);
                    }}
                  />
                </>
              )}
              {!must && f.reply !== 'KEEP_AS_IS' && (
                <Button variant="secondary" onClick={() => setAsking('KEEP_AS_IS')}>
                  Keep my design
                </Button>
              )}
              <Button variant="ghost" onClick={() => setAsking('QUESTION')}>
                Ask about this
              </Button>
            </div>
          )}
          {must && part && !asking && (
            <p className="mt-3 font-inter text-xs leading-relaxed text-brand-hint">
              The quantity, options and notes of {part.name} stay as they are. Only the file is replaced, and the earlier file is kept on
              record.
            </p>
          )}
        </div>
      )}
    </li>
  );
}

export default function ReviewSection({ request, onChanged }: { request: RequestDto; onChanged: () => void }) {
  const list = request.review;
  if (list.length === 0) return null;
  const order = (f: ReviewFindingDto) => (f.status === 'RESOLVED' || f.status === 'WAIVED' ? 2 : f.severity === 'MUST_FIX' ? 0 : 1);
  const sorted = [...list].sort((a, b) => order(a) - order(b));
  const mustOpen = list.filter((f) => f.severity === 'MUST_FIX' && f.awaitsYou).length;
  const open = list.filter((f) => f.status === 'OPEN' || f.status === 'ANSWERED').length;
  return (
    <section id="review" aria-labelledby="review-h" className="scroll-mt-24">
      <h2 id="review-h" className="font-poppins text-lg font-bold text-brand-black">
        Engineer’s review
      </h2>
      <p className="mb-4 mt-1 max-w-3xl font-inter text-[14px] leading-relaxed text-brand-muted">
        {mustOpen > 0
          ? `Our engineer found ${mustOpen} ${mustOpen === 1 ? 'point' : 'points'} that must change before we can make this. Your quotation follows once ${mustOpen === 1 ? 'it is' : 'they are'} settled.`
          : open > 0
            ? 'Our engineer looked at your design. Nothing here stops the job; answer when it suits you.'
            : 'Every point of the review is settled.'}
      </p>
      <ul className="space-y-3">
        {sorted.map((f) => (
          <Finding key={f.id} f={f} request={request} onChanged={onChanged} />
        ))}
      </ul>
    </section>
  );
}
