// The studio's engine in this browser: the page's own worker (yue2/client.ts), shared with the
// quick song's page. The worker runs one request at a time in the order they came, whoever
// asked, so the jobs need no queue of their own here.

import { ENGINES } from '../../engines';
import type { EngineClient } from '../../yue2/client';
import { checkWebGPU } from '../../yue2/client';
import type { PipelineEvent, Selection } from '../../yue2/pipeline';
import type { EngineHandlers, StudioEngine } from './types';

/**
 * `client` gives the page's engine client, configured, and a new one after a crash (`dead`). It is
 * asked for at every job and not before the first: making one starts the worker. `present` gives
 * the one there is, if any, for release() to free what the quick song's page left on the GPU too;
 * without it release() knows only a client this engine has used.
 */
export function createBrowserEngine(
	client: () => EngineClient,
	present?: () => EngineClient | null
): StudioEngine {
	let used: EngineClient | null = null;
	const engine = () => (used = client());

	return {
		place: 'browser',

		async resolve(selection) {
			const local = localSelection(selection);
			if (!local || local.engine === 'mock') return local;
			return (await checkWebGPU()).ok ? local : null;
		},

		// async: a client that cannot be made rejects like any other failure
		plan: async (selection, request, h, signal) =>
			engine().plan(selection, request, events(h), signal ?? never()),

		music: async (job, h, signal) => engine().music(job, events(h), signal),

		render: async (job, h, signal) => engine().render(job, events(h), signal),

		async release() {
			// never `client`: a worker started only to be told to free nothing
			const there = present ? present() : used;
			if (there && !there.dead) await there.release();
		}
	};
}

const events = (h?: EngineHandlers) => (e: PipelineEvent) => h?.onEvent?.(e);

/** A plan with no signal must not become the one the old page's cancel() stops. */
const never = () => new AbortController().signal;

/**
 * What this app's engines run a selection as: the same engine and model, with the same weights
 * and decoder where the engine has them, else its defaults (a server has files of its own).
 * null: the engine doesn't run the model.
 */
function localSelection(sel: Selection): Selection | null {
	const engine = Object.hasOwn(ENGINES, sel.engine) ? ENGINES[sel.engine] : null;
	const weights = engine?.models[sel.model];
	if (!engine || !weights?.length || !engine.decoders.length) return null;
	const pick = (list: { id: string; default?: boolean }[], id: string) =>
		(list.find((o) => o.id === id) ?? list.find((o) => o.default) ?? list[0]).id;
	return {
		engine: sel.engine,
		model: sel.model,
		weights: pick(weights, sel.weights),
		decoder: pick(engine.decoders, sel.decoder) as Selection['decoder']
	};
}
