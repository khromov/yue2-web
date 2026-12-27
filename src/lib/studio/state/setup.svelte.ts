// The settings at work: where the next song is made and with what, whether that can be done, and
// what has to be downloaded first. The engines themselves are made here when first needed.

import type { RemoteInfo } from '../../remote/protocol';
import { RemoteClient } from '../../remote/client';
import { engineClient, presentClient } from '../../ui/engine-client';
import { checkWebGPU } from '../../yue2/client';
import type { EngineFallback, Selection } from '../../yue2/pipeline';
import { createBrowserEngine } from '../engine/browser';
import { runsStudio, ServerEngine } from '../engine/remote';
import type { FinderServer } from '../analysis/worker';
import type { SplitterId } from '../separation/catalog';
import type { Splitter } from '../separation/types';
import type { PlaceId, StudioEngine } from '../engine/types';
import { LONGEST_SONG } from '../make/request';
import {
	download,
	filesFor,
	missingFiles,
	type DownloadProgress,
	type Downloads,
	type Making
} from './downloads';
import type { Refusal } from './orders';
import { store, stored, type PageFacts } from './page';
import {
	baseRequest,
	checkedSettings,
	defaultStudioSettings,
	mockSelection,
	placeOf,
	readSettings,
	SETTINGS_KEY,
	writeSettings,
	type StudioSettings
} from './settings';

export interface Gpu {
	ok: boolean;
	/** In English, from yue2/client.ts: external() of i18n has it in the reader's language. */
	reason?: string;
	adapter?: string;
	/** It computes in 16-bit floats (yue2/client.ts). */
	halfFloats?: boolean;
}

/** The server is asked again after this long, ms. */
const ASK_AGAIN = 15_000;

export class Setup {
	/** As chosen; change them with set(). */
	values = $state.raw<StudioSettings>(defaultStudioSettings());
	mock = $state(false);
	/** This browser's GPU; null: not looked at yet. */
	gpu = $state.raw<Gpu | null>(null);
	private serverUrl = $state.raw<string | null>(null);
	/** There is a server that can be chosen, and the page came from it: it is this machine's own. */
	serverOffered = $state(false);
	serverOwn = $state(false);
	/** What the server last said of itself; `serverUp` false: it didn't answer; null: not asked. */
	server = $state.raw<RemoteInfo | null>(null);
	serverUp = $state<boolean | null>(null);
	/** Another engine makes the server's songs than its own; null: its own does, or none was made yet. */
	fallback = $state.raw<EngineFallback | null>(null);
	/** What the next song needs to have downloaded; null: not known. */
	downloads = $state.raw<Downloads | null>(null);

	/** Where the next song is made. */
	readonly place: PlaceId = $derived(
		placeOf(this.values.place, {
			offered: this.serverOffered,
			// the stand-in runs here, unless the server has one too
			own: this.serverOwn && (!this.mock || !!this.server?.mock)
		})
	);
	/** This GPU computes in 16-bit floats: taken for granted until it has said it doesn't. */
	readonly halfFloats = $derived(this.gpu?.halfFloats !== false);
	/** Songs are split where they are made: a server with a splitter of its own does it. */
	readonly splitsThere = $derived(
		this.place === 'server' && !this.mock && !!this.server?.splitters?.length
	);
	/** What splits: the server's choice may be smaller. */
	readonly splitter: SplitterId = $derived.by(() => {
		const there = this.splitsThere ? this.server!.splitters! : null;
		const { splitter } = this.values;
		return !there || there.includes(splitter) ? splitter : there[0];
	});
	/** The server that writes down the notes of a recording, too; null: this browser does, as it can without one. */
	readonly hearsAt: FinderServer | null = $derived(
		this.place === 'server' &&
			!this.mock &&
			this.serverUp !== false &&
			this.server?.hears &&
			this.serverUrl
			? { server: this.serverUrl, seconds: this.server.maxDuration }
			: null
	);
	/** A song can be split into stems: in this browser, that takes its GPU. */
	readonly canSplit = $derived(this.mock || this.splitsThere || this.gpu?.ok !== false);
	/** Tags of the style can be made stronger there: an older server doesn't say so. */
	readonly strongTags = $derived(this.place !== 'server' || this.server?.emphasis === true);
	/** With what: the stand-in under ?mock, whatever was chosen. */
	readonly selection: Selection = $derived(
		this.mock ? mockSelection(this.values.selection) : this.values.selection
	);
	/** Whether a setting is another than the default. */
	readonly changed = $derived(writeSettings(this.values) !== null);

	/** Why nothing can be made there; null: it can, or that isn't known yet. */
	readonly refusal: Refusal | null = $derived.by(() => {
		if (this.place === 'server') {
			if (this.serverUp === false) return 'server-down';
			if (!this.server) return null;
			if (!runsStudio(this.server)) return 'server-old';
			const runs = this.mock ? this.server.mock : this.server.models[this.selection.model]?.length;
			return runs ? null : 'server-no-model';
		}
		return this.gpu && !this.gpu.ok && !this.mock ? 'no-webgpu' : null;
	});

	/** The longest song it makes, seconds. */
	readonly longest = $derived(
		this.place === 'server' && this.server
			? Math.min(LONGEST_SONG, this.server.maxDuration)
			: LONGEST_SONG
	);

	private browserEngine: StudioEngine | null = null;
	private serverEngine: ServerEngine | null = null;
	private looked = 0;
	private lookingAtGpu: Promise<void> | null = null;

	/** In the browser, once: the saved settings at once, then the GPU and the server. */
	start(facts: PageFacts) {
		this.mock = facts.mock;
		this.serverUrl = facts.server;
		this.serverOffered = facts.server !== null;
		this.serverOwn = facts.own;
		this.values = readSettings(stored(SETTINGS_KEY));
		this.lookingAtGpu = checkWebGPU()
			.catch((e: unknown): Gpu => ({ ok: false, reason: String(e) }))
			.then((gpu) => {
				this.gpu = gpu;
				// a GPU without 16-bit floats takes a splitter's larger file, and none takes no splitter
				if (!this.halfFloats || !this.canSplit) void this.lookForDownloads();
			});
		void this.askServer();
		void this.lookForDownloads();
	}

	/** Changes some settings and keeps them; one that can't be is left as it was. */
	set(change: Partial<StudioSettings>) {
		this.values = checkedSettings({ ...this.values, ...change }, this.values);
		store(SETTINGS_KEY, writeSettings(this.values));
		if (change.place !== undefined) void this.askServer();
		void this.lookForDownloads();
	}

	reset() {
		this.set(defaultStudioSettings());
	}

	/** What the server says now. Cheap: an answer is kept for some seconds. */
	async askServer(): Promise<void> {
		if (!this.serverUrl) return;
		const before = this.place;
		const split = this.splitsThere;
		try {
			this.server = await this.onServer().info();
			this.serverUp = true;
			this.fallback = this.server.fallback ?? null;
		} catch {
			this.serverUp = false;
		}
		// on a server the music's model is no download of this browser's, and its splitter may not be one
		if (this.place !== before || this.splitsThere !== split) void this.lookForDownloads();
	}

	/** Goes on asking while the server is where songs are made: its queue moves, and it may go away. */
	watchServer(): () => void {
		const timer = setInterval(() => {
			if (this.place === 'server' && !document.hidden) void this.askServer();
		}, ASK_AGAIN);
		return () => clearInterval(timer);
	}

	/** Looks again at what is downloaded: after a job, and after files were deleted. */
	async lookForDownloads(): Promise<void> {
		const look = ++this.looked;
		const found = await missingFiles(
			this.place,
			this.selection,
			this.mock || !this.canSplit || this.splitsThere ? null : this.values.splitter,
			this.halfFloats
		);
		// another choice since: its own look counts
		if (look === this.looked) this.downloads = found;
	}

	/**
	 * Downloads all that is missing here for what a job makes, as one download (downloads.ts, also for
	 * `awaited`). The stand-in has nothing to wait for: it fetches the little it needs by itself.
	 */
	async bring(
		making: Making,
		awaited: Set<string>,
		onProgress: (p: DownloadProgress) => void,
		signal: AbortSignal
	): Promise<void> {
		if (this.mock) return;
		// it decides which of a splitter's files is the one
		await this.lookingAtGpu;
		// what a server splits with is the server's
		const here = this.splitsThere ? { ...making, splitter: null } : making;
		const files = filesFor(this.place, here, this.halfFloats);
		await download(files, awaited, { onProgress, signal });
		void this.lookForDownloads();
	}

	/** The engine of a place, this one's when none is named. */
	engine(place: PlaceId = this.place): StudioEngine {
		if (place === 'server') return this.onServer();
		return (this.browserEngine ??= createBrowserEngine(engineClient, presentClient));
	}

	/** The server's splitter, where that splits; null: this browser does. */
	get serverSplitter(): Pick<Splitter, 'split'> | null {
		return this.splitsThere ? this.onServer() : null;
	}

	/** What the place runs a song's own selection as; null: it can't. */
	async suits(selection: Selection): Promise<Selection | null> {
		if (this.mock) return mockSelection(selection);
		// a song of a ?mock visit
		if (selection.engine === 'mock') return null;
		return this.engine().resolve(selection);
	}

	/** Settings every request carries; a server may take fewer steps. */
	get base() {
		const base = baseRequest(this.values);
		const most = this.place === 'server' ? (this.server?.maxSteps ?? Infinity) : Infinity;
		return { ...base, steps: Math.min(base.steps, most) };
	}

	/** The page is closing. */
	leave() {
		this.serverEngine?.leave();
	}

	private onServer(): ServerEngine {
		if (!this.serverUrl) throw new Error('This page has no server.');
		return (this.serverEngine ??= new ServerEngine(
			new RemoteClient(this.serverUrl),
			// the job knows it first: the server is asked again only after a while
			(fallback) => (this.fallback = fallback)
		));
	}
}
