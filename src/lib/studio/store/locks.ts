// Web Locks: how the tabs of the app know about each other. One lock per project that is open for
// writing, and one held while a project file comes in.

const PREFIX = 'yue2-studio:';

export const projectLock = (id: string) => `${PREFIX}project:${id}`;
export const IMPORT_LOCK = `${PREFIX}import`;
export const SWEEP_LOCK = `${PREFIX}sweep`;

export interface Held {
	/** Resolves once another can have it: a while after it was let go, in every browser. */
	release(): Promise<void>;
}

export interface HoldOptions {
	mode?: LockMode;
	/** How long to wait for whoever has it, in ms; absent: not at all. */
	wait?: number;
	/** Take it from whoever has it. */
	steal?: boolean;
	/** It was taken from us. */
	onLost?: () => void;
}

function manager(): LockManager | undefined {
	return (globalThis.navigator as Navigator | undefined)?.locks;
}

/**
 * Hold a lock until `release`; null when another has it. A browser without Web Locks always gets
 * it: the number of the last save (projects.ts) still catches two writers there.
 */
export function holdLock(name: string, opts: HoldOptions = {}): Promise<Held | null> {
	const locks = manager();
	if (!locks) return Promise.resolve({ release: () => Promise.resolve() });
	return new Promise((resolve, reject) => {
		let letGo!: () => void;
		const until = new Promise<void>((done) => (letGo = done));
		let held = false;
		const giveUp = new AbortController();
		let timer: ReturnType<typeof setTimeout> | undefined;
		const options: LockOptions = { mode: opts.mode ?? 'exclusive' };
		if (opts.steal) options.steal = true;
		else if (!opts.wait) options.ifAvailable = true;
		else {
			options.signal = giveUp.signal;
			timer = setTimeout(() => giveUp.abort(), opts.wait);
		}
		const free = locks
			.request(name, options, (lock) => {
				clearTimeout(timer);
				if (!lock) return resolve(null);
				held = true;
				resolve({
					release() {
						letGo();
						return free;
					}
				});
				return until;
			})
			.catch((e: unknown) => {
				clearTimeout(timer);
				if (held) opts.onLost?.();
				else if (giveUp.signal.aborted) resolve(null);
				else reject(e instanceof Error ? e : new Error(String(e)));
			});
	});
}

/** Names of the studio's locks held in any tab, this one's too; null: this browser can't say. */
export async function heldLocks(): Promise<string[] | null> {
	const locks = manager();
	if (!locks) return null;
	const { held = [] } = await locks.query();
	return held.flatMap((l) => (l.name?.startsWith(PREFIX) ? [l.name] : []));
}
