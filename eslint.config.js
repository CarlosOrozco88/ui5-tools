//@ts-check
'use strict';

const js = require('@eslint/js');
const tsPlugin = require('@typescript-eslint/eslint-plugin');
const prettierRecommended = require('eslint-plugin-prettier/recommended');

/** @type {import('eslint').Linter.Config[]} */
module.exports = [
  {
    ignores: ['scripts/**', 'out/**', 'runtime/**', 'webpack.config.js', 'eslint.config.js'],
  },
  {
    ...js.configs.recommended,
    files: ['**/*.ts'],
  },
  // parser + plugin + eslint-recommended overrides for TS + recommended rules
  ...tsPlugin.configs['flat/recommended'].map((config) => ({ ...config, files: ['**/*.ts'] })),
  // prettier plugin + eslint-config-prettier (must be last to disable conflicting rules)
  prettierRecommended,
  {
    files: ['**/*.ts'],
    rules: {
      'no-async-promise-executor': 0,
      '@typescript-eslint/ban-ts-comment': 0,
      '@typescript-eslint/no-explicit-any': 0,
      '@typescript-eslint/explicit-module-boundary-types': 0,
      '@typescript-eslint/no-non-null-assertion': 0,
      // `new Error(msg, { cause })` needs lib es2022; tsconfig targets es2020
      'preserve-caught-error': 0,
      // keep typescript-eslint <= v7 behaviour: unused `catch (e)` bindings are allowed
      '@typescript-eslint/no-unused-vars': ['error', { caughtErrors: 'none' }],
    },
  },
];
