// The KV cache of the onnx-webgpu engine: for every set and layer one K and one V GPUBuffer of
// [1, 8, rows, 128] float16, on onnxruntime's own device. The AR graphs bind a set's buffers to
// one of their slots as GroupQueryAttention's past AND present tensors (shared buffer: new rows
// are written in place, at the set's length); the NAR graphs read them. Rows past a set's length
// are garbage nobody reads (attention is bounded by the lengths).

const NKV = 8;
const HD = 128;
const HEAD_ROW = HD * 2; // bytes of one row of one head

const USAGE = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST;

export class KvCache {
	/** K[set][layer], V[set][layer] */
	K: GPUBuffer[][] = [];
	V: GPUBuffer[][] = [];
	rows = 0;
	/** Valid rows per set. */
	len: number[] = [];

	constructor(
		private device: GPUDevice,
		readonly layers: number
	) {}

	get sets() {
		return this.K.length;
	}

	get bytes() {
		return this.sets * this.layers * 2 * NKV * this.rows * HEAD_ROW;
	}

	private alloc(rows: number, label: string) {
		return Array.from({ length: this.layers }, (_, l) =>
			this.device.createBuffer({
				size: NKV * rows * HEAD_ROW,
				usage: USAGE,
				label: `${label}.${l}`
			})
		);
	}

	/** Copy rows [0, n) of every head from (a, rowsA) to (b, rowsB), all layers. */
	private copyRows(
		enc: GPUCommandEncoder,
		a: GPUBuffer[],
		rowsA: number,
		b: GPUBuffer[],
		rowsB: number,
		n: number
	) {
		if (n === 0) return;
		for (let l = 0; l < this.layers; l++) {
			for (let h = 0; h < NKV; h++) {
				enc.copyBufferToBuffer(
					a[l],
					h * rowsA * HEAD_ROW,
					b[l],
					h * rowsB * HEAD_ROW,
					n * HEAD_ROW
				);
			}
		}
	}

	/**
	 * Hold `sets` sets of `rows` rows. Sets below min(old, new) keep their rows (cut to the new
	 * capacity), new sets start empty. Resizing goes set by set, so at most one set is held twice.
	 */
	configure(sets: number, rows: number) {
		if (sets === this.sets && rows === this.rows) return;
		const keep = Math.min(sets, this.sets);
		const K: GPUBuffer[][] = [];
		const V: GPUBuffer[][] = [];
		const len: number[] = [];
		for (let s = 0; s < sets; s++) {
			if (s < keep && rows === this.rows) {
				K.push(this.K[s]);
				V.push(this.V[s]);
				len.push(this.len[s]);
				continue;
			}
			const k = this.alloc(rows, `kv${s}.k`);
			const v = this.alloc(rows, `kv${s}.v`);
			let n = 0;
			if (s < keep) {
				n = Math.min(this.len[s], rows);
				const enc = this.device.createCommandEncoder();
				this.copyRows(enc, this.K[s], this.rows, k, rows, n);
				this.copyRows(enc, this.V[s], this.rows, v, rows, n);
				this.device.queue.submit([enc.finish()]);
				for (const b of [...this.K[s], ...this.V[s]]) b.destroy();
			}
			K.push(k);
			V.push(v);
			len.push(n);
		}
		for (let s = sets; s < this.sets; s++)
			for (const b of [...this.K[s], ...this.V[s]]) b.destroy();
		this.K = K;
		this.V = V;
		this.rows = rows;
		this.len = len;
	}

	free() {
		for (const s of [...this.K, ...this.V]) for (const b of s) b.destroy();
		this.K = [];
		this.V = [];
		this.rows = 0;
		this.len = [];
	}

	check(set: number) {
		if (!(set >= 0 && set < this.sets)) {
			throw new Error(`KV set ${set} is not configured (${this.sets} sets).`);
		}
	}

	length(set: number) {
		this.check(set);
		return this.len[set];
	}

	trim(set: number, n: number) {
		this.check(set);
		this.len[set] = Math.max(0, Math.min(this.len[set], n));
	}

	copy(src: number, dst: number) {
		this.check(src);
		this.check(dst);
		if (src === dst) return;
		const n = this.len[src];
		const enc = this.device.createCommandEncoder();
		this.copyRows(enc, this.K[src], this.rows, this.K[dst], this.rows, n);
		this.copyRows(enc, this.V[src], this.rows, this.V[dst], this.rows, n);
		this.device.queue.submit([enc.finish()]);
		this.len[dst] = n;
	}
}
