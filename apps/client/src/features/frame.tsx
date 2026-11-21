import type { ReactNode } from 'react';
import type { ClientMe } from '@cadlete/shared';
import { AppFrame, useMe as useFrameMe, type NavItem } from '@cadlete/ui/shell';
import { api } from '../lib/api';

/** The signed-in customer. */
export type Me = Extract<ClientMe, { authenticated: true }>;
export const useMe = () => useFrameMe<Me>();

const NAV: NavItem[] = [
  { href: '/dashboard/', label: 'Home', icon: 'home' },
  { href: '/jobs/', label: 'Jobs', icon: 'layers' },
  { href: '/projects/', label: 'Projects', icon: 'folder' },
  { href: '/parts/', label: 'Parts', icon: 'cube' },
  { href: '/molds/', label: 'Molds', icon: 'shield' },
  { href: '/billing/', label: 'Billing', icon: 'receipt' },
  { href: '/team/', label: 'Team', icon: 'users' },
  { href: '/support/', label: 'Support', icon: 'help' },
  { href: '/settings/', label: 'Settings', icon: 'settings' },
  { href: '/tools/cad-viewer/', label: 'CAD viewer', icon: 'cube' },
  { href: '/tools/gerber-viewer/', label: 'Gerber viewer', icon: 'chip' },
  { href: '/quotes/new/', label: 'Get a quote', icon: 'plus', primary: true },
];

async function loadMe(): Promise<Me | null> {
  const me = await api<ClientMe>('/auth/me');
  return me.authenticated ? me : null;
}

function person(me: Me) {
  const company = me.companies.find((c) => !c.isPersonal);
  return { name: me.user.name, detail: company?.name ?? me.user.email };
}

/** Every portal page sits inside this frame, so every portal page needs an account. The public pages use the site layout. */
export default function ClientFrame({ active, children }: { active: string; children: (me: Me) => ReactNode }) {
  return (
    <AppFrame<Me> nav={NAV} active={active} loadMe={loadMe} person={person} homeHref="/dashboard/">
      {children}
    </AppFrame>
  );
}

/** White working surface for a page's content. */
export function Sheet({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-brand-border bg-brand-white p-5 md:p-8 ${className}`}>{children}</div>;
}
