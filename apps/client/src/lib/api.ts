import { configureApi } from '@cadlete/shared/api';

// The client app can only address the customer slice of the API (/api/v1).
// `astro dev` talks to the local API; a production build must be given
// PUBLIC_API_URL (or leave it empty when this host proxies /api itself).
configureApi({
  origin: import.meta.env.PUBLIC_API_URL || (import.meta.env.DEV ? 'http://localhost:4000' : ''),
  audience: 'client',
});

export * from '@cadlete/shared/api';

/** Public marketing website: a separate site, linked to but never loaded from. */
export const WEBSITE_URL = (import.meta.env.PUBLIC_WEBSITE_URL || 'https://cadletedesigns.com').replace(/\/+$/, '');
