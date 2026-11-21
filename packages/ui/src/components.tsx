import type {
  AnchorHTMLAttributes,
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type Variant = 'primary' | 'dark' | 'secondary' | 'ghost';

const BUTTON_BASE =
  'inline-flex items-center justify-center gap-2 rounded-md px-5 py-3 font-poppins text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-black disabled:cursor-not-allowed';
const BUTTON_STYLES: Record<Variant, string> = {
  primary: 'bg-brand-red text-brand-white hover:bg-brand-red-hover disabled:bg-brand-red/40',
  dark: 'bg-brand-black text-brand-white hover:bg-brand-dark-hover disabled:bg-brand-black/40',
  secondary: 'border border-brand-border bg-brand-white text-brand-black hover:border-brand-black disabled:opacity-50',
  ghost: 'text-brand-muted hover:text-brand-black disabled:opacity-50',
};

export function Button({
  variant = 'primary',
  busy,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean }) {
  return (
    <button {...rest} disabled={rest.disabled || busy} className={cx(BUTTON_BASE, BUTTON_STYLES[variant], className)}>
      {busy && <Spinner className="h-4 w-4" />}
      {children}
    </button>
  );
}

/** A link that looks like a button, for navigation. */
export function LinkButton({
  variant = 'primary',
  className,
  children,
  ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement> & { variant?: Variant }) {
  return (
    <a {...rest} className={cx(BUTTON_BASE, BUTTON_STYLES[variant], className)}>
      {children}
    </a>
  );
}

export function Spinner({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg className={cx('animate-spin', className)} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function Label({ htmlFor, children, hint, required }: { htmlFor?: string; children: ReactNode; hint?: string; required?: boolean }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block">
      <span className="font-inter text-[13px] font-semibold text-brand-black">
        {children}
        {required && <span className="text-brand-red"> *</span>}
      </span>
      {hint && <span className="mt-0.5 block font-inter text-xs font-normal leading-relaxed text-brand-hint">{hint}</span>}
    </label>
  );
}

const control =
  'w-full rounded-md border border-brand-border bg-brand-white px-3 py-2.5 font-inter text-sm text-brand-black placeholder:text-brand-hint focus:border-brand-black focus:outline-none focus:ring-1 focus:ring-brand-black disabled:bg-brand-surface aria-[invalid=true]:border-brand-red';

export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(control, p.className)} />;
export const Textarea = (p: TextareaHTMLAttributes<HTMLTextAreaElement>) => (
  <textarea {...p} className={cx(control, 'min-h-[110px] leading-relaxed', p.className)} />
);
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => (
  <select
    {...p}
    className={cx(control, 'cursor-pointer appearance-none bg-[length:12px] bg-[right_12px_center] bg-no-repeat pr-9', p.className)}
    style={{
      backgroundImage:
        "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 8'%3E%3Cpath d='M1 1l5 5 5-5' stroke='%23555' stroke-width='1.6' fill='none'/%3E%3C/svg%3E\")",
      ...p.style,
    }}
  />
);

export function FieldError({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return <p className="mt-1 font-inter text-xs text-brand-red">{children}</p>;
}

/** Segmented choice for short option lists (process, quality, finish). */
export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  name,
}: {
  value: T | undefined;
  options: { value: T; label: string; sub?: string }[];
  onChange: (v: T) => void;
  name: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={name}
      className="grid gap-2"
      style={{ gridTemplateColumns: `repeat(${Math.min(options.length, 3)}, minmax(0, 1fr))` }}
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            type="button"
            role="radio"
            aria-checked={active}
            key={String(o.value)}
            onClick={() => onChange(o.value)}
            className={cx(
              'rounded-md border px-3 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-brand-black',
              active
                ? 'border-brand-black bg-brand-black text-brand-white'
                : 'border-brand-border bg-brand-white text-brand-black hover:border-brand-black',
            )}
          >
            <span className="block font-poppins text-[13px] font-semibold">{o.label}</span>
            {o.sub && (
              <span className={cx('mt-0.5 block font-inter text-[11px] leading-snug', active ? 'text-white/70' : 'text-brand-hint')}>
                {o.sub}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

const tone = {
  neutral: 'bg-brand-surface text-brand-muted',
  good: 'bg-brand-ok-bg text-brand-ok',
  warn: 'bg-brand-warn-bg text-brand-warn',
  bad: 'bg-brand-red-light text-brand-red',
  dark: 'bg-brand-black text-brand-white',
} as const;
export function Pill({ children, kind = 'neutral' }: { children: ReactNode; kind?: keyof typeof tone }) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 font-inter text-[11px] font-semibold leading-none',
        tone[kind],
      )}
    >
      {children}
    </span>
  );
}

export function Notice({ kind = 'info', title, children }: { kind?: 'info' | 'warn' | 'error'; title?: string; children: ReactNode }) {
  const map = {
    info: 'border-brand-border bg-brand-surface text-brand-body',
    warn: 'border-brand-warn-border bg-brand-warn-bg text-brand-warn-ink',
    error: 'border-brand-error-border bg-brand-red-light text-brand-error-ink',
  };
  return (
    <div
      role={kind === 'error' ? 'alert' : 'status'}
      className={cx('rounded-md border px-4 py-3 font-inter text-[13px] leading-relaxed', map[kind])}
    >
      {title && <p className="mb-0.5 font-semibold">{title}</p>}
      {children}
    </div>
  );
}

export function SectionLabel({ children, dark }: { children: ReactNode; dark?: boolean }) {
  return (
    <div className="mb-3 flex items-center gap-2.5">
      <span className="h-[2px] w-[22px] bg-brand-red" aria-hidden="true" />
      <span className={cx('font-inter text-[11px] font-bold uppercase tracking-[0.14em]', dark ? 'text-white/80' : 'text-brand-red')}>
        {children}
      </span>
    </div>
  );
}

export function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">{label}</dt>
      <dd className="mt-0.5 break-words font-poppins text-[15px] font-semibold text-brand-black">{value}</dd>
    </div>
  );
}

export function PageTitle({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="font-poppins text-[26px] font-extrabold tracking-[-0.8px] text-brand-black">{title}</h1>
        {sub && <p className="mt-1 font-inter text-[13px] text-brand-muted">{sub}</p>}
      </div>
      {actions}
    </div>
  );
}

export function Panel({
  title,
  children,
  actions,
  className,
}: {
  title?: string;
  children: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx('rounded-xl border border-brand-border bg-brand-white', className)}>
      {title && (
        <div className="flex items-center justify-between gap-3 border-b border-brand-border px-5 py-3">
          <h2 className="font-poppins text-[14px] font-bold text-brand-black">{title}</h2>
          {actions}
        </div>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

/** White working surface. */
export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('rounded-2xl border border-brand-border bg-brand-white', className)}>{children}</div>;
}

/** Page title block: red label, heading, one line of help, actions on the right. */
export function PageHeader({ label, title, sub, actions }: { label: string; title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <SectionLabel>{label}</SectionLabel>
        <h1 className="font-poppins text-[26px] font-extrabold tracking-[-1px] text-brand-black md:text-[32px]">{title}</h1>
        {sub && <p className="mt-1 max-w-2xl font-inter text-[14px] leading-relaxed text-brand-muted">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-3">{actions}</div>}
    </div>
  );
}

/** Shown where a list would be, when there is nothing in it yet. */
export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-brand-border px-6 py-12 text-center">
      <p className="font-poppins text-lg font-bold text-brand-black">{title}</p>
      {children && <p className="mx-auto mt-2 max-w-md font-inter text-[14px] leading-relaxed text-brand-muted">{children}</p>}
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}

export function Loading({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 font-inter text-sm text-brand-muted" role="status">
      <Spinner className="h-4 w-4" /> {label}
    </div>
  );
}

/** Table shell used by every list in the apps. */
export function Table({ head, children, minWidth = 640 }: { head: ReactNode; children: ReactNode; minWidth?: number }) {
  return (
    // "relative" keeps visually hidden (absolutely positioned) header text inside the scroll area.
    <div className="relative overflow-x-auto rounded-xl border border-brand-border">
      <table className="w-full border-collapse text-left" style={{ minWidth }}>
        <thead className="bg-brand-surface">
          <tr className="font-inter text-[11px] font-semibold uppercase tracking-[0.08em] text-brand-hint">{head}</tr>
        </thead>
        <tbody className="divide-y divide-brand-border bg-brand-white">{children}</tbody>
      </table>
    </div>
  );
}
export const Th = ({ children, className }: { children?: ReactNode; className?: string }) => (
  <th scope="col" className={cx('whitespace-nowrap px-5 py-3 font-semibold', className)}>
    {children}
  </th>
);
export const Td = ({ children, className }: { children?: ReactNode; className?: string }) => (
  <td className={cx('px-5 py-3.5 align-middle font-inter text-[14px] text-brand-body', className)}>{children}</td>
);
