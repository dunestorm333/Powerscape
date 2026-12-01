// ESLint flat config for the whole monorepo: `npm run lint` from the root.
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores([
    '**/node_modules/',
    '**/dist/',
    '**/build/',
    '**/coverage/',
    '**/data/',
    '**/*.tsbuildinfo',
    'frontend/public/',
    // Playwright's output (reports, traces, saved sessions).
    'e2e/playwright-report/',
    'e2e/test-results/',
    'e2e/.auth/',
  ]),

  js.configs.recommended,
  tseslint.configs.recommended,

  {
    rules: {
      // `any` is kept deliberately at untyped boundaries (jsonb audit snapshots, raw SQL rows).
      '@typescript-eslint/no-explicit-any': 'off',
      // Unused names are errors, but a leading underscore marks one as deliberately unused.
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
          ignoreRestSiblings: true,
        },
      ],
    },
  },

  // Backend, shared package, tooling and the E2E suite (Playwright runs in Node) run on Node.
  {
    files: ['backend/**', 'packages/**', 'scripts/**', 'e2e/**', '*.{js,ts}', 'frontend/vite.config.ts'],
    languageOptions: { globals: globals.node },
  },

  // The frontend runs in the browser, with React hooks.
  {
    files: ['frontend/src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    extends: [reactHooks.configs.flat.recommended],
    rules: {
      // The app doesn't use the React Compiler; these rules flag idioms it relies on on purpose:
      // the "latest values in a ref" pattern and refs returned from drag hooks,
      'react-hooks/refs': 'off',
      // state reset in an effect when its input changes (closing a menu that emptied, etc.),
      'react-hooks/set-state-in-effect': 'off',
      // Date.now() / Math.random() read during render for display and initial state,
      'react-hooks/purity': 'off',
      // and a running offset across grouped list rows mutated while rendering.
      'react-hooks/immutability': 'off',
    },
  },
);
