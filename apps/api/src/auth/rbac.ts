import { PERMISSIONS, type Permission } from '@cadlete/shared';
import type { StaffRole } from '../generated/prisma/enums';

export { PERMISSIONS, type Permission };

const ALL = new Set<Permission>(PERMISSIONS);

// Least privilege: each role gets only what its stage of the SOP needs.
const MATRIX: Record<StaffRole, ReadonlySet<Permission>> = {
  SALES: new Set(['requests:read', 'requests:manage', 'quotes:build', 'files:read_any', 'leads:manage', 'orders:read']),
  ENGINEER: new Set([
    'requests:read',
    'requests:manage',
    'quotes:build',
    'files:read_any',
    'pricing:read',
    'pricing:view_costs',
    'orders:read',
  ]),
  PRODUCTION_MANAGER: new Set(['requests:read', 'files:read_any', 'orders:read', 'orders:manage']),
  QUALITY_CONTROL: new Set(['requests:read', 'files:read_any', 'orders:read', 'orders:manage']),
  FINANCE: new Set(['requests:read', 'quotes:approve', 'pricing:read', 'pricing:view_costs', 'orders:read', 'payments:record']),
  ADMIN: new Set([...ALL].filter((p) => p !== 'users:manage')),
  SUPER_ADMIN: ALL,
};

export function roleHas(role: StaffRole | null | undefined, permission: Permission): boolean {
  if (!role) return false;
  return MATRIX[role].has(permission);
}

export function permissionsFor(role: StaffRole | null | undefined): Permission[] {
  if (!role) return [];
  return [...MATRIX[role]];
}
