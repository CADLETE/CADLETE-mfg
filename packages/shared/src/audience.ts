/**
 * The platform has three separate front ends. Each one is an "audience" with
 * its own address, its own login, its own session cookie and its own slice of
 * the API. A session created for one audience is never accepted by another.
 */
export const AUDIENCES = ['client', 'staff', 'admin'] as const;
export type Audience = (typeof AUDIENCES)[number];

/** Where each audience's routes live under /api/v1. */
export const API_PREFIX: Record<Audience, string> = {
  client: '',
  staff: '/staff',
  admin: '/admin',
};

/** Header every state-changing browser call must send. HTML forms and simple
 * cross-site requests cannot set custom headers, so together with the API's
 * per-audience Origin allowlist this blocks CSRF without a token round-trip. */
export const CSRF_HEADER = 'X-Requested-With';
export const CSRF_VALUE = 'cadlete-portal';
