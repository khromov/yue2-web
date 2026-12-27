// The server's program with the engine's stand-in (stub-blood.ts) behind it, for the tests: what both need on disk, and a way to
// start as many as a test wants, each on a port of its own.

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { chmod, link, mkdir, readFile, rm, truncate, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { solvePow } from '../../../src/lib/remote/pow';
import type { Challenge } from '../../../src/lib/remote/protocol';
import { NATIVE_SPLITTERS } from '../../../src/lib/studio/separation/native';
import { GGUF, GGUF_DECODERS } from '../../../src/lib/yue2/models';

const windows = process.platform === 'win32';
/** What `bun run server:build` makes. */
const PROGRAM = join(import.meta.dirname, '../../out', windows ? 'yue2-server.exe' : 'yue2-server');
const STUB = join(import.meta.dirname, 'stub-blood.ts');

/** The stand-in as a program, built once for all tests of a run. */
let built: string | null = null;
function stubProgram(): string {
	if (built) return built;
	const to = join(mkdtempSync(join(tmpdir(), 'yue2-stub-')), 'yue2-app.exe');
	const ran = spawnSync(process.execPath, ['build', '--compile', STUB, '--outfile', to]);
	if (ran.status !== 0) throw new Error(ran.stderr.toString());
	process.on('exit', () => rmSync(dirname(to), { recursive: true, force: true }));
	return (built = to);
}

/** A folder with a stand-in of its own, which notes its orders and its starts there, and model files with nothing in them. */
export class Place {
	readonly dir = mkdtempSync(join(tmpdir(), 'yue2-server-'));
	readonly app = join(this.dir, windows ? 'yue2-app.exe' : 'yue2-app');
	readonly models = join(this.dir, 'models');
	private servers: ChildProcess[] = [];

	static async make(): Promise<Place> {
		const place = new Place();
		if (windows) {
			// no scripts that start like programs there: a real one, which can be stopped like the engine
			await link(stubProgram(), place.app);
		} else {
			const env = `STUB_LOG='${join(place.dir, 'orders')}'`;
			await writeFile(place.app, `#!/bin/sh\n${env} exec '${process.execPath}' '${STUB}' "$@"\n`);
			await chmod(place.app, 0o755);
		}
		for (const f of [
			GGUF['ftw-4.6b'].Q6_K,
			GGUF_DECODERS['rs-x3-v2'],
			GGUF_DECODERS['map-vae'],
			NATIVE_SPLITTERS['bs-roformer-sw']!
		]) {
			const path = join(place.models, f.repo, f.path);
			await mkdir(dirname(path), { recursive: true });
			await writeFile(path, '');
			// a hole: it takes no room on the disk
			await truncate(path, f.size);
		}
		return place;
	}

	/** The lines of a file that the stand-in writes. */
	async lines(name: 'orders' | 'starts'): Promise<string[]> {
		const path = join(this.dir, name);
		return existsSync(path) ? (await readFile(path, 'utf8')).trim().split('\n') : [];
	}

	/** What `tools` of the stand-in says from now on. */
	says(tools: string): Promise<void> {
		return writeFile(join(this.dir, 'tools.json'), tools);
	}

	/** The address of a server with these settings, once it answers. */
	async serve(env: Record<string, string>): Promise<string> {
		const port = await freePort();
		const server = spawn(PROGRAM, [], {
			cwd: this.dir,
			env: {
				...process.env,
				BLOOD_APP: this.app,
				ALLOW_MODELS: 'ftw-4.6b:Q6_K',
				ALLOW_DECODERS: 'rs-x3-v2,map-vae',
				PREFETCH: '0',
				HOST: '127.0.0.1',
				PORT: String(port),
				MODELS_DIR: this.models,
				RESULTS_DIR: join(this.dir, 'results'),
				...env
			},
			stdio: ['ignore', 'ignore', process.env.SERVER_LOG ? 'inherit' : 'ignore']
		});
		this.servers.push(server);
		const base = `http://127.0.0.1:${port}`;
		await until(() =>
			fetch(`${base}/healthz`).then(
				() => true,
				() => false
			)
		);
		return base;
	}

	async close(): Promise<void> {
		for (const s of this.servers) {
			if (s.exitCode !== null || s.signalCode !== null) continue;
			const gone = new Promise((r) => s.once('exit', r));
			s.kill();
			await gone;
		}
		// Windows lets go of a program's file a moment after its end
		await rm(this.dir, { recursive: true, force: true, maxRetries: 40, retryDelay: 50 });
	}
}

/** Runs the program to its end: its exit code, and what it said. */
export function run(args: string[], env: Record<string, string>, cwd: string) {
	const ran = spawnSync(PROGRAM, args, { cwd, env: { ...process.env, ...env }, timeout: 20_000 });
	return { code: ran.status, out: ran.stdout.toString(), err: ran.stderr.toString() };
}

function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const s = createServer();
		s.once('error', reject);
		s.listen(0, '127.0.0.1', () => {
			const { port } = s.address() as { port: number };
			s.close(() => resolve(port));
		});
	});
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Waits until something is so, for ten seconds. */
export async function until(what: () => boolean | Promise<boolean>): Promise<void> {
	for (let i = 0; i < 500; i++) {
		if (await what()) return;
		await sleep(20);
	}
	throw new Error(`It never came to be: ${what.toString()}`);
}

/** A proof of work for a server. */
export async function proof(base: string): Promise<{ challenge: string; nonce: string }> {
	const { challenge, bits } = (await (await fetch(`${base}/api/challenge`)).json()) as Challenge;
	return { challenge, nonce: await solvePow(challenge, bits) };
}
