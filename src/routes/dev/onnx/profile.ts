// Per-kernel GPU times (onnxruntime WebGPU profiling) of a few AR steps and one NAR evaluation.

import type { ModelFamily } from '../../../lib/yue2/backend';
import { PHASES } from '../../../lib/yue2/constants';
import { setModelBaseOverride } from '../../../lib/yue2/models';
import { loadOrt } from '../../../lib/engines/onnx/ort';

type Stat = { n: number; ms: number };

export async function profile(
	models: string,
	model: ModelFamily,
	weights: string,
	opts: { prefill?: number; batch?: number; steps?: number; narT?: number; nar?: boolean } = {}
) {
	const ort = await loadOrt();
	const kernels = new Map<string, Stat>();
	let collecting = false;
	ort.env.webgpu.profiling = {
		mode: 'default',
		ondata: (d) => {
			if (!collecting) return;
			const k = `${d.kernelType}`;
			const e = kernels.get(k) ?? { n: 0, ms: 0 };
			e.n++;
			e.ms += (d.endTime - d.startTime) / 1e6;
			kernels.set(k, e);
		}
	};
	setModelBaseOverride(models);
	const { createBackend } = await import('../../../lib/engines/onnx/engine');
	const b = await createBackend();
	await b.init();
	await b.loadAR(model, weights);
	const P = opts.prefill ?? 256;
	const sem = PHASES.semantic;
	const N = opts.batch ?? 1;
	await b.kvConfigure(N, Math.ceil((P + 64) / 256) * 256);
	const prompt = Int32Array.from({ length: P }, (_, i) => (i * 7919) % 150000);
	for (let s = 0; s < N; s++) await b.arForward(s, prompt, sem.row0, sem.rows);
	const sets = Int32Array.from({ length: N }, (_, i) => i);
	const tok = new Int32Array(N).fill(sem.row0 + 7);
	await b.arForwardBatch(tok, sets, sem.row0, sem.rows);
	const res: Record<string, unknown> = {};
	const top = (div: number) =>
		[...kernels.entries()]
			.sort((a, b) => b[1].ms - a[1].ms)
			.slice(0, 25)
			.map(([k, v]) => `${k}: ${(v.ms / div).toFixed(3)} ms (${v.n / div}x)`);
	const gpu = (div: number) => [...kernels.values()].reduce((a, v) => a + v.ms, 0) / div;

	collecting = true;
	const steps = opts.steps ?? 8;
	let t0 = performance.now();
	for (let s = 0; s < steps; s++) await b.arForwardBatch(tok, sets, sem.row0, sem.rows);
	res.decodeMsPerStep = (performance.now() - t0) / steps;
	collecting = false;
	res.decodeGpuMsPerStep = gpu(steps);
	res.decodeKernels = top(steps);
	kernels.clear();

	b.kvTrim(0, 0);
	collecting = true;
	t0 = performance.now();
	await b.arForward(0, prompt, sem.row0, sem.rows);
	res.prefillMs = performance.now() - t0;
	collecting = false;
	res.prefillGpuMs = gpu(1);
	res.prefillKernels = top(1);
	kernels.clear();

	if (opts.nar) {
		const T = opts.narT ?? 250;
		await b.kvConfigure(1, Math.ceil((P + T + 8) / 256) * 256);
		await b.unloadAR();
		await b.loadNAR(model, weights);
		const x = Float32Array.from({ length: T * 64 }, (_, i) => Math.sin(i));
		await b.narVelocity(x, T, P, 0, 0.5);
		collecting = true;
		t0 = performance.now();
		await b.narVelocity(x, T, P, 0, 0.4);
		res.narMs = performance.now() - t0;
		collecting = false;
		res.narGpuMs = gpu(1);
		res.narKernels = top(1);
	}
	await b.dispose();
	return res;
}
