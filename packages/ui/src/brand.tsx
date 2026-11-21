import { TRACK_LABEL, TRACK_STOPS } from '@cadlete/shared';
import { cx } from './components';

/**
 * The CADLETE Manufacturing lockup: the real cube artwork (each app serves it
 * from /brand/cadlete-cube.webp), a hairline divider, then a two-line wordmark:
 * CADLETE, and MANUFACTURING in red beneath it at the same width. The owner
 * asked for the full word and an elegant lockup (2026-11-21).
 *
 * The wordmark is SVG text: both lines have the same textLength, so the
 * browser spreads each word's letter-spacing evenly to exactly that width and
 * the two lines start and end on the same edges at every size. Same family as
 * the CADLETE Designs lockup (reference artwork in docs/brand/), without the
 * side rules, which the longer word leaves no room for.
 */

const SIZES = {
  /** For narrow places with a tag after the wordmark (the console sidebars). */
  xs: { cube: 'h-7 w-7', gap: 'gap-2.5', divider: 'h-6', word: 'h-[20px]' },
  sm: { cube: 'h-8 w-8', gap: 'gap-3', divider: 'h-7', word: 'h-[25px]' },
  md: { cube: 'h-11 w-11', gap: 'gap-4', divider: 'h-10', word: 'h-[35px]' },
  lg: { cube: 'h-16 w-16', gap: 'gap-5', divider: 'h-14', word: 'h-[50px]' },
} as const;

/**
 * Wordmark geometry in SVG units. Poppins caps are about 0.7 em tall:
 * CADLETE (160 units) has caps from y 1 to 113; MANUFACTURING (72 units) has
 * caps from y 158 to 208. Both lines are set to WIDTH.
 */
const WORD = { width: 1000, height: 210, main: { size: 160, y: 113 }, sub: { size: 72, y: 208 } };

function Wordmark({ dark, className }: { dark: boolean; className?: string }) {
  return (
    <svg
      viewBox={`0 0 ${WORD.width} ${WORD.height}`}
      className={cx('block w-auto shrink-0 overflow-visible', className)}
      aria-hidden="true"
      focusable="false"
    >
      <text
        x="0"
        y={WORD.main.y}
        textLength={WORD.width}
        lengthAdjust="spacing"
        fontFamily="Poppins, sans-serif"
        fontWeight={600}
        fontSize={WORD.main.size}
        fill={dark ? '#FFFFFF' : 'var(--black)'}
      >
        CADLETE
      </text>
      <text
        x="0"
        y={WORD.sub.y}
        textLength={WORD.width}
        lengthAdjust="spacing"
        fontFamily="Poppins, sans-serif"
        fontWeight={600}
        fontSize={WORD.sub.size}
        fill="var(--red)"
      >
        MANUFACTURING
      </text>
    </svg>
  );
}

export function BrandCube({
  className,
  glow,
  src = '/brand/cadlete-cube.webp',
}: {
  className?: string;
  glow?: 'dark' | 'light';
  src?: string;
}) {
  return (
    <span className={cx('relative inline-flex shrink-0 items-center justify-center', className)}>
      {glow && (
        <span
          aria-hidden="true"
          className={cx(
            'pointer-events-none absolute left-1/2 top-[62%] h-[150%] w-[150%] -translate-x-1/2 -translate-y-1/2 rounded-full',
            glow === 'dark'
              ? 'bg-[radial-gradient(closest-side,color-mix(in_srgb,var(--red)_42%,transparent),transparent)]'
              : 'bg-[radial-gradient(closest-side,color-mix(in_srgb,var(--red)_16%,transparent),transparent)]',
          )}
        />
      )}
      <img src={src} alt="" width={192} height={189} className="relative h-full w-full object-contain" draggable={false} />
    </span>
  );
}

export function BrandLogo({
  tone = 'light',
  size = 'md',
  glow = true,
  tag,
  className,
}: {
  /** "dark" for dark backgrounds (white lettering), "light" for light ones. */
  tone?: 'dark' | 'light';
  size?: keyof typeof SIZES;
  glow?: boolean;
  /** A short label after the wordmark, e.g. "Staff" or "Admin". */
  tag?: string;
  className?: string;
}) {
  const s = SIZES[size];
  const dark = tone === 'dark';
  return (
    <span
      className={cx('inline-flex items-center', s.gap, className)}
      role="img"
      aria-label={`CADLETE Manufacturing${tag ? ` ${tag}` : ''}`}
    >
      <BrandCube className={s.cube} glow={glow ? tone : undefined} />
      <span aria-hidden="true" className={cx('w-px shrink-0', s.divider, dark ? 'bg-white/15' : 'bg-brand-border')} />
      <Wordmark dark={dark} className={s.word} />
      {tag && (
        <span
          aria-hidden="true"
          className={cx(
            'ml-0.5 rounded-full px-2 py-0.5 font-inter text-[10px] font-bold uppercase tracking-[0.12em]',
            dark ? 'bg-brand-red text-white' : 'bg-brand-red-light text-brand-red',
          )}
        >
          {tag}
        </span>
      )}
    </span>
  );
}

/** A faint drawing-board grid with a red glow, used behind dark brand panels. */
const PANEL_BG =
  'bg-brand-black bg-[radial-gradient(60%_45%_at_18%_12%,color-mix(in_srgb,var(--red)_22%,transparent),transparent),linear-gradient(color-mix(in_srgb,white_4%,transparent)_1px,transparent_1px),linear-gradient(90deg,color-mix(in_srgb,white_4%,transparent)_1px,transparent_1px)] bg-[size:auto,32px_32px,32px_32px]';

type Audience = 'client' | 'staff' | 'admin';

const CLIENT_POINTS: [string, string][] = [
  [
    'Prices without the wait',
    'Instant prices for 3D printing, laser cutting and PCBs. For everything else, an engineer replies within 24 hours.',
  ],
  ['Every job on one track', 'From your brief to delivery, each job always shows whose move it is: yours, or ours.'],
  ['Your design stays yours', 'Files are stored privately and seen only by the engineers on your job. Ask for an NDA on any request.'],
];

/**
 * The dark half of every sign-in screen: who CADLETE is and why the platform
 * is worth signing in to. Facts only from approved copy (CLAUDE.md).
 */
export function AuthBrandPanel({ audience = 'client' }: { audience?: Audience }) {
  const team = audience !== 'client';
  return (
    <aside
      className={cx(
        'relative hidden flex-col justify-between overflow-hidden px-12 py-11 text-white lg:sticky lg:top-0 lg:flex lg:h-screen xl:px-16',
        PANEL_BG,
      )}
    >
      <BrandLogo tone="dark" size="md" tag={team ? (audience === 'admin' ? 'Admin' : 'Staff') : undefined} />

      {team ? (
        <div className="max-w-[460px]">
          <p className="flex items-center gap-2.5 font-inter text-[11px] font-bold uppercase tracking-[0.14em] text-brand-red">
            <span className="h-[2px] w-[22px] bg-brand-red" aria-hidden="true" />
            {audience === 'admin' ? 'Admin console' : 'Staff console'}
          </p>
          <p className="mt-4 font-poppins text-[40px] font-extrabold leading-[1.08] tracking-[-1.5px]">For the CADLETE team.</p>
          <p className="mt-4 font-inter text-[15px] leading-relaxed text-white/70">
            {audience === 'admin'
              ? 'Pricing rules, settings, staff accounts and the audit log. Every change is recorded with who made it.'
              : 'Requests, engineer reviews, quotations, orders and customers in one place. Customers sign in at the customer portal.'}
          </p>
          <ul className="mt-8 space-y-3 font-inter text-[13px] text-white/75">
            {[
              'Separate sign-in from the customer portal',
              'Two-step sign-in with an authenticator app',
              'Every file download is written to the audit log',
            ].map((t) => (
              <li key={t} className="flex items-center gap-3">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand-red" aria-hidden="true" />
                {t}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="max-w-[500px]">
          <p className="flex items-center gap-2.5 font-inter text-[11px] font-bold uppercase tracking-[0.14em] text-brand-red">
            <span className="h-[2px] w-[22px] bg-brand-red" aria-hidden="true" />
            Customer portal
          </p>
          <p className="mt-4 font-poppins text-[44px] font-extrabold leading-[1.04] tracking-[-2px]">
            Less hype, <em className="font-bold text-brand-red">more build.</em>
          </p>
          <p className="mt-4 font-inter text-[15px] leading-relaxed text-white/70">
            Quotes, orders and reorders for your parts and products, with the engineers who make them. Plastics, metals, electronics and
            assembly under one roof.
          </p>
          <ol className="mt-8 space-y-5">
            {CLIENT_POINTS.map(([title, body], i) => (
              <li key={title} className="flex gap-4">
                <span className="w-6 shrink-0 pt-px font-poppins text-[13px] font-extrabold text-brand-red">
                  {String(i + 1).padStart(2, '0')}
                </span>
                <span>
                  <span className="block font-poppins text-[15px] font-semibold">{title}</span>
                  <span className="mt-1 block font-inter text-[13px] leading-relaxed text-white/60">{body}</span>
                </span>
              </li>
            ))}
          </ol>
          <div className="mt-9" aria-hidden="true">
            <div className="relative flex justify-between">
              <span className="absolute inset-x-1 top-[5px] h-px bg-white/15" />
              <span className="absolute left-1 top-[5px] h-px w-[38%] bg-brand-red" />
              {TRACK_STOPS.map((s, i) => (
                <span key={s} className="relative flex w-0 flex-col items-center">
                  <span
                    className={cx(
                      'h-[11px] w-[11px] rounded-full border-2',
                      i < 3 ? 'border-brand-red bg-brand-red' : 'border-white/30 bg-brand-black',
                    )}
                  />
                  <span className="mt-2 w-16 text-center font-inter text-[10px] leading-tight text-white/50">{TRACK_LABEL[s]}</span>
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className="space-y-5">
        {!team && (
          <figure className="border-l-2 border-brand-red pl-4">
            <blockquote className="font-inter text-[14px] italic leading-relaxed text-white/85">
              “They come back quickly and with great work quality.”
            </blockquote>
            <figcaption className="mt-1 font-inter text-[12px] text-white/50">3-year repeat client, USA</figcaption>
          </figure>
        )}
        <p className="flex flex-wrap gap-x-4 gap-y-1 font-inter text-[11px] font-semibold uppercase tracking-[0.1em] text-white/45">
          <span>18+ countries</span>
          <span>ISO 9001</span>
          <span>ISO 13485</span>
          <span>ISO/IEC 27001</span>
        </p>
        <p className="font-inter text-[12px] text-white/40">Ahmedabad and Rajkot, India · Ludwigsburg, Germany</p>
      </div>
    </aside>
  );
}
