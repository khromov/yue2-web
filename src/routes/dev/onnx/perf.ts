// Micro-benchmarks of single kernels (graphs from tools/onnx/dev/make_perf_probes.py).

import { loadOrt } from '../../../lib/engines/onnx/ort';

const ort = await loadOrt((globalThis as { __onnxOrtBuild?: 'jspi' | 'asyncify' }).__onnxOrtBuild);

async function load(base: string, name: string) {
	const data = new Uint8Array(await (await fetch(`${base}/${name}.onnx.data`)).arrayBuffer());
	return ort.InferenceSession.create(`${base}/${name}.onnx`, {
		executionProviders: ['webgpu'],
		graphOptimizationLevel: 'all',
		preferredOutputLocation: 'gpu-buffer',
		externalData: [{ path: `${name}.onnx.data`, data }]
	});
}

/** ms per run of a chain of 16 matmuls (8 x [2048->6144->2048]) for each M. */
export async function perfChain(base: string, names: string[], Ms: number[], reps = 10) {
	const out: Record<string, Record<number, number>> = {};
	for (const name of names) {
		const s = await load(base, name);
		const f16 = name.includes('f16');
		out[name] = {};
		const dev = (await ort.env.webgpu.device) as GPUDevice;
		for (const M of Ms) {
			const buf = dev.createBuffer({
				size: M * 2048 * (f16 ? 2 : 4),
				usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC
			});
			if (f16) dev.queue.writeBuffer(buf, 0, new Uint16Array(M * 2048).fill(0x2e66));
			else dev.queue.writeBuffer(buf, 0, new Float32Array(M * 2048).fill(0.1));
			const a = ort.Tensor.fromGpuBuffer(buf, {
				dataType: f16 ? 'float16' : 'float32',
				dims: [M, 2048]
			});
			const r0 = await s.run({ a });
			await r0.out.getData();
			r0.out.dispose();
			const t0 = performance.now();
			for (let i = 0; i < reps; i++) {
				const r = await s.run({ a });
				if (i === reps - 1) await r.out.getData();
				r.out.dispose();
			}
			out[name][M] = (performance.now() - t0) / reps;
		}
		await s.release();
	}
	return out;
}

/** ms per run of 8 chained GQA ops (decode S=1 or prefill S) over caches of R rows at length len. */
export async function perfGqa(
	base: string,
	cases: { B: number; S: number; R: number; len: number }[],
	reps = 10
) {
	const s = await load(base, 'gqa_chain').catch(() =>
		ort.InferenceSession.create(`${base}/gqa_chain.onnx`, {
			executionProviders: ['webgpu'],
			preferredOutputLocation: 'gpu-buffer'
		})
	);
	const dev = (await ort.env.webgpu.device) as GPUDevice;
	const res: unknown[] = [];
	for (const { B, S, R, len } of cases) {
		const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST;
		const bufs = Array.from({ length: 16 }, () =>
			dev.createBuffer({ size: B * 8 * R * 128 * 2, usage })
		);
		const dims = [B, 8, R, 128];
		const feeds: Record<string, unknown> = {
			q: new ort.Tensor('float16', new Uint16Array(B * S * 2048).fill(0x2e66), [B, S, 2048]),
			k: new ort.Tensor('float16', new Uint16Array(B * S * 1024).fill(0x2e66), [B, S, 1024]),
			v: new ort.Tensor('float16', new Uint16Array(B * S * 1024).fill(0x2e66), [B, S, 1024]),
			seqlens_k: new ort.Tensor('int32', new Int32Array(B).fill(len + S - 1), [B]),
			total_sequence_length: new ort.Tensor('int32', Int32Array.of(len + S), [])
		};
		const fetches: Record<string, unknown> = { out: null };
		for (let i = 0; i < 8; i++) {
			feeds[`pk${i}`] = ort.Tensor.fromGpuBuffer(bufs[2 * i], { dataType: 'float16', dims });
			feeds[`pv${i}`] = ort.Tensor.fromGpuBuffer(bufs[2 * i + 1], { dataType: 'float16', dims });
			fetches[`ck${i}`] = ort.Tensor.fromGpuBuffer(bufs[2 * i], { dataType: 'float16', dims });
			fetches[`cv${i}`] = ort.Tensor.fromGpuBuffer(bufs[2 * i + 1], { dataType: 'float16', dims });
		}
		const r0 = await s.run(feeds as never, fetches as never);
		await r0.out.getData();
		const t0 = performance.now();
		for (let i = 0; i < reps; i++) {
			const r = await s.run(feeds as never, fetches as never);
			if (i === reps - 1) await r.out.getData();
			r.out.dispose();
		}
		res.push({ B, S, R, len, msPerRun: (performance.now() - t0) / reps });
		bufs.forEach((b) => b.destroy());
	}
	return res;
}

/** ms per run of one AR segment graph, decode (S=1) or prefill, for batch B over caches of R rows. */
export async function perfSegment(
	dir: string,
	name: string,
	layers: [number, number],
	cases: {
		B: number;
		S: number;
		R: number;
		len: number;
		fresh?: boolean;
		fill?: boolean;
		lens?: number[];
	}[],
	reps = 10
) {
	const s = await load(dir, name);
	const dev = (await ort.env.webgpu.device) as GPUDevice;
	const res: unknown[] = [];
	for (const { B, S, R, len, fresh, fill, lens } of cases) {
		const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST;
		const bufs: GPUBuffer[] = [];
		const dims = [B, 8, R, 128];
		const n = B * S;
		const feeds: Record<string, unknown> = {
			hidden: new ort.Tensor('float32', new Float32Array(n * 2048).fill(0.01), [B, S, 2048]),
			position_ids: new ort.Tensor(
				'int64',
				BigInt64Array.from({ length: n }, (_, i) => BigInt(i)),
				[B, S]
			),
			cos: new ort.Tensor('float32', new Float32Array(n * 64).fill(1), [n, 64]),
			sin: new ort.Tensor('float32', new Float32Array(n * 64), [n, 64]),
			seqlens_k: new ort.Tensor(
				'int32',
				lens ? Int32Array.from(lens, (n) => n + S - 1) : new Int32Array(B).fill(len + S - 1),
				[B]
			),
			total_sequence_length: new ort.Tensor(
				'int32',
				Int32Array.of((lens ? Math.max(...lens) : len) + S),
				[]
			)
		};
		const fetches: Record<string, unknown> = { hidden_out: null };
		for (let l = layers[0]; l < layers[1]; l++) {
			const k = dev.createBuffer({ size: B * 8 * R * 256, usage });
			const v = dev.createBuffer({ size: B * 8 * R * 256, usage });
			if (fill) {
				const junk = new Uint16Array(B * 8 * R * 128);
				for (let i = 0; i < junk.length; i++) junk[i] = 0x3000 + (i % 0x800);
				dev.queue.writeBuffer(k, 0, junk);
				dev.queue.writeBuffer(v, 0, junk);
			}
			bufs.push(k, v);
			feeds[`past_key.${l}`] = ort.Tensor.fromGpuBuffer(k, { dataType: 'float16', dims });
			feeds[`past_value.${l}`] = ort.Tensor.fromGpuBuffer(v, { dataType: 'float16', dims });
			fetches[`present_key.${l}`] = ort.Tensor.fromGpuBuffer(k, { dataType: 'float16', dims });
			fetches[`present_value.${l}`] = ort.Tensor.fromGpuBuffer(v, { dataType: 'float16', dims });
		}
		const r0 = await s.run(feeds as never, fetches as never);
		await r0.hidden_out.getData();
		r0.hidden_out.dispose();
		const t0 = performance.now();
		for (let i = 0; i < reps; i++) {
			const r = await s.run(feeds as never, fetches as never);
			if (i === reps - 1) await r.hidden_out.getData();
			r.hidden_out.dispose();
		}
		const ms = (performance.now() - t0) / reps;
		const t1 = performance.now();
		for (let i = 0; i < reps; i++) {
			if (fresh) {
				for (const [k, t] of Object.entries(feeds)) {
					const g = t as { location: string; gpuBuffer: GPUBuffer; dims: number[]; type: string };
					if (g.location === 'gpu-buffer') {
						feeds[k] = ort.Tensor.fromGpuBuffer(g.gpuBuffer, { dataType: 'float16', dims: g.dims });
					}
				}
				for (const [k, t] of Object.entries(fetches)) {
					const g = t as { gpuBuffer: GPUBuffer; dims: number[] } | null;
					if (g)
						fetches[k] = ort.Tensor.fromGpuBuffer(g.gpuBuffer, {
							dataType: 'float16',
							dims: g.dims
						});
				}
			}
			const r = await s.run(feeds as never, fetches as never);
			await r.hidden_out.getData();
			r.hidden_out.dispose();
		}
		res.push({ B, S, R, len, msPerRun: ms, msPerRunSynced: (performance.now() - t1) / reps });
		bufs.forEach((b) => b.destroy());
	}
	await s.release();
	return res;
}

/** ms per run of an LM head graph for B rows. */
export async function perfHead(dir: string, name: string, Bs: number[], reps = 10) {
	const s = await load(dir, name);
	const res: Record<number, number> = {};
	for (const B of Bs) {
		const hidden = new ort.Tensor('float32', new Float32Array(B * 2048).fill(0.01), [B, 1, 2048]);
		const r0 = await s.run({ hidden });
		await r0.logits.getData();
		const t0 = performance.now();
		for (let i = 0; i < reps; i++) {
			const r = await s.run({ hidden });
			await r.logits.getData();
			r.logits.dispose();
		}
		res[B] = (performance.now() - t0) / reps;
	}
	await s.release();
	return res;
}
