/// <reference path="../.astro/types.d.ts" />

interface ImportMetaEnv {
  /** Origin of the CADLETE API, e.g. https://api.example.com. Empty = same origin. */
  readonly PUBLIC_API_URL?: string;
  /** CADLETE Designs (design and engineering site), used only for outbound links. */
  readonly PUBLIC_WEBSITE_URL?: string;
  /** This site's own public address, for canonical links and the sitemap. */
  readonly PUBLIC_SITE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module 'process/browser.js';
