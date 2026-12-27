// The HTTP server's handle on the Blood engine (ENGINE=blood): `yue2-app engine` on a Mac, `yue2 engine`
// on Linux and Windows (Vulkan), a child process that takes jobs as JSON lines (blood-protocol.ts), one at a time, and keeps its model open for
// the next. This side finds and downloads the model files, writes the files a job reads, turns the
// engine's reports into the pipeline's events, and reads what it made.
//
// The engine is a program of its own, under the AGPL (blood/): nothing of it is in here.

import { rm } from 'node:fs/promises';
import { cpus } from 'node:os';
import { join } from 'node:path';
import type { Subprocess } from 'bun';
import type { RemoteResult } from '../../src/lib/remote/protocol';
import type { SplitterId } from '../../src/lib/studio/separation/catalog';
import { NATIVE_SPLITTERS, NATIVE_STEMS } from '../../src/lib/studio/separation/native';
import { HOP, LATENT_DIM } from '../../src/lib/yue2/constants';
import { WINDOW_MARGIN } from '../../src/lib/yue2/edit-types';
import { GGUF, GGUF_DECODERS, TOKENIZER, hfUrl, type HFFile } from '../../src/lib/yue2/models';
import { randomSeed } from '../../src/lib/yue2/rng';
import { openSource } from '../../src/lib/yue2/storage';
import type { Stage } from '../../src/lib/yue2/pipeline';
import { Tokenizer } from '../../src/lib/yue2/tokenizer';
import { BloodProgress, STAGES, fallbackOf } from './blood-progress';
import {
	emphasisOf,
	guidanceSpans,
	parseReport,
	requestFile,
	type BloodOrder,
	type BloodReport,
	type BloodScore
} from './blood-protocol';
import type { Config } from './config';
import { ProcessHost, RunError, type Running, type SoundTools } from './engine-host';
import { readFloatWav } from './float-wav';
import { withoutPaths } from './redact';
import type { SplitSpec } from './request';
import { AUDIO_F32, LATENTS_F32, SONG_WAV, finishSong, makeFolder } from './results';
import { localPath } from './storage';

/** The WebGPU engine's first stage; Blood has the tokenizer in it. */
const READ_IDS = { stage: 'tokenizer', label: 'Loading the tokenizer' } as const;
/** The engine says something as soon as it has an order. One it doesn't know, it drops. */
const SILENT_MS = 60_000;
/** With nothing to do for this long, it gives its memory back (as the Mac app has it). */
const IDLE_MS = 180_000;

/** The files an order needs open, as text: the engine keeps a model open while they are the same. */
function filesOf(order: BloodOrder): string | null {
	if (order === 'Cancel') return null;
	const [{ job }] = Object.values(order) as { job: { model: string; decoder?: string } }[];
	return JSON.stringify([job.model, job.decoder ?? null]);
}

/** Sounds it listens to at once: a fraction of a second each, on all cores. */
const LISTENERS = 2;
const HEAR_MS = 60_000;
const TOOLS_MS = 10_000;

/** What the program says it can do with sounds: nothing if it is an older one, or lacks its library. */
function readTools(app: string): SoundTools {
	const none: SoundTools = { splitters: [], hears: false };
	try {
		const ran = Bun.spawnSync([app, 'tools'], { timeout: TOOLS_MS, stderr: 'ignore' });
		if (ran.exitCode !== 0) return none;
		const said = JSON.parse(ran.stdout.toString()) as Partial<
			Record<'split' | 'hear', boolean> & { missing: string | null }
		>;
		if (said.missing) console.warn(`[blood] it can't split songs or find notes: ${said.missing}`);
		return {
			splitters: said.split === true ? (Object.keys(NATIVE_SPLITTERS) as SplitterId[]) : [],
			hears: said.hear === true
		};
	} catch {
		return none;
	}
}

export class BloodHost extends ProcessHost<BloodOrder> {
	/** Who waits for a turn to be listened to. */
	private listening = 0;
	private listeners: (() => void)[] = [];
	/** The server stops: those that listen do too. */
	private ending = new AbortController();
	private progress: BloodProgress | null = null;
	/** It has begun with the order it was given last, so it could read it. */
	private begun = false;
	private silence: Timer | null = null;
	private idle: Timer | null = null;
	/** The process has had a job, so it may hold a model. */
	private used = false;
	/** The files it has open, and that it is opening those of the order it was given last. */
	private files: string | null = null;
	private opening = false;
	private tokenizer: Promise<Tokenizer> | null = null;

	constructor(
		private cfg: Pick<Config, 'bloodApp' | 'modelsDir' | 'modelsBase'>,
		private limits: { silentMs?: number; idleMs?: number } = {}
	) {
		super('Blood engine');
		this.tools = readTools(cfg.bloodApp);
	}

	/** A process of its own: it needs no GPU, and waits for no song. */
	override async hear(from: string, to: string, signal: AbortSignal): Promise<void> {
		await this.listenersTurn(signal);
		try {
			const proc = Bun.spawn({
				cmd: [this.cfg.bloodApp, 'hear', '--audio', from, '--out', to],
				stdin: 'ignore',
				stdout: 'ignore',
				stderr: 'pipe',
				signal: AbortSignal.any([signal, this.ending.signal, AbortSignal.timeout(HEAR_MS)])
			});
			const said = await new Response(proc.stderr).text();
			if ((await proc.exited) !== 0)
				throw new Error(
					withoutPaths(
						said
							.trim()
							.split('\n')
							.at(-1)!
							.replace(/^yue2(-app)?: /, '')
					) || 'The note finder stopped.'
				);
		} finally {
			const next = this.listeners.shift();
			if (next) next();
			else this.listening--;
		}
	}

	/** Resolves once there is room to listen; who gives up waits no longer and holds up nobody. */
	private async listenersTurn(signal: AbortSignal): Promise<void> {
		signal.throwIfAborted();
		if (this.listening < LISTENERS) {
			this.listening++;
			return;
		}
		await new Promise<void>((resolve, reject) => {
			const go = () => {
				signal.removeEventListener('abort', leave);
				resolve();
			};
			const leave = () => {
				this.listeners.splice(this.listeners.indexOf(go), 1);
				reject(signal.reason as Error);
			};
			signal.addEventListener('abort', leave, { once: true });
			this.listeners.push(go);
		});
	}

	override stop() {
		this.ending.abort();
		super.stop();
	}

	protected launch(): Subprocess {
		clearTimeout(this.idle ?? undefined);
		this.used = false;
		this.files = null;
		const proc = Bun.spawn({
			cmd: [this.cfg.bloodApp, 'engine'],
			stdin: 'pipe',
			stdout: 'pipe',
			stderr: 'inherit'
		});
		void this.follow(proc);
		// it opens the GPU at its first job; until then it waits for a line
		queueMicrotask(() => {
			if (this.proc !== proc) return;
			// a Mac's chip is its GPU too; elsewhere the engine finds one when it opens a model
			const chip = process.platform === 'darwin' ? cpus()[0]?.model : 'Vulkan';
			this.gpu = `${chip ?? 'Mac'} · Blood`;
			this.gpuError = null;
			this.becameReady();
		});
		return proc;
	}

	/** Read the engine's reports to its end. */
	private async follow(proc: Subprocess<'pipe', 'pipe', 'inherit'>) {
		let rest = '';
		const text = new TextDecoder();
		const read = async () => {
			for await (const chunk of proc.stdout) {
				const lines = (rest + text.decode(chunk, { stream: true })).split('\n');
				rest = lines.pop()!;
				for (const line of lines) {
					const report = parseReport(line);
					if (report) this.onReport(proc, report);
					else if (line.trim()) console.warn(`[blood] ${line.slice(0, 200)}`);
				}
			}
		};
		// what it said last counts, also when it is gone; its output may be held open by another
		const reading = read().catch((e: unknown) => console.warn('[blood] output lost:', e));
		await proc.exited;
		this.gone(proc);
		await Promise.race([reading, Bun.sleep(2000)]);
		this.exited(proc, proc.exitCode, proc.signalCode);
	}

	private onReport(proc: Subprocess, r: BloodReport) {
		const { job, progress } = this;
		// what a job stopped by a restart still says is nobody's
		if (proc !== this.proc || !job?.sent || job.answered || !progress) return;
		this.heard();
		if (r.type === 'Begin') console.log(`[blood] job ${job.id}: ${r.body.stage}`);
		switch (r.type) {
			case 'Begin':
				this.begun = true;
				// it says that another engine works as it opens a model. It is past that, and said nothing
				if (this.opening && r.body.stage !== 'Open') {
					this.opening = false;
					this.fallback = null;
				}
				progress.take(r);
				return;
			case 'Fallback':
				this.opening = false;
				this.fallback = fallbackOf(r.body);
				console.warn(
					`[blood] ${r.body.detail}: ${r.body.missing === null ? 'the C++ engine does the work' : `the C++ engine is not there (${r.body.missing})`}`
				);
				progress.take(r);
				return;
			case 'Progress':
			case 'Splitting':
			case 'Score':
			case 'Note':
				progress.take(r);
				return;
			case 'Stopped':
				this.settle(job, () => job.reject(new RunError('Cancelled.', true)));
				return;
			case 'Failed':
				console.error(`[blood] job ${job.id} failed: ${r.body.why}`);
				// a model that did not open is not open
				if (this.opening) this.files = null;
				this.settle(job, () => job.reject(new RunError(this.whyNot(job, r.body.why), false)));
				return;
			default:
				// done on the GPU: the rest is reading its files
				job.answered = true;
				progress.end();
				this.collect(job, r, progress).then(
					(result) => this.settle(job, () => job.resolve(result)),
					(e: unknown) => this.fail(job, e)
				);
		}
	}

	/** Its own words, but for an order it refused before it began: those are about lines of JSON. */
	private whyNot({ spec }: Running<BloodOrder>, why: string): string {
		return !this.begun && spec.kind === 'music' && emphasisOf(spec).length
			? 'The Blood program of this server is older than the server and can’t make a style tag stronger. Build it again, or take the strength off the tags.'
			: withoutPaths(why);
	}

	protected override over() {
		this.heard();
		this.progress = null;
		// also after a job that never got to the engine: what the one before it loaded is there still
		clearTimeout(this.idle ?? undefined);
		if (this.used) this.idle = setTimeout(() => this.rest(), this.limits.idleMs ?? IDLE_MS);
	}

	private heard() {
		clearTimeout(this.silence ?? undefined);
		this.silence = null;
	}

	// ---------------------------------------------------------------- before the engine has it

	/** A model file's path, downloaded first when it isn't there, with the progress of a stage. */
	private async file(
		f: HFFile,
		job: Running<BloodOrder>,
		{ stage, label }: { stage: Stage; label: string },
		signal: AbortSignal
	) {
		let told = false;
		await openSource(hfUrl(f), {
			size: f.size,
			signal,
			onProgress: (loaded, total) => {
				if (!told) job.onEvent({ type: 'stage', stage, label });
				told = true;
				job.onEvent({ type: 'load', stage, label: f.path.split('/').pop()!, loaded, total });
			}
		});
		return localPath(this.cfg.modelsDir, hfUrl(f), this.cfg.modelsBase);
	}

	protected async prepare(job: Running<BloodOrder>, signal: AbortSignal): Promise<BloodOrder> {
		clearTimeout(this.idle ?? undefined);
		const { spec, folder } = job;
		if (spec.kind === 'split') return this.prepareSplit(spec, job, signal);
		const { model, weights, decoder } = spec.selection;
		const files = GGUF[model] as Record<string, HFFile>;
		// drawn here, so that every kind of result can say which it was
		const request = { ...spec.request };
		// a plan is of a new score, whatever the request brings (the engine would refuse it)
		if (spec.kind === 'plan') Object.assign(request, { abc: '', semanticTokens: undefined });
		if (request.lmSeed < 0) request.lmSeed = randomSeed();
		if (request.seed < 0) request.seed = randomSeed();
		spec.request = request;
		// a score goes to the page with its token ids. The engine may not say them (scoreIds): what makes
		// them then is had before it works, for no finished song to be lost over it
		if (spec.kind === 'plan' || (spec.kind === 'generate' && request.cot !== 'off')) {
			await this.file(TOKENIZER, job, READ_IDS, signal);
			await this.useTokenizer();
		}
		const base = {
			model: await this.file(files[weights]!, job, STAGES.LoadMusic, signal),
			decoder: await this.file(GGUF_DECODERS[decoder], job, STAGES.LoadDecoder, signal),
			request: requestFile(request),
			fast: request.fast !== false,
			folder,
			// the score's exact tokens, when the page has them
			abc_ids: (spec.kind !== 'plan' && spec.abcIds) || null
		};
		await makeFolder(folder);
		switch (spec.kind) {
			case 'plan':
			case 'generate':
				return { Make: { job: { ...base, plan: spec.kind === 'plan' } } };
			case 'music': {
				const music = { ...base, keep: spec.keep ?? [], guidance: guidanceSpans(spec) };
				const emphasis = emphasisOf(spec);
				return emphasis.length
					? { Emphasised: { job: music, emphasis } }
					: { Music: { job: music } };
			}
			case 'render': {
				const tokens = join(folder, 'given-tokens.json');
				await Bun.write(tokens, JSON.stringify(spec.tokens));
				const w = spec.window;
				if (!w) return { Render: { job: { ...base, tokens, window: null } } };
				const known = w.known ? join(folder, 'known.f32') : null;
				if (w.known && known) await Bun.write(known, w.known);
				const window = { from: w.from, to: w.to, margin: w.margin ?? WINDOW_MARGIN, known };
				return { Render: { job: { ...base, tokens, window } } };
			}
		}
	}

	private async prepareSplit(
		{ splitter, audio }: SplitSpec,
		{ folder, onEvent }: Running<BloodOrder>,
		signal: AbortSignal
	): Promise<BloodOrder> {
		const file = NATIVE_SPLITTERS[splitter];
		if (!file) throw new Error('This server has no such splitter.');
		await openSource(hfUrl(file), {
			size: file.size,
			signal,
			onProgress: (done, total) => onEvent({ type: 'split', stage: 'download', done, total })
		});
		onEvent({ type: 'split', stage: 'load', done: 0, total: 1 });
		const model = localPath(this.cfg.modelsDir, hfUrl(file), this.cfg.modelsBase);
		return { Split: { job: { model, audio, folder } } };
	}

	private write(proc: Subprocess, order: BloodOrder) {
		const { stdin } = proc as Subprocess<'pipe', 'pipe', 'inherit'>;
		// an engine that died a moment ago reads nothing: its end is told by follow()
		const lost = (e: unknown) => console.warn('[blood] an order was not read:', e);
		try {
			void Promise.resolve(stdin.write(`${JSON.stringify(order)}\n`)).catch(lost);
			void Promise.resolve(stdin.flush()).catch(lost);
		} catch (e) {
			lost(e);
		}
	}

	protected send(proc: Subprocess, order: BloodOrder) {
		const { spec, onEvent } = this.job!;
		const reads =
			spec.kind === 'render' || (spec.kind !== 'split' && !!spec.request.semanticTokens?.length);
		this.progress = new BloodProgress(onEvent, reads);
		this.used = true;
		this.begun = false;
		const files = filesOf(order);
		this.opening = files !== this.files;
		this.files = files;
		// the engine says it once for all jobs on the same files, and each may be another visitor's
		if (!this.opening && this.fallback && spec.kind !== 'split')
			onEvent({ type: 'fallback', fallback: this.fallback });
		this.write(proc, order);
		this.silence = setTimeout(() => {
			const job = this.job;
			if (!job) return;
			this.fail(job, new Error('The Blood engine does not answer: is it older than this server?'));
			this.restart();
		}, this.limits.silentMs ?? SILENT_MS);
	}

	protected askToStop(proc: Subprocess) {
		this.write(proc, 'Cancel');
	}

	/** It can only end for it: a fresh one takes its place. */
	protected async free(proc: Subprocess) {
		if (!this.used) return;
		this.rest();
		await proc.exited;
	}

	/**
	 * The ids of a score: those the engine says, for the model may have written its text in others than
	 * the tokenizer makes of it. Without them, those of the text, as the engine reads it.
	 */
	private async scoreIds({ score, abc_ids }: BloodScore): Promise<number[]> {
		return abc_ids ?? (score ? (await this.useTokenizer()).encode(score) : []);
	}

	/** For the ids of a score's text. */
	private useTokenizer(): Promise<Tokenizer> {
		this.tokenizer ??= openSource(hfUrl(TOKENIZER), { size: TOKENIZER.size })
			.then((src) => src.read(0, src.size))
			.then((bytes) => new Tokenizer(new TextDecoder().decode(bytes)));
		// a failure is tried again at the next score
		this.tokenizer.catch(() => (this.tokenizer = null));
		return this.tokenizer;
	}

	// ---------------------------------------------------------------- after it is done

	/** All stems are there, and each is as long as the sound they are of. */
	private async collectStems(
		r: BloodReport,
		{ audio }: SplitSpec,
		folder: string
	): Promise<RemoteResult> {
		const bytes = Bun.file(audio).size;
		if (r.type !== 'Stems') throw new Error(`The Blood engine answered a split with “${r.type}”.`);
		for (const stem of NATIVE_STEMS)
			if (Bun.file(join(folder, `${stem}.f32`)).size !== bytes)
				throw new Error(`The Blood engine’s ${stem} are not as long as the song.`);
		await rm(audio, { force: true });
		return { kind: 'split', result: { stems: [...NATIVE_STEMS], bytes } };
	}

	private async collect(
		{ spec, folder }: Running<BloodOrder>,
		r: Extract<BloodReport, { type: 'Planned' | 'Song' | 'Wrote' | 'Painted' | 'Stems' }>,
		{ timings, attempts }: BloodProgress
	): Promise<RemoteResult> {
		if (spec.kind === 'split') return this.collectStems(r, spec, folder);
		const { lmSeed, seed } = spec.request;
		if (r.type === 'Planned' && spec.kind === 'plan') {
			const { score, truncated } = r.body;
			const abcIds = await this.scoreIds(r.body);
			const plan = { score, abcIds, lmSeed, truncated, attempts: Math.max(1, attempts), timings };
			return { kind: 'plan', plan };
		}
		if (r.type === 'Song' && spec.kind === 'generate') {
			const { score, truncated } = r.body.made;
			const path = join(folder, SONG_WAV);
			const wav = finishSong(readFloatWav(await Bun.file(path).arrayBuffer()));
			await Bun.write(path, wav);
			const replay = (await Bun.file(join(folder, 'song.json')).json()) as Record<string, unknown>;
			const tokens = codes(String(replay.semantic_tokens).split(',').map(Number));
			const abcIds = await this.scoreIds(r.body.made);
			const song = { score, abcIds, tokens, frames: tokens.length, lmSeed, seed, truncated };
			return { kind: 'generate', result: { ...song, timings, wavBytes: wav.size } };
		}
		if (r.type === 'Wrote' && spec.kind === 'music') {
			const { kept, truncated } = r.body;
			const tokens = codes(await Bun.file(join(folder, 'tokens.json')).json());
			return { kind: 'music', result: { tokens, kept, lmSeed, truncated, timings } };
		}
		if (r.type === 'Painted' && spec.kind === 'render') {
			const { audio_from: audioFrom, audio_frames: audioFrames } = r.body;
			const audioBytes = await wholeFrames(join(folder, AUDIO_F32), audioFrames);
			const latentBytes = Bun.file(join(folder, LATENTS_F32)).size;
			const { from, to } = spec.window ?? { from: 0, to: spec.tokens.length };
			if (latentBytes !== (to - from) * LATENT_DIM * 4)
				throw new Error('The Blood engine’s latents are not of the frames asked for.');
			const result = { audioFrom, audioFrames, seed, timings, audioBytes, latentBytes };
			return { kind: 'render', result };
		}
		throw new Error(`The Blood engine answered a ${spec.kind} job with “${r.type}”.`);
	}
}

function codes(v: unknown): number[] {
	if (!Array.isArray(v) || !v.length || !v.every((c) => Number.isInteger(c)))
		throw new Error('The Blood engine wrote no music tokens.');
	return v as number[];
}

/**
 * The engine's decoder ends 64 samples short of its last frame, as yue2.cpp's does; the WebGPU
 * engine's gives whole frames, and so a server does whichever it runs: the end is filled with
 * silence. Returns the file's size.
 */
async function wholeFrames(path: string, frames: number): Promise<number> {
	const audio = new Float32Array(await Bun.file(path).arrayBuffer());
	const have = audio.length / 2;
	const want = frames * HOP;
	if (have === want) return audio.byteLength;
	if (!Number.isInteger(have) || have > want || want - have >= HOP)
		throw new Error(`The Blood engine’s sound holds ${have} samples, not ${want}.`);
	const out = new Float32Array(2 * want);
	out.set(audio.subarray(0, have));
	out.set(audio.subarray(have), want);
	await Bun.write(path, out);
	return out.byteLength;
}
