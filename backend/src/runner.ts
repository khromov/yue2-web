// The GPU process. Runs the app's own pipeline and engine (src/lib/yue2, src/lib/engines) as the
// page's engine worker does, with Dawn (the `webgpu` package) as navigator.gpu and the model
// files on disk. The HTTP server (index.ts) starts it as a child process and sends it one job at
// a time over IPC: Dawn crashes Bun when used from a Worker thread, and a GPU process of its own
// lets the server outlive a driver crash (it starts a new one).

import { join } from 'node:path';
import { descriptor as gguf } from '../../src/lib/engines/webgpu-gguf/descriptor';
import { descriptor as mock } from '../../src/lib/engines/mock/descriptor';
import { unpackWindow } from '../../src/lib/remote/codec';
import type { RemoteJob, RemoteResult } from '../../src/lib/remote/protocol';
import type { BackendId } from '../../src/lib/yue2/backend';
import { renderSound, writeMusic } from '../../src/lib/yue2/edit';
import { Session, generate, planScore, type Emit } from '../../src/lib/yue2/pipeline';
import { config } from './config';
import { fetchModels, modelFiles, useModelsDir } from './models';
import { redact } from './redact';
import { AUDIO_F32, LATENTS_F32, SONG_WAV, finishSong, makeFolder } from './results';
import type { FromRunner, ToRunner } from './runner-protocol';
import { adapterName, installWebGpu, isSoftware } from './webgpu';

// WebGPU for the engine, as a browser has it
const gpu = installWebGpu(config.dawnFlags);
useModelsDir(config);

const log = (message: string) => console.log(`[gpu] ${message}`);
const send = (msg: FromRunner) => process.send!(msg);

const session = new Session((id: BackendId) => {
	if (id === 'webgpu-gguf') return gguf.create();
	if (id === 'mock' && config.allowMock) return mock.create();
	throw new Error(`This server doesn't run the engine “${id}”.`);
});

let current: { id: string; controller: AbortController } | null = null;
/** Jobs run one at a time, in order (the server sends one at a time anyway). */
let queue: Promise<void> = Promise.resolve();

/** Do a job; what it makes to listen to goes into `folder` (results.ts). */
async function make(
	job: RemoteJob,
	folder: string,
	emit: Emit,
	signal: AbortSignal
): Promise<RemoteResult> {
	switch (job.kind) {
		case 'plan':
			return {
				kind: 'plan',
				plan: await planScore(session, job.selection, job.request, emit, signal)
			};
		case 'generate': {
			const { selection, request, abcIds } = job;
			const r = await generate(session, selection, request, emit, signal, { abcIds });
			signal.throwIfAborted();
			const wav = finishSong(r.audio);
			await makeFolder(folder);
			await Bun.write(join(folder, SONG_WAV), wav);
			// everything but the audio (sent as the WAV) and the latents (not needed by the page)
			const { score, tokens, frames, lmSeed, seed, truncated, timings } = r;
			const song = { score, abcIds: r.abcIds, tokens, frames, lmSeed, seed, truncated, timings };
			return { kind: 'generate', result: { ...song, wavBytes: wav.size } };
		}
		case 'music': {
			const { kind, ...music } = job;
			return { kind, result: await writeMusic(session, music, emit, signal) };
		}
		case 'render': {
			const { kind, window: packed, ...render } = job;
			const window = packed && unpackWindow(packed, job.tokens.length);
			if (window === null) throw new Error('The known latents do not fit the window.');
			const r = await renderSound(session, { ...render, window }, emit, signal);
			signal.throwIfAborted();
			// as decoded: the studio's sound is never normalised nor faded
			const { audio, latents, ...rest } = r;
			await makeFolder(folder);
			await Bun.write(join(folder, AUDIO_F32), audio);
			await Bun.write(join(folder, LATENTS_F32), latents);
			const sizes = { audioBytes: audio.byteLength, latentBytes: latents.byteLength };
			return { kind, result: { ...rest, ...sizes } };
		}
	}
}

async function run(msg: Extract<ToRunner, { type: 'run' }>) {
	const controller = new AbortController();
	const { signal } = controller;
	current = { id: msg.id, controller };
	const emit: Emit = (event) => {
		// the server's log gets the stages and the engine's own lines (its device, its speed),
		// never the song's words
		if (event.type === 'stage') log(`job ${msg.id}: ${event.label}`);
		else if (event.type === 'log') log(`job ${msg.id}: ${event.message}`);
		send({ type: 'event', id: msg.id, event });
	};
	const t0 = performance.now();
	const { kind, selection: s } = msg.job;
	log(`job ${msg.id}: ${kind}, ${s.engine} ${s.model} ${s.weights} ${s.decoder}`);
	try {
		const result = await make(msg.job, msg.folder, emit, signal);
		signal.throwIfAborted();
		log(`job ${msg.id}: done in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
		send({ type: 'result', id: msg.id, result });
	} catch (err) {
		const aborted = signal.aborted;
		let message = aborted ? 'Cancelled.' : err instanceof Error ? err.message : String(err);
		if (!message) message = 'Unknown error.';
		if (!aborted) console.error(`[gpu] job ${msg.id} failed:`, err);
		else log(`job ${msg.id}: cancelled`);
		if (session.backend?.lost) {
			message += ' The GPU device was lost; the engine restarts on the next run.';
			await session.dispose();
		}
		// the page reads this: no internal URL or path (the full error is in the log above)
		send({ type: 'error', id: msg.id, message: redact(message), aborted });
	} finally {
		current = null;
	}
}

process.on('message', (msg: ToRunner) => {
	if (msg.type === 'cancel') {
		if (current?.id === msg.id) current.controller.abort();
		return;
	}
	if (msg.type === 'release') {
		queue = queue
			.then(() => session.release(['ar', 'nar', 'vae']))
			.then(() => session.backend?.kvFree())
			.catch((e: unknown) => console.error('[gpu] release failed:', e))
			.then(() => void send({ type: 'released' }));
		return;
	}
	queue = queue.then(() => run(msg));
});
// the server is gone: so is the reason to run
process.on('disconnect', () => process.exit(0));

/** Download the allowed model files now, so the first job doesn't wait for gigabytes. */
async function prefetch() {
	const failed = await fetchModels(modelFiles(config), (m) => log(`prefetch ${m}`));
	if (failed.length)
		console.error(
			`[gpu] prefetch: ${failed.length} file(s) failed; a job needing them downloads them again.`
		);
	else log('prefetch done: all model files are here');
}

// Name the device the engine will get (it asks for it at the first job, the same way) for the
// log, /healthz and /api/info, and say so loudly when it is the CPU
let name: string | null = null;
let cpu = false;
let error: string | undefined;
try {
	const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
	if (adapter) {
		name = adapterName(adapter);
		cpu = isSoftware(adapter);
	} else error = 'No WebGPU adapter: is a GPU (Vulkan driver) visible to this process?';
} catch (e) {
	error = e instanceof Error ? e.message : String(e);
}
send({ type: 'ready', gpu: name, cpu, error });
if (config.prefetch) void prefetch();
