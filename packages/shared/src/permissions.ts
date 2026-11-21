/** Every staff capability the API checks. Customers never hold these: customer
 * access is decided by company ownership, not roles. The role-to-permission
 * matrix itself lives in the API (apps/api/src/auth/rbac.ts); front ends only
 * read the permission list returned by /auth/me to show or hide controls. */
export const PERMISSIONS = [
  'requests:read',
  'requests:manage',
  'quotes:build',
  'quotes:approve',
  'pricing:read',
  'pricing:manage',
  'pricing:view_costs',
  'files:read_any',
  'leads:manage',
  'users:manage',
  'audit:read',
  'orders:read',
  'orders:manage',
  'payments:record',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const STAFF_ROLES = ['SALES', 'ENGINEER', 'PRODUCTION_MANAGER', 'QUALITY_CONTROL', 'FINANCE', 'ADMIN', 'SUPER_ADMIN'] as const;
export type StaffRoleName = (typeof STAFF_ROLES)[number];

/** Only these roles may sign in to the admin console. Everyone on staff,
 * including these roles, uses the staff console for day-to-day work. */
export const ADMIN_CONSOLE_ROLES: readonly StaffRoleName[] = ['ADMIN', 'SUPER_ADMIN'];
