// How fast the GPU's clock runs. Under steady load the chip slows down to stay cool, and nothing else
// says so: neither the idle check nor `pmset -g therm`.

import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { CACHE } from './config.ts';
import { gpuBusy, gpuFolder, LINUX } from './machine.ts';

const SOURCE = join(import.meta.dirname, 'gpu-clock.c');

/**
 * Clock states by number, 1 the slowest, over the time the GPU worked. An M5 Pro's highest is 13. On Linux
 * the clock itself, in MHz.
 */
export interface Clock {
	mean: number;
	/** Of the seconds in which it worked at least half of the time. */
	least: number;
}

/** The reader's program, or nothing where it can't be built. */
function reader(): string | undefined {
	const program = join(CACHE, 'gpu-clock');
	try {
		if (!existsSync(program) || statSync(program).mtimeMs < statSync(SOURCE).mtimeMs) {
			mkdirSync(CACHE, { recursive: true });
			const frameworks = ['-framework', 'CoreFoundation', '-lIOReport'];
			execFileSync('clang', ['-O1', SOURCE, ...frameworks, '-o', program], { stdio: 'ignore' });
		}
		return program;
	} catch {
		return undefined;
	}
}

/** What lines of "ACTIVE STATE" say. */
export function clockOf(lines: string): Clock | undefined {
	const samples = lines
		.split('\n')
		.map((line) => line.split(' ').map(Number))
		.filter(([active, state]) => active > 0 && state > 0);
	const worked = samples.reduce((sum, [active]) => sum + active, 0);
	const busy = samples.filter(([active]) => active >= 0.5).map(([, state]) => state);
	if (!busy.length) return undefined;
	const mean = samples.reduce((sum, [active, state]) => sum + active * state, 0) / worked;
	return { mean, least: Math.min(...busy) };
}

/** The file that has the GPU's clock in Hz, on Linux. */
function clockFile(): string | undefined {
	const dir = gpuFolder();
	const sensors = dir ? join(dir, 'hwmon') : '';
	if (!dir || !existsSync(sensors)) return undefined;
	return readdirSync(sensors)
		.map((name) => join(sensors, name, 'freq1_input'))
		.find((path) => existsSync(path));
}

/** Reads the clock every second until it is stopped. */
export class ClockWatch {
	private lines = '';
	private child?: ChildProcess;
	private timer?: ReturnType<typeof setInterval>;

	constructor() {
		if (LINUX) {
			const file = clockFile();
			if (!file) return;
			this.timer = setInterval(() => {
				const mhz = Number(readFileSync(file, 'utf8')) / 1e6;
				this.lines += `${gpuBusy()} ${mhz}\n`;
			}, 1000);
			return;
		}
		const program = reader();
		if (!program) return;
		this.child = spawn(program, ['1'], { stdio: ['ignore', 'pipe', 'ignore'] });
		this.child.on('error', () => {});
		this.child.stdout?.setEncoding('utf8').on('data', (text: string) => (this.lines += text));
	}

	stop(): Clock | undefined {
		clearInterval(this.timer);
		this.child?.kill();
		return clockOf(this.lines);
	}
}
