// Production bundle: dist/index.js (API + worker) and dist/analyze-child.js
// (the sandboxed analysis process, forked per file). npm packages stay
// external and are installed with `npm ci --omit=dev`; the workspace's own
// packages (@cadlete/*) ship TypeScript source, so they are bundled in.
import { build } from 'esbuild';
import { readFile, rm } from 'node:fs/promises';

const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const external = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter((name) => !name.startsWith('@cadlete/'));

await rm('dist', { recursive: true, force: true });
await build({
  entryPoints: { index: 'src/index.ts', 'analyze-child': 'src/files/analyze-child.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // Externalise each dependency and its subpaths (e.g. "pkg/sub").
  external: external.flatMap((name) => [name, `${name}/*`]),
  sourcemap: true,
  logLevel: 'info',
});
