// App state and actions. One instance, shared by the page's components.

import { goto } from '$app/navigation';
import { DEFAULT_ENGINE, ENGINES } from '../engines';
import { t, translate, type UiText } from '../i18n/i18n.svelte';
import type { MessageKey } from '../i18n/messages';
import { forgetMp3 } from '../mp3/downloads.svelte';
import { RemoteClient, RemoteError, remoteSelection, remoteServer } from '../remote/client';
import type { RemoteGenerateResult, RemoteInfo } from '../remote/protocol';
import type {
	BackendDescriptor,
	BackendId,
	DecoderId,
	KernelReport,
	ModelFamily
} from '../yue2/backend';
import { CancelledError, checkWebGPU } from '../yue2/client';
import { FRAME_RATE, SAMPLE_RATE } from '../yue2/constants';
import { getModelBaseOverride, setModelBaseOverride } from '../yue2/models';
import type { GenerateResult, PipelineEvent, PlanResult, Selection, Stage } from '../yue2/pipeline';
import { PRESETS, defaultRequest, validateRequest, type GenerateRequest } from '../yue2/request';
import { randomSeed } from '../yue2/rng';
import { encodeWav, normalizeAudio, softStart } from '../yue2/wav';
import { configureEngine, quickEngine } from './engine-client';
import { needsDownload } from './first-run';
import { holdFor } from './hold';
import { forgetPeaks } from './peaks';
import {
	SETTINGS_KEY,
	canonicalJson,
	defaultSelection,
	defaultSettings,
	mergeSettings,
	settingsDiff,
	validRequest,
	validSelection,
	type Mode,
	type Settings
} from './settings';
import { SHARE_KEY, decodeSharedSong, originOf, sharedFragment, type SharedSong } from './share';
import { deleteTake, loadTakes, saveTake, type MusicOrigin, type Take } from './takes-db';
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

/** A run on the remote server: where it is before the server's GPU takes it. */
export interface RemoteRun {
	/** connecting: the proof of work and the request; queued: waiting; running: on the GPU. */
	phase: 'connecting' | 'queued' | 'running';
	/** Jobs ahead of this one in the queue. */
	ahead: number;
}

export interface RunState {
	kind: 'plan' | 'generate';
	/** Made on the remote server (null: on this device). */
	remote: RemoteRun | null;
	startedAt: number;
	stages: StageState[];
	scoreText: string;
	/** The GPU kernels it runs, once the engine has said (null: it has no choice of them). */
	kernels: KernelReport | null;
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
	/** On the remote server (a retry goes there too). */
	remote: boolean;
}
interface PlanJob extends JobBase {
	kind: 'plan';
}
interface GenerateJob extends JobBase {
	kind: 'generate';
	abcIds?: number[];
	/** The take whose music this run renders again (a new take of it). */
	parent?: string;
	/**
	 * What wrote the music it replays (the take keeps it: src/lib/ui/share.ts); null: a share
	 * link's music, written elsewhere.
	 */
	music?: MusicOrigin | null;
}
type Job = PlanJob | GenerateJob;

/** What became of a share link opened in this visit (the page's notice says it). */
export type SharedLink =
	| { status: 'broken' }
	| {
			status: 'loaded';
			/** What the song was made with. */
			made: Selection;
			/** This page can't run that: another song comes out. */
			other: boolean;
			/** Fast mode as the link turned it, when it changed the switch. */
			fast: boolean | null;
			/** Made on the remote server (where it comes out the same: the same GPU). */
			remote: boolean;
			/** The link carries the music tokens, sung again while the form stays as it was. */
			music: boolean;
	  };

/** The form a share link replaced, to put back. */
interface Form {
	mode: Mode;
	selection: Selection;
	request: GenerateRequest;
	keepSeeds: boolean;
	planned: App['planned'];
}

/** An error the UI raises itself: the message is a dictionary key, translated when shown. */
class UiError extends Error {
	constructor(readonly key: MessageKey) {
		super(translate('en', key));
	}
}

/** localStorage key of the choice to make songs on the remote server ('1') or here ('0'). */
const REMOTE_KEY = 'yue2.remote';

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
	/**
	 * This site offers a remote server: songs can be made there instead. (Its address is never
	 * shown: the page says "the remote server", nothing more.)
	 */
	remoteOffered = $state(false);
	/** Make songs on the remote server rather than on this device's GPU (the default). */
	useRemote = $state(false);
	/** What the server last said about its queue and models; remoteUp false: it didn't answer. */
	remoteInfo = $state.raw<RemoteInfo | null>(null);
	remoteUp = $state<boolean | null>(null);
	/** A share link opened in this visit, until its notice is dismissed or a song is made. */
	shared = $state<SharedLink | null>(null);
	wavUrls = new Map<string, string>();
	/** Saves still writing to IndexedDB, by take id. */
	private saving = new Map<string, Promise<void>>();

	busy = $derived(this.run !== null && !this.run.finished);
	/** Runs go to the remote server. */
	runsRemote = $derived(this.remoteOffered && this.useRemote);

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
	 * Where it runs (Run on) likewise.
	 */
	async retry() {
		if (this.busy || !this.canRetry) return;
		const job = structuredClone(this.job!.job);
		for (const k of job.drawn) job.req[k] = randomSeed();
		job.req.fast = this.request.fast !== false;
		// so does where it runs: picking This device is the way out of a failing server
		job.remote = this.runsRemote;
		if (job.kind === 'plan') await this.runPlan(job);
		else await this.runGenerate(job);
	}

	private remote: RemoteClient | null = null;
	/** The remote run under way: its cancel switch and, once queued, its job id. */
	private remoteRun: { abort: AbortController; id: string | null } | null = null;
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
		configureEngine(this.paced);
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
		// A share link's song goes over them; the page shows once it is in the form
		holdFor(this.openSharedLink());
		addEventListener('hashchange', () => void this.openSharedLink());
		this.modelBase = getModelBaseOverride();
		const remote = remoteServer(location.search, import.meta.env.VITE_REMOTE_SERVER);
		if (remote) {
			this.remote = new RemoteClient(remote);
			this.remoteOffered = true;
			let remoteChoice: string | null = null;
			try {
				remoteChoice = localStorage.getItem(REMOTE_KEY);
			} catch {
				/* storage blocked */
			}
			// the remote server is the default: this device only when the visitor picked it
			this.useRemote = remoteChoice !== '0';
			void this.refreshRemote();
			// a closed page stops its song on the server at once, not when the server notices
			window.addEventListener('pagehide', (e) => {
				// a page kept for the back button comes back to its run: leave the run alone
				if (e.persisted) return;
				const id = this.remoteRun?.id;
				if (id) this.remote?.cancel(id);
			});
		}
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

	/** Share links read in this visit: the newest wins over one still being read. */
	private linksRead = 0;
	/** Bumped when a share link replaces the form: a score being written then stays out of it. */
	private formVersion = 0;
	/** The form as it was before a share link replaced it (the notice puts it back). */
	private formBefore: Form | null = null;
	/** A link's music tokens, sung again while the form is as the link set it (`key`). */
	private sharedMusic: { tokens: number[]; key: string } | null = null;

	/**
	 * A share link in the address (#song=…, src/lib/ui/share.ts): its song into the form. The
	 * link leaves the address once read, so that a reload keeps the form as saved instead of
	 * putting the link's song back over later edits.
	 */
	private async openSharedLink() {
		const read = ++this.linksRead;
		const fragment = sharedFragment(location.hash);
		if (fragment === null) return;
		const song = await decodeSharedSong(fragment);
		// another fragment came meanwhile: it is the one that counts
		if (read !== this.linksRead) return;
		// the link leaves, any other parameter of the fragment stays
		const rest = [...new URLSearchParams(location.hash.replace(/^#/, ''))].filter(
			([key]) => key !== SHARE_KEY
		);
		const url =
			location.href.replace(/#.*$/s, '') + (rest.length ? `#${new URLSearchParams(rest)}` : '');
		// after the await: SvelteKit's router has started by then (goto() before it throws)
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- this page, as it is
		await goto(url, { replace: true, shallow: true }).catch(() =>
			history.replaceState(history.state, '', url)
		);
		if (read !== this.linksRead) return;
		if (song) this.applySharedSong(song);
		else this.shared = { status: 'broken' };
	}

	/** The form as it is now, to put back. */
	private form(): Form {
		return {
			mode: this.mode,
			selection: $state.snapshot(this.selection),
			request: $state.snapshot(this.request),
			keepSeeds: this.keepSeeds,
			planned: $state.snapshot(this.planned)
		};
	}

	/** What a request makes, for telling whether the form still holds a shared song. */
	private formKey(req: GenerateRequest): string {
		const rest: Partial<GenerateRequest> = { ...req };
		delete rest.fast;
		delete rest.semanticTokens;
		return JSON.stringify([canonicalJson(rest), $state.snapshot(this.selection)]);
	}

	/**
	 * A shared song into the form, as reuse() puts a take's, so that making it makes the same song:
	 * the seeds kept, the score's exact token ids, the music tokens the link carries, and the
	 * kernels it ran (WebGPU · GGUF's fast mode; the switch stays as it is for the other engines,
	 * which don't have it). Saved at once: the link has left the address.
	 */
	private applySharedSong(song: SharedSong) {
		if (!this.formBefore || this.shared?.status !== 'loaded') this.formBefore = this.form();
		this.formVersion++;
		const fastBefore = this.request.fast !== false;
		const gguf = song.selection.engine === 'webgpu-gguf';
		this.request = {
			...song.request,
			fast: gguf ? song.request.fast !== false : this.request.fast
		};
		// ids this version doesn't have keep their defaults, as saved settings do
		this.selection = validSelection(song.selection, defaultSelection());
		this.fixSelection();
		this.planned = song.abcIds
			? { text: song.request.abc, ids: [...song.abcIds], lmSeed: song.request.lmSeed }
			: null;
		this.mode = 'pro';
		this.keepSeeds = true;
		this.sharedMusic = song.music
			? { tokens: song.music, key: this.formKey(this.effectiveRequest().req) }
			: null;
		const s = this.selection;
		const same =
			s.engine === song.selection.engine &&
			s.model === song.selection.model &&
			s.weights === song.selection.weights &&
			s.decoder === song.selection.decoder;
		const fastAfter = this.request.fast !== false;
		this.shared = {
			status: 'loaded',
			made: { ...song.selection },
			other: !same,
			fast: gguf && fastAfter !== fastBefore ? fastAfter : null,
			// where it runs stays the visitor's choice (the server would read their words): the
			// notice says where the take was made
			remote: song.remote === true,
			music: !!song.music
		};
		this.persist();
	}

	/** The notice's Undo: the form as it was before the share link. */
	restoreForm() {
		const before = this.formBefore;
		if (!before) return;
		this.formVersion++;
		this.mode = before.mode;
		this.selection = before.selection;
		this.request = before.request;
		this.keepSeeds = before.keepSeeds;
		this.planned = before.planned;
		this.sharedMusic = null;
		this.fixSelection();
		this.dismissShared();
		this.persist();
	}

	/** The notice goes; the shared song stays in the form. */
	dismissShared() {
		this.shared = null;
		this.formBefore = null;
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
		const defaults = defaultSettings();
		// the decoder an engine falls back on is no choice of the visitor's: stored, it would stay
		// with them on an engine that has the default one
		defaults.selection.decoder =
			defaultDecoder(settings.selection.engine) ?? defaults.selection.decoder;
		const diff = settingsDiff(settings, defaults);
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

	/** Another engine, with its own default decoder unless the visitor chose one. */
	pickEngine(id: BackendId) {
		const s = this.selection;
		const chosen = s.decoder !== defaultDecoder(s.engine);
		s.engine = id;
		if (!chosen) s.decoder = defaultDecoder(id) ?? s.decoder;
		this.fixSelection();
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

	/** Make songs on the remote server (true) or on this device (false), and remember it. */
	setUseRemote(on: boolean) {
		this.useRemote = on;
		try {
			localStorage.setItem(REMOTE_KEY, on ? '1' : '0');
		} catch {
			/* private mode */
		}
		if (on) void this.refreshRemote();
	}

	/** Ask the remote server for its queue and models. */
	async refreshRemote() {
		if (!this.remote) return;
		try {
			this.remoteInfo = await this.remote.info();
			this.remoteUp = true;
		} catch {
			this.remoteUp = false;
		}
	}

	setModelBase(base: string | null) {
		setModelBaseOverride(base);
		this.modelBase = base;
		configureEngine(this.paced);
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

	private startRun(
		kind: RunState['kind'],
		req: GenerateRequest,
		replay = false,
		remote = false
	): RunState {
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
			remote: remote && this.remoteOffered ? { phase: 'connecting', ahead: 0 } : null,
			startedAt: performance.now(),
			stages,
			scoreText: '',
			kernels: null,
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
			case 'kernels':
				run.kernels = e.kernels;
				break;
			case 'split':
				// the studio's alone
				break;
			case 'fallback':
				run.log.push(
					e.fallback.engine === 'cpp'
						? `The server’s own engine does not do on its GPU, so the C++ engine makes this song: ${e.fallback.detail}.`
						: `The server’s engine does not quite do on its GPU, and the C++ engine is not to be had there: ${e.fallback.detail}.`
				);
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
			this.startRun('plan', req, false, this.runsRemote);
			this.finish(new Error(problem));
			return;
		}
		await this.runPlan({
			kind: 'plan',
			selection: $state.snapshot(this.selection),
			req,
			drawn,
			remote: this.runsRemote
		});
	}

	private async runPlan(job: PlanJob) {
		const run = this.startRun('plan', job.req, false, job.remote);
		this.job = { job, run };
		if (!job.remote) void this.requestPersistence();
		const version = this.formVersion;
		try {
			const plan = job.remote
				? (await this.runRemote(job, run)).plan!
				: await quickEngine.plan(job.selection, { ...job.req, abc: '' }, this.onEvent);
			if (run !== this.run) return; // superseded (engine restarted)
			// a share link replaced the form meanwhile: the score stays in the run panel only
			if (version !== this.formVersion) {
				this.finish(null, run);
				return;
			}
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
		let music: null | undefined;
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
				const run = this.startRun('generate', req, true, this.runsRemote);
				this.finish(new UiError('error.engineGone'), run);
				return;
			}
			selection = { ...from.selection };
			drawn = ['seed'];
		} else {
			({ req, drawn } = this.effectiveRequest());
			selection = $state.snapshot(this.selection);
			if (this.sharedMusic?.key === this.formKey(req)) {
				req.semanticTokens = [...this.sharedMusic.tokens];
				music = null;
			}
			this.dismissShared();
		}
		const problem = validateRequest(req);
		if (problem) {
			this.finish(new Error(problem), this.startRun('generate', req, !!from, this.runsRemote));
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
			parent: from?.id,
			// what wrote the music it replays: its first take's own run
			music: from ? $state.snapshot(from.music !== undefined ? from.music : originOf(from)) : music,
			remote: this.runsRemote
		});
	}

	private async runGenerate(job: GenerateJob) {
		const { selection, req } = job;
		const run = this.startRun('generate', req, !!req.semanticTokens?.length, job.remote);
		this.job = { job, run };
		if (!job.remote) void this.requestPersistence();
		const t0 = performance.now();
		try {
			let take: Take;
			if (job.remote) {
				const r = await this.runRemote(job, run);
				if (run !== this.run) return;
				take = this.takeOf(
					r.song!,
					r.wav!,
					r.selection,
					req,
					performance.now() - t0,
					job.parent,
					true
				);
			} else {
				const result = await quickEngine.generate(
					selection,
					req,
					this.onEvent,
					job.abcIds && [...job.abcIds]
				);
				if (run !== this.run) return; // superseded (engine restarted)
				take = this.makeTake(result, selection, req, performance.now() - t0, job.parent);
			}
			if (job.music !== undefined) take.music = job.music;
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

	/**
	 * A job on the remote server, with the progress of a local run (plus its place in the queue)
	 * on `run`. The server runs its own engine with the same model and decoder (remoteSelection):
	 * a take records what ran. A plan comes back as `plan`, a song as `song` and `wav`.
	 */
	private async runRemote(
		job: Job,
		run: RunState
	): Promise<{ selection: Selection; plan?: PlanResult; song?: RemoteGenerateResult; wav?: Blob }> {
		const client = this.remote;
		if (!client) throw new UiError('error.remoteUnreachable');
		const state = { abort: new AbortController(), id: null as string | null };
		this.remoteRun = state;
		try {
			const info = await client.info(state.abort.signal);
			this.remoteInfo = info;
			this.remoteUp = true;
			const selection = remoteSelection(job.selection, info);
			if (!selection) throw new UiError('error.remoteNoModel');
			const { result, wav } = await client.run(
				{
					kind: job.kind,
					selection,
					request: job.kind === 'plan' ? { ...job.req, abc: '' } : job.req,
					abcIds: job.kind === 'generate' && job.abcIds ? [...job.abcIds] : undefined
				},
				{
					onQueue: (ahead) => {
						if (!run.remote || run.remote.phase === 'running') return;
						run.remote.phase = 'queued';
						run.remote.ahead = ahead;
					},
					onStart: () => {
						if (!run.remote) return;
						run.remote.phase = 'running';
						run.remote.ahead = 0;
					},
					onEvent: this.onEvent
				},
				state.abort.signal,
				(id) => (state.id = id)
			);
			if (result.kind === 'plan') return { selection, plan: result.plan };
			if (!wav) throw new Error('The server sent no audio.');
			return { selection, song: result.result, wav };
		} catch (e) {
			if (!(e instanceof RemoteError)) throw e;
			if (e.code === 'unreachable') {
				this.remoteUp = false;
				throw new UiError('error.remoteUnreachable');
			}
			if (e.code === 'ip-busy') throw new UiError('error.remoteBusy');
			if (e.code === 'queue-full') throw new UiError('error.remoteFull');
			if (e.code === 'lost') throw new UiError('error.remoteLost');
			throw e; // the server's own words (a request it refused)
		} finally {
			if (this.remoteRun === state) this.remoteRun = null;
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
		return this.takeOf(r, wav, selection, req, totalMs, parent);
	}

	/** A take of a finished song (the remote server sends its WAV finished the same way). */
	private takeOf(
		r: Omit<GenerateResult, 'audio' | 'latents'>,
		wav: Blob,
		selection: Selection,
		req: GenerateRequest,
		totalMs: number,
		parent?: string,
		remote?: boolean
	): Take {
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
			parent,
			remote
		};
	}

	cancel() {
		if (this.remoteRun) this.remoteRun.abort.abort();
		else quickEngine.cancel();
	}

	/** Free the GPU (the weights stay cached on disk). */
	async releaseGpu() {
		if (this.busy) return;
		await quickEngine.release();
	}

	/** Stop the worker outright, e.g. after a GPU device loss. */
	restartEngine() {
		quickEngine.terminate();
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
