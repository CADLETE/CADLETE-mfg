import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError } from '@cadlete/shared/api';
import { Button, Spinner, cx } from './components';
import { BrandLogo } from './brand';

const ICONS = {
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  quotes: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  orders: 'M12 7v5l3 2M3.5 12a8.5 8.5 0 1 0 2.6-6.1M3 4v4h4',
  plus: 'M12 5v14M5 12h14',
  inbox: 'M3 13h5l1.5 3h5L16 13h5M5 5h14l2 8v6H3v-6z',
  check: 'm5 12.5 4.5 4.5L19 7.5',
  tag: 'M3 12V4h8l10 10-8 8zM7.5 8.5h.01',
  settings: 'M4 6h10M18 6h2M4 12h3M11 12h9M4 18h12M20 18h0M16 4v4M9 10v4M18 16v4',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  signout: 'M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 16l-4-4 4-4M6 12h10',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  cube: 'M12 3 4 7.5v9L12 21l8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
  help: 'M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7M12 17h.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM4.5 20a7.5 7.5 0 0 1 15 0',
  bolt: 'M13 3 5 13.5h6L10 21l9-11h-6z',
  factory: 'M3 21V10l6 3.5V10l6 3.5V5h4a2 2 0 0 1 2 2v14zM7 17h2M12 17h2M17 17h2',
  refresh: 'M4 12a8 8 0 0 1 13.7-5.7L20 8.5M20 4v4.5h-4.5M20 12a8 8 0 0 1-13.7 5.7L4 15.5M4 20v-4.5h4.5',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  alert: 'M12 8v5M12 16.5h.01M10.3 4 3 17a2 2 0 0 0 1.7 3h14.6A2 2 0 0 0 21 17L13.7 4a2 2 0 0 0-3.4 0z',
  card: 'M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18M7 15h3',
  mail: 'M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM3.5 7.5 12 13l8.5-5.5',
  phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A16 16 0 0 1 4 5a1 1 0 0 1 1-1z',
  pencil: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  layers: 'm12 3 9 5-9 5-9-5zM3 13l9 5 9-5M3 17.5l9 5 9-5',
  chip: 'M8 4h8a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V8a4 4 0 0 1 4-4zM9 9h6v6H9zM9 2v2M15 2v2M9 20v2M15 20v2M2 9h2M2 15h2M20 9h2M20 15h2',
  users: 'M15 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0zM4.5 20a7 7 0 0 1 14 0M17 5.2a3 3 0 0 1 0 5.6M19.5 20a6 6 0 0 0-2.5-4.9',
  chat: 'M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-8l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 10h8M8 13h5',
  receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3',
  copy: 'M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1zM5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  upload: 'M12 16V4m0 0-4 4m4-4 4 4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3',
  download: 'M12 4v12m0 0-4-4m4 4 4-4M4 17v1a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1',
  truck: 'M3 6h11v10H3zM14 9h4l3 3v4h-7M7.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM17.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
  shield: 'M12 3 4 6v6c0 4.5 3.2 8 8 9 4.8-1 8-4.500 8-9V6zM9 12l2 2 4-4',
  flag: 'M5 21V4M5 4h12l-2 4 2 4H5',
  key: 'M14.5 9.5a4 4 0 1 0-3.300 3.900L4 20.500V21h3v-2h2v-2h2l1.700-1.700A4 4 0 0 0 14.500 9.500zM16 8h.01',
  clock: 'M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  menu: 'M4 7h16M4 12h16M4 17h16',
  close: 'M6 6l12 12M18 6 6 18',
} as const;
export type IconName = keyof typeof ICONS;

export function Icon({ name, className = 'h-[18px] w-[18px]' }: { name: IconName; className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={ICONS[name]} />
    </svg>
  );
}

export type NavItem = {
  href: string;
  label: string;
  icon: IconName;
  /** Staff permission needed to see this item. Client items have none. */
  perm?: string;
  /** Renders as the highlighted call to action at the foot of the menu. */
  primary?: boolean;
};

type Person = { name: string; detail: string };

const MeContext = createContext<unknown>(null);
/** The signed-in person, as loaded by the surrounding AppFrame. */
export function useMe<M>(): M {
  return useContext(MeContext) as M;
}

function Brand({ tag }: { tag?: string }) {
  // The 248 px sidebar fits the tagged lockup only at the smallest size.
  return <BrandLogo tone="dark" size={tag ? 'xs' : 'sm'} tag={tag ? tag.charAt(0) + tag.slice(1).toLowerCase() : undefined} />;
}

/**
 * Signed-in frame shared by the three apps: sidebar, account block, sign out.
 *
 * `loadMe` asks the app's own slice of the API who is signed in. If it
 * resolves to null (or fails) the visitor is sent to that app's sign-in page.
 * This is a convenience only: every API route enforces access by itself.
 */
export function AppFrame<M>({
  tag,
  nav,
  active,
  loadMe,
  person,
  canSee = () => true,
  loginHref = '/login/',
  homeHref = '/',
  children,
}: {
  /** Short label after the logo, e.g. "STAFF" or "ADMIN". */
  tag?: string;
  nav: NavItem[];
  /** `label` of the current page's menu item. */
  active: string;
  loadMe: () => Promise<M | null>;
  person: (me: M) => Person;
  canSee?: (me: M, item: NavItem) => boolean;
  loginHref?: string;
  /** Where the logo leads (the app's own home page). */
  homeHref?: string;
  children: (me: M) => ReactNode;
}) {
  const [me, setMe] = useState<M | null>(null);
  const [open, setOpen] = useState(false);
  const [unreachable, setUnreachable] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const toLogin = () => {
      const here = window.location.pathname + window.location.search;
      window.location.href = `${loginHref}?next=${encodeURIComponent(here)}`;
    };
    setUnreachable(false);
    loadMe()
      .then((m) => (m ? setMe(m) : toLogin()))
      .catch((e) => {
        // Only a clear "not signed in" answer sends people to the sign-in page. A
        // network failure or a server error keeps them here with a way to retry,
        // so a brief outage never looks like being signed out.
        if (e instanceof ApiError && (e.status === 401 || e.status === 403)) toLogin();
        else setUnreachable(true);
      });
    // loadMe and loginHref are fixed per page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  if (unreachable && !me) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center" role="alert">
        <p className="font-poppins text-lg font-bold text-brand-black">We could not reach CADLETE</p>
        <p className="max-w-sm font-inter text-sm leading-relaxed text-brand-muted">
          Check your internet connection and try again. Your work is saved.
        </p>
        <Button variant="dark" onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </Button>
      </div>
    );
  }

  if (!me) {
    return (
      <div className="flex min-h-screen items-center justify-center gap-2 font-inter text-sm text-brand-muted" role="status">
        <Spinner className="h-4 w-4" /> Checking your sign-in
      </div>
    );
  }

  const who = person(me);
  const items = nav.filter((n) => canSee(me, n));
  const signOut = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    window.location.href = loginHref;
  };

  const menu = (
    <>
      <nav aria-label="Main" className="flex-1 overflow-y-auto px-3 py-4">
        <ul className="space-y-1">
          {items
            .filter((n) => !n.primary)
            .map((n) => {
              const current = n.label === active;
              return (
                <li key={n.href}>
                  <a
                    href={n.href}
                    aria-current={current ? 'page' : undefined}
                    className={cx(
                      'flex items-center gap-3 rounded-md border-l-2 px-3 py-2.5 font-inter text-[14px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white',
                      current
                        ? 'border-brand-red bg-white/10 text-white'
                        : 'border-transparent text-white/70 hover:bg-white/5 hover:text-white',
                    )}
                  >
                    <Icon name={n.icon} />
                    {n.label}
                  </a>
                </li>
              );
            })}
        </ul>
        {items
          .filter((n) => n.primary)
          .map((n) => (
            <a
              key={n.href}
              href={n.href}
              className="mt-5 flex items-center justify-center gap-2 rounded-md bg-brand-red px-4 py-3 font-poppins text-sm font-bold text-white transition-colors hover:bg-brand-red-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              <Icon name={n.icon} className="h-4 w-4" />
              {n.label}
            </a>
          ))}
      </nav>
      <div className="border-t border-white/10 px-4 py-4">
        <p className="truncate font-inter text-[13px] font-semibold text-white">{who.name}</p>
        <p className="truncate font-inter text-xs text-white/60">{who.detail}</p>
        <button
          type="button"
          onClick={signOut}
          className="mt-3 inline-flex items-center gap-2 rounded font-inter text-[13px] font-semibold text-white/70 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          <Icon name="signout" className="h-4 w-4" />
          Sign out
        </button>
      </div>
    </>
  );

  return (
    <MeContext.Provider value={me}>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:bg-brand-white focus:px-3 focus:py-2 focus:font-inter focus:text-sm focus:text-brand-black"
      >
        Skip to content
      </a>

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[248px] flex-col bg-brand-dk-card lg:flex">
        <a href={homeHref} className="flex h-16 shrink-0 items-center border-b border-white/10 px-5" aria-label="Home">
          <Brand tag={tag} />
        </a>
        {menu}
      </aside>

      {/* Mobile top bar and drawer */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between bg-brand-dk-card px-4 lg:hidden">
        <a href={homeHref} aria-label="Home">
          <Brand tag={tag} />
        </a>
        <button
          type="button"
          aria-expanded={open}
          aria-controls="app-menu"
          aria-label={open ? 'Close menu' : 'Open menu'}
          onClick={() => setOpen(!open)}
          className="rounded p-2 text-white focus-visible:outline-2 focus-visible:outline-white"
        >
          <Icon name={open ? 'close' : 'menu'} className="h-5 w-5" />
        </button>
      </header>
      {open && (
        <div id="app-menu" className="fixed inset-x-0 bottom-0 top-14 z-20 flex flex-col bg-brand-dk-card lg:hidden">
          {menu}
        </div>
      )}

      <main id="main" className="min-h-screen bg-brand-surface lg:pl-[248px]">
        <div className="mx-auto max-w-[1300px] px-5 py-7 md:px-8 md:py-8">{children(me)}</div>
      </main>
    </MeContext.Provider>
  );
}
