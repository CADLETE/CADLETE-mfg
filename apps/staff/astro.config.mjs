// @ts-check
import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';

// CADLETE staff console. Static pages with React islands; every piece of data comes
// from the API after sign-in, so the built files contain nothing private.
//
// package.json lists 'cookie' although this app never imports it. Astro's
// build loads cookie v2 from this folder, while the API's Express needs v0.7
// and that is the copy npm hoists to the workspace root. Declaring it here
// makes npm install v2 next to this app, so the build finds the right one.
export default defineConfig({
  output: 'static',
  trailingSlash: 'always',
  server: { port: 4500, host: 'localhost' },
  devToolbar: { enabled: false },
  integrations: [react()],
  vite: {
    plugins: [tailwindcss()],
    // Workspace packages ship TypeScript source; let Vite compile them.
    ssr: { noExternal: ['@cadlete/ui', '@cadlete/shared'] },
  },
});
