// Whether a time measured now would mean anything: is the machine ours alone?

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { cpus, loadavg } from 'node:os';
import { join } from 'node:path';
import { ClockWatch, type Clock } from './clock.ts';
import { familyOf, gpuBusy, GpuWatch, LINUX, pct } from './machine.ts';

/** The most a quiet machine shows. The desktop is always drawn, so none of these is 0. */
export const LIMIT = {
	/** The GPU's own "Device Utilization %", averaged over the check, with nothing of ours running. */
	utilization: 0.2,
	/** GPU time of programs other than the desktop. */
	others: 0.05,
	/** Runnable threads for each processor: the engines wait for the processor after every token. */
	load: 0.5
};

/** Programs that would be running a model: either engine, and the reference's test programs. */
const ENGINE = /^(yue-\w+|yue2[\w-]*|test-(lm|nar|vae|slider|lora|sheetsage|tokenizer)[\w-]*)$/;

export interface IdleCheck {
	at: string;
	idle: boolean;
	/** Why not. */
	problems: string[];
	/** Of 1, over the check: the mean and the highest sample. */
	utilization: number;
	highest: number;
	others: number;
	desktop: number;
	/** Who used the GPU most. */
	by: string;
	engines: string[];
	loadAverage: number;
	power: string;
}

const text = (command: string, ...args: string[]) =>
	execFileSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 28 });

/** Engines that run now, `ours` and what it started aside. */
export function otherEngines(ours = 0): string[] {
	const family = ours ? familyOf(ours) : new Set<number>();
	const out: string[] = [];
	for (const line of text('ps', '-axo', 'pid=,comm=').split('\n')) {
		const m = /^\s*(\d+)\s+(.*)$/.exec(line);
		const name = m?.[2].split('/').at(-1) ?? '';
		if (m && ENGINE.test(name) && !family.has(Number(m[1]))) out.push(`${name} (${m[1]})`);
	}
	return out;
}

/** In the words of `pmset`. */
function powerSource(): string {
	if (!LINUX) return /drawing from '([^']+)'/.exec(text('pmset', '-g', 'batt'))?.[1] ?? 'unknown';
	const root = '/sys/class/power_supply';
	const supplies = existsSync(root) ? readdirSync(root) : [];
	const says = (name: string, file: string) => {
		const path = join(root, name, file);
		return existsSync(path) ? readFileSync(path, 'utf8').trim() : '';
	};
	const discharging = supplies.some(
		(name) => says(name, 'type') === 'Battery' && says(name, 'status') === 'Discharging'
	);
	return discharging ? 'Battery Power' : 'AC Power';
}

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** Watches the machine for two seconds. Nothing of ours may be running. */
export async function checkIdle(): Promise<IdleCheck> {
	// The kernel's figure is a mean over the last seconds: right after a run it still shows that run.
	if (LINUX) await new Promise((done) => setTimeout(done, 6000));
	const samples: number[] = [];
	const watch = new GpuWatch(10_000);
	const from = performance.now();
	for (let i = 0; i < 8; i++) {
		await sleep(250);
		samples.push(gpuBusy());
	}
	const elapsed = performance.now() - from;
	const use = watch.stop();
	const check: IdleCheck = {
		at: new Date().toISOString(),
		idle: false,
		problems: [],
		utilization: samples.reduce((a, b) => a + b, 0) / samples.length,
		highest: Math.max(...samples),
		others: use.others / elapsed,
		desktop: use.desktop / elapsed,
		by: use.by,
		engines: otherEngines(),
		loadAverage: loadavg()[0],
		power: powerSource()
	};
	check.problems = problemsOf(check);
	check.idle = check.problems.length === 0;
	return check;
}

export function problemsOf(
	c: Pick<IdleCheck, 'utilization' | 'others' | 'by' | 'engines' | 'loadAverage' | 'power'>
): string[] {
	const out: string[] = [];
	if (c.engines.length) out.push(`running: ${c.engines.join(', ')}`);
	// Not a number means that the system said nothing: then nobody knows that the GPU is idle.
	if (!(c.utilization <= LIMIT.utilization)) {
		out.push(`the GPU is ${pct(c.utilization)} busy (${c.by || 'nobody says with what'})`);
	} else if (c.others > LIMIT.others) {
		out.push(`other programs use ${pct(c.others)} of the GPU (${c.by})`);
	}
	const load = c.loadAverage / cpus().length;
	if (load > LIMIT.load) out.push(`the load average is ${c.loadAverage.toFixed(1)}`);
	if (c.power === 'Battery Power') out.push('the machine runs on its battery');
	return out;
}

/** Checks until the machine is idle, or for `maxWaitMs`. Returns the last check. */
export async function waitUntilIdle(maxWaitMs: number): Promise<IdleCheck> {
	const until = performance.now() + maxWaitMs;
	for (let said = false; ; said = true) {
		const check = await checkIdle();
		if (check.idle || performance.now() > until) return check;
		if (!said) process.stderr.write(`Waiting: ${check.problems.join('; ')}\n`);
		await sleep(2000);
	}
}

export interface Disturbance {
	/** Shares of the run. */
	others: number;
	desktop: number;
	by: string;
	engines: string[];
	/** The GPU's clock, where it can be read. */
	clock?: Clock;
}

/** Watches the machine while one of ours runs. */
export class RunWatch {
	private gpu = new GpuWatch();
	private clock = new ClockWatch();
	private engines = new Set<string>();
	private timer = setInterval(() => this.look(), 1000);
	private from = performance.now();
	private pid = 0;

	set ours(pid: number) {
		this.pid = pid;
		this.gpu.ours = pid;
	}

	private look() {
		if (this.pid) for (const name of otherEngines(this.pid)) this.engines.add(name);
	}

	stop(): Disturbance {
		clearInterval(this.timer);
		const elapsed = performance.now() - this.from;
		const use = this.gpu.stop();
		return {
			others: use.others / elapsed,
			desktop: use.desktop / elapsed,
			by: use.by,
			engines: [...this.engines],
			clock: this.clock.stop()
		};
	}
}

/** Why a run does not count, or nothing. */
export function disturbed(d: Disturbance): string | undefined {
	if (d.engines.length) return `${d.engines.join(', ')} ran at the same time`;
	if (d.others > LIMIT.others) return `other programs used ${pct(d.others)} of the GPU (${d.by})`;
	if (d.desktop > LIMIT.utilization) return `the desktop used ${pct(d.desktop)} of the GPU`;
	return undefined;
}
