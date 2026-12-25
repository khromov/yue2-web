// Streams GGUF tensors from a random-access source into GPU buffers. Quantized blocks are uploaded
// raw into a staging buffer and repacked on the GPU (kernels.ts: repackKernel), so JS never holds
// more than a few chunks of a multi-GB file. Matrices larger than the storage binding limit are
// split by rows into several buffers.

import type { ByteSource, GGUFTensorInfo, TensorFile } from './gguf';
import { BLOCK, GGML, GGML_TYPE_NAMES, requireTensor } from './gguf';
import { Gpu, p } from './gpu';
import { repackKernel, rowWords, type WFormat } from './kernels';

export interface WeightPart {
	buf: GPUBuffer;
	row0: number;
	rows: number;
}

/** A matrix of N rows (outputs) by K columns (inputs) in one of the engine formats. */
export interface QWeight {
	fmt: WFormat;
	K: number;
	N: number;
	rw: number;
	parts: WeightPart[];
}

const CHUNK = 24 << 20;

function formatOf(type: number): WFormat {
	if (type === GGML.Q6_K) return 'q6k';
	if (type === GGML.Q8_0) return 'q8';
	if (type === GGML.F32 || type === GGML.F16 || type === GGML.BF16) return 'f32';
	throw new Error(`Unsupported tensor type ${GGML_TYPE_NAMES[type] ?? type}`);
}

export function halfToFloat(h: number): number {
	const s = h & 0x8000 ? -1 : 1;
	const e = (h >> 10) & 0x1f;
	const m = h & 0x3ff;
	if (e === 0) return s * m * 2 ** -24;
	if (e === 31) return m ? NaN : s * Infinity;
	return s * (1 + m / 1024) * 2 ** (e - 15);
}

/** Any supported dense tensor's bytes -> Float32Array (F32, F16, BF16). */
export function denseToF32(type: number, bytes: Uint8Array): Float32Array {
	const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (type === GGML.F32) {
		const out = new Float32Array(bytes.byteLength / 4);
		for (let i = 0; i < out.length; i++) out[i] = dv.getFloat32(4 * i, true);
		return out;
	}
	const out = new Float32Array(bytes.byteLength / 2);
	if (type === GGML.F16)
		for (let i = 0; i < out.length; i++) out[i] = halfToFloat(dv.getUint16(2 * i, true));
	else if (type === GGML.BF16) {
		const u = new Uint32Array(1);
		const f = new Float32Array(u.buffer);
		for (let i = 0; i < out.length; i++) {
			u[0] = dv.getUint16(2 * i, true) << 16;
			out[i] = f[0];
		}
	} else throw new Error(`Not a dense type: ${GGML_TYPE_NAMES[type] ?? type}`);
	return out;
}

export interface LoadStats {
	bytes: number;
	readMs: number;
}

export class WeightLoader {
	private staging: GPUBuffer | null = null;
	done = 0;
	total = 0;
	readMs = 0;
	gpu: Gpu;
	src: ByteSource;
	file: TensorFile;
	onBytes: (done: number, total: number) => void;
	/** Checked before every read: an aborted load stops between tensors and chunks. */
	signal?: AbortSignal;

	constructor(
		gpu: Gpu,
		src: ByteSource,
		file: TensorFile,
		onBytes: (done: number, total: number) => void = () => {},
		signal?: AbortSignal
	) {
		this.gpu = gpu;
		this.src = src;
		this.file = file;
		this.onBytes = onBytes;
		this.signal = signal;
	}

	tensor(name: string): GGUFTensorInfo {
		return requireTensor(this.file, name);
	}

	/** Add tensors to the progress total before loading them. */
	plan(names: string[]) {
		for (const n of names) this.total += this.tensor(n).bytes;
	}

	private async readTimed(offset: number, length: number): Promise<Uint8Array> {
		this.signal?.throwIfAborted();
		const t0 = performance.now();
		const b = await this.src.read(offset, length);
		this.readMs += performance.now() - t0;
		if (b.byteLength !== length)
			throw new Error(`Short read at ${offset}: got ${b.byteLength} of ${length} bytes`);
		this.signal?.throwIfAborted();
		return b;
	}

	/** Read a whole (small) tensor as float32. */
	async f32(name: string): Promise<Float32Array> {
		const t = this.tensor(name);
		const out = denseToF32(t.type, await this.readTimed(t.offset, t.bytes));
		this.progress(t.bytes);
		return out;
	}

	/** A dense vector (norm weight, bias) as an f32 GPU buffer. */
	async vector(name: string, label = name): Promise<GPUBuffer> {
		const data = await this.f32(name);
		const buf = this.gpu.buffer(data.byteLength, label);
		this.gpu.write(buf, 0, data);
		return buf;
	}

	private progress(bytes: number) {
		this.done += bytes;
		this.onBytes(this.done, this.total);
	}

	/**
	 * Load one matrix, or several matrices with the same K and type fused along the rows (e.g.
	 * q/k/v -> one [4096 x 2048] weight), in the engine format.
	 */
	async matrix(names: string[], label: string): Promise<QWeight> {
		const ts = names.map((n) => this.tensor(n));
		const K = ts[0].dims[0];
		const type = ts[0].type;
		for (const t of ts) {
			if (t.dims.length > 2 && t.dims.slice(2).some((d) => d !== 1))
				throw new Error(`${t.name}: expected a 2-D matrix`);
			if (t.dims[0] !== K || t.type !== type)
				throw new Error(`Cannot fuse ${names.join(', ')}: shapes or types differ`);
		}
		const N = ts.reduce((a, t) => a + (t.dims[1] ?? 1), 0);
		const fmt = formatOf(type);
		const rw = rowWords(fmt, K);
		const maxRows = Math.floor(this.gpu.maxBinding / (rw * 4));
		const partRows = Math.min(N, maxRows - (maxRows % 2));
		const parts: WeightPart[] = [];
		for (let r0 = 0; r0 < N; r0 += partRows) {
			const rows = Math.min(partRows, N - r0);
			parts.push({ buf: this.gpu.buffer(rows * rw * 4, `${label}[${r0}]`), row0: r0, rows });
		}
		// Copy each source tensor's rows into the parts
		let rowBase = 0;
		for (const t of ts) {
			const rowsT = t.dims[1] ?? 1;
			await this.rowsInto(t, fmt, rw, parts, rowBase, rowsT);
			rowBase += rowsT;
		}
		return { fmt, K, N, rw, parts };
	}

	private async rowsInto(
		t: GGUFTensorInfo,
		fmt: WFormat,
		rw: number,
		parts: WeightPart[],
		rowBase: number,
		rowsT: number
	) {
		const blk = BLOCK[t.type];
		const rowBytes = (t.dims[0] / blk.elems) * blk.bytes;
		let chunkRows = Math.max(2, Math.floor(CHUNK / rowBytes));
		chunkRows -= chunkRows % 2;
		// Build the list of (source row range, part) pieces, then read them with one read ahead
		const pieces: { r: number; n: number; part: WeightPart }[] = [];
		for (let r = 0; r < rowsT;) {
			const g = rowBase + r;
			const part = parts.find((q) => g >= q.row0 && g < q.row0 + q.rows)!;
			const n = Math.min(chunkRows, rowsT - r, part.row0 + part.rows - g);
			pieces.push({ r, n, part });
			r += n;
		}
		// a read ahead is awaited one piece later: if it fails meanwhile (an abort, a read error)
		// it must not be an unhandled rejection, so it is observed at once; its await still throws
		const ahead = (i: number) => {
			if (i >= pieces.length) return null;
			const read = this.readTimed(t.offset + pieces[i].r * rowBytes, pieces[i].n * rowBytes);
			read.catch(() => {});
			return read;
		};
		let next = ahead(0);
		for (let i = 0; i < pieces.length; i++) {
			const { r, n, part } = pieces[i];
			const bytes = await next!;
			next = ahead(i + 1);
			const dstRow = rowBase + r - part.row0;
			if (t.type === GGML.F32) {
				this.gpu.write(part.buf, dstRow * rw * 4, bytes);
			} else {
				this.upload(t.type, bytes, part.buf, dstRow * rw, n, t.dims[0] / blk.elems, rw);
				await this.gpu.sync();
			}
			this.progress(n * rowBytes);
		}
	}

	/**
	 * Raw GGUF bytes of `rows` rows of `blocks` blocks -> staging buffer -> repack kernel -> dst
	 * at word offset dstWord (rows of rw words).
	 */
	private upload(
		type: number,
		bytes: Uint8Array,
		dst: GPUBuffer,
		dstWord: number,
		rows: number,
		blocks: number,
		rw: number
	) {
		const need = Math.ceil(bytes.byteLength / 4) * 4;
		if (!this.staging || this.staging.size < need) {
			this.gpu.free(this.staging);
			this.staging = this.gpu.buffer(Math.max(need, CHUNK + 4096), 'staging');
		}
		this.gpu.write(this.staging, 0, bytes);
		let kind: 'q6k' | 'q8' | 'f16' | 'bf16';
		// threads: blocks for q6k, block pairs of a row for q8, source words for f16/bf16
		let n = rows * blocks;
		if (type === GGML.Q6_K) kind = 'q6k';
		else if (type === GGML.Q8_0) {
			kind = 'q8';
			n = rows * Math.ceil(blocks / 2);
		} else if (type === GGML.F16 || type === GGML.BF16) {
			kind = type === GGML.F16 ? 'f16' : 'bf16';
			n = bytes.byteLength / 4;
		} else throw new Error(`No repack for ${GGML_TYPE_NAMES[type]}`);
		const groups = Math.ceil(n / 64);
		const gx = Math.min(groups, 32768);
		const gy = Math.ceil(groups / gx);
		this.gpu.dispatch(
			repackKernel(kind),
			[this.staging, dst],
			p(n, dstWord, blocks, rw),
			[gx, gy],
			'repack'
		);
	}

	dispose() {
		this.gpu.free(this.staging);
		this.staging = null;
	}
}

export function freeWeight(gpu: Gpu, w: QWeight | null | undefined) {
	if (!w) return;
	for (const part of w.parts) gpu.free(part.buf);
}
