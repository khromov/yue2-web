import prettier from 'eslint-config-prettier';
import path from 'node:path';
import js from '@eslint/js';
import svelte from 'eslint-plugin-svelte';
import { defineConfig, includeIgnoreFile } from 'eslint/config';
import globals from 'globals';
import ts from 'typescript-eslint';

const gitignorePath = path.resolve(import.meta.dirname, '.gitignore');

export default defineConfig(
	includeIgnoreFile(gitignorePath),
	js.configs.recommended,
	ts.configs.recommendedTypeChecked,
	svelte.configs.recommended,
	prettier,
	svelte.configs.prettier,
	{
		languageOptions: {
			parserOptions: { projectService: true },
			globals: { ...globals.browser, ...globals.node }
		},
		rules: {
			// typescript-eslint strongly recommend that you do not use the no-undef lint rule on TypeScript projects.
			// see: https://typescript-eslint.io/troubleshooting/faqs/eslint/#i-get-errors-from-the-no-undef-rule-about-global-variables-not-being-defined-even-though-there-are-no-typescript-errors
			'no-undef': 'off'
		}
	},
	{
		files: ['**/*.svelte', '**/*.svelte.ts', '**/*.svelte.js'],
		languageOptions: {
			parserOptions: {
				projectService: true,
				extraFileExtensions: ['.svelte'],
				parser: ts.parser
			}
		}
	},
	{
		rules: {
			// Backends implement an async interface; many methods legitimately complete synchronously.
			'@typescript-eslint/require-await': 'off'
		}
	},
	{
		// Scripts under tools/ (Bun, Playwright) and the Blood port's shader build are outside the
		// TypeScript project: lint them without type information
		files: ['tools/**/*.mjs', 'tools/**/*.ts', 'blood/kernels/**/*.ts', 'blood/ggmlengine/**/*.ts'],
		extends: [ts.configs.disableTypeChecked]
	},
	{
		// The remote server is a Bun project of its own (backend/: `bun check` types it, with its
		// own dependencies), and so is the trailer (promo/): lint them without type information too
		files: ['backend/**/*.ts', 'promo/**/*.ts'],
		extends: [ts.configs.disableTypeChecked]
	},
	{
		// the last is what blood/.gitignore leaves out: scratch of the parity runs
		ignores: ['backend/dist/', 'vendor/', 'blood/parity/.cache/']
	}
);
