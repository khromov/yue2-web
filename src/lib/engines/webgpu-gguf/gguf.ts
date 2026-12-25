// GGUF v2/v3 header parser over a random-access source. Reads the metadata and the tensor table
// in chunks (the tokenizer arrays make the header several MB), never the tensor data itself.
//
// Format: https://github.com/ggml-org/ggml/blob/master/docs/gguf.md

export interface ByteSource {
	readonly size: number;
	read(offset: number, length: number): Promise<Uint8Array>;
}

/** ggml tensor types this engine knows about (subset of ggml.h's enum ggml_type). */
export const GGML = {
	F32: 0,
	F16: 1,
	Q8_0: 8,
	Q6_K: 14,
	BF16: 30
} as const;

export const GGML_TYPE_NAMES: Record<number, string> = {
	0: 'F32',
	1: 'F16',
	2: 'Q4_0',
	3: 'Q4_1',
	6: 'Q5_0',
	7: 'Q5_1',
	8: 'Q8_0',
	9: 'Q8_1',
	10: 'Q2_K',
	11: 'Q3_K',
	12: 'Q4_K',
	13: 'Q5_K',
	14: 'Q6_K',
	15: 'Q8_K',
	30: 'BF16'
};

/** Elements per block and bytes per block of the supported types. */
export const BLOCK: Record<number, { elems: number; bytes: number }> = {
	0: { elems: 1, bytes: 4 },
	1: { elems: 1, bytes: 2 },
	30: { elems: 1, bytes: 2 },
	8: { elems: 32, bytes: 34 },
	14: { elems: 256, bytes: 210 }
};

export interface GGUFTensorInfo {
	name: string;
	/** ggml order: dims[0] is the innermost (contiguous) dimension. */
	dims: number[];
	type: number;
	/** Absolute byte offset of the data in the file. */
	offset: number;
	/** Byte size of the data. */
	bytes: number;
	/** Number of elements. */
	elements: number;
}

export type GGUFValue = number | bigint | boolean | string | GGUFValue[];

/** What the engine reads of a weights file: its metadata and where each tensor is. */
export interface TensorFile {
	metadata: Map<string, GGUFValue>;
	tensors: Map<string, GGUFTensorInfo>;
}

export interface GGUFFile extends TensorFile {
	version: number;
	dataOffset: number;
	alignment: number;
}

export function tensorBytes(type: number, elements: number): number {
	const b = BLOCK[type];
	if (!b) throw new Error(`Unsupported ggml type ${GGML_TYPE_NAMES[type] ?? type}`);
	if (elements % b.elems) throw new Error(`Element count ${elements} not a multiple of the block`);
	return (elements / b.elems) * b.bytes;
}

class ChunkReader {
	private buf: Uint8Array = new Uint8Array(0);
	private view = new DataView(this.buf.buffer);
	private bufStart = 0;
	pos = 0;
	private readonly dec = new TextDecoder();
	private src: ByteSource;
	private chunk: number;

	constructor(src: ByteSource, chunk = 4 << 20) {
		this.src = src;
		this.chunk = chunk;
	}

	private async ensure(n: number) {
		const have = this.bufStart + this.buf.length - this.pos;
		if (this.pos >= this.bufStart && have >= n) return;
		const len = Math.min(Math.max(n, this.chunk), this.src.size - this.pos);
		if (len < n) throw new Error('GGUF: unexpected end of file in the header');
		const buf = await this.src.read(this.pos, len);
		if (buf.byteLength !== len)
			throw new Error(
				`GGUF: short read of the header at ${this.pos} (${buf.byteLength} of ${len} bytes)`
			);
		this.buf = buf;
		this.view = new DataView(this.buf.buffer, this.buf.byteOffset, this.buf.byteLength);
		this.bufStart = this.pos;
	}

	private at(n: number) {
		const o = this.pos - this.bufStart;
		this.pos += n;
		return o;
	}

	async u8() {
		await this.ensure(1);
		return this.view.getUint8(this.at(1));
	}
	async i8() {
		await this.ensure(1);
		return this.view.getInt8(this.at(1));
	}
	async u16() {
		await this.ensure(2);
		return this.view.getUint16(this.at(2), true);
	}
	async i16() {
		await this.ensure(2);
		return this.view.getInt16(this.at(2), true);
	}
	async u32() {
		await this.ensure(4);
		return this.view.getUint32(this.at(4), true);
	}
	async i32() {
		await this.ensure(4);
		return this.view.getInt32(this.at(4), true);
	}
	async f32() {
		await this.ensure(4);
		return this.view.getFloat32(this.at(4), true);
	}
	async f64() {
		await this.ensure(8);
		return this.view.getFloat64(this.at(8), true);
	}
	async u64(): Promise<number> {
		await this.ensure(8);
		const v = this.view.getBigUint64(this.at(8), true);
		if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('GGUF: 64-bit value too large');
		return Number(v);
	}
	async i64(): Promise<bigint> {
		await this.ensure(8);
		return this.view.getBigInt64(this.at(8), true);
	}
	async str(): Promise<string> {
		const n = await this.u64();
		await this.ensure(n);
		const o = this.at(n);
		return this.dec.decode(this.buf.subarray(o, o + n));
	}
}

async function readValue(r: ChunkReader, type: number, keep: boolean): Promise<GGUFValue> {
	switch (type) {
		case 0:
			return r.u8();
		case 1:
			return r.i8();
		case 2:
			return r.u16();
		case 3:
			return r.i16();
		case 4:
			return r.u32();
		case 5:
			return r.i32();
		case 6:
			return r.f32();
		case 7:
			return (await r.u8()) !== 0;
		case 8:
			return r.str();
		case 9: {
			const et = await r.u32();
			const n = await r.u64();
			const out: GGUFValue[] = [];
			const k = keep || n <= 1024;
			for (let i = 0; i < n; i++) {
				const v = await readValue(r, et, k);
				if (k) out.push(v);
			}
			return out;
		}
		case 10:
			return r.u64();
		case 11:
			return r.i64();
		case 12:
			return r.f64();
		default:
			throw new Error(`GGUF: unknown metadata type ${type}`);
	}
}

/**
 * Parse the header of a GGUF file. Large arrays (over 1024 entries: the tokenizer vocab and
 * merges) are skipped unless `keepArrays` is set: the engine never needs them.
 */
export async function parseGGUF(src: ByteSource, keepArrays = false): Promise<GGUFFile> {
	const r = new ChunkReader(src);
	const magic = await r.u32();
	if (magic !== 0x46554747) throw new Error('Not a GGUF file (bad magic)');
	const version = await r.u32();
	if (version < 2 || version > 3) throw new Error(`Unsupported GGUF version ${version}`);
	const nTensors = await r.u64();
	const nKV = await r.u64();
	const metadata = new Map<string, GGUFValue>();
	for (let i = 0; i < nKV; i++) {
		const key = await r.str();
		const type = await r.u32();
		const v = await readValue(r, type, keepArrays || type !== 9);
		metadata.set(key, v);
	}
	const al = metadata.get('general.alignment') ?? 32;
	const alignment = typeof al === 'bigint' ? Number(al) : al;
	if (
		typeof alignment !== 'number' ||
		!Number.isInteger(alignment) ||
		alignment < 1 ||
		alignment > 1 << 20 ||
		(alignment & (alignment - 1)) !== 0
	)
		throw new Error(`GGUF: general.alignment must be a power of two, not ${String(al)}`);
	const infos: Omit<GGUFTensorInfo, 'offset'>[] = [];
	const rel: number[] = [];
	for (let i = 0; i < nTensors; i++) {
		const name = await r.str();
		const nd = await r.u32();
		const dims: number[] = [];
		for (let d = 0; d < nd; d++) dims.push(await r.u64());
		const type = await r.u32();
		const off = await r.u64();
		const elements = dims.reduce((a, b) => a * b, 1);
		const bytes = BLOCK[type] ? tensorBytes(type, elements) : -1;
		infos.push({ name, dims, type, bytes, elements });
		rel.push(off);
	}
	const dataOffset = Math.ceil(r.pos / alignment) * alignment;
	const tensors = new Map<string, GGUFTensorInfo>();
	infos.forEach((t, i) => {
		const info = { ...t, offset: dataOffset + rel[i] };
		if (info.bytes >= 0 && info.offset + info.bytes > src.size)
			throw new Error(`GGUF: tensor ${t.name} runs past the end of the file (truncated download?)`);
		tensors.set(t.name, info);
	});
	return { version, metadata, tensors, dataOffset, alignment };
}

export function metaString(f: TensorFile, key: string): string | undefined {
	const v = f.metadata.get(key);
	return typeof v === 'string' ? v : undefined;
}

export function requireTensor(f: TensorFile, name: string): GGUFTensorInfo {
	const t = f.tensors.get(name);
	if (!t) throw new Error(`Tensor ${name} not found`);
	return t;
}
