// Messages between the HTTP server and the GPU process (runner.ts), over Bun's IPC (JSON).

import type { JobKind, RemoteResult } from '../../src/lib/remote/protocol';
import type { PipelineEvent, Selection } from '../../src/lib/yue2/pipeline';
import type { GenerateRequest } from '../../src/lib/yue2/request';

export type ToRunner =
	| {
			type: 'run';
			id: string;
			kind: JobKind;
			selection: Selection;
			request: GenerateRequest;
			abcIds?: number[];
			/** Where a song's WAV goes. */
			wavPath: string;
	  }
	| { type: 'cancel'; id: string };

export type FromRunner =
	/**
	 * The process is up; `gpu` names the adapter, `error` says why there is none. `cpu`: the
	 * adapter is a driver that runs on the CPU (no GPU visible, e.g. Docker on a Mac).
	 */
	| { type: 'ready'; gpu: string | null; cpu: boolean; error?: string }
	| { type: 'event'; id: string; event: PipelineEvent }
	| { type: 'result'; id: string; result: RemoteResult }
	| { type: 'error'; id: string; message: string; aborted: boolean };
