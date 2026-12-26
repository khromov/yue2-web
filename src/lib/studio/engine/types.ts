// Where the studio's music is made: this browser (WebGPU), the remote server, or a Blood engine on
// the person's own computer behind the same server. One interface, so the editor never asks which.

import type { MusicJob, MusicResult, RenderJob, RenderResult } from '../../yue2/edit-types';
import type { PipelineEvent, PlanResult, Selection } from '../../yue2/pipeline';
import type { GenerateRequest } from '../../yue2/request';

/** browser: the page's own worker; server: backend/ with whatever engine it runs. */
export type PlaceId = 'browser' | 'server';

export interface EngineHandlers {
	onEvent?(e: PipelineEvent): void;
	/** Waiting for its turn on a server: jobs ahead. null once it runs. */
	onQueue?(ahead: number | null): void;
}

/**
 * Jobs run one at a time, in the order asked. Each rejects with CancelledError
 * (yue2/cancelled.ts) once its signal fires; the engine stays usable after any failure.
 */
export interface StudioEngine {
	readonly place: PlaceId;
	/** What it runs a selection as (a server has its own files); null: it can't. */
	resolve(selection: Selection): Promise<Selection | null>;
	/** The model writes the score. */
	plan(
		selection: Selection,
		request: GenerateRequest,
		h?: EngineHandlers,
		signal?: AbortSignal
	): Promise<PlanResult>;
	music(job: MusicJob, h?: EngineHandlers, signal?: AbortSignal): Promise<MusicResult>;
	render(job: RenderJob, h?: EngineHandlers, signal?: AbortSignal): Promise<RenderResult>;
	/** Give the GPU's memory back (the splitter needs it); the next job loads again. */
	release(): Promise<void>;
}
