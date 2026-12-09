// Keeping in step with the site (update.ts), against a stand-in for git: which commits it updates
// to, when, and that it never does more than fast-forward.
import { describe, expect, test } from 'bun:test';
import { Updater, type Exec } from '../src/update';

const OURS = 'a'.repeat(40);
const NEWER = 'b'.repeat(40);
const OLDER = 'c'.repeat(40);
const UNKNOWN = 'd'.repeat(40);

/** A repository where OLDER → OURS → NEWER, UNKNOWN isn't fetched, and commands are recorded. */
function setup(opts: { enabled?: boolean; idle?: boolean; mergeFails?: boolean } = {}) {
	const calls: string[] = [];
	const run: Exec = async (cmd) => {
		calls.push(cmd.join(' '));
		const [, sub, ...args] = cmd;
		if (sub === 'cat-file') return { ok: !args[1]!.startsWith(UNKNOWN), out: '' };
		if (sub === 'merge-base') {
			const [, a, b] = args;
			const order = [OLDER, OURS, NEWER];
			return { ok: order.indexOf(a!) <= order.indexOf(b!), out: '' };
		}
		if (sub === 'merge') return { ok: !opts.mergeFails, out: opts.mergeFails ? 'conflict' : '' };
		return { ok: true, out: '' };
	};
	const jobs = { closed: false, idle: opts.idle ?? true };
	let restarts = 0;
	const logs: string[] = [];
	const updater = new Updater({
		version: { repo: '/repo', commit: OURS },
		enabled: opts.enabled ?? true,
		jobs,
		restart: () => restarts++,
		run,
		log: (m) => logs.push(m),
		idlePollMs: 5
	});
	return { updater, calls, jobs, logs, restarts: () => restarts };
}

describe('the backend keeps in step with the site', () => {
	test('the same commit: nothing to do, no git command', async () => {
		const s = setup();
		await s.updater.siteCommit(OURS);
		expect(s.calls).toEqual([]);
		expect(s.restarts()).toBe(0);
	});

	test('a newer site: fetch, fast-forward to exactly its commit, install, restart', async () => {
		const s = setup();
		await s.updater.siteCommit(NEWER);
		expect(s.calls).toEqual([
			'git fetch --quiet origin',
			`git cat-file -e ${NEWER}^{commit}`,
			`git merge-base --is-ancestor ${OURS} ${NEWER}`,
			`git merge --ff-only ${NEWER}`,
			`${process.execPath} install --frozen-lockfile`
		]);
		expect(s.restarts()).toBe(1);
	});

	test('waits for the queue to finish, taking no new job meanwhile', async () => {
		const s = setup({ idle: false });
		await s.updater.siteCommit(NEWER);
		expect(s.jobs.closed).toBe(true);
		expect(s.restarts()).toBe(0);
		s.jobs.idle = true;
		await Bun.sleep(30);
		expect(s.restarts()).toBe(1);
	});

	test('an older or unknown site commit: never moves this checkout', async () => {
		for (const site of [OLDER, UNKNOWN]) {
			const s = setup();
			await s.updater.siteCommit(site);
			expect(s.calls.some((c) => c.startsWith('git merge '))).toBe(false);
			expect(s.restarts()).toBe(0);
			expect(s.jobs.closed).toBe(false);
		}
	});

	test('AUTO_UPDATE off: says so, runs no git command', async () => {
		const s = setup({ enabled: false });
		await s.updater.siteCommit(NEWER);
		expect(s.calls).toEqual([]);
		expect(s.logs.join('\n')).toContain('AUTO_UPDATE is off');
	});

	test('a fast-forward that fails: jobs again, and that commit is not tried again', async () => {
		const s = setup({ mergeFails: true });
		await s.updater.siteCommit(NEWER);
		expect(s.restarts()).toBe(0);
		expect(s.jobs.closed).toBe(false);
		const before = s.calls.length;
		await s.updater.siteCommit(NEWER);
		expect(s.calls.length).toBe(before);
	});

	test('the site back on this commit while waiting: take jobs again', async () => {
		const s = setup({ idle: false });
		await s.updater.siteCommit(NEWER);
		expect(s.jobs.closed).toBe(true);
		await s.updater.siteCommit(OURS);
		expect(s.jobs.closed).toBe(false);
		s.jobs.idle = true;
		await Bun.sleep(30);
		expect(s.restarts()).toBe(0);
	});
});
