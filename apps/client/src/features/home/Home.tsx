import { useEffect, useState } from 'react';
import type { HomeData } from '@cadlete/shared';
import { Card, LinkButton, Loading, Notice, PageHeader } from '@cadlete/ui';
import { Icon, type IconName } from '@cadlete/ui/shell';
import { api, ApiError } from '../../lib/api';
import ClientFrame, { type Me } from '../frame';
import { JobCard } from '../track';

/** The three kinds of work CADLETE takes on. Each opens the quote flow with its services first. */
const FAMILIES: { family: string; icon: IconName; title: string; body: string }[] = [
  { family: 'make', icon: 'factory', title: 'Make parts', body: 'Printed, machined, moulded, cast, sheet metal, packaging.' },
  { family: 'electronics', icon: 'chip', title: 'Build electronics', body: 'Bare boards, assembled boards, complete box builds.' },
  { family: 'design', icon: 'pencil', title: 'Design a product', body: 'From an idea to manufacture-ready files.' },
];

/** How an order runs, in CADLETE's own words. */
const PROCESS = [
  ['Send your files', 'We sign an NDA first if you ask for one.'],
  ['Review and quotation', 'An engineer checks the design can be made and prices it.'],
  ['Sample approval', 'You see the first sample on video, then receive it, before the run.'],
  ['Production', 'You follow each stage on the job’s track.'],
  ['Quality check', 'Parts are inspected before they are packed.'],
  ['Shipping', 'We ship worldwide. Delivery details are confirmed with you before dispatch.'],
];

function Lane({
  id,
  title,
  count,
  tone,
  more,
  empty,
  children,
}: {
  id: string;
  title: string;
  count: number;
  tone: 'you' | 'cadlete';
  more: string;
  empty: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col rounded-2xl border border-brand-border bg-brand-surface-2/60 p-3 md:p-4">
      <div className="mb-3 flex items-center justify-between gap-3 px-1">
        <h2 id={id} className="flex items-center gap-2.5 font-poppins text-[15px] font-bold text-brand-black">
          <span className={`h-2.5 w-2.5 rounded-full ${tone === 'you' ? 'bg-brand-red' : 'bg-brand-black'}`} aria-hidden="true" />
          {title}
          <span className="rounded-full bg-brand-white px-2 py-0.5 font-inter text-[12px] font-semibold text-brand-muted">{count}</span>
        </h2>
        {count > 0 && (
          <a href={more} className="font-inter text-[13px] font-semibold text-brand-red hover:underline">
            See all
          </a>
        )}
      </div>
      {count === 0 ? (
        <p className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-brand-border bg-brand-white px-5 py-10 text-center font-inter text-[13px] leading-relaxed text-brand-muted">
          {empty}
        </p>
      ) : (
        <div className="space-y-2.5">{children}</div>
      )}
    </section>
  );
}

function Body({ me }: { me: Me }) {
  const [data, setData] = useState<HomeData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resent, setResent] = useState(false);

  useEffect(() => {
    api<HomeData>('/home')
      .then(setData)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load your account.'));
  }, []);

  const company = me.companies.find((c) => !c.isPersonal);
  const welcome = new URLSearchParams(window.location.search).get('welcome');
  const first = data && data.counts.yourMove + data.counts.withCadlete + data.counts.finished + data.drafts.count === 0;

  return (
    <div className="space-y-6">
      <PageHeader
        label="Home"
        title={`Hello, ${me.user.name.split(' ')[0]}`}
        sub={company ? company.name : me.user.email}
        actions={
          <LinkButton href="/quotes/new/">
            <Icon name="plus" className="h-4 w-4" />
            Get a quote
          </LinkButton>
        }
      />

      {welcome === 'team' && (
        <Notice>Welcome to {company?.name ?? 'your team'}. You can see the company’s jobs, projects and parts from here.</Notice>
      )}
      {welcome && welcome !== 'team' && (
        <Notice>Your account is ready. We sent a link to {me.user.email} to confirm your email address.</Notice>
      )}
      {error && <Notice kind="error">{error}</Notice>}
      {!data && !error && <Loading />}

      {data?.confirmEmail && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-brand-warn-border bg-brand-warn-bg px-4 py-3">
          <Icon name="mail" className="h-[18px] w-[18px] shrink-0 text-brand-warn" />
          <p className="min-w-0 flex-1 font-inter text-[13px] leading-relaxed text-brand-warn-ink">
            <strong className="font-semibold">Confirm your email address.</strong> You need it to approve quotations and place orders.
          </p>
          {resent ? (
            <span className="font-inter text-[13px] text-brand-warn-ink">A new link is on its way.</span>
          ) : (
            <button
              type="button"
              className="font-poppins text-[13px] font-bold text-brand-warn-ink underline underline-offset-2"
              onClick={async () => {
                await api('/auth/resend-verification', { method: 'POST' });
                setResent(true);
              }}
            >
              Send the link again
            </button>
          )}
        </div>
      )}

      {data && data.support.length > 0 && (
        <a
          href={data.support.length === 1 ? `/support/thread/?id=${data.support[0]!.id}` : '/support/'}
          className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-brand-red bg-brand-white px-4 py-3 hover:bg-brand-red-light"
        >
          <Icon name="chat" className="h-[18px] w-[18px] shrink-0 text-brand-red" />
          <span className="min-w-0 flex-1 font-inter text-[13px] text-brand-body">
            <strong className="font-semibold text-brand-black">CADLETE replied</strong> to{' '}
            {data.support.length === 1 ? `“${data.support[0]!.subject}”` : `${data.support.length} of your support conversations`}.
          </span>
          <span className="inline-flex items-center gap-1.5 font-poppins text-[13px] font-bold text-brand-red">
            Read
            <Icon name="arrow" className="h-3.5 w-3.5" />
          </span>
        </a>
      )}

      {data && data.drafts.latest && (
        <a
          href={`/quotes/new/?draft=${data.drafts.latest.id}`}
          className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-brand-border bg-brand-white px-4 py-3 hover:border-brand-black"
        >
          <Icon name="pencil" className="h-[18px] w-[18px] shrink-0 text-brand-red" />
          <span className="min-w-0 flex-1 font-inter text-[13px] text-brand-body">
            <strong className="font-semibold text-brand-black">You have an unsent brief:</strong> {data.drafts.latest.title} (
            {data.drafts.latest.service.name}){data.drafts.count > 1 ? ` and ${data.drafts.count - 1} more` : ''}
          </span>
          <span className="inline-flex items-center gap-1.5 font-poppins text-[13px] font-bold text-brand-red">
            Continue
            <Icon name="arrow" className="h-3.5 w-3.5" />
          </span>
        </a>
      )}

      {data && !first && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Lane
            id="lane-you"
            title="Your move"
            tone="you"
            count={data.counts.yourMove}
            more="/jobs/?view=you"
            empty="Nothing is waiting for you. We email you the moment something is."
          >
            {data.yourMove.map((j) => (
              <JobCard key={j.id} job={j} lane="you" />
            ))}
          </Lane>
          <Lane
            id="lane-cadlete"
            title="With CADLETE"
            tone="cadlete"
            count={data.counts.withCadlete}
            more="/jobs/?view=cadlete"
            empty="We are not working on anything for you right now."
          >
            {data.withCadlete.map((j) => (
              <JobCard key={j.id} job={j} lane="cadlete" />
            ))}
          </Lane>
        </div>
      )}

      <section aria-labelledby="start">
        <h2 id="start" className="mb-3 font-poppins text-lg font-bold text-brand-black">
          {first ? 'What can we make for you?' : 'Start something new'}
        </h2>
        <div className="grid gap-3 md:grid-cols-3">
          {FAMILIES.map((f) => (
            <a
              key={f.family}
              href={`/quotes/new/?family=${f.family}`}
              className="group flex items-center gap-4 rounded-xl border border-brand-border bg-brand-white p-4 transition-colors hover:border-brand-black focus-visible:outline-2 focus-visible:outline-brand-black"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-black text-white">
                <Icon name={f.icon} className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-poppins text-[15px] font-bold text-brand-black">{f.title}</span>
                <span className="block font-inter text-[13px] leading-snug text-brand-muted">{f.body}</span>
              </span>
              <Icon name="arrow" className="h-4 w-4 shrink-0 text-brand-hint transition-colors group-hover:text-brand-red" />
            </a>
          ))}
        </div>
        {data && (data.counts.finished > 0 || data.counts.projects > 0) && (
          <p className="mt-3 font-inter text-[13px] text-brand-muted">
            Made it before?{' '}
            <a href="/parts/" className="font-semibold text-brand-red hover:underline">
              Order a part again from your library
            </a>
            {data.counts.projects > 0 && (
              <>
                {' or '}
                <a href="/projects/" className="font-semibold text-brand-red hover:underline">
                  open one of your {data.counts.projects} {data.counts.projects === 1 ? 'project' : 'projects'}
                </a>
              </>
            )}
            .
          </p>
        )}
      </section>

      <section aria-labelledby="process" className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card className="p-5 md:p-6">
          <h2 id="process" className="font-poppins text-lg font-bold text-brand-black">
            How a job runs
          </h2>
          <ol className="mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
            {PROCESS.map(([title, body], i) => (
              <li key={title} className="flex gap-3">
                <span className="w-6 shrink-0 font-poppins text-[13px] font-extrabold text-brand-red">
                  {String(i + 1).padStart(2, '0')}
                </span>
                <span>
                  <span className="block font-poppins text-[14px] font-semibold text-brand-black">{title}</span>
                  <span className="mt-0.5 block font-inter text-[13px] leading-relaxed text-brand-muted">{body}</span>
                </span>
              </li>
            ))}
          </ol>
        </Card>
        <Card className="flex flex-col justify-between gap-4 p-5 md:p-6">
          <div>
            <h2 className="font-poppins text-lg font-bold text-brand-black">Talk to an engineer</h2>
            <p className="mt-2 font-inter text-[13px] leading-relaxed text-brand-muted">
              Not sure which process fits your part, quantity and budget? We reply to every enquiry within 24 hours.
            </p>
          </div>
          <LinkButton href="/support/" variant="secondary">
            Open support
          </LinkButton>
        </Card>
      </section>
    </div>
  );
}

export default function Home() {
  return <ClientFrame active="Home">{(me) => <Body me={me} />}</ClientFrame>;
}
