// Runs a program and keeps what it wrote to stderr, each line with the time it arrived.

import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

export interface Line {
	/** Milliseconds since the program was started. */
	at: number;
	text: string;
}

export interface Ran {
	code: number | null;
	signal: NodeJS.Signals | null;
	/** Start to exit. */
	wallMs: number;
	stderr: Line[];
	stdout: string;
	timedOut: boolean;
}

export interface RunOptions {
	env?: NodeJS.ProcessEnv;
	cwd?: string;
	timeoutMs?: number;
	/** Pass the program's stderr on to ours. */
	echo?: boolean;
	onStart?: (pid: number) => void;
}

export async function run(command: string[], options: RunOptions = {}): Promise<Ran> {
	const started = performance.now();
	const child = spawn(command[0], command.slice(1), {
		cwd: options.cwd,
		env: options.env ?? process.env,
		stdio: ['ignore', 'pipe', 'pipe']
	});
	if (child.pid !== undefined) options.onStart?.(child.pid);
	const stderr: Line[] = [];
	let stdout = '';
	let timedOut = false;
	createInterface({ input: child.stderr, crlfDelay: Infinity }).on('line', (text) => {
		stderr.push({ at: performance.now() - started, text });
		if (options.echo) process.stderr.write(`${text}\n`);
	});
	child.stdout.setEncoding('utf8').on('data', (text: string) => (stdout += text));
	const timer = options.timeoutMs
		? setTimeout(() => {
				timedOut = true;
				child.kill('SIGKILL');
			}, options.timeoutMs)
		: undefined;
	let wallMs = 0;
	child.on('exit', () => (wallMs = performance.now() - started));
	try {
		const [code, signal] = await new Promise<[number | null, NodeJS.Signals | null]>((ok, fail) => {
			child.on('error', fail);
			child.on('close', (c, s) => ok([c, s]));
		});
		return { code, signal, wallMs, stderr, stdout, timedOut };
	} finally {
		clearTimeout(timer);
	}
}

/** The end of a program's stderr, for an error message. */
export function tail(ran: Ran, lines = 12): string {
	return ran.stderr
		.slice(-lines)
		.map((l) => `    ${l.text}`)
		.join('\n');
}

export function howItEnded(ran: Ran): string {
	if (ran.timedOut) return `was stopped after ${(ran.wallMs / 1000).toFixed(0)} s`;
	return ran.signal ? `died of ${ran.signal}` : `exited with ${ran.code}`;
}
