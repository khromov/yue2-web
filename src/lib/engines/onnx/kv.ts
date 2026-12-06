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
	 * capacity), new sets start empty.
	 *
	 * Memory: the sets being dropped are freed first (3 -> 1 before the sound stage must not hold the
	 * old guidance streams while set 0 is reallocated). Atomic: every new buffer is allocated inside
	 * out-of-memory / validation error scopes before anything is copied or destroyed; if one fails,
	 * the new buffers are destroyed and the kept sets stay exactly as they were (the dropped ones are
	 * gone either way, which the caller asked for) and the error is thrown.
	 */
	async configure(sets: number, rows: number) {
		if (sets === this.sets && rows === this.rows) return;
		const keep = Math.min(sets, this.sets);
		for (let s = keep; s < this.sets; s++)
			for (const b of [...this.K[s], ...this.V[s]]) b.destroy();
		this.K.length = keep;
		this.V.length = keep;
		this.len.length = keep;
		if (keep === sets && rows === this.rows) return;

		// the sets that need new buffers: every set when the rows change, else only the added ones
		const fresh = Array.from({ length: sets }, (_, s) => s).filter(
			(s) => rows !== this.rows || s >= keep
		);
		const dev = this.device;
		dev.pushErrorScope('out-of-memory');
		dev.pushErrorScope('validation');
		const made = new Map<number, { k: GPUBuffer[]; v: GPUBuffer[] }>();
		for (const s of fresh)
			made.set(s, { k: this.alloc(rows, `kv${s}.k`), v: this.alloc(rows, `kv${s}.v`) });
		const invalid = await dev.popErrorScope();
		const oom = await dev.popErrorScope();
		if (invalid || oom) {
			for (const { k, v } of made.values()) for (const b of [...k, ...v]) b.destroy();
			const gb = (sets * this.layers * 2 * NKV * rows * HEAD_ROW) / 2 ** 30;
			throw new Error(
				`Not enough GPU memory for the KV cache (${sets} streams x ${rows} rows, ${gb.toFixed(2)} GB): ${(oom ?? invalid)!.message}`
			);
		}
		const enc = dev.createCommandEncoder();
		const old: GPUBuffer[] = [];
		for (const [s, { k, v }] of made) {
			const n = s < keep ? Math.min(this.len[s], rows) : 0;
			if (s < keep) {
				this.copyRows(enc, this.K[s], this.rows, k, rows, n);
				this.copyRows(enc, this.V[s], this.rows, v, rows, n);
				old.push(...this.K[s], ...this.V[s]);
			}
			this.K[s] = k;
			this.V[s] = v;
			this.len[s] = n;
		}
		dev.queue.submit([enc.finish()]);
		for (const b of old) b.destroy(); // after the copies were submitted
		this.rows = rows;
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
