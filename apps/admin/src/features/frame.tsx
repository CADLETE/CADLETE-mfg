import type { ReactNode } from 'react';
import type { StaffMe } from '@cadlete/shared';
import { AppFrame, useMe as useFrameMe, type NavItem } from '@cadlete/ui/shell';
import { api } from '../lib/api';

export { PageTitle, Panel } from '@cadlete/ui';

/** The signed-in administrator. */
export type Me = StaffMe;
export const useMe = () => useFrameMe<Me>();
export const can = (me: Me, permission: string) => me.permissions.includes(permission);

const NAV: NavItem[] = [
  { href: '/', label: 'Pricing rules', icon: 'tag', perm: 'pricing:read' },
  { href: '/rates/', label: 'Rates', icon: 'receipt', perm: 'pricing:read' },
  { href: '/settings/', label: 'Settings', icon: 'settings', perm: 'pricing:read' },
  { href: '/audit-log/', label: 'Audit log', icon: 'list', perm: 'audit:read' },
  { href: '/staff/', label: 'Staff', icon: 'users', perm: 'audit:read' },
  { href: '/security/', label: 'Security', icon: 'key' },
];

async function loadMe(): Promise<Me | null> {
  const r = await api<{ authenticated: boolean; user?: Me }>('/auth/me');
  return r.authenticated && r.user ? r.user : null;
}

/** Every admin page sits inside this frame. The API decides access on every
 * call; the frame only sends visitors without an admin session to sign in. */
export default function AdminFrame({ active, children }: { active: string; children: (me: Me) => ReactNode }) {
  return (
    <AppFrame<Me>
      tag="ADMIN"
      nav={NAV}
      active={active}
      loadMe={loadMe}
      person={(me) => ({ name: me.name, detail: me.staffRole.replace(/_/g, ' ').toLowerCase() })}
      canSee={(me, item) => !item.perm || can(me, item.perm)}
    >
      {children}
    </AppFrame>
  );
}
