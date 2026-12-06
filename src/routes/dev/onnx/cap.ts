// Capability probes of onnxruntime-web's WebGPU EP (dev only): run from /dev/onnx?cap=1 by
// tools/onnx/browser/*.mjs. Models and reference data come from tools/onnx/dev/make_cap.py.

import { loadOrt } from '../../../lib/engines/onnx/ort';

type Blob = { dtype: string; shape: number[]; offset: number; length: number };

const ort = await loadOrt((globalThis as { __onnxOrtBuild?: 'jspi' | 'asyncify' }).__onnxOrtBuild);
let device: GPUDevice | null = null;

export async function gpuDevice(): Promise<GPUDevice> {
	if (device) return device;
	device = await ort.env.webgpu.device;
	return device;
}

export async function deviceInfo(base: string) {
	await session(`${base}/mha_f16.onnx`);
	const d = await gpuDevice();
	return {
		features: [...d.features],
		maxBufferSize: d.limits.maxBufferSize,
		maxStorageBufferBindingSize: d.limits.maxStorageBufferBindingSize,
		maxStorageBuffersPerShaderStage: d.limits.maxStorageBuffersPerShaderStage
	};
}

async function loadCap(base: string) {
	const index = (await (await fetch(`${base}/cap.json`)).json()) as Record<string, Blob>;
	const bin = await (await fetch(`${base}/cap.bin`)).arrayBuffer();
	return (name: string) => {
		const b = index[name];
		if (!b) throw new Error('missing ' + name);
		const bytes = bin.slice(b.offset, b.offset + b.length);
		const data =
			b.dtype === 'float16'
				? new Uint16Array(bytes)
				: b.dtype === 'int32'
					? new Int32Array(bytes)
					: b.dtype === 'float64'
						? Float32Array.from(new Float64Array(bytes))
						: new Float32Array(bytes);
		return { data, shape: b.shape };
	};
}

function f16ToF32(u: Uint16Array): Float32Array {
	// onnxruntime-web returns a Float16Array when the platform has one
	if (!(u instanceof Uint16Array)) return Float32Array.from(u);
	const out = new Float32Array(u.length);
	for (let i = 0; i < u.length; i++) {
		const h = u[i];
		const s = h & 0x8000 ? -1 : 1;
		const e = (h >> 10) & 0x1f;
		const m = h & 0x3ff;
		out[i] =
			e === 0
				? s * m * 2 ** -24
				: e === 31
					? m
						? NaN
						: s * Infinity
					: s * (1 + m / 1024) * 2 ** (e - 15);
	}
	return out;
}

function compare(got: ArrayLike<number>, want: ArrayLike<number>) {
	let dot = 0,
		ng = 0,
		nw = 0,
		maxAbs = 0,
		maxRef = 0;
	for (let i = 0; i < want.length; i++) {
		const g = got[i],
			w = want[i];
		dot += g * w;
		ng += g * g;
		nw += w * w;
		maxAbs = Math.max(maxAbs, Math.abs(g - w));
		maxRef = Math.max(maxRef, Math.abs(w));
	}
	return { cos: dot / Math.sqrt(ng * nw), maxAbs, maxRef, n: want.length };
}

async function session(url: string, opts: Record<string, unknown> = {}) {
	const s = await ort.InferenceSession.create(url, {
		executionProviders: ['webgpu'],
		graphOptimizationLevel: 'all',
		...opts
	});
	await gpuDevice();
	return s;
}

async function readBuffer(buf: GPUBuffer, bytes: number): Promise<ArrayBuffer> {
	const dev = await gpuDevice();
	const rb = dev.createBuffer({
		size: bytes,
		usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ
	});
	const enc = dev.createCommandEncoder();
	enc.copyBufferToBuffer(buf, 0, rb, 0, bytes);
	dev.queue.submit([enc.finish()]);
	await rb.mapAsync(GPUMapMode.READ);
	const out = rb.getMappedRange().slice(0);
	rb.destroy();
	return out;
}

// GQA with the KV cache in our own GPU buffers, bound as past AND present (shared buffer).
// Layout: one buffer per K/V holding 3 sets [3, 8, M, 128] f16; batch rows map to sets 0..B-1.
export async function capGqa(base: string) {
	const blob = await loadCap(base);
	const meta = (await (await fetch(`${base}/gqa.json`)).json()) as {
		M: number;
		steps: { sets: number[]; S: number[]; seqlens: number[]; total: number }[];
	};
	const s = await session(`${base}/gqa.onnx`);
	const dev = await gpuDevice();
	const M = meta.M;
	const setBytes = 8 * M * 128 * 2;
	// Each set its own buffer, plus a combined 3-set buffer for batch steps
	const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST;
	const K = dev.createBuffer({ size: 3 * setBytes, usage });
	const V = dev.createBuffer({ size: 3 * setBytes, usage });
	const results: unknown[] = [];
	for (let i = 0; i < meta.steps.length; i++) {
		const st = meta.steps[i];
		const B = st.sets.length;
		// sets must be 0..B-1 in this probe except single-set steps on set>0 (moved through set 0)
		const single = B === 1 && st.sets[0] !== 0;
		const enc = dev.createCommandEncoder();
		let tmpK: GPUBuffer | null = null,
			tmpV: GPUBuffer | null = null;
		if (single) {
			// swap set 0 <-> set k via a temp buffer
			const k = st.sets[0];
			tmpK = dev.createBuffer({ size: setBytes, usage });
			tmpV = dev.createBuffer({ size: setBytes, usage });
			enc.copyBufferToBuffer(K, 0, tmpK, 0, setBytes);
			enc.copyBufferToBuffer(V, 0, tmpV, 0, setBytes);
			enc.copyBufferToBuffer(K, k * setBytes, tmpK, 0, 0);
			// region k -> region 0 must go through another temp (same buffer copies are not allowed)
			const t2K = dev.createBuffer({ size: setBytes, usage });
			const t2V = dev.createBuffer({ size: setBytes, usage });
			enc.copyBufferToBuffer(K, k * setBytes, t2K, 0, setBytes);
			enc.copyBufferToBuffer(V, k * setBytes, t2V, 0, setBytes);
			enc.copyBufferToBuffer(t2K, 0, K, 0, setBytes);
			enc.copyBufferToBuffer(t2V, 0, V, 0, setBytes);
			dev.queue.submit([enc.finish()]);
			t2K.destroy();
			t2V.destroy();
		}
		const q = blob(`gqa${i}.q`),
			k = blob(`gqa${i}.k`),
			v = blob(`gqa${i}.v`);
		const feeds: Record<string, unknown> = {
			q: new ort.Tensor('float16', q.data as Uint16Array, q.shape),
			k: new ort.Tensor('float16', k.data as Uint16Array, k.shape),
			v: new ort.Tensor('float16', v.data as Uint16Array, v.shape),
			past_key: ort.Tensor.fromGpuBuffer(K, { dataType: 'float16', dims: [B, 8, M, 128] }),
			past_value: ort.Tensor.fromGpuBuffer(V, { dataType: 'float16', dims: [B, 8, M, 128] }),
			seqlens_k: new ort.Tensor('int32', Int32Array.from(st.seqlens), [B]),
			total_sequence_length: new ort.Tensor('int32', Int32Array.from([st.total]), [])
		};
		const fetches = {
			present_key: ort.Tensor.fromGpuBuffer(K, { dataType: 'float16', dims: [B, 8, M, 128] }),
			present_value: ort.Tensor.fromGpuBuffer(V, { dataType: 'float16', dims: [B, 8, M, 128] })
		};
		let err: string | null = null;
		let cmp = null;
		try {
			const out = await s.run(feeds as never, { out: null, ...fetches } as never);
			const got = f16ToF32((await out.out.getData()) as Uint16Array);
			cmp = compare(got, blob(`gqa${i}.out`).data);
		} catch (e) {
			err = String(e);
		}
		if (single) {
			// move region 0 back to region k and restore set 0
			const kk = st.sets[0];
			const enc2 = dev.createCommandEncoder();
			const t3K = dev.createBuffer({ size: setBytes, usage });
			const t3V = dev.createBuffer({ size: setBytes, usage });
			enc2.copyBufferToBuffer(K, 0, t3K, 0, setBytes);
			enc2.copyBufferToBuffer(V, 0, t3V, 0, setBytes);
			enc2.copyBufferToBuffer(t3K, 0, K, kk * setBytes, setBytes);
			enc2.copyBufferToBuffer(t3V, 0, V, kk * setBytes, setBytes);
			enc2.copyBufferToBuffer(tmpK!, 0, K, 0, setBytes);
			enc2.copyBufferToBuffer(tmpV!, 0, V, 0, setBytes);
			dev.queue.submit([enc2.finish()]);
			for (const b of [t3K, t3V, tmpK!, tmpV!]) b.destroy();
		}
		results.push({ step: i, ...st, err, cmp });
	}
	// final cache contents of each set
	const kAll = f16ToF32(new Uint16Array(await readBuffer(K, 3 * setBytes)));
	for (let sidx = 0; sidx < 3; sidx++) {
		const want = blob(`gqa.final_k${sidx}`).data;
		results.push({
			finalK: sidx,
			cmp: compare(kAll.subarray(sidx * 8 * M * 128, (sidx + 1) * 8 * M * 128), want)
		});
	}
	K.destroy();
	V.destroy();
	await s.release();
	return results;
}

export async function capMatMulNBits(base: string, names: string[], reps = 20) {
	const blob = await loadCap(base);
	const out: unknown[] = [];
	for (const name of names) {
		const [kind, shape, dt] = name.split('_'); // mmn8_6144x2048_f32_acc0
		const s = await session(`${base}/${name}.onnx`);
		for (const M of [1, 3, 257]) {
			const a = blob(`mmn_${shape}.a${M}`);
			const want = blob(`${kind}_${shape}.y${M}`).data;
			let input;
			if (dt === 'f16') {
				const h = new Uint16Array(a.data.length);
				const f = new Float32Array(1);
				const u = new Uint32Array(f.buffer);
				for (let i = 0; i < h.length; i++) {
					f[0] = a.data[i];
					const x = u[0];
					// round-to-nearest f32->f16 (normal range only)
					const sgn = (x >>> 16) & 0x8000;
					let e = ((x >>> 23) & 0xff) - 127 + 15;
					let m = x & 0x7fffff;
					if (e <= 0) {
						h[i] = sgn;
						continue;
					}
					m = m + 0x1000;
					if (m & 0x800000) {
						m = 0;
						e++;
					}
					h[i] = sgn | (e << 10) | (m >>> 13);
				}
				input = new ort.Tensor('float16', h, a.shape);
			} else input = new ort.Tensor('float32', a.data as Float32Array, a.shape);
			const r = await s.run({ a: input });
			let y = await r.y.getData();
			if (dt === 'f16') y = f16ToF32(y as Uint16Array);
			const cmp = compare(y as Float32Array, want);
			// timing, output kept on GPU
			const t0 = performance.now();
			for (let i = 0; i < reps; i++) {
				const rr = await s.run({ a: input });
				if (i === reps - 1) await rr.y.getData();
				else rr.y.dispose();
			}
			const ms = (performance.now() - t0) / reps;
			out.push({ name, M, cmp, ms });
		}
		await s.release();
	}
	return out;
}

export async function capMha(base: string, bigQ = 0, bigL = 0, dtype = 'f16') {
	const blob = await loadCap(base);
	const s = await session(`${base}/mha_${dtype}.onnx`);
	const res: Record<string, unknown> = {};
	if (dtype === 'f16') {
		const q = blob('mha.q'),
			k = blob('mha.k'),
			v = blob('mha.v');
		const r = await s.run({
			q: new ort.Tensor('float16', q.data as Uint16Array, q.shape),
			k: new ort.Tensor('float16', k.data as Uint16Array, k.shape),
			v: new ort.Tensor('float16', v.data as Uint16Array, v.shape)
		});
		res.small = compare(f16ToF32((await r.out.getData()) as Uint16Array), blob('mha.out').data);
	}
	if (bigQ) {
		const dev = await gpuDevice();
		const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST;
		const el = dtype === 'f16' ? 2 : 4;
		const dt = dtype === 'f16' ? 'float16' : 'float32';
		const qb = dev.createBuffer({ size: bigQ * 1024 * el, usage });
		const kb = dev.createBuffer({ size: bigL * 1024 * el, usage });
		const vb = dev.createBuffer({ size: bigL * 1024 * el, usage });
		const feeds = {
			q: ort.Tensor.fromGpuBuffer(qb, { dataType: dt as 'float16', dims: [1, bigQ, 1024] }),
			k: ort.Tensor.fromGpuBuffer(kb, { dataType: dt as 'float16', dims: [1, 8, bigL, 128] }),
			v: ort.Tensor.fromGpuBuffer(vb, { dataType: dt as 'float16', dims: [1, 8, bigL, 128] })
		};
		try {
			const times: number[] = [];
			for (let i = 0; i < 3; i++) {
				const t0 = performance.now();
				const r = await s.run(feeds);
				await r.out.getData();
				times.push(performance.now() - t0);
			}
			res.big = { Q: bigQ, L: bigL, times };
		} catch (e) {
			res.big = { err: String(e) };
		}
		for (const b of [qb, kb, vb]) b.destroy();
	}
	await s.release();
	return res;
}

export async function capGbq(base: string) {
	const blob = await loadCap(base);
	const s = await session(`${base}/gbq8.onnx`);
	const ids = blob('gbq.ids');
	try {
		const r = await s.run({ ids: new ort.Tensor('int32', ids.data as Int32Array, ids.shape) });
		return compare((await r.y.getData()) as Float32Array, blob('gbq.y').data);
	} catch (e) {
		return { err: String(e) };
	}
}
