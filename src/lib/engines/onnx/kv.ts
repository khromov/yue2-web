// The KV cache of the onnx-webgpu engine: per layer one K and one V GPUBuffer of
// [sets, 8, rows, 128] float16 on onnxruntime's own device. The graphs bind them as GQA's past
// AND present tensors (shared buffer: the new rows are written in place) with dims
// [B, 8, rows, 128], B = the number of sequences in the call, so a call reads and writes the
// first B regions of every buffer. A logical set lives in some region ("phys"); a call on sets
// that are not regions 0..B-1 first swaps them there. Rows past a set's length are garbage that
// nobody reads (GQA masks by length).

const NKV = 8;
const HD = 128;
const ROW_BYTES = NKV * HD * 2; // one row of one set, all heads
const HEAD_ROW = HD * 2;

const USAGE = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST;

export class KvCache {
	K: GPUBuffer[] = [];
	V: GPUBuffer[] = [];
	sets = 0;
	rows = 0;
	/** Valid rows per logical set. */
	len: number[] = [];
	/** Region of each logical set. */
	phys: number[] = [];

	constructor(
		private device: GPUDevice,
		readonly layers: number
	) {}

	get bytes() {
		return this.layers * 2 * this.sets * this.rows * ROW_BYTES;
	}

	/** Region byte offset of head h at row r. */
	private off(region: number, h: number, rows = this.rows) {
		return (region * NKV + h) * rows * HEAD_ROW;
	}

	configure(sets: number, rows: number) {
		if (sets === this.sets && rows === this.rows) return;
		const dev = this.device;
		const keep = Math.min(sets, this.sets);
		const newLen = Array.from({ length: sets }, (_, s) =>
			s < keep ? Math.min(this.len[s], rows) : 0
		);
		const size = sets * rows * ROW_BYTES;
		for (let l = 0; l < this.layers; l++) {
			const nk = dev.createBuffer({ size, usage: USAGE, label: `kv.k.${l}` });
			const nv = dev.createBuffer({ size, usage: USAGE, label: `kv.v.${l}` });
			if (keep > 0 && this.K[l]) {
				const enc = dev.createCommandEncoder();
				for (let s = 0; s < keep; s++) {
					const n = newLen[s];
					if (n === 0) continue;
					for (let h = 0; h < NKV; h++) {
						const src = this.off(this.phys[s], h);
						const dst = this.off(s, h, rows);
						enc.copyBufferToBuffer(this.K[l], src, nk, dst, n * HEAD_ROW);
						enc.copyBufferToBuffer(this.V[l], src, nv, dst, n * HEAD_ROW);
					}
				}
				dev.queue.submit([enc.finish()]);
			}
			this.K[l]?.destroy();
			this.V[l]?.destroy();
			this.K[l] = nk;
			this.V[l] = nv;
		}
		this.sets = sets;
		this.rows = rows;
		this.len = newLen;
		this.phys = Array.from({ length: sets }, (_, s) => s);
	}

	free() {
		for (const b of [...this.K, ...this.V]) b.destroy();
		this.K = [];
		this.V = [];
		this.sets = 0;
		this.rows = 0;
		this.len = [];
		this.phys = [];
	}

	private check(set: number) {
		if (!(set >= 0 && set < this.sets))
			throw new Error(`KV set ${set} is not configured (${this.sets} sets).`);
	}

	length(set: number) {
		this.check(set);
		return this.len[set];
	}

	trim(set: number, n: number) {
		this.check(set);
		this.len[set] = Math.max(0, Math.min(this.len[set], n));
	}

	/** Copy rows [0, n) of region a to region b, every layer (same buffer: through a temp). */
	private copyRegion(enc: GPUCommandEncoder, tmp: GPUBuffer, a: number, b: number, n: number) {
		if (n === 0 || a === b) return;
		for (let l = 0; l < this.layers; l++) {
			for (const buf of [this.K[l], this.V[l]]) {
				for (let h = 0; h < NKV; h++) {
					enc.copyBufferToBuffer(buf, this.off(a, h), tmp, h * n * HEAD_ROW, n * HEAD_ROW);
				}
				for (let h = 0; h < NKV; h++) {
					enc.copyBufferToBuffer(tmp, h * n * HEAD_ROW, buf, this.off(b, h), n * HEAD_ROW);
				}
			}
		}
	}

	copy(src: number, dst: number) {
		this.check(src);
		this.check(dst);
		if (src === dst) return;
		const n = this.len[src];
		if (n > 0) {
			const tmp = this.device.createBuffer({ size: n * ROW_BYTES, usage: USAGE });
			const enc = this.device.createCommandEncoder();
			this.copyRegion(enc, tmp, this.phys[src], this.phys[dst], n);
			this.device.queue.submit([enc.finish()]);
			tmp.destroy();
		}
		this.len[dst] = n;
	}

	/** Put logical set `set` in region `region` (swapping with whoever is there). */
	place(set: number, region: number) {
		this.check(set);
		const from = this.phys[set];
		if (from === region) return;
		const other = this.phys.indexOf(region);
		const nA = this.len[set];
		const nB = other >= 0 ? this.len[other] : 0;
		const n = Math.max(nA, nB);
		if (n > 0) {
			// a -> t1, b -> t2, t1 -> b, t2 -> a, one layer buffer at a time
			const t1 = this.device.createBuffer({ size: n * ROW_BYTES, usage: USAGE });
			const t2 = this.device.createBuffer({ size: n * ROW_BYTES, usage: USAGE });
			const enc = this.device.createCommandEncoder();
			for (let l = 0; l < this.layers; l++) {
				for (const buf of [this.K[l], this.V[l]]) {
					for (let h = 0; h < NKV; h++) {
						if (nA)
							enc.copyBufferToBuffer(buf, this.off(from, h), t1, h * nA * HEAD_ROW, nA * HEAD_ROW);
						if (nB)
							enc.copyBufferToBuffer(
								buf,
								this.off(region, h),
								t2,
								h * nB * HEAD_ROW,
								nB * HEAD_ROW
							);
					}
					for (let h = 0; h < NKV; h++) {
						if (nA)
							enc.copyBufferToBuffer(
								t1,
								h * nA * HEAD_ROW,
								buf,
								this.off(region, h),
								nA * HEAD_ROW
							);
						if (nB)
							enc.copyBufferToBuffer(t2, h * nB * HEAD_ROW, buf, this.off(from, h), nB * HEAD_ROW);
					}
				}
			}
			this.device.queue.submit([enc.finish()]);
			t1.destroy();
			t2.destroy();
		}
		this.phys[set] = region;
		if (other >= 0) this.phys[other] = from;
	}
}
