// The onnx-webgpu engine inside the app's own engine worker (src/lib/yue2/worker.ts through
// EngineClient), as the UI runs it: checks that onnxruntime-web and its wasm load from a worker
// under the deployed base path, then makes a short song.

import type { DecoderId, ModelFamily } from '../../../lib/yue2/backend';
import { EngineClient } from '../../../lib/yue2/client';
import type { PipelineEvent } from '../../../lib/yue2/pipeline';
import { defaultRequest, type GenerateRequest } from '../../../lib/yue2/request';

export async function workerSong(
	models: string,
	model: ModelFamily,
	weights: string,
	decoder: DecoderId,
	overrides: Partial<GenerateRequest> = {}
) {
	const client = new EngineClient();
	const log: string[] = [];
	const t0 = performance.now();
	const onEvent = (e: PipelineEvent) => {
		const t = ((performance.now() - t0) / 1000).toFixed(1);
		if (e.type === 'stage') log.push(`${t}s ${e.stage}: ${e.label}`);
		if (e.type === 'log') log.push(`${t}s ${e.message}`);
	};
	try {
		await client.configure(models);
		await client.probe('onnx-webgpu', onEvent);
		const req: GenerateRequest = { ...defaultRequest(), lmSeed: 7, seed: 7, ...overrides };
		const r = await client.generate(
			{ engine: 'onnx-webgpu', model, weights, decoder },
			req,
			onEvent
		);
		let peak = 0,
			sum = 0;
		for (const v of r.audio) {
			peak = Math.max(peak, Math.abs(v));
			sum += v * v;
		}
		return {
			wallMs: performance.now() - t0,
			frames: r.frames,
			timings: r.timings,
			audio: { seconds: r.audio.length / 2 / 48000, rms: Math.sqrt(sum / r.audio.length), peak },
			log,
			base: location.pathname
		};
	} finally {
		client.terminate();
	}
}
