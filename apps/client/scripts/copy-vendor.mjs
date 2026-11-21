// Copies browser builds that the free CAD viewer loads at run time into
// public/vendor/ (git-ignored). Runs before `astro dev` and `astro build`.
//   occt-import-js: OpenCASCADE compiled to WebAssembly (LGPL-2.1), used
//   unmodified to read STEP and IGES files in the visitor's browser.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const occtDir = path.dirname(require.resolve('occt-import-js'));
const out = path.join(here, '..', 'public', 'vendor', 'occt');
mkdirSync(out, { recursive: true });
for (const f of ['occt-import-js.js', 'occt-import-js.wasm', 'license.occt-import-js.txt', 'license.occt.txt']) {
  const src = path.join(occtDir, f);
  if (!existsSync(src)) throw new Error(`Missing ${src}`);
  copyFileSync(src, path.join(out, f));
}
console.log(`copy-vendor: occt-import-js -> ${path.relative(process.cwd(), out)}`);
