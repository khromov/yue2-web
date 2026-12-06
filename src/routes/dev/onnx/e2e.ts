// End-to-end: one song through the shared pipeline (Session + generate) on the onnx-webgpu
// engine, as the app's worker runs it. Returns timings, the score, stats of the audio and the WAV.

import type { DecoderId, ModelFamily } from '../../../lib/yue2/backend';
import { setModelBaseOverride } from '../../../lib/yue2/models';
import { Session, generate, type PipelineEvent } from '../../../lib/yue2/pipeline';
import { defaultRequest, type GenerateRequest } from '../../../lib/yue2/request';
import { encodeWav } from '../../../lib/yue2/wav';
import { descriptor } from '../../../lib/engines/onnx/descriptor';

export async function song(
	models: string,
	model: ModelFamily,
	weights: string,
	decoder: DecoderId,
	overrides: Partial<GenerateRequest> = {}
) {
	setModelBaseOverride(models);
	const session = new Session(() => descriptor.create());
	const req: GenerateRequest = { ...defaultRequest(), lmSeed: 4646, seed: 4646, ...overrides };
	const log: string[] = [];
	const t0 = performance.now();
	let last = '';
	const emit = (e: PipelineEvent) => {
		const t = ((performance.now() - t0) / 1000).toFixed(1);
		if (e.type === 'stage') log.push(`${t}s stage ${e.stage}: ${e.label}`);
		else if (e.type === 'log') log.push(`${t}s ${e.message}`);
		else if (e.type === 'progress') {
			const k = `${e.stage}`;
			if (k !== last) log.push(`${t}s progress ${e.stage} ${e.done}/${e.total}`);
			last = k;
		}
	};
	const r = await generate(session, { engine: 'onnx-webgpu', model, weights, decoder }, req, emit);
	const wall = performance.now() - t0;
	await session.dispose();
	const n = r.audio.length / 2;
	let peak = 0,
		sum = 0,
		nan = 0;
	for (const v of r.audio) {
		if (!Number.isFinite(v)) nan++;
		else {
			peak = Math.max(peak, Math.abs(v));
			sum += v * v;
		}
	}
	const perSecond: number[] = [];
	for (let s = 0; s * 48000 < n; s++) {
		let a = 0;
		const e = Math.min(n, (s + 1) * 48000);
		for (let i = s * 48000; i < e; i++) a += r.audio[i] * r.audio[i];
		perSecond.push(Math.sqrt(a / (e - s * 48000)));
	}
	const wav = new Uint8Array(await encodeWav(r.audio, 2, 48000, 'wav16').arrayBuffer());
	let bin = '';
	for (let i = 0; i < wav.length; i += 0x8000)
		bin += String.fromCharCode(...wav.subarray(i, i + 0x8000));
	return {
		wallMs: wall,
		timings: r.timings,
		frames: r.frames,
		tokens: r.tokens.slice(0, 40),
		score: r.score,
		truncated: r.truncated,
		audio: {
			seconds: n / 48000,
			rms: Math.sqrt(sum / (2 * n)),
			peak,
			nonFinite: nan,
			perSecondRms: perSecond
		},
		log,
		wavBase64: btoa(bin)
	};
}
