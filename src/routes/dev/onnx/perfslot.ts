// One slotted AR segment (three batch-1 GQA per layer) timed in isolation at several context
// lengths: slot 0 real (S tokens at `len`, cache of R rows), slots 1-2 one-token dummies.

import { loadOrt } from '../../../lib/engines/onnx/ort';

const ort = await loadOrt((globalThis as { __onnxOrtBuild?: 'jspi' | 'asyncify' }).__onnxOrtBuild);

export async function perfSlot(
	dir: string,
	name: string,
	layers: [number, number],
	cases: { S: number; R: number; len: number; real?: number }[],
	reps = 6
) {
	const data = new Uint8Array(await (await fetch(`${dir}/${name}.onnx.data`)).arrayBuffer());
	const s = await ort.InferenceSession.create(`${dir}/${name}.onnx`, {
		executionProviders: ['webgpu'],
		graphOptimizationLevel: 'all',
		preferredOutputLocation: 'gpu-buffer',
		externalData: [{ path: `${name}.onnx.data`, data }]
	});
	const dev = await ort.env.webgpu.device;
	const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST;
	const res: unknown[] = [];
	for (const { S, R, len, real = 1 } of cases) {
		const bufs: GPUBuffer[] = [];
		const slots = [0, 1, 2].map((i) => (i < real ? { S, len, R } : { S: 1, len: 0, R: 1 }));
		const T = slots.reduce((a, c) => a + c.S, 0);
		const feeds: Record<string, unknown> = {
			hidden: new ort.Tensor('float32', new Float32Array(T * 2048).fill(0.01), [1, T, 2048]),
			position_ids: new ort.Tensor(
				'int64',
				BigInt64Array.from({ length: T }, (_, i) => BigInt(i)),
				[1, T]
			),
			cos: new ort.Tensor('float32', new Float32Array(T * 64).fill(1), [T, 64]),
			sin: new ort.Tensor('float32', new Float32Array(T * 64), [T, 64]),
			slot_tokens: new ort.Tensor(
				'int64',
				BigInt64Array.from(slots, (c) => BigInt(c.S)),
				[3]
			)
		};
		const fetches: Record<string, unknown> = { hidden_out: null };
		slots.forEach((c, i) => {
			feeds[`seqlens_k.${i}`] = new ort.Tensor('int32', Int32Array.of(c.len + c.S - 1), [1]);
			feeds[`total_sequence_length.${i}`] = new ort.Tensor('int32', Int32Array.of(c.len + c.S), []);
			for (let l = layers[0]; l < layers[1]; l++) {
				const k = dev.createBuffer({ size: 8 * c.R * 256, usage });
				const v = dev.createBuffer({ size: 8 * c.R * 256, usage });
				bufs.push(k, v);
				const dims = [1, 8, c.R, 128];
				feeds[`past_key.${l}.${i}`] = ort.Tensor.fromGpuBuffer(k, { dataType: 'float16', dims });
				feeds[`past_value.${l}.${i}`] = ort.Tensor.fromGpuBuffer(v, { dataType: 'float16', dims });
				fetches[`present_key.${l}.${i}`] = ort.Tensor.fromGpuBuffer(k, {
					dataType: 'float16',
					dims
				});
				fetches[`present_value.${l}.${i}`] = ort.Tensor.fromGpuBuffer(v, {
					dataType: 'float16',
					dims
				});
			}
		});
		const r0 = await s.run(feeds as never, fetches as never);
		await r0.hidden_out.getData();
		r0.hidden_out.dispose();
		const t0 = performance.now();
		for (let i = 0; i < reps; i++) {
			const r = await s.run(feeds as never, fetches as never);
			await r.hidden_out.getData();
			r.hidden_out.dispose();
		}
		res.push({ S, R, len, real, msPerRun: (performance.now() - t0) / reps });
		bufs.forEach((b) => b.destroy());
	}
	await s.release();
	return res;
}
