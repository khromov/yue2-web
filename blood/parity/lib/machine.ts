// The machine: what the goldens hold for, and who else is using the GPU.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { cpus, release, totalmem } from 'node:os';
import { join } from 'node:path';
import { cleanEnv, UserError } from './config.ts';

export const LINUX = process.platform === 'linux';

export interface Machine {
	gpu: string;
	/** 0 where nobody says. */
	gpuCores: number;
	os: string;
	/**
	 * What else decides the reference's results: the build of macOS, or on Linux the GPU's driver and the
	 * processor, which works out the decoder's matrix products there.
	 */
	build: string;
	memoryGb: number;
	cpus: number;
}

const text = (command: string, ...args: string[]) =>
	execFileSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 28 });

let known: Machine | undefined;
/** Where the GPU of [[machine]] stands among all that Vulkan lists. */
let listedAt = 0;

/**
 * The GPU the port opens, in what `vulkaninfo --summary` says: number `wanted` of the GPUs that are
 * not a processor, as its `YUE2_GPU` counts them. `index` counts every one, as ggml's
 * GGML_VK_VISIBLE_DEVICES does.
 */
export function chosenGpu(
	summary: string,
	wanted: number
): { index: number; about: string } | undefined {
	const listed = summary.split(/^GPU\d+:\n/m).slice(1);
	let n = 0;
	for (const [index, about] of listed.entries()) {
		if (/^\s*deviceType\s*= PHYSICAL_DEVICE_TYPE_CPU\s*$/m.test(about)) continue;
		if (n++ === wanted) return { index, about };
	}
	return undefined;
}

/** The GPU the reference has to run on, by ggml's count: the one the port opens. */
export function referenceGpu(): number {
	machine();
	return listedAt;
}

export function machine(): Machine {
	if (known) return known;
	if (LINUX) return (known = linuxMachine());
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

function linuxMachine(): Machine {
	let summary: string;
	try {
		// The reference and the port take a GPU by its number: this lists them in the same order.
		summary = execFileSync('vulkaninfo', ['--summary'], {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore'],
			env: cleanEnv()
		});
	} catch {
		throw new UserError('vulkaninfo does not run: the package vulkan-tools has it');
	}
	// cleanEnv keeps YUE2_GPU from the reference: it is told the same GPU in ggml's way
	const asked = process.env.YUE2_GPU ?? '';
	if (!/^\d*$/.test(asked)) throw new UserError(`YUE2_GPU is "${asked}", not the number of a GPU`);
	const chosen = chosenGpu(summary, Number(asked));
	if (!chosen && Number(asked) > 0) {
		throw new UserError(`YUE2_GPU=${asked}: vulkaninfo lists no such GPU. It counts them from 0`);
	}
	listedAt = chosen?.index ?? 0;
	const about = chosen?.about ?? '';
	const value = (key: string) => new RegExp(`^\\s*${key}\\s*= (.*)$`, 'm').exec(about)?.[1].trim();
	// ggml's processor code is built for the machine: with AVX-512 it adds up in another order.
	const flags =
		/^flags\s*:(.*)$/m.exec(readFileSync('/proc/cpuinfo', 'utf8'))?.[1].split(' ') ?? [];
	const widest = ['avx512f', 'avx2', 'avx'].find((f) => flags.includes(f)) ?? 'no AVX';
	return {
		gpu: value('deviceName') ?? 'unknown GPU',
		gpuCores: 0,
		os: `Linux ${release()}`,
		build: `${value('driverInfo') ?? 'unknown driver'}, ${cpus()[0].model.trim()} with ${widest}`,
		memoryGb: Math.round(totalmem() / 2 ** 30),
		cpus: cpus().length
	};
}

export function describe(m: Machine): string {
	const cores = m.gpuCores ? `${m.gpuCores} GPU cores, ` : '';
	return `${m.gpu} (${cores}${m.memoryGb} GB), ${m.os} (${m.build})`;
}

/** The GPU's folder in /sys, on Linux: the first amdgpu or other card that says how busy it is. */
export function gpuFolder(): string | undefined {
	const root = '/sys/class/drm';
	if (!existsSync(root)) return undefined;
	return readdirSync(root)
		.filter((name) => /^card\d+$/.test(name))
		.sort()
		.map((name) => join(root, name, 'device'))
		.find((dir) => existsSync(join(dir, 'gpu_busy_percent')));
}

/** Of 1, at this moment, or NaN when nobody says. */
export function gpuBusy(): number {
	if (LINUX) {
		const dir = gpuFolder();
		return dir ? Number(readFileSync(join(dir, 'gpu_busy_percent'), 'utf8')) / 100 : NaN;
	}
	const gpu = text('ioreg', '-r', '-d', '1', '-w', '0', '-c', 'IOAccelerator');
	return Number(/"Device Utilization %"=(\d+)/.exec(gpu)?.[1] ?? NaN) / 100;
}

/** What a process's open files say of its GPU time, in milliseconds: one entry for each client of a GPU. */
export function clientTimes(fdinfos: string[]): number {
	const clients = new Map<string, number>();
	for (const info of fdinfos) {
		// A client is there once for each file it is open as
		const id = `${/^drm-pdev:\s*(.*)$/m.exec(info)?.[1]} ${/^drm-client-id:\s*(.*)$/m.exec(info)?.[1]}`;
		let ns = 0;
		for (const m of info.matchAll(/^drm-engine-(?!capacity)[\w-]+:\s*(\d+) ns$/gm))
			ns += Number(m[1]);
		clients.set(id, Math.max(ns, clients.get(id) ?? 0));
	}
	return [...clients.values()].reduce((a, b) => a + b, 0) / 1e6;
}

/** Only of this user's own programs: another's files are closed to us, and [[gpuBusy]] has to show them. */
function linuxGpuTimes(): Map<number, { name: string; ms: number }> {
	const out = new Map<number, { name: string; ms: number }>();
	for (const pid of readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
		try {
			const infos: string[] = [];
			for (const fd of readdirSync(`/proc/${pid}/fd`)) {
				if (!readlinkSync(`/proc/${pid}/fd/${fd}`).startsWith('/dev/dri/')) continue;
				infos.push(readFileSync(`/proc/${pid}/fdinfo/${fd}`, 'utf8'));
			}
			if (!infos.length) continue;
			const name = readFileSync(`/proc/${pid}/comm`, 'utf8').trim();
			out.set(Number(pid), { name, ms: clientTimes(infos) });
		} catch {
			// It ended meanwhile, or belongs to somebody else
		}
	}
	return out;
}

/** GPU time each process has used since it opened the GPU, in milliseconds, by process id. */
export function gpuTimes(): Map<number, { name: string; ms: number }> {
	if (LINUX) return linuxGpuTimes();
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
const DESKTOP = LINUX
	? /^(Xorg|Xwayland|gnome-shell|kwin_(x11|wayland)|sway|Hyprland|weston|plasmashell)$/
	: /^WindowServer$/;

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
		const all = [...this.used].sort((a, b) => b[1] - a[1]);
		const desktop = all.reduce((sum, [name, ms]) => sum + (DESKTOP.test(name) ? ms : 0), 0);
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
