// App state and actions. One instance, shared by the page's components.

import { DEFAULT_ENGINE, ENGINES } from '../engines';
import { isIpad } from '../engines/webgpu-gguf/pacing';
import { t, translate, type UiText } from '../i18n/i18n.svelte';
import type { MessageKey } from '../i18n/messages';
import { forgetMp3 } from '../mp3/downloads.svelte';
import type { BackendDescriptor, BackendId, DecoderId, ModelFamily } from '../yue2/backend';
import { CancelledError, EngineClient, checkWebGPU } from '../yue2/client';
import { FRAME_RATE, SAMPLE_RATE } from '../yue2/constants';
import { getModelBaseOverride, setModelBaseOverride } from '../yue2/models';
import type { GenerateResult, PipelineEvent, Selection, Stage } from '../yue2/pipeline';
import { PRESETS, defaultRequest, validateRequest, type GenerateRequest } from '../yue2/request';
import { randomSeed } from '../yue2/rng';
import { encodeWav, normalizeAudio, softStart } from '../yue2/wav';
import { needsDownload } from './first-run';
import { forgetPeaks } from './peaks';
import {
	SETTINGS_KEY,
	defaultSelection,
	defaultSettings,
	mergeSettings,
	settingsDiff,
	validRequest,
	validSelection,
	type Mode,
	type Settings
} from './settings';
import { deleteTake, loadTakes, saveTake, type Take } from './takes-db';
import { loadVocabulary, type Vocabulary } from './vocabulary';

export type { Mode };
/** failed: the stage a run stopped at with an error (a cancelled one goes back to pending). */
export type StageStatus = 'pending' | 'active' | 'done' | 'failed';

export interface StageState {
	stage: Stage;
	/** The stage's name in English (shown translated by its stage id). */
	label: string;
	status: StageStatus;
	done: number;
	total: number;
	unit: 'bytes' | 'tokens' | 'evals' | 'frames' | '';
	/** The pipeline's own line for the stage, in English (see external() for its translation). */
	detail: string;
	startedAt: number;
	endedAt: number;
}

export interface RunState {
	kind: 'plan' | 'generate';
	startedAt: number;
	stages: StageState[];
	scoreText: string;
	/** Technical lines, in English. */
	log: string[];
	/** Why the run stopped early: a failure, or the cancellation itself. */
	error: UiText | null;
	cancelled: boolean;
	finished: boolean;
}

type SeedField = 'lmSeed' | 'seed';

/** What a run was asked to do, as sent to the engine: "Try again" sends it again. */
interface JobBase {
	selection: Selection;
	req: GenerateRequest;
	/** The seeds the run drew itself (not the form's own): a retry draws them anew. */
	drawn: SeedField[];
}
interface PlanJob extends JobBase {
	kind: 'plan';
}
interface GenerateJob extends JobBase {
	kind: 'generate';
	abcIds?: number[];
	/** The take whose music this run renders again (a new take of it). */
	parent?: string;
}
type Job = PlanJob | GenerateJob;

/** An error the UI raises itself: the message is a dictionary key, translated when shown. */
class UiError extends Error {
	constructor(readonly key: MessageKey) {
		super(translate('en', key));
	}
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

/** A stage's name in English (the UI shows it in its own language by the stage id). */
const stageLabel = (stage: Stage) => translate('en', `stage.${stage}`);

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
	return style || t('take.untitled');
}

class App {
	mode = $state<Mode>('simple');
	selection = $state<Selection>(defaultSelection());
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
	/** ?paced=1 or 0 in the URL: the WebGPU engine's paced mode (null: its choice). */
	private paced: boolean | null = null;
	wavUrls = new Map<string, string>();
	/** Saves still writing to IndexedDB, by take id. */
	private saving = new Map<string, Promise<void>>();

	busy = $derived(this.run !== null && !this.run.finished);

	/** The next run downloads model files first (null: not known); see checkDownloads(). */
	downloadsFirst = $state<boolean | null>(null);
	private downloadCheck = 0;

	/** Look whether the selected models are all downloaded (src/lib/ui/first-run.ts). */
	async checkDownloads() {
		const id = ++this.downloadCheck;
		const first = await needsDownload($state.snapshot(this.selection));
		// a newer check (another selection) wins
		if (id === this.downloadCheck) this.downloadsFirst = first;
	}

	/** The job of the run it started (none for a run refused before it began). */
	private job = $state.raw<{ job: Job; run: RunState } | null>(null);

	/** The run failed once under way (not cancelled, not refused): it can be tried again. */
	get canRetry(): boolean {
		const run = this.run;
		return !!run && run.finished && !!run.error && !run.cancelled && this.job?.run === run;
	}

	/**
	 * Try the failed run again as it was asked: the same models, settings, lyrics and score (the
	 * form may have changed since). Seeds the run drew itself are drawn anew, as another run
	 * would (a failure tied to them would only repeat); the form's own seeds stay. Fast mode
	 * follows the switch as it is now: turning it off is the way out of a failing fast kernel.
	 */
	async retry() {
		if (this.busy || !this.canRetry) return;
		const job = structuredClone(this.job!.job);
		for (const k of job.drawn) job.req[k] = randomSeed();
		job.req.fast = this.request.fast !== false;
		if (job.kind === 'plan') await this.runPlan(job);
		else await this.runGenerate(job);
	}

	private client: EngineClient | null = null;
	private initialized = false;
	/**
	 * With ?mock, the selection as saved: the stand-in engine is this visit's only, and is never
	 * saved over it (nor are selection changes made during the visit).
	 */
	private savedSelection: Selection | null = null;

	/**
	 * Start the app in the browser, once the page is mounted. The saved settings are restored at
	 * once, before the first await: the layout shows a held page as soon as they are in
	 * (src/lib/ui/hold.ts). Then the GPU check and the takes.
	 */
	async init() {
		if (this.initialized) return;
		this.initialized = true;
		const query = new URLSearchParams(location.search);
		this.showMock = query.has('mock');
		// ?paced=1 or 0: the WebGPU engine's paced mode on or off (else on for phones and tablets)
		const paced = query.get('paced');
		this.paced = paced === '1' ? true : paced === '0' ? false : null;
		let raw: string | null = null;
		try {
			raw = localStorage.getItem(SETTINGS_KEY);
			if (raw) this.restore(JSON.parse(raw));
		} catch {
			/* corrupt settings: keep the defaults */
		}
		if (this.showMock) {
			this.savedSelection = $state.snapshot(this.selection);
			this.selection.engine = 'mock';
		}
		try {
			this.fixSelection();
		} catch {
			this.selection = defaultSelection();
		}
		// Written back only when not stored as it should be: a whole copy saved before diffs,
		// fields this version no longer has or values it doesn't take (no key at all when the
		// defaults are back). An override of the URL alone (?mock) writes nothing.
		if (this.storedSettings() !== raw) this.persist();
		this.modelBase = getModelBaseOverride();
		void loadVocabulary()
			.then((v) => (this.vocab = v))
			.catch((e) => console.warn('Style vocabulary unavailable:', e));
		this.gpu = await checkWebGPU().catch((e: unknown) => ({
			ok: false,
			reason: e instanceof Error ? e.message : String(e)
		}));
		this.takes = await loadTakes();
	}

	/**
	 * Settings saved by an earlier visit, over the current defaults and checked field by field
	 * (they may be stale or corrupt): a field that isn't valid keeps its default.
	 */
	private restore(stored: unknown) {
		const d = defaultSettings();
		const p = mergeSettings(d, stored);
		if (p.mode === 'simple' || p.mode === 'pro') this.mode = p.mode;
		this.selection = validSelection(p.selection, d.selection);
		this.request = validRequest(p.request, d.request);
		if (typeof p.keepSeeds === 'boolean') this.keepSeeds = p.keepSeeds;
	}

	/** Set by resetSettings: no save may write the old settings back before the reload. */
	private resetting = false;

	/**
	 * The settings as they are stored: only what differs from the defaults (src/lib/ui/settings.ts),
	 * as JSON; null when nothing does (no key: a page as prerendered, which src/app.html shows at
	 * once). With ?mock, the selection as saved.
	 */
	private storedSettings(): string | null {
		const settings: Settings = {
			mode: this.mode,
			selection: this.savedSelection ?? $state.snapshot(this.selection),
			request: $state.snapshot(this.request),
			keepSeeds: this.keepSeeds
		};
		const diff = settingsDiff(settings, defaultSettings());
		return diff === undefined ? null : JSON.stringify(diff);
	}

	persist() {
		if (this.resetting) return;
		const stored = this.storedSettings();
		try {
			if (stored === null) localStorage.removeItem(SETTINGS_KEY);
			else localStorage.setItem(SETTINGS_KEY, stored);
		} catch {
			/* private mode */
		}
	}

	/**
	 * Forget every setting of this page in this browser (each `yue2.` key in localStorage: the form,
	 * the mode, the model choice, the language and the model mirror) and reload with the defaults.
	 * Takes (IndexedDB) and downloaded models (OPFS) are not settings and stay.
	 */
	resetSettings() {
		this.resetting = true;
		try {
			for (const k of Object.keys(localStorage))
				if (k.startsWith('yue2.')) localStorage.removeItem(k);
		} catch {
			/* private mode: nothing was stored */
		}
		location.reload();
	}

	/** Keep weights/decoder valid for the chosen engine and model. */
	fixSelection() {
		const s = this.selection;
		if (!Object.hasOwn(ENGINES, s.engine) || (s.engine === 'mock' && !this.showMock)) {
			s.engine = DEFAULT_ENGINE;
		}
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
		void this.client?.configure(base, this.paced, isIpad());
	}

	applyPreset(id: string) {
		const p = PRESETS.find((x) => x.id === id);
		if (p) Object.assign(this.request, structuredClone(p.values));
	}

	/**
	 * The request a run actually uses (simple mode keeps the style, lyrics and length only), and
	 * the seeds it drew itself instead of taking the form's.
	 */
	effectiveRequest(): { req: GenerateRequest; drawn: SeedField[] } {
		const r: GenerateRequest = $state.snapshot(this.request);
		// The style reaches the model verbatim: drop the dangling separator the tag picker leaves
		r.style = r.style.trim().replace(/[\s,]+$/, '');
		if (this.mode === 'simple') {
			const req: GenerateRequest = {
				...defaultRequest(),
				...structuredClone(PRESETS[0].values),
				style: r.style,
				lyrics: r.lyrics,
				duration: r.duration,
				// the engine switch (Pro settings) holds in every mode: it is the way out of fast kernels
				fast: r.fast !== false,
				lmSeed: randomSeed(),
				seed: randomSeed()
			};
			return { req, drawn: ['lmSeed', 'seed'] };
		}
		// An emptied number field binds null; NaN from a cleared lyrics guidance means "same"
		const okSeed = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 0;
		const drawn: SeedField[] = [];
		for (const k of ['lmSeed', 'seed'] as const) {
			if (this.keepSeeds && okSeed(r[k])) continue;
			r[k] = randomSeed();
			drawn.push(k);
		}
		if (r.cfgLyrics !== null && !Number.isFinite(r.cfgLyrics)) r.cfgLyrics = null;
		return { req: r, drawn };
	}

	private ensureClient(): EngineClient {
		if (this.client?.dead) this.client = null;
		if (!this.client) {
			this.client = new EngineClient();
			void this.client.configure(this.modelBase, this.paced, isIpad());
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
			label: stageLabel(stage),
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
			cancelled: false,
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
					label: stageLabel(stage),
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

	private finish(error: unknown, run: RunState | null = this.run) {
		if (!run || run !== this.run || run.finished) return;
		const now = performance.now();
		const cancelled = error instanceof CancelledError;
		for (const s of run.stages) {
			if (s.status === 'active') {
				s.status = !error ? 'done' : cancelled ? 'pending' : 'failed';
				s.endedAt = now;
			}
		}
		if (error) {
			run.cancelled = cancelled;
			const message = error instanceof Error ? error.message : JSON.stringify(error);
			run.error =
				error instanceof UiError
					? { key: error.key }
					: message
						? { text: message }
						: { key: 'error.unknown' };
		}
		run.finished = true;
	}

	/** Pro mode: let the model write the score only, for editing before the song is made. */
	async planScore() {
		if (this.busy) return;
		const { req, drawn } = this.effectiveRequest();
		const problem = validateRequest(req);
		if (problem) {
			this.startRun('plan', req);
			this.finish(new Error(problem));
			return;
		}
		await this.runPlan({ kind: 'plan', selection: $state.snapshot(this.selection), req, drawn });
	}

	private async runPlan(job: PlanJob) {
		const run = this.startRun('plan', job.req);
		this.job = { job, run };
		void this.requestPersistence();
		try {
			const plan = await this.ensureClient().plan(
				job.selection,
				{ ...job.req, abc: '' },
				this.onEvent
			);
			if (run !== this.run) return; // superseded (engine restarted)
			this.planned = { text: plan.score, ids: plan.abcIds, lmSeed: plan.lmSeed };
			this.request.abc = plan.score;
			if (this.keepSeeds) this.request.lmSeed = plan.lmSeed;
			if (plan.truncated) run.log.push('The score hit its token budget before its end.');
			this.finish(null, run);
		} catch (e) {
			this.finish(e, run);
		}
	}

	/** Make a song; `from` re-renders an earlier take's music with a new sound seed. */
	async generate(from?: Take) {
		if (this.busy) return;
		let req: GenerateRequest;
		let selection: Selection;
		let drawn: SeedField[];
		if (from) {
			req = {
				...structuredClone<GenerateRequest>($state.snapshot(from.request)),
				abc: from.score,
				semanticTokens: [...from.tokens],
				lmSeed: from.lmSeed,
				seed: randomSeed(),
				// the current switch decides the kernels; the new take records which ran
				fast: this.request.fast !== false
			};
			if (!Object.hasOwn(ENGINES, from.selection.engine)) {
				const run = this.startRun('generate', req, true);
				this.finish(new UiError('error.engineGone'), run);
				return;
			}
			selection = { ...from.selection };
			drawn = ['seed'];
		} else {
			({ req, drawn } = this.effectiveRequest());
			selection = $state.snapshot(this.selection);
		}
		const problem = validateRequest(req);
		if (problem) {
			this.finish(new Error(problem), this.startRun('generate', req, !!from));
			return;
		}
		// The exact score tokens of a planned score or an earlier take keep the prompt identical
		const abcIds = from?.abcIds
			? [...from.abcIds]
			: !from && this.planned && req.abc === this.planned.text
				? [...this.planned.ids]
				: undefined;
		await this.runGenerate({
			kind: 'generate',
			selection,
			req,
			drawn,
			abcIds,
			parent: from?.id
		});
	}

	private async runGenerate(job: GenerateJob) {
		const { selection, req } = job;
		const run = this.startRun('generate', req, job.parent !== undefined);
		this.job = { job, run };
		void this.requestPersistence();
		const t0 = performance.now();
		try {
			const result = await this.ensureClient().generate(
				selection,
				req,
				this.onEvent,
				job.abcIds && [...job.abcIds]
			);
			if (run !== this.run) return; // superseded (engine restarted)
			const take = this.makeTake(result, selection, req, performance.now() - t0, job.parent);
			this.takes = [take, ...this.takes];
			this.finish(null, run);
			const saving = saveTake(take)
				.catch((e: unknown) => {
					run.log.push(`Not saved: ${e instanceof Error ? e.message : String(e)}`);
				})
				.finally(() => this.saving.delete(take.id));
			this.saving.set(take.id, saving);
		} catch (e) {
			this.finish(e, run);
		}
	}

	private makeTake(
		r: GenerateResult,
		selection: Selection,
		req: GenerateRequest,
		totalMs: number,
		parent?: string
	): Take {
		// yue2.cpp's audio_normalize (99.999th-percentile peak to full scale), then the 10 ms fade-in
		normalizeAudio(r.audio);
		softStart(r.audio, 2, SAMPLE_RATE);
		const wav = encodeWav(r.audio, 2, SAMPLE_RATE, 'wav24');
		return {
			id: crypto.randomUUID(),
			createdAt: Date.now(),
			selection,
			// fast mode resolved as the pipeline did (a missing flag means on); only the WebGPU ·
			// GGUF engine has it
			request: {
				...req,
				semanticTokens: undefined,
				lmSeed: r.lmSeed,
				seed: r.seed,
				fast: selection.engine === 'webgpu-gguf' ? req.fast !== false : undefined
			},
			score: r.score,
			abcIds: r.abcIds.length ? r.abcIds : undefined,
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
		if (this.run && !this.run.finished) this.finish(new UiError('error.restarted'), this.run);
	}

	/** Ask the browser to keep the multi-GB model cache (a window-only API, so not in the worker). */
	private async requestPersistence() {
		try {
			if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
				await navigator.storage.persist();
			}
		} catch {
			/* not granted: the cache stays best-effort */
		}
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
		forgetPeaks(id);
		forgetMp3(id);
		// A save still in flight would otherwise bring the take back after a reload
		await this.saving.get(id);
		await deleteTake(id).catch((e) => console.warn('Deleting the take failed:', e));
	}

	/** Load a take's settings back into the form. */
	reuse(take: Take) {
		this.request = {
			...structuredClone<GenerateRequest>($state.snapshot(take.request)),
			abc: take.score,
			lmSeed: take.lmSeed,
			seed: take.seed,
			// an engine preference, not part of the take: the switch stays as the user set it
			fast: this.request.fast,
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
