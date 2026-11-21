import type { APIRoute } from 'astro';
import { SITE_URL } from '../lib/site';

/** Public pages are indexable; the customer portal and the quote flow are not. */
const PRIVATE = [
  '/quote/',
  '/dashboard/',
  '/jobs/',
  '/projects/',
  '/project/',
  '/parts/',
  '/molds/',
  '/mold/',
  '/billing/',
  '/team/',
  '/support/',
  '/settings/',
  '/quotes/',
  '/request/',
  '/order/',
  '/confirm/',
  '/viewer/',
  '/login/',
  '/register/',
  '/join/',
  '/forgot-password/',
  '/reset-password/',
  '/verify-email/',
  '/legal/',
];

export const GET: APIRoute = () =>
  new Response(['User-agent: *', ...PRIVATE.map((p) => `Disallow: ${p}`), '', `Sitemap: ${SITE_URL}/sitemap.xml`, ''].join('\n'), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
