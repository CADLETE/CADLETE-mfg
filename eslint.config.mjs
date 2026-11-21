import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default tseslint.config(
  {
    // .astro pages are thin shells around React components; `astro check`
    // (npm run typecheck) covers them.
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.astro/**',
      '**/.local/**',
      '**/*.astro',
      // Astro's own generated-types reference.
      '**/env.d.ts',
      'apps/api/src/generated/**',
      'apps/api/storage/**',
      'apps/api/storage-test/**',
      'apps/api/tests/fixtures/**',
      // Third-party browser builds copied from node_modules (apps/client/scripts/copy-vendor.mjs).
      'apps/client/public/vendor/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Classic web workers served as static files.
    files: ['apps/client/public/workers/**/*.js'],
    languageOptions: { sourceType: 'script', globals: { ...globals.worker, occtimportjs: 'readonly' } },
  },
  {
    rules: {
      // API responses are typed loosely in several screens; tightening them is tracked work.
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['apps/api/**', 'scripts/**', '**/*.mjs', '**/*.config.ts'],
    languageOptions: { globals: globals.node },
  },
  {
    files: [
      'apps/client/**/*.{ts,tsx}',
      'apps/staff/**/*.{ts,tsx}',
      'apps/admin/**/*.{ts,tsx}',
      'packages/ui/**/*.{ts,tsx}',
      'packages/shared/**/*.ts',
    ],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
);
