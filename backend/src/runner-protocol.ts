// Messages between the HTTP server and the GPU process (runner.ts), over Bun's IPC (JSON).

import type { RemoteJob, RemoteResult } from '../../src/lib/remote/protocol';
import type { PipelineEvent } from '../../src/lib/yue2/pipeline';

export type ToRunner =
	| {
			type: 'run';
			id: string;
			job: RemoteJob;
			/** Where the job's sound goes (results.ts). */
			folder: string;
	  }
	| { type: 'cancel'; id: string }
	/** Free the GPU's memory, then say `released`; the next job loads its model again. */
	| { type: 'release' };

export type FromRunner =
	/**
	 * The process is up; `gpu` names the adapter, `error` says why there is none. `cpu`: the
	 * adapter is a driver that runs on the CPU (no GPU visible, e.g. Docker on a Mac).
	 */
	| { type: 'ready'; gpu: string | null; cpu: boolean; error?: string }
	| { type: 'released' }
	| { type: 'event'; id: string; event: PipelineEvent }
	| { type: 'result'; id: string; result: RemoteResult }
	| { type: 'error'; id: string; message: string; aborted: boolean };
