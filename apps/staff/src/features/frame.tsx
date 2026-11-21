import type { ReactNode } from 'react';
import type { StaffMe } from '@cadlete/shared';
import { AppFrame, useMe as useFrameMe, type NavItem } from '@cadlete/ui/shell';
import { api } from '../lib/api';

export { PageTitle, Panel } from '@cadlete/ui';

/** The signed-in member of staff. */
export type Me = StaffMe;
export const useMe = () => useFrameMe<Me>();
export const can = (me: Me, permission: string) => me.permissions.includes(permission);

const NAV: NavItem[] = [
  { href: '/', label: 'Requests', icon: 'inbox', perm: 'requests:read' },
  { href: '/owners/', label: 'Owners', icon: 'user', perm: 'requests:read' },
  { href: '/approvals/', label: 'Approvals', icon: 'check', perm: 'quotes:approve' },
  { href: '/orders/', label: 'Orders', icon: 'orders', perm: 'orders:read' },
  { href: '/tools/', label: 'Molds', icon: 'cube', perm: 'orders:read' },
  { href: '/suppliers/', label: 'Suppliers', icon: 'factory', perm: 'orders:read' },
  { href: '/repeat-parts/', label: 'Repeat parts', icon: 'refresh', perm: 'requests:read' },
  { href: '/support/', label: 'Support', icon: 'chat', perm: 'requests:read' },
  { href: '/leads/', label: 'Pipeline', icon: 'flag', perm: 'leads:manage' },
  { href: '/customers/', label: 'Customers', icon: 'users', perm: 'requests:read' },
  { href: '/security/', label: 'Security', icon: 'key' },
];

async function loadMe(): Promise<Me | null> {
  const r = await api<{ authenticated: boolean; user?: Me }>('/auth/me');
  return r.authenticated && r.user ? r.user : null;
}

/** Every staff page sits inside this frame. The API decides access on every
 * call; the frame only sends visitors without a staff session to sign in. */
export default function StaffFrame({ active, children }: { active: string; children: (me: Me) => ReactNode }) {
  return (
    <AppFrame<Me>
      tag="STAFF"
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
