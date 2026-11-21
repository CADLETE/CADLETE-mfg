import { configureApi } from '@cadlete/shared/api';

// This console can only address its own slice of the API (/api/v1/admin).
// `astro dev` talks to the local API; a production build must be given
// PUBLIC_API_URL (or leave it empty when this host proxies /api itself).
configureApi({
  origin: import.meta.env.PUBLIC_API_URL || (import.meta.env.DEV ? 'http://localhost:4000' : ''),
  audience: 'admin',
});

export * from '@cadlete/shared/api';
