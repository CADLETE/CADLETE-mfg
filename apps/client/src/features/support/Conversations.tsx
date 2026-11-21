import { useEffect, useRef, useState } from 'react';
import type { FileDto, JobList, SupportThreadDto, SupportThreadRow, SupportTopic } from '@cadlete/shared';
import { SUPPORT_TOPIC_LABEL, bytes, date } from '@cadlete/shared';
import { Button, Card, FieldError, Input, Label, Loading, Notice, Pill, Select, Textarea, cx } from '@cadlete/ui';
import { Icon } from '@cadlete/ui/shell';
import { api, ApiError, downloadUrl, uploadFile } from '../../lib/api';
import ClientFrame from '../frame';

/**
 * Support conversations: anything that is not a question about a quotation in
 * progress. Each one is either waiting for you or with CADLETE, the same two
 * sides the job track uses.
 */

export const SUPPORT_STATE: Record<string, { label: string; cls: string }> = {
  WAITING_CUSTOMER: { label: 'Your move', cls: 'bg-brand-red text-white' },
  OPEN: { label: 'With CADLETE', cls: 'bg-brand-black text-white' },
  CLOSED: { label: 'Closed', cls: 'bg-brand-surface-2 text-brand-muted' },
};

export function SupportChip({ status }: { status: string }) {
  const s = SUPPORT_STATE[status] ?? SUPPORT_STATE.OPEN!;
  return (
    <span className={cx('inline-flex shrink-0 rounded-full px-2.5 py-1 font-inter text-[11px] font-semibold leading-none', s.cls)}>
      {s.label}
    </span>
  );
}

type Attached = { id: string; name: string; sizeBytes: number };

/** Upload button and the list of files attached to a message. */
function Attachments({ files, setFiles }: { files: Attached[]; setFiles: (f: Attached[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  return (
    <div>
      {files.length > 0 && (
        <ul className="mb-2 space-y-1">
          {files.map((f) => (
            <li
              key={f.id}
              className="flex items-center justify-between gap-3 rounded-md bg-brand-surface px-3 py-1.5 font-inter text-[13px] text-brand-body"
            >
              <span className="truncate">
                {f.name} <span className="text-brand-hint">({bytes(f.sizeBytes)})</span>
              </span>
              <button
                type="button"
                className="text-xs font-semibold text-brand-muted hover:text-brand-red"
                onClick={() => setFiles(files.filter((x) => x.id !== f.id))}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {files.length < 6 && (
        <button
          type="button"
          onClick={() => input.current?.click()}
          className="inline-flex items-center gap-1.5 font-inter text-[13px] font-semibold text-brand-red hover:underline"
        >
          <Icon name="upload" className="h-4 w-4" />
          {progress !== null ? `Uploading ${progress}%` : 'Attach photos or documents'}
        </button>
      )}
      <input
        ref={input}
        type="file"
        className="sr-only"
        aria-label="Attach a file"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (input.current) input.current.value = '';
          if (!file) return;
          setError(null);
          setProgress(0);
          try {
            const { file: dto } = (await uploadFile(file, setProgress)) as { file: FileDto };
            setFiles([...files, { id: dto.id, name: dto.name, sizeBytes: dto.sizeBytes }]);
          } catch (err) {
            setError(err instanceof ApiError ? err.message : 'Could not upload the file.');
          } finally {
            setProgress(null);
          }
        }}
      />
      {error && <FieldError>{error}</FieldError>}
    </div>
  );
}

/** Start a conversation. Opens on the home of the Support page. */
export function NewConversation({ onCreated, onCancel }: { onCreated: (id: string) => void; onCancel: () => void }) {
  const preset = new URLSearchParams(window.location.search);
  const [topic, setTopic] = useState<SupportTopic>((preset.get('topic') as SupportTopic) || 'ORDER');
  const [link, setLink] = useState(preset.get('order') ? `o:${preset.get('order')}` : preset.get('job') ? `j:${preset.get('job')}` : '');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<Attached[]>([]);
  const [jobs, setJobs] = useState<JobList['jobs']>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  useEffect(() => {
    api<JobList>('/jobs?view=all')
      .then((l) => setJobs(l.jobs.filter((j) => j.status !== 'DRAFT')))
      .catch(() => {});
  }, []);
  const orders = jobs.filter((j) => j.order);

  async function send() {
    setBusy(true);
    setError(null);
    setFields({});
    try {
      const [kind, id] = link.split(':');
      const r = await api<{ id: string }>('/support/threads', {
        method: 'POST',
        body: {
          topic,
          subject: subject.trim(),
          body: body.trim(),
          fileIds: files.map((f) => f.id),
          ...(kind === 'o' ? { orderId: id } : kind === 'j' ? { quoteRequestId: id } : {}),
        },
      });
      onCreated(r.id);
    } catch (e) {
      if (e instanceof ApiError) {
        setError(e.message);
        if (e.details) setFields(Object.fromEntries(e.details.map((d) => [d.path, d.message])));
      } else setError('Could not send your message.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-5 md:p-6">
      <h2 className="font-poppins text-[17px] font-bold text-brand-black">Ask us something</h2>
      <p className="mt-1 font-inter text-[13px] text-brand-muted">
        A real person at CADLETE replies, by email and here. We respond to every enquiry within 24 hours.
      </p>
      <div className="mt-5 space-y-4">
        {error && <Notice kind="error">{error}</Notice>}
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="s-topic">What is it about?</Label>
            <Select id="s-topic" value={topic} onChange={(e) => setTopic(e.target.value as SupportTopic)}>
              {(Object.keys(SUPPORT_TOPIC_LABEL) as SupportTopic[]).map((t) => (
                <option key={t} value={t}>
                  {SUPPORT_TOPIC_LABEL[t]}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="s-link">Which order or job? (optional)</Label>
            <Select id="s-link" value={link} onChange={(e) => setLink(e.target.value)}>
              <option value="">None in particular</option>
              {orders.length > 0 && (
                <optgroup label="Orders">
                  {orders.map((j) => (
                    <option key={j.order!.id} value={`o:${j.order!.id}`}>
                      {j.order!.reference} · {j.title}
                    </option>
                  ))}
                </optgroup>
              )}
              {jobs.length > 0 && (
                <optgroup label="Jobs">
                  {jobs.map((j) => (
                    <option key={j.id} value={`j:${j.id}`}>
                      {j.reference} · {j.title}
                    </option>
                  ))}
                </optgroup>
              )}
            </Select>
          </div>
        </div>
        {topic === 'JOB' && (
          <Notice>
            For a question about a quotation that is still being prepared, the fastest answer comes from messaging the engineer on that
            job’s page.
          </Notice>
        )}
        <div>
          <Label htmlFor="s-subject">Subject</Label>
          <Input
            id="s-subject"
            value={subject}
            maxLength={160}
            aria-invalid={!!fields.subject}
            onChange={(e) => setSubject(e.target.value)}
          />
          <FieldError>{fields.subject}</FieldError>
        </div>
        <div>
          <Label htmlFor="s-body">Message</Label>
          <Textarea id="s-body" value={body} maxLength={6000} aria-invalid={!!fields.body} onChange={(e) => setBody(e.target.value)} />
          <FieldError>{fields.body}</FieldError>
        </div>
        <Attachments files={files} setFiles={setFiles} />
        <div className="flex gap-3">
          <Button busy={busy} disabled={subject.trim().length < 3 || body.trim().length < 2} onClick={send}>
            Send
          </Button>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </div>
    </Card>
  );
}

export function ConversationList({ threads }: { threads: SupportThreadRow[] }) {
  return (
    <ul className="divide-y divide-brand-border overflow-hidden rounded-2xl border border-brand-border bg-brand-white">
      {threads.map((t) => (
        <li key={t.id}>
          <a
            href={`/support/thread/?id=${t.id}`}
            className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 hover:bg-brand-surface"
          >
            <span className="min-w-0">
              <span className="block truncate font-poppins text-[15px] font-semibold text-brand-black">{t.subject}</span>
              <span className="block truncate font-inter text-xs text-brand-hint">
                {t.reference} · {SUPPORT_TOPIC_LABEL[t.topic]}
                {t.order ? ` · ${t.order.reference}` : t.job ? ` · ${t.job.reference}` : ''} · {date(t.lastMessageAt)}
              </span>
            </span>
            <SupportChip status={t.status} />
          </a>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- one conversation

function ThreadBody() {
  const id = new URLSearchParams(window.location.search).get('id') ?? '';
  const [t, setT] = useState<SupportThreadDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<Attached[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  const load = () =>
    api<{ thread: SupportThreadDto }>(`/support/threads/${id}`)
      .then((r) => setT(r.thread))
      .catch((e) =>
        setError(e instanceof ApiError && e.status === 404 ? 'We could not find this conversation in your account.' : 'Could not load it.'),
      );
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
      setError(e instanceof ApiError ? e.message : 'Something went wrong.');
    } finally {
      setBusy(null);
    }
  }

  if (!t) return error ? <Notice kind="error">{error}</Notice> : <Loading />;
  return (
    <div className="space-y-6">
      <a href="/support/" className="block w-fit font-inter text-[13px] font-semibold text-brand-muted hover:text-brand-black">
        ← Support
      </a>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="font-inter text-xs font-semibold uppercase tracking-[0.1em] text-brand-red">{SUPPORT_TOPIC_LABEL[t.topic]}</p>
          <h1 className="font-poppins text-[24px] font-extrabold tracking-[-0.8px] text-brand-black md:text-[30px]">{t.subject}</h1>
          <p className="mt-1 font-inter text-[13px] text-brand-muted">
            {t.reference} · started {date(t.createdAt)}
            {t.order && (
              <>
                {' · '}
                <a href={`/order/?id=${t.order.id}`} className="font-semibold text-brand-black hover:underline">
                  {t.order.reference}
                </a>
              </>
            )}
            {t.job && !t.order && (
              <>
                {' · '}
                <a href={`/request/?id=${t.job.id}`} className="font-semibold text-brand-black hover:underline">
                  {t.job.reference}
                </a>
              </>
            )}
          </p>
        </div>
        <SupportChip status={t.status} />
      </div>
      {error && <Notice kind="error">{error}</Notice>}

      <ol className="space-y-3">
        {t.messages.map((m) => (
          <li
            key={m.id}
            className={cx(
              'max-w-[88%] rounded-xl px-4 py-3',
              m.fromStaff ? 'bg-brand-white ring-1 ring-brand-border' : 'ml-auto bg-brand-black text-white',
            )}
          >
            <p className={cx('font-inter text-[11px] font-semibold', m.fromStaff ? 'text-brand-hint' : 'text-white/60')}>
              {m.fromStaff ? `${m.author}, CADLETE` : m.author} ·{' '}
              {new Date(m.createdAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}
            </p>
            <p className="mt-1 whitespace-pre-wrap font-inter text-[14px] leading-relaxed">{m.body}</p>
            {m.files.length > 0 && (
              <ul className="mt-2 space-y-1">
                {m.files.map((f) => (
                  <li key={f.id}>
                    <a href={downloadUrl(f.id)} className="font-inter text-xs font-semibold underline underline-offset-2">
                      {f.name} ({bytes(f.sizeBytes)})
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>

      <Card className="p-5">
        <Label htmlFor="r-body">{t.status === 'CLOSED' ? 'Write again to reopen this conversation' : 'Reply'}</Label>
        <Textarea id="r-body" value={body} maxLength={6000} onChange={(e) => setBody(e.target.value)} />
        <div className="mt-3">
          <Attachments files={files} setFiles={setFiles} />
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <Button
            busy={busy === 'reply'}
            disabled={body.trim().length < 2}
            onClick={() =>
              run('reply', async () => {
                await api(`/support/threads/${t.id}/messages`, {
                  method: 'POST',
                  body: { body: body.trim(), fileIds: files.map((f) => f.id) },
                });
                setBody('');
                setFiles([]);
              })
            }
          >
            Send reply
          </Button>
          {t.status !== 'CLOSED' && (
            <Button
              variant="ghost"
              busy={busy === 'close'}
              onClick={() => run('close', () => api(`/support/threads/${t.id}/close`, { method: 'POST' }))}
            >
              My question is answered, close it
            </Button>
          )}
        </div>
      </Card>
      <p className="font-inter text-xs text-brand-hint">
        <Pill kind="neutral">Tip</Pill> Replies also arrive by email, so you can follow this conversation from your inbox.
      </p>
    </div>
  );
}

export function SupportThreadPage() {
  return <ClientFrame active="Support">{() => <ThreadBody />}</ClientFrame>;
}
