/// <reference path="../.astro/types.d.ts" />

interface ImportMetaEnv {
  /** Origin of the CADLETE API, e.g. https://api.example.com. Empty = same origin. */
  readonly PUBLIC_API_URL?: string;
  /** Public marketing website, used only for outbound links. */
  readonly PUBLIC_WEBSITE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
