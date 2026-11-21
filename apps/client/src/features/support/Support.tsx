import { useEffect, useState } from 'react';
import type { JobList, JobRow, SupportThreadRow } from '@cadlete/shared';
import { Button, Card, PageHeader, cx } from '@cadlete/ui';
import { ConversationList, NewConversation } from './Conversations';
import { Icon, type IconName } from '@cadlete/ui/shell';
import { api } from '../../lib/api';
import ClientFrame from '../frame';

/** CADLETE's public contact details (the same ones printed on quotations). */
const CONTACT: { icon: IconName; title: string; value: string; href: string; note: string }[] = [
  {
    icon: 'mail',
    title: 'Email',
    value: 'info@cadletedesigns.com',
    href: 'mailto:info@cadletedesigns.com',
    note: 'We respond to every enquiry within 24 hours. A real engineer reads your message.',
  },
  {
    icon: 'phone',
    title: 'Phone and WhatsApp',
    value: '+91 83202 11773',
    href: 'https://wa.me/918320211773',
    note: 'Monday to Friday 10:00 to 19:00, Saturday 11:00 to 18:00, India time.',
  },
];

const OFFICES = [
  ['Design studio', 'A-106, Sun South Street, South Bopal, Ahmedabad 380058, India'],
  ['Production', '404, Sanskar Heights, 150 ft Ring Road, Rajkot 360005, India'],
  ['Europe', 'Hermannstraße 11, 71634 Ludwigsburg, Germany'],
];

const FAQ: [string, string][] = [
  [
    'What is the difference between an instant quote, an estimate and an engineer quote?',
    'An instant quote is a price worked out from your file that you can approve straight away. A preliminary estimate is a range that an engineer still has to confirm, so it cannot be approved yet. An engineer quote is prepared by hand for jobs that cannot be priced reliably from the file alone, such as tooling, assemblies and design work.',
  ],
  [
    'Is the instant price final?',
    'It is calculated from your file and our published rates. Before production an engineer checks that the part can be made as drawn. If anything needs to change, we tell you before you pay.',
  ],
  [
    'Which files can I upload?',
    'STL, OBJ, 3MF, STEP and IGES models, DXF drawings, and a ZIP of Gerber and drill files. PDF drawings, BOM spreadsheets, photos and native CAD files are accepted for engineer review. Each service lists its own formats on the upload step.',
  ],
  [
    'Why are tooling and parts quoted separately?',
    'A mould or a die is made once and then produces every part. Showing it as its own line lets you see the one-time cost and the price per part, and compare a prototype tool with a production tool.',
  ],
  [
    'Are my files kept confidential?',
    'Files are stored privately and are opened only by you and the CADLETE engineers working on your request. Tick the NDA box on any request and we send a non-disclosure agreement for signature before discussing your design.',
  ],
  [
    'Do prices include shipping and taxes?',
    'Shipping is confirmed before you pay. Taxes are shown when they can be worked out from your billing country; otherwise they are confirmed on the final quotation.',
  ],
  [
    'How do I order the same part again?',
    'Open Parts. A part with an agreed repeat price can be ordered again straight away. For any other part choose Quote again: the file and its options are copied into a new request, priced at today’s rates.',
  ],
  [
    'Can my colleagues use the same account?',
    'Yes. An owner or admin invites them from the Team page. Everyone on the account sees the company’s jobs; buyers, admins and owners can confirm orders, and members can ask a buyer to confirm one.',
  ],
];

function Body() {
  const [waiting, setWaiting] = useState<JobRow[]>([]);
  const [threads, setThreads] = useState<SupportThreadRow[] | null>(null);
  const [tab, setTab] = useState<'open' | 'closed'>('open');
  const [asking, setAsking] = useState(() => new URLSearchParams(window.location.search).has('new'));
  useEffect(() => {
    api<{ threads: SupportThreadRow[] }>('/support/threads')
      .then((r) => setThreads(r.threads))
      .catch(() => setThreads([]));
  }, []);
  useEffect(() => {
    api<JobList>('/jobs?view=you')
      .then((l) => setWaiting(l.jobs.filter((j) => j.track.move === 'answer' || j.track.move === 'revise')))
      .catch(() => {});
  }, []);

  return (
    <div className="space-y-6">
      <PageHeader
        label="Support"
        title="Support"
        sub="Ask about an order, an invoice, a delivery or your account. For a quotation still being prepared, message the engineer on that job’s page."
        actions={
          !asking ? (
            <Button onClick={() => setAsking(true)}>
              <Icon name="chat" className="h-4 w-4" />
              Ask us something
            </Button>
          ) : undefined
        }
      />

      {asking && (
        <NewConversation
          onCreated={(id) => {
            window.location.href = `/support/thread/?id=${id}`;
          }}
          onCancel={() => setAsking(false)}
        />
      )}

      {threads && threads.length > 0 && (
        <section aria-labelledby="conv">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 id="conv" className="font-poppins text-lg font-bold text-brand-black">
              Your conversations
            </h2>
            <div className="flex gap-2" role="tablist" aria-label="Conversations">
              {(['open', 'closed'] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  role="tab"
                  aria-selected={tab === v}
                  onClick={() => setTab(v)}
                  className={cx(
                    'rounded-full border px-3 py-1 font-inter text-[13px] font-semibold',
                    tab === v
                      ? 'border-brand-black bg-brand-black text-white'
                      : 'border-brand-border bg-brand-white text-brand-body hover:border-brand-black',
                  )}
                >
                  {v === 'open' ? 'Open' : 'Closed'} (
                  {threads.filter((t) => (v === 'open' ? t.status !== 'CLOSED' : t.status === 'CLOSED')).length})
                </button>
              ))}
            </div>
          </div>
          {threads.some((t) => (tab === 'open' ? t.status !== 'CLOSED' : t.status === 'CLOSED')) ? (
            <ConversationList threads={threads.filter((t) => (tab === 'open' ? t.status !== 'CLOSED' : t.status === 'CLOSED'))} />
          ) : (
            <p className="rounded-xl border border-dashed border-brand-border px-5 py-6 font-inter text-[13px] text-brand-muted">
              {tab === 'open' ? 'No open conversations.' : 'No closed conversations yet.'}
            </p>
          )}
        </section>
      )}

      {waiting.length > 0 && (
        <Card>
          <h2 className="border-b border-brand-border px-5 py-3 font-poppins text-[15px] font-bold text-brand-black">
            Engineers waiting for your answer
          </h2>
          <ul className="divide-y divide-brand-border">
            {waiting.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-4 px-5 py-3.5">
                <span className="font-inter text-[14px] text-brand-body">
                  <span className="font-poppins font-semibold text-brand-black">{r.reference}</span> · {r.service.name}
                </span>
                <a
                  href={`/request/?id=${r.id}`}
                  className="inline-flex items-center gap-1.5 font-poppins text-[13px] font-bold text-brand-red hover:underline"
                >
                  Answer
                  <Icon name="arrow" className="h-3.5 w-3.5" />
                </a>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {CONTACT.map((c) => (
          <Card key={c.title} className="flex gap-4 p-5">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand-red-light text-brand-red">
              <Icon name={c.icon} className="h-5 w-5" />
            </span>
            <span className="min-w-0">
              <span className="block font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">{c.title}</span>
              <a
                href={c.href}
                className="font-poppins text-[17px] font-bold text-brand-black hover:text-brand-red"
                {...(c.href.startsWith('http') ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
              >
                {c.value}
              </a>
              <span className="mt-1 block font-inter text-[13px] leading-relaxed text-brand-muted">{c.note}</span>
            </span>
          </Card>
        ))}
      </div>

      <section aria-labelledby="faq">
        <h2 id="faq" className="mb-3 font-poppins text-lg font-bold text-brand-black">
          Common questions
        </h2>
        <Card className="divide-y divide-brand-border">
          {FAQ.map(([q, a]) => (
            <details key={q} className="group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 font-poppins text-[15px] font-semibold text-brand-black [&::-webkit-details-marker]:hidden">
                {q}
                <svg
                  className="h-4 w-4 shrink-0 text-brand-muted transition-transform group-open:rotate-180"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                >
                  <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </summary>
              <p className="max-w-3xl px-5 pb-5 font-inter text-[14px] leading-relaxed text-brand-body">{a}</p>
            </details>
          ))}
        </Card>
      </section>

      <section aria-labelledby="offices">
        <h2 id="offices" className="mb-3 font-poppins text-lg font-bold text-brand-black">
          Offices
        </h2>
        <dl className="grid gap-4 md:grid-cols-3">
          {OFFICES.map(([name, address]) => (
            <Card key={name} className="p-5">
              <dt className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">{name}</dt>
              <dd className="mt-1 font-inter text-[14px] leading-relaxed text-brand-body">{address}</dd>
            </Card>
          ))}
        </dl>
      </section>
    </div>
  );
}

export default function Support() {
  return <ClientFrame active="Support">{() => <Body />}</ClientFrame>;
}
