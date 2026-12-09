// The GPU process. Runs the app's own pipeline and engine (src/lib/yue2, src/lib/engines) as the
// page's engine worker does, with Dawn (the `webgpu` package) as navigator.gpu and the model
// files on disk. The HTTP server (index.ts) starts it as a child process and sends it one job at
// a time over IPC: Dawn crashes Bun when used from a Worker thread, and a GPU process of its own
// lets the server outlive a driver crash (it starts a new one).

import { descriptor as gguf } from '../../src/lib/engines/webgpu-gguf/descriptor';
import { descriptor as mock } from '../../src/lib/engines/mock/descriptor';
import type { RemoteResult } from '../../src/lib/remote/protocol';
import type { BackendId } from '../../src/lib/yue2/backend';
import { SAMPLE_RATE } from '../../src/lib/yue2/constants';
import {
	GGUF,
	GGUF_DECODERS,
	TOKENIZER,
	hfUrl,
	setModelBaseOverride,
	type HFFile
} from '../../src/lib/yue2/models';
import { Session, generate, planScore, type PipelineEvent } from '../../src/lib/yue2/pipeline';
import { openSource, setSourceOpener } from '../../src/lib/yue2/storage';
import { encodeWav, normalizeAudio, softStart } from '../../src/lib/yue2/wav';
import { config } from './config';
import type { FromRunner, ToRunner } from './runner-protocol';
import { diskOpener } from './storage';
import { adapterName, installWebGpu, isSoftware } from './webgpu';

// WebGPU for the engine, as a browser has it
const gpu = installWebGpu(config.dawnFlags);

if (config.modelsBase) setModelBaseOverride(config.modelsBase);
setSourceOpener(diskOpener(config.modelsDir, config.modelsBase));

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

async function run(msg: Extract<ToRunner, { type: 'run' }>) {
	const controller = new AbortController();
	const { signal } = controller;
	current = { id: msg.id, controller };
	const emit = (event: PipelineEvent) => {
		// the server's log gets the stages and the engine's own lines (its device, its speed),
		// never the song's words
		if (event.type === 'stage') log(`job ${msg.id}: ${event.label}`);
		else if (event.type === 'log') log(`job ${msg.id}: ${event.message}`);
		send({ type: 'event', id: msg.id, event });
	};
	const t0 = performance.now();
	log(
		`job ${msg.id}: ${msg.kind}, ${msg.selection.engine} ${msg.selection.model} ${msg.selection.weights} ${msg.selection.decoder}`
	);
	try {
		let result: RemoteResult;
		if (msg.kind === 'plan') {
			const plan = await planScore(session, msg.selection, msg.request, emit, signal);
			result = { kind: 'plan', plan };
		} else {
			const r = await generate(session, msg.selection, msg.request, emit, signal, {
				abcIds: msg.abcIds
			});
			signal.throwIfAborted();
			// the page's finishing touches (app.svelte.ts makeTake): yue2.cpp's normalisation, then
			// the 10 ms fade-in, as a 24-bit WAV
			normalizeAudio(r.audio);
			softStart(r.audio, 2, SAMPLE_RATE);
			const wav = encodeWav(r.audio, 2, SAMPLE_RATE, 'wav24');
			await Bun.write(msg.wavPath, wav);
			// everything but the audio (sent as the WAV) and the latents (not needed by the page)
			result = {
				kind: 'generate',
				result: {
					score: r.score,
					abcIds: r.abcIds,
					tokens: r.tokens,
					frames: r.frames,
					lmSeed: r.lmSeed,
					seed: r.seed,
					truncated: r.truncated,
					timings: r.timings,
					wavBytes: wav.size
				}
			};
		}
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
		send({ type: 'error', id: msg.id, message, aborted });
	} finally {
		current = null;
	}
}

process.on('message', (msg: ToRunner) => {
	if (msg.type === 'cancel') {
		if (current?.id === msg.id) current.controller.abort();
		return;
	}
	queue = queue.then(() => run(msg));
});
// the server is gone: so is the reason to run
process.on('disconnect', () => process.exit(0));

/** Download the allowed model files now, so the first job doesn't wait for gigabytes. */
async function prefetch() {
	const files: HFFile[] = [TOKENIZER];
	for (const [model, weights] of Object.entries(config.models))
		for (const w of weights ?? [])
			files.push((GGUF as Record<string, Record<string, HFFile>>)[model]![w]!);
	for (const d of config.decoders) files.push(GGUF_DECODERS[d]);
	for (const f of files) {
		let next = 0.1;
		try {
			await openSource(hfUrl(f), {
				size: f.size,
				onProgress: (loaded, total) => {
					if (loaded / total < next && loaded < total) return;
					next = Math.floor((loaded / total) * 10) / 10 + 0.1;
					log(`prefetch ${f.path}: ${Math.round((100 * loaded) / total)} %`);
				}
			});
		} catch (e) {
			console.error(`[gpu] prefetch of ${f.path} failed:`, e);
		}
	}
	log('prefetch done');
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
