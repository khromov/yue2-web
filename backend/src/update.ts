// Keeping in step with the site. The site tells its commit on every connection (the tunnel's
// hello); this backend runs from a git checkout of the same repository. When the site runs a
// newer commit (this one is its ancestor), the backend takes no new job, lets the queue finish,
// fast-forwards to exactly the site's commit, installs its dependencies and exits with
// RESTART_CODE: its supervisor (supervise.ts, `bun run server`) starts it again on the new code.
// A site on an older or unrelated commit is only reported: nothing is ever reset or discarded.

import { join } from 'node:path';
import type { Jobs } from './jobs';

/** The backend stopped to run again on updated code (supervise.ts restarts it at once). */
export const RESTART_CODE = 75;

/** How often a draining backend looks whether its queue has finished. */
const IDLE_POLL_MS = 2000;

/** Runs a command; ok is its exit code being 0. */
export type Exec = (cmd: string[], cwd: string) => Promise<{ ok: boolean; out: string }>;

export const exec: Exec = async (cmd, cwd) => {
	try {
		const p = Bun.spawn(cmd, { cwd, stdout: 'pipe', stderr: 'pipe' });
		const [out, err, code] = await Promise.all([
			new Response(p.stdout).text(),
			new Response(p.stderr).text(),
			p.exited
		]);
		return { ok: code === 0, out: (out + err).trim() };
	} catch (e) {
		return { ok: false, out: e instanceof Error ? e.message : String(e) };
	}
};

/** The checkout this backend runs from (its top directory) and its commit; null: not one. */
export async function gitVersion(
	dir: string,
	run: Exec = exec
): Promise<{ repo: string; commit: string } | null> {
	const top = await run(['git', 'rev-parse', '--show-toplevel'], dir);
	const head = await run(['git', 'rev-parse', 'HEAD'], dir);
	if (!top.ok || !head.ok) return null;
	return { repo: top.out, commit: head.out };
}

const short = (sha: string) => sha.slice(0, 12);

export interface UpdaterOptions {
	/** The checkout and its commit (gitVersion); null: not a checkout, never updated. */
	version: { repo: string; commit: string } | null;
	/** AUTO_UPDATE: update when the site is ahead (else only say so). */
	enabled: boolean;
	jobs: Pick<Jobs, 'closed' | 'idle'>;
	/** Stop, to run again on the updated code. */
	restart(): void;
	run?: Exec;
	log?(message: string): void;
	idlePollMs?: number;
}

export class Updater {
	/** The commit being updated to, once the queue has finished. */
	target: string | null = null;
	/** Commits an update to failed: not tried again (every reconnection says hello). */
	private failed = new Set<string>();
	private checking: Promise<void> = Promise.resolve();
	private poll: ReturnType<typeof setInterval> | null = null;
	private readonly run: Exec;
	private readonly log: (message: string) => void;

	constructor(private opts: UpdaterOptions) {
		this.run = opts.run ?? exec;
		this.log = opts.log ?? ((m) => console.log(m));
	}

	/** The site runs `commit` ('' if it doesn't know). Checks run one after the other. */
	siteCommit(commit: string): Promise<void> {
		this.checking = this.checking.then(() => this.check(commit.trim().toLowerCase()));
		return this.checking;
	}

	private async check(site: string) {
		const v = this.opts.version;
		if (!site) return this.log('update: the site doesn’t say which commit it runs');
		if (!v) return this.log('update: not a git checkout: this backend can’t update itself');
		if (site === v.commit) {
			if (this.target) this.cancel('the site runs this backend’s commit again');
			return;
		}
		if (site === this.target || this.failed.has(site)) return;
		// off (a site on this machine, by default): no git command at all, only the difference
		if (!this.opts.enabled)
			return this.log(
				`update: the site runs ${short(site)}, this backend ${short(v.commit)} ` +
					'(AUTO_UPDATE is off: not updating)'
			);
		const git = (...args: string[]) => this.run(['git', ...args], v.repo);
		// what the site runs may have been pushed after this checkout last looked
		const fetched = await git('fetch', '--quiet', 'origin');
		if (!fetched.ok) this.log(`update: git fetch failed: ${fetched.out}`);
		if (!(await git('cat-file', '-e', `${site}^{commit}`)).ok)
			return this.log(
				`update: the site runs ${short(site)}, a commit this checkout doesn’t have: not updating`
			);
		if (!(await git('merge-base', '--is-ancestor', v.commit, site)).ok) {
			if (this.target) this.cancel('the site went back to an older commit');
			return this.log(
				`update: the site runs ${short(site)}, not a newer version of this backend’s ` +
					`${short(v.commit)}: not updating`
			);
		}
		const again = this.target !== null;
		this.target = site;
		this.opts.jobs.closed = true;
		this.log(
			`update: the site runs a newer commit, ${short(site)} (this backend ${short(v.commit)}): ` +
				(again ? 'updating to that one instead' : 'no new job until the queue has finished')
		);
		this.poll ??= setInterval(() => void this.whenIdle(), this.opts.idlePollMs ?? IDLE_POLL_MS);
		await this.whenIdle();
	}

	/** Stop waiting to update, and take jobs again. */
	private cancel(why: string) {
		this.log(`update: not updating any more (${why})`);
		this.target = null;
		this.opts.jobs.closed = false;
		if (this.poll) clearInterval(this.poll);
		this.poll = null;
	}

	private applying = false;

	/** The queue has finished: update to the target, and restart. */
	private async whenIdle() {
		const target = this.target;
		const v = this.opts.version;
		if (!target || !v || this.applying || !this.opts.jobs.idle) return;
		this.applying = true;
		if (this.poll) clearInterval(this.poll);
		this.poll = null;
		try {
			const merged = await this.run(['git', 'merge', '--ff-only', target], v.repo);
			if (!merged.ok) {
				this.failed.add(target);
				this.cancel(`git merge --ff-only ${short(target)} failed: ${merged.out}`);
				return;
			}
			const installed = await this.run(
				// this Bun (PATH may not have one: a systemd service)
				[process.execPath, 'install', '--frozen-lockfile'],
				join(v.repo, 'backend')
			);
			// the code is the site's now: restart even so (the supervisor waits longer if it crashes)
			if (!installed.ok) this.log(`update: bun install failed: ${installed.out}`);
			this.log(`update: now at ${short(target)}: restarting`);
			this.opts.restart();
		} finally {
			this.applying = false;
		}
	}
}
