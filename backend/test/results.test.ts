// The folders of the jobs' files, which only the server's own user may read.

import { afterAll, beforeAll, expect, test } from 'bun:test';
import { chmod, mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeFolder, openResults } from '../src/results';

let dir: string;
beforeAll(async () => (dir = await mkdtemp(join(tmpdir(), 'yue2-results-test-'))));
afterAll(() => rm(dir, { recursive: true, force: true }));

const mode = async (path: string) => (await stat(path)).mode & 0o777;

test('the server’s own folder is closed to others, one from an older version too', async () => {
	const results = join(dir, 'own');
	await mkdir(results);
	await chmod(results, 0o755);
	await openResults(results, true);
	expect(await mode(results)).toBe(0o700);
	await makeFolder(join(results, 'job'));
	expect(await mode(join(results, 'job'))).toBe(0o700);
});

test('one the person named stays as open as they have it; the jobs’ in it are closed', async () => {
	const results = join(dir, 'named');
	await mkdir(results);
	await chmod(results, 0o755);
	await openResults(results, false);
	expect(await mode(results)).toBe(0o755);
	await makeFolder(join(results, 'job'));
	expect(await mode(join(results, 'job'))).toBe(0o700);
});

test.skipIf(process.getuid?.() === 0)('one that another user made first is refused', async () => {
	await expect(openResults('/usr', true)).rejects.toThrow('RESULTS_DIR');
});
