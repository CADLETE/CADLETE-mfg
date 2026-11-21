import type { APIRoute } from 'astro';
import { SERVICES } from '../content/services';
import { SITE_URL } from '../lib/site';

/** The public, indexable pages. Portal pages and the quote flow are left out. */
const PATHS = [
  '/',
  '/services/',
  ...SERVICES.map((s) => `/${s.slug}/`),
  '/tools/cad-viewer/',
  '/tools/gerber-viewer/',
  '/how-it-works/',
  '/quality/',
  '/design-services/',
  '/about/',
  '/contact/',
  '/faq/',
];

export const GET: APIRoute = () => {
  const urls = PATHS.map((p) => `  <url><loc>${SITE_URL}${p}</loc></url>`).join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
