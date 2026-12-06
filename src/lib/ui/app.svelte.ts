// App state and actions. One instance, shared by the page's components.

import { DEFAULT_ENGINE, ENGINES } from '../engines';
import type { BackendDescriptor, BackendId, DecoderId, ModelFamily } from '../yue2/backend';
import { CancelledError, EngineClient, checkWebGPU } from '../yue2/client';
import { FRAME_RATE, SAMPLE_RATE } from '../yue2/constants';
import { getModelBaseOverride, setModelBaseOverride } from '../yue2/models';
import type { GenerateResult, PipelineEvent, Selection, Stage } from '../yue2/pipeline';
import { PRESETS, defaultRequest, validateRequest, type GenerateRequest } from '../yue2/request';
import { randomSeed } from '../yue2/rng';
import { encodeWav, softStart } from '../yue2/wav';
import { deleteTake, loadTakes, saveTake, type Take } from './takes-db';
import { loadVocabulary, type Vocabulary } from './vocabulary';

export type Mode = 'simple' | 'pro';
export type StageStatus = 'pending' | 'active' | 'done';

export interface StageState {
	stage: Stage;
	label: string;
	status: StageStatus;
	done: number;
	total: number;
	unit: 'bytes' | 'tokens' | 'evals' | 'frames' | '';
	detail: string;
	startedAt: number;
	endedAt: number;
}

export interface RunState {
	kind: 'plan' | 'generate';
	startedAt: number;
	stages: StageState[];
	scoreText: string;
	log: string[];
	error: string | null;
	finished: boolean;
}

const STAGE_ORDER: Stage[] = [
	'engine',
	'tokenizer',
	'load-ar',
	'score',
	'music',
	'load-nar',
	'sound',
	'load-vae',
	'decode'
];

const STAGE_LABELS: Record<Stage, string> = {
	engine: 'Start the engine',
	tokenizer: 'Tokenizer',
	'load-ar': 'Load the music tower',
	score: 'Write the score',
	music: 'Write the music tokens',
	'load-nar': 'Load the sound tower',
	sound: 'Paint the sound',
	'load-vae': 'Load the decoder',
	decode: 'Decode the audio'
};

const STAGE_UNITS: Record<Stage, StageState['unit']> = {
	engine: '',
	tokenizer: 'bytes',
	'load-ar': 'bytes',
	score: 'tokens',
	music: 'tokens',
	'load-nar': 'bytes',
	sound: 'evals',
	'load-vae': 'bytes',
	decode: 'frames'
};

const SETTINGS_KEY = 'yue2.settings.v1';

interface Persisted {
	mode: Mode;
	selection: Selection;
	request: GenerateRequest;
	keepSeeds: boolean;
}

export function defaultWeights(engine: BackendId, model: ModelFamily): string | null {
	const opts = ENGINES[engine].models[model];
	if (!opts?.length) return null;
	return (opts.find((o) => o.default) ?? opts[0]).id;
}

export function defaultDecoder(engine: BackendId): DecoderId | null {
	const d = ENGINES[engine].decoders;
	if (!d.length) return null;
	return (d.find((o) => o.default) ?? d[0]).id;
}

export function engineReady(d: BackendDescriptor): boolean {
	return Object.values(d.models).some((o) => o && o.length > 0) && d.decoders.length > 0;
}

function titleOf(req: GenerateRequest): string {
	const line = req.lyrics
		.split('\n')
		.map((l) => l.trim())
		.find((l) => l && !/^\[.*\]$/.test(l));
	if (line) return line.length > 60 ? line.slice(0, 57) + '…' : line;
	const style = req.style.split(',').slice(0, 3).join(',').trim();
	return style || 'Untitled';
}

class App {
	mode = $state<Mode>('simple');
	selection = $state<Selection>({
		engine: DEFAULT_ENGINE,
		model: 'ftw-4.6b',
		weights: 'Q6_K',
		decoder: 'map-vae'
	});
	request = $state<GenerateRequest>(defaultRequest());
	/** Keep the seeds of the form (pro mode) instead of drawing new ones each run. */
	keepSeeds = $state(false);
	/** The last score the model planned, to reuse its exact token ids when it is unedited. */
	planned = $state<{ text: string; ids: number[]; lmSeed: number } | null>(null);
	run = $state<RunState | null>(null);
	takes = $state<Take[]>([]);
	gpu = $state<{ ok: boolean; reason?: string; adapter?: string } | null>(null);
	modelBase = $state<string | null>(null);
	/** The training vocabulary of the 4.6B, for the style autocomplete (null until loaded). */
	vocab = $state.raw<Vocabulary | null>(null);
	/** ?mock in the URL offers the stand-in engine (UI development and tests). */
	showMock = $state(false);
	wavUrls = new Map<string, string>();

	busy = $derived(this.run !== null && !this.run.finished);

	private client: EngineClient | null = null;
	private initialized = false;

	async init() {
		if (this.initialized) return;
		this.initialized = true;
		try {
			const raw = localStorage.getItem(SETTINGS_KEY);
			if (raw) {
				const p = JSON.parse(raw) as Partial<Persisted>;
				if (p.mode) this.mode = p.mode;
				if (p.selection && ENGINES[p.selection.engine]) this.selection = p.selection;
				if (p.request)
					this.request = { ...defaultRequest(), ...p.request, semanticTokens: undefined };
				if (typeof p.keepSeeds === 'boolean') this.keepSeeds = p.keepSeeds;
			}
		} catch {
			/* corrupt settings: keep the defaults */
		}
		this.showMock = new URLSearchParams(location.search).has('mock');
		if (this.showMock) this.selection.engine = 'mock';
		else if (this.selection.engine === 'mock') this.selection.engine = DEFAULT_ENGINE;
		this.fixSelection();
		this.modelBase = getModelBaseOverride();
		void loadVocabulary()
			.then((v) => (this.vocab = v))
			.catch((e) => console.warn('Style vocabulary unavailable:', e));
		this.gpu = await checkWebGPU();
		this.takes = await loadTakes();
	}

	persist() {
		const p: Persisted = {
			mode: this.mode,
			selection: $state.snapshot(this.selection),
			request: { ...$state.snapshot(this.request), semanticTokens: undefined },
			keepSeeds: this.keepSeeds
		};
		try {
			localStorage.setItem(SETTINGS_KEY, JSON.stringify(p));
		} catch {
			/* private mode */
		}
	}

	/** Keep weights/decoder valid for the chosen engine and model. */
	fixSelection() {
		const s = this.selection;
		if (!engineReady(ENGINES[s.engine])) s.engine = DEFAULT_ENGINE;
		const d = ENGINES[s.engine];
		if (!d.models[s.model]?.length) {
			s.model =
				(Object.keys(d.models) as ModelFamily[]).find((m) => d.models[m]?.length) ?? s.model;
		}
		if (!d.models[s.model]?.some((o) => o.id === s.weights)) {
			s.weights = defaultWeights(s.engine, s.model) ?? s.weights;
		}
		if (!d.decoders.some((o) => o.id === s.decoder)) {
			s.decoder = defaultDecoder(s.engine) ?? s.decoder;
		}
	}

	setModelBase(base: string | null) {
		setModelBaseOverride(base);
		this.modelBase = base;
		void this.client?.configure(base);
	}

	applyPreset(id: string) {
		const p = PRESETS.find((x) => x.id === id);
		if (p) Object.assign(this.request, structuredClone(p.values));
	}

	/** The request a run actually uses: simple mode keeps the style, lyrics and length only. */
	effectiveRequest(): GenerateRequest {
		const r: GenerateRequest = $state.snapshot(this.request);
		// The style reaches the model verbatim: drop the dangling separator the tag picker leaves
		r.style = r.style.trim().replace(/[\s,]+$/, '');
		if (this.mode === 'simple') {
			return {
				...defaultRequest(),
				...structuredClone(PRESETS[0].values),
				style: r.style,
				lyrics: r.lyrics,
				duration: r.duration,
				lmSeed: randomSeed(),
				seed: randomSeed()
			};
		}
		if (!this.keepSeeds || r.lmSeed < 0) r.lmSeed = randomSeed();
		if (!this.keepSeeds || r.seed < 0) r.seed = randomSeed();
		return r;
	}

	private ensureClient(): EngineClient {
		if (!this.client) {
			this.client = new EngineClient();
			void this.client.configure(this.modelBase);
		}
		return this.client;
	}

	private startRun(kind: RunState['kind'], req: GenerateRequest, replay = false): RunState {
		const planning = kind === 'plan' || (!replay && req.cot !== 'off' && !req.abc.trim());
		const stages = STAGE_ORDER.filter((s) => {
			if (s === 'score') return planning;
			if (kind === 'plan') return ['engine', 'tokenizer', 'load-ar', 'score'].includes(s);
			if (s === 'music') return true;
			return true;
		}).map((stage): StageState => ({
			stage,
			label: STAGE_LABELS[stage],
			status: 'pending',
			done: 0,
			total: 0,
			unit: STAGE_UNITS[stage],
			detail: '',
			startedAt: 0,
			endedAt: 0
		}));
		this.run = {
			kind,
			startedAt: performance.now(),
			stages,
			scoreText: '',
			log: [],
			error: null,
			finished: false
		};
		return this.run;
	}

	private onEvent = (e: PipelineEvent) => {
		const run = this.run;
		if (!run) return;
		const now = performance.now();
		const find = (stage: Stage) => {
			let s = run.stages.find((x) => x.stage === stage);
			if (!s) {
				s = {
					stage,
					label: STAGE_LABELS[stage],
					status: 'pending',
					done: 0,
					total: 0,
					unit: STAGE_UNITS[stage],
					detail: '',
					startedAt: 0,
					endedAt: 0
				};
				const at = STAGE_ORDER.indexOf(stage);
				const idx = run.stages.findIndex((x) => STAGE_ORDER.indexOf(x.stage) > at);
				run.stages.splice(idx < 0 ? run.stages.length : idx, 0, s);
				s = run.stages.find((x) => x.stage === stage)!;
			}
			return s;
		};
		const activate = (stage: Stage) => {
			const s = find(stage);
			const at = STAGE_ORDER.indexOf(stage);
			for (const other of run.stages) {
				if (other.status === 'active' && other.stage !== stage) {
					other.status = 'done';
					other.endedAt = now;
				}
				// stages the run skipped (already resident) count as done
				if (other.status === 'pending' && STAGE_ORDER.indexOf(other.stage) < at) {
					other.status = 'done';
				}
			}
			if (s.status !== 'active') {
				s.status = 'active';
				s.startedAt = now;
				s.done = 0;
				s.total = 0;
			}
			return s;
		};
		switch (e.type) {
			case 'stage': {
				const s = activate(e.stage);
				s.detail = e.label;
				break;
			}
			case 'load': {
				const s = activate(e.stage);
				s.detail = e.label;
				s.done = e.loaded;
				s.total = e.total;
				break;
			}
			case 'progress': {
				const s = activate(e.stage);
				s.done = e.done;
				s.total = e.total;
				break;
			}
			case 'score':
				run.scoreText = e.text;
				break;
			case 'log':
				run.log.push(e.message);
				break;
		}
	};

	private finish(error: unknown) {
		const run = this.run;
		if (!run) return;
		const now = performance.now();
		for (const s of run.stages) {
			if (s.status === 'active') {
				s.status = error ? 'pending' : 'done';
				s.endedAt = now;
			}
		}
		if (error)
			run.error = error instanceof CancelledError ? 'Cancelled.' : (error as Error).message;
		run.finished = true;
	}

	/** Pro mode: let the model write the score only, for editing before the song is made. */
	async planScore() {
		if (this.busy) return;
		const req = this.effectiveRequest();
		const problem = validateRequest(req);
		if (problem) {
			this.startRun('plan', req);
			this.finish(new Error(problem));
			return;
		}
		this.startRun('plan', req);
		try {
			const plan = await this.ensureClient().plan(
				$state.snapshot(this.selection),
				{ ...req, abc: '' },
				this.onEvent
			);
			this.planned = { text: plan.score, ids: plan.abcIds, lmSeed: plan.lmSeed };
			this.request.abc = plan.score;
			if (this.keepSeeds) this.request.lmSeed = plan.lmSeed;
			if (plan.truncated) this.run?.log.push('The score hit its token budget before its end.');
			this.finish(null);
		} catch (e) {
			this.finish(e);
		}
	}

	/** Make a song; `from` re-renders an earlier take's music with a new sound seed. */
	async generate(from?: Take) {
		if (this.busy) return;
		let req: GenerateRequest;
		let selection: Selection;
		if (from) {
			req = {
				...structuredClone<GenerateRequest>($state.snapshot(from.request)),
				abc: from.score,
				semanticTokens: [...from.tokens],
				lmSeed: from.lmSeed,
				seed: randomSeed()
			};
			selection = { ...from.selection };
		} else {
			req = this.effectiveRequest();
			selection = $state.snapshot(this.selection);
		}
		const problem = validateRequest(req);
		this.startRun('generate', req, !!from);
		if (problem) {
			this.finish(new Error(problem));
			return;
		}
		const abcIds =
			!from && this.planned && req.abc === this.planned.text ? [...this.planned.ids] : undefined;
		const t0 = performance.now();
		try {
			const result = await this.ensureClient().generate(selection, req, this.onEvent, abcIds);
			const take = this.makeTake(result, selection, req, performance.now() - t0, from?.id);
			this.takes = [take, ...this.takes];
			this.finish(null);
			void saveTake(take).catch((e) => this.run?.log.push(`Not saved: ${(e as Error).message}`));
		} catch (e) {
			this.finish(e);
		}
	}

	private makeTake(
		r: GenerateResult,
		selection: Selection,
		req: GenerateRequest,
		totalMs: number,
		parent?: string
	): Take {
		softStart(r.audio, 2, SAMPLE_RATE);
		const wav = encodeWav(r.audio, 2, SAMPLE_RATE, 'wav24');
		return {
			id: crypto.randomUUID(),
			createdAt: Date.now(),
			selection,
			request: { ...req, semanticTokens: undefined, lmSeed: r.lmSeed, seed: r.seed },
			score: r.score,
			tokens: r.tokens,
			lmSeed: r.lmSeed,
			seed: r.seed,
			frames: r.frames,
			seconds: r.frames / FRAME_RATE,
			truncated: r.truncated,
			timings: r.timings,
			totalMs,
			wav,
			parent
		};
	}

	cancel() {
		this.client?.cancel();
	}

	/** Free the GPU (the weights stay cached on disk). */
	async releaseGpu() {
		if (this.busy) return;
		await this.client?.release();
	}

	/** Stop the worker outright, e.g. after a GPU device loss. */
	restartEngine() {
		this.client?.terminate();
		this.client = null;
		if (this.run && !this.run.finished) this.finish(new Error('The engine was restarted.'));
	}

	wavUrl(take: Take): string {
		let url = this.wavUrls.get(take.id);
		if (!url) {
			url = URL.createObjectURL(take.wav);
			this.wavUrls.set(take.id, url);
		}
		return url;
	}

	async removeTake(id: string) {
		this.takes = this.takes.filter((t) => t.id !== id);
		const url = this.wavUrls.get(id);
		if (url) URL.revokeObjectURL(url);
		this.wavUrls.delete(id);
		await deleteTake(id);
	}

	/** Load a take's settings back into the form. */
	reuse(take: Take) {
		this.request = {
			...structuredClone<GenerateRequest>($state.snapshot(take.request)),
			abc: take.score,
			lmSeed: take.lmSeed,
			seed: take.seed,
			semanticTokens: undefined
		};
		this.selection = { ...take.selection };
		this.fixSelection();
		this.planned = null;
		this.mode = 'pro';
		this.keepSeeds = true;
	}

	titleOf = titleOf;
}

export const app = new App();
