#!/usr/bin/env node
/**
 * Keeps the website and the ordering platform separate.
 *
 *   node crm/scripts/check-boundaries.mjs      (from the repository root)
 *   npm run check:boundaries                   (from crm/)
 *
 * The two products share a repository for now, and nothing else. This script
 * fails (exit code 1) when a file crosses one of these lines:
 *
 *   1. Nothing in crm/ may load a file from outside crm/.
 *   2. Each app and package in crm/ may reach another one only by its package
 *      name (@cadlete/shared, @cadlete/ui), never by a relative path, and the
 *      three front ends may never import each other or the API's code.
 *   3. Nothing in the website may load a file from crm/, depend on a
 *      @cadlete/* package, or call the platform's API.
 *   4. Neither side may list the other as a dependency or workspace.
 *
 * Because of rule 1 and rule 3, `git subtree split --prefix=crm` (or simply
 * moving the folder) turns crm/ into its own repository with no code changes.
 * Once that happens the website checks below are skipped automatically.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CRM = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = path.resolve(CRM, '..');
const HAS_WEBSITE = existsSync(path.join(REPO, 'astro.config.mjs')) && existsSync(path.join(REPO, 'src'));

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  '.astro',
  '.local',
  '.git',
  '.vercel',
  'storage',
  'storage-test',
  'generated',
  'fixtures',
  'migrations',
  'public',
]);
const CODE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|astro|css)$/;

/** Every import-like reference in a source file: [specifier, kind]. */
function references(file, text) {
  const out = [];
  const add = (re, kind) => {
    for (const m of text.matchAll(re)) out.push([m[1], kind]);
  };
  if (file.endsWith('.css')) {
    add(/@import\s+(?:url\()?\s*['"]([^'"]+)['"]/g, 'css @import');
    // `@source not "..."` excludes a folder; only a plain @source loads one.
    add(/@source\s+(?!not\b)['"]([^'"]+)['"]/g, 'css @source');
    add(/@(?:plugin|config|reference)\s+['"]([^'"]+)['"]/g, 'css directive');
  } else {
    add(/\bfrom\s+['"]([^'"]+)['"]/g, 'import');
    add(/\bimport\s+['"]([^'"]+)['"]/g, 'import');
    add(/\bimport\s*\(\s*['"]([^'"]+)['"]/g, 'dynamic import');
    add(/\brequire\s*\(\s*['"]([^'"]+)['"]/g, 'require');
  }
  return out;
}

function walk(dir, files = []) {
  if (!existsSync(dir)) return files;
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (!SKIP_DIRS.has(name)) walk(full, files);
    } else if (CODE.test(name)) files.push(full);
  }
  return files;
}

const inside = (child, parent) => {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};
const show = (p) => path.relative(REPO, p).split(path.sep).join('/');
const problems = [];
const fail = (file, message) => problems.push(`${show(file)}: ${message}`);

// ---------------------------------------------------------------- crm side

/** The workspace package (apps/x or packages/y) a file belongs to, or the crm root. */
function unitOf(file) {
  const [group, name] = path.relative(CRM, file).split(path.sep);
  return (group === 'apps' || group === 'packages') && name ? path.join(CRM, group, name) : CRM;
}

const FRONT_ENDS = ['client', 'staff', 'admin'];
/** Which @cadlete/* packages each unit may import. */
const ALLOWED_PACKAGES = {
  'apps/api': ['shared'],
  'apps/client': ['shared', 'ui'],
  'apps/staff': ['shared', 'ui'],
  'apps/admin': ['shared', 'ui'],
  'packages/ui': ['shared'],
  'packages/shared': [],
};

const crmFiles = walk(CRM);
for (const file of crmFiles) {
  const text = readFileSync(file, 'utf8');
  const unit = unitOf(file);
  const unitKey = show(unit).replace(/^crm\//, '');
  for (const [spec, kind] of references(file, text)) {
    if (spec.startsWith('.')) {
      const target = path.resolve(path.dirname(file), spec);
      if (!inside(target, CRM)) {
        fail(file, `${kind} "${spec}" leaves crm/. The platform must not load anything from the website or the rest of the repository.`);
      } else if (!inside(target, unit)) {
        // The one sanctioned cross-package path: Tailwind must be told where the shared UI's class names live.
        const tailwindSource = kind === 'css @source' && inside(target, path.join(CRM, 'packages'));
        if (!tailwindSource)
          fail(file, `${kind} "${spec}" reaches into another app or package by path. Import it by package name instead.`);
      }
    } else if (spec.startsWith('@cadlete/')) {
      const pkg = spec.split('/')[1];
      const allowed = ALLOWED_PACKAGES[unitKey];
      if (allowed && !allowed.includes(pkg)) {
        const why =
          FRONT_ENDS.includes(pkg) || pkg === 'api'
            ? 'Apps never import each other.'
            : `Allowed here: ${allowed.map((a) => `@cadlete/${a}`).join(', ') || 'none'}.`;
        fail(file, `${kind} "${spec}" is not allowed from ${unitKey}. ${why}`);
      }
    }
  }
}

for (const pkgFile of ['package.json', ...Object.keys(ALLOWED_PACKAGES).map((u) => `${u}/package.json`)]) {
  const full = path.join(CRM, pkgFile);
  if (!existsSync(full)) continue;
  const pkg = JSON.parse(readFileSync(full, 'utf8'));
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    for (const [name, version] of Object.entries(pkg[field] ?? {})) {
      if (/^(file|link):/.test(version) && !inside(path.resolve(path.dirname(full), version.replace(/^(file|link):/, '')), CRM)) {
        fail(full, `${field}.${name} points outside crm/ (${version}).`);
      }
    }
  }
  for (const ws of pkg.workspaces ?? []) {
    if (ws.startsWith('..')) fail(full, `workspace "${ws}" points outside crm/.`);
  }
}

// ------------------------------------------------------------ website side

let websiteFiles = [];
if (HAS_WEBSITE) {
  websiteFiles = [
    ...walk(path.join(REPO, 'src')),
    ...walk(path.join(REPO, 'scripts')),
    ...readdirSync(REPO)
      .filter((n) => CODE.test(n))
      .map((n) => path.join(REPO, n))
      .filter((p) => statSync(p).isFile()),
  ];
  for (const file of websiteFiles) {
    const text = readFileSync(file, 'utf8');
    for (const [spec, kind] of references(file, text)) {
      if (spec.startsWith('@cadlete/')) fail(file, `${kind} "${spec}": the website must not depend on the platform's packages.`);
      else if (spec.startsWith('.') && inside(path.resolve(path.dirname(file), spec), CRM)) {
        fail(file, `${kind} "${spec}" loads a file from crm/. The website must not use the platform's code.`);
      }
    }
    // The website links to the platform; it never talks to its API.
    if (/\/api\/v1\b/.test(text)) fail(file, 'mentions "/api/v1". The website must not call the platform API.');
  }

  const sitePkg = JSON.parse(readFileSync(path.join(REPO, 'package.json'), 'utf8'));
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    for (const [name, version] of Object.entries(sitePkg[field] ?? {})) {
      if (name.startsWith('@cadlete/') || /crm[\\/]/.test(String(version)))
        fail(path.join(REPO, 'package.json'), `${field}.${name} ties the website to the platform.`);
    }
  }
  if ((sitePkg.workspaces ?? []).some((w) => /(^|[\\/])crm([\\/]|$)/.test(w))) {
    fail(path.join(REPO, 'package.json'), 'the website must not list crm/ as a workspace.');
  }
  const tsconfig = readFileSync(path.join(REPO, 'tsconfig.json'), 'utf8');
  if (!/"exclude"\s*:\s*\[[^\]]*"crm"/.test(tsconfig))
    fail(path.join(REPO, 'tsconfig.json'), 'must exclude "crm" so the website type-check ignores the platform.');
}

// ------------------------------------------------------------------ report

if (problems.length) {
  console.error(`Boundary check FAILED (${problems.length}):\n`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(
  `Boundary check passed: ${crmFiles.length} platform files` +
    (HAS_WEBSITE ? ` and ${websiteFiles.length} website files, no crossings.` : ' (no website next to crm/, website checks skipped).'),
);
