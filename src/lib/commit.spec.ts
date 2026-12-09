import { describe, expect, it } from 'vitest';
import { resolveCommit } from './commit';

const SHA = '103a3de0c1f2e3d4b5a6978869504132a3b4c5d6';
const OTHER = 'ffffffffffffffffffffffffffffffffffffffff';

describe('the build commit', () => {
	it('is the one git names, as git prints it', () => {
		expect(resolveCommit(() => `${SHA}\n`, OTHER)).toBe(SHA);
		expect(resolveCommit(() => SHA.toUpperCase())).toBe(SHA);
		// a SHA-256 repository
		expect(resolveCommit(() => 'a'.repeat(64))).toBe('a'.repeat(64));
	});

	it('is GITHUB_SHA when git fails or prints no hash', () => {
		const fails = () => {
			throw new Error('spawn git ENOENT');
		};
		expect(resolveCommit(fails, SHA)).toBe(SHA);
		// a repository without a commit: `git rev-parse HEAD` echoes "HEAD"
		expect(resolveCommit(() => 'HEAD\n', SHA)).toBe(SHA);
		expect(resolveCommit(() => '', SHA)).toBe(SHA);
	});

	it('is nothing, without failing, when neither names one', () => {
		const fails = () => {
			throw new Error('fatal: not a git repository');
		};
		expect(resolveCommit(fails)).toBe('');
		expect(resolveCommit(fails, '')).toBe('');
		expect(resolveCommit(() => 'HEAD', 'not a hash')).toBe('');
		// a short hash, or one too long, is no full one
		expect(resolveCommit(() => SHA.slice(0, 7), `${SHA}0`)).toBe('');
	});
});
