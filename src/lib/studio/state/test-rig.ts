// For the specs: tabs of one browser with a studio in each, on the store's in-memory browser
// (store/test-storage.ts) and the recipes' engine that knows what it is given (make/test-tools.ts).
// Everything is imported afresh for a tab, as a page load does.

import { vi } from 'vitest';
import type { StudioAnalysis } from '../analysis/client';
import type { AudioHost } from '../audio/context';
import type { TestContext } from '../audio/test-context';
import type { TestTools } from '../make/test-tools';
import type { TestStorage } from '../store/test-storage';
import type { Address } from './address';
import type { PageFacts } from './page';
import type { Studio } from './studio.svelte';

export interface TabOptions {
	facts?: Partial<PageFacts>;
	address?: Partial<Address>;
	/** What it hears in a recording, and measures of a file. */
	analysis?: Partial<StudioAnalysis>;
	/** For what plays. */
	audio?: TestContext;
	localStorage?: Map<string, string>;
	/** Begin with the starter song at two bars a section: what is made of it is made in no time. */
	short?: boolean;
}

export interface StudioTab {
	studio: Studio;
	tools: TestTools;
	/** The engine waits for this before it writes music: for doing something meanwhile. */
	hold: { until: Promise<unknown> | null; asked: number };
	modules: {
		edits: typeof import('./edits');
		client: typeof import('../../ui/engine-client');
		assets: typeof import('../store/assets');
		files: typeof import('../store/files');
	};
}

export async function studioTab(storage: TestStorage, o: TabOptions = {}): Promise<StudioTab> {
	const local = o.localStorage ?? new Map<string, string>();
	for (const [name, value] of Object.entries(storage.globals)) vi.stubGlobal(name, value);
	vi.stubGlobal('localStorage', {
		getItem: (k: string) => local.get(k) ?? null,
		setItem: (k: string, v: string) => void local.set(k, v),
		removeItem: (k: string) => void local.delete(k)
	});
	vi.resetModules();
	const { Studio } = await import('./studio.svelte');
	const { Setup } = await import('./setup.svelte');
	const { testTools } = await import('../make/test-tools');
	const tools = testTools();
	const hold: StudioTab['hold'] = { until: null, asked: 0 };
	const engine = {
		...tools.engine,
		music: async (...a: Parameters<typeof tools.engine.music>) => {
			hold.asked++;
			await hold.until;
			return tools.engine.music(...a);
		}
	};
	class TestSetup extends Setup {
		override engine() {
			return engine;
		}
	}
	const no = () => Promise.reject(new Error('not used'));
	const studio = new Studio({
		setup: new TestSetup(),
		splitter: tools.splitter,
		analysis: {
			// a spec may put another in its place
			fit: (...a) => tools.analysis.fit(...a),
			applyFit: no,
			stretch: (planar) => Promise.resolve(planar.slice()),
			hear: () => Promise.resolve({ notes: [], tuning: 0, track: SILENCE }),
			tempo: no,
			key: no,
			release: () => Promise.resolve(),
			...o.analysis
		},
		...(o.audio && { host: hostOf(o.audio) })
	});
	await studio.start(
		{ mock: true, server: null, own: false, paced: null, ...o.facts },
		{ tab: null, project: null, ...o.address }
	);
	if (o.short) {
		const { starterProject } = await import('./starter');
		const { resizeSection } = await import('../make/sections');
		const song = starterProject();
		await studio.library.create(song.sections.reduce((p, x) => resizeSection(p, x.id, 2), song));
	}
	return {
		studio,
		tools,
		hold,
		modules: {
			edits: await import('./edits'),
			client: await import('../../ui/engine-client'),
			assets: await import('../store/assets'),
			files: await import('../store/files')
		}
	};
}

const NONE = new Float32Array(1);
const SILENCE = { pitch: NONE, confidence: NONE, loudness: NONE, rate: 100 };

const hostOf = (ctx: TestContext) =>
	({
		open: () => Promise.resolve(ctx.asContext),
		use: () => () => {},
		output: () =>
			Promise.resolve({ input: ctx.destination, delay: 0, onGain: null, close: () => {} })
	}) as unknown as AudioHost;

/** Waits until it is so; a spec that waits for nothing fails by its name. */
export async function until(what: string, isSo: () => boolean): Promise<void> {
	for (let i = 0; i < 2000; i++) {
		if (isSo()) return;
		await new Promise((done) => setTimeout(done, 2));
	}
	throw new Error(`It never came to it: ${what}`);
}

/** The next sound is written, and nobody hears of it until `go`. */
export function holdSound({ assets }: StudioTab['modules']) {
	const { writeSound } = assets;
	let go!: () => void;
	const wait = new Promise<void>((done) => (go = done));
	const written = new Promise<void>((done) => {
		vi.spyOn(assets, 'writeSound').mockImplementationOnce(async (...a) => {
			const asset = await writeSound(...a);
			done();
			await wait;
			return asset;
		});
	});
	return { written, go };
}
