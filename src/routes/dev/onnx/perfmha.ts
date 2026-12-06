// NAR attention variants (tools/onnx/dev/make_mha_probes.py): correctness on a small case and
// timing at song sizes.

import { loadOrt } from '../../../lib/engines/onnx/ort';

const ort = await loadOrt((globalThis as { __onnxOrtBuild?: 'jspi' | 'asyncify' }).__onnxOrtBuild);

type F16 = Uint16Array;
const NH = 16,
	NKV = 8,
	HD = 128;

function toF32(a: ArrayLike<number> | Uint16Array): Float32Array {
	if (!(a instanceof Uint16Array)) return Float32Array.from(a);
	const out = new Float32Array(a.length);
	for (let i = 0; i < a.length; i++) {
		const h = a[i],
			s = h & 0x8000 ? -1 : 1,
			e = (h >> 10) & 31,
			m = h & 1023;
		out[i] = e === 0 ? s * m * 2 ** -24 : e === 31 ? NaN : s * (1 + m / 1024) * 2 ** (e - 15);
	}
	return out;
}

function inputs(variant: string, N: number, P: number, q: F16, kb: F16, vb: F16, kp: F16, vp: F16) {
	const T = ort.Tensor;
	if (variant === 'mhaA' || variant === 'mhaB') {
		// fold: q [N,16,128] -> [2, N, 8, 128]
		const qf = new Uint16Array(2 * N * NKV * HD);
		for (let n = 0; n < N; n++)
			for (let g = 0; g < NKV; g++)
				for (let r = 0; r < 2; r++)
					qf.set(
						q.subarray((n * NH + 2 * g + r) * HD, (n * NH + 2 * g + r + 1) * HD),
						((r * N + n) * NKV + g) * HD
					);
		const feeds: Record<string, unknown> = { q: new T('float16', qf, [1, 2 * N, NKV * HD]) };
		if (variant === 'mhaA') {
			const L = P + N;
			const K = new Uint16Array(NKV * L * HD),
				V = new Uint16Array(NKV * L * HD);
			for (let g = 0; g < NKV; g++) {
				K.set(kp.subarray(g * P * HD, (g + 1) * P * HD), g * L * HD);
				V.set(vp.subarray(g * P * HD, (g + 1) * P * HD), g * L * HD);
				for (let n = 0; n < N; n++) {
					K.set(kb.subarray((n * NKV + g) * HD, (n * NKV + g + 1) * HD), (g * L + P + n) * HD);
					V.set(vb.subarray((n * NKV + g) * HD, (n * NKV + g + 1) * HD), (g * L + P + n) * HD);
				}
			}
			feeds.k = new T('float16', K, [1, NKV, L, HD]);
			feeds.v = new T('float16', V, [1, NKV, L, HD]);
		} else {
			feeds.k = new T('float16', kb, [1, N, NKV * HD]);
			feeds.v = new T('float16', vb, [1, N, NKV * HD]);
			feeds.past_key = new T('float16', kp, [1, NKV, P, HD]);
			feeds.past_value = new T('float16', vp, [1, NKV, P, HD]);
		}
		return feeds;
	}
	// mhaC: 16 heads, K/V heads duplicated
	const k16 = new Uint16Array(N * NH * HD),
		v16 = new Uint16Array(N * NH * HD);
	for (let n = 0; n < N; n++)
		for (let h = 0; h < NH; h++) {
			k16.set(
				kb.subarray((n * NKV + (h >> 1)) * HD, (n * NKV + (h >> 1) + 1) * HD),
				(n * NH + h) * HD
			);
			v16.set(
				vb.subarray((n * NKV + (h >> 1)) * HD, (n * NKV + (h >> 1) + 1) * HD),
				(n * NH + h) * HD
			);
		}
	const kp16 = new Uint16Array(NH * P * HD),
		vp16 = new Uint16Array(NH * P * HD);
	for (let h = 0; h < NH; h++) {
		kp16.set(kp.subarray((h >> 1) * P * HD, ((h >> 1) + 1) * P * HD), h * P * HD);
		vp16.set(vp.subarray((h >> 1) * P * HD, ((h >> 1) + 1) * P * HD), h * P * HD);
	}
	return {
		q: new T('float16', q, [1, N, NH * HD]),
		k: new T('float16', k16, [1, N, NH * HD]),
		v: new T('float16', v16, [1, N, NH * HD]),
		past_key: new T('float16', kp16, [1, NH, P, HD]),
		past_value: new T('float16', vp16, [1, NH, P, HD])
	};
}

function unfold(variant: string, out: Float32Array, N: number) {
	if (variant === 'mhaC') return out;
	const res = new Float32Array(N * NH * HD);
	for (let r = 0; r < 2; r++)
		for (let n = 0; n < N; n++)
			for (let g = 0; g < NKV; g++)
				res.set(
					out.subarray(((r * N + n) * NKV + g) * HD, ((r * N + n) * NKV + g + 1) * HD),
					(n * NH + 2 * g + r) * HD
				);
	return res;
}

export async function perfMha(base: string, variants: string[], sizes: { N: number; P: number }[]) {
	const meta = (await (await fetch(`${base}/mha.json`)).json()) as {
		N: number;
		P: number;
		blobs: Record<string, { offset: number; length: number }>;
	};
	const bin = await (await fetch(`${base}/mha.bin`)).arrayBuffer();
	const b = (k: string) =>
		bin.slice(meta.blobs[k].offset, meta.blobs[k].offset + meta.blobs[k].length);
	const [q, kb, vb, kp, vp] = ['q', 'kb', 'vb', 'kp', 'vp'].map((k) => new Uint16Array(b(k)));
	const want = new Float32Array(b('out'));
	const res: unknown[] = [];
	for (const variant of variants) {
		const s = await ort.InferenceSession.create(`${base}/${variant}.onnx`, {
			executionProviders: ['webgpu'],
			preferredOutputLocation: 'gpu-buffer'
		});
		const row: Record<string, unknown> = { variant };
		try {
			const r = await s.run(inputs(variant, meta.N, meta.P, q, kb, vb, kp, vp) as never);
			const got = unfold(variant, toF32((await r.out.getData()) as Uint16Array), meta.N);
			let dot = 0,
				ng = 0,
				nw = 0,
				mx = 0;
			for (let i = 0; i < want.length; i++) {
				dot += got[i] * want[i];
				ng += got[i] * got[i];
				nw += want[i] * want[i];
				mx = Math.max(mx, Math.abs(got[i] - want[i]));
			}
			row.small = { cos: dot / Math.sqrt(ng * nw), maxAbs: mx };
		} catch (e) {
			row.small = String(e);
		}
		for (const { N, P } of sizes) {
			const z = (n: number) => new Uint16Array(n).fill(0x2e66);
			try {
				const feeds = inputs(
					variant,
					N,
					P,
					z(N * NH * HD),
					z(N * NKV * HD),
					z(N * NKV * HD),
					z(NKV * P * HD),
					z(NKV * P * HD)
				);
				const r0 = await s.run(feeds as never);
				await r0.out.getData();
				for (const t of Object.values(r0)) t.dispose();
				const t0 = performance.now();
				const reps = 3;
				for (let i = 0; i < reps; i++) {
					const r = await s.run(feeds as never);
					await r.out.getData();
					for (const t of Object.values(r)) t.dispose();
				}
				row[`N${N}_P${P}`] = (performance.now() - t0) / reps;
			} catch (e) {
				row[`N${N}_P${P}`] = String(e).slice(0, 300);
			}
		}
		res.push(row);
		await s.release();
	}
	return res;
}
