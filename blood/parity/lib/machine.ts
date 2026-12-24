// The machine: what the goldens hold for, and who else is using the GPU.

import { execFileSync } from 'node:child_process';
import { cpus, totalmem } from 'node:os';

export interface Machine {
	gpu: string;
	gpuCores: number;
	os: string;
	build: string;
	memoryGb: number;
	cpus: number;
}

const text = (command: string, ...args: string[]) =>
	execFileSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 28 });

let known: Machine | undefined;

export function machine(): Machine {
	if (known) return known;
	const gpu = text('ioreg', '-rc', 'IOAccelerator', '-d', '1', '-w0');
	known = {
		gpu: /"model" = "([^"]+)"/.exec(gpu)?.[1] ?? 'unknown GPU',
		gpuCores: Number(/"gpu-core-count" = (\d+)/.exec(gpu)?.[1] ?? 0),
		os: `macOS ${text('sw_vers', '-productVersion').trim()}`,
		build: text('sw_vers', '-buildVersion').trim(),
		memoryGb: Math.round(totalmem() / 2 ** 30),
		cpus: cpus().length
	};
	return known;
}

export function describe(m: Machine): string {
	return `${m.gpu} (${m.gpuCores} GPU cores, ${m.memoryGb} GB), ${m.os} (${m.build})`;
}

/** GPU time each process has used since it opened the GPU, in milliseconds, by process id. */
export function gpuTimes(): Map<number, { name: string; ms: number }> {
	const out = new Map<number, { name: string; ms: number }>();
	const listing = text('ioreg', '-rc', 'IOAccelerator', '-d', '2', '-w0', '-l');
	for (const client of listing.split('+-o ').slice(2)) {
		const creator = /"IOUserClientCreator" = "pid (\d+), ([^"]*)"/.exec(client);
		if (!creator) continue;
		let ms = 0;
		for (const m of client.matchAll(/"accumulatedGPUTime"=(\d+)/g)) ms += Number(m[1]) / 1e6;
		const pid = Number(creator[1]);
		const before = out.get(pid);
		out.set(pid, { name: creator[2], ms: ms + (before?.ms ?? 0) });
	}
	return out;
}

/** Draws the desktop, always: nobody can wait for it to stop. */
const DESKTOP = 'WindowServer';

/** The processes that came from `pid`, and itself: a candidate may be a script around a program. */
export function familyOf(pid: number): Set<number> {
	const family = new Set([pid]);
	const pairs = text('ps', '-axo', 'pid=,ppid=')
		.trim()
		.split('\n')
		.map((line) => line.trim().split(/\s+/).map(Number));
	for (let before = 0; before !== family.size;) {
		before = family.size;
		for (const [child, parent] of pairs) if (family.has(parent)) family.add(child);
	}
	return family;
}

export interface GpuUse {
	/** GPU time of other programs, the desktop aside. */
	others: number;
	desktop: number;
	/** The most of it, for people. */
	by: string;
}

/**
 * Adds up the GPU time of everybody else, for as long as it runs. macOS counts too little of it: good
 * enough to tell that a run was disturbed, not to take the disturbance off.
 */
export class GpuWatch {
	private last = gpuTimes();
	private used = new Map<string, number>();
	private family = new Set<number>();
	private timer: ReturnType<typeof setInterval>;
	/** The process whose GPU time is not somebody else's. */
	ours = 0;

	constructor(everyMs = 1000) {
		this.timer = setInterval(() => this.sample(), everyMs);
	}

	private sample() {
		const now = gpuTimes();
		if (this.ours) for (const pid of familyOf(this.ours)) this.family.add(pid);
		for (const [pid, { name, ms }] of now) {
			// A process seen for the first time started after the last sample: all its time counts.
			const spent = ms - (this.last.get(pid)?.ms ?? 0);
			if (spent <= 0 || this.family.has(pid)) continue;
			this.used.set(name, (this.used.get(name) ?? 0) + spent);
		}
		this.last = now;
	}

	stop(): GpuUse {
		clearInterval(this.timer);
		this.sample();
		const desktop = this.used.get(DESKTOP) ?? 0;
		const all = [...this.used].sort((a, b) => b[1] - a[1]);
		return {
			others: all.reduce((sum, [, ms]) => sum + ms, 0) - desktop,
			desktop,
			by: all
				.slice(0, 4)
				.map(([name, ms]) => `${name} ${(ms / 1000).toFixed(1)} s`)
				.join(', ')
		};
	}
}

export const pct = (x: number) => `${(100 * x).toFixed(x < 0.1 ? 1 : 0)}%`;
