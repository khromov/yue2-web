import { describe, expect, it } from 'vitest';
import { GGML, parseGGUF } from './gguf';
import { dequantQ6K, dequantQ8 } from './cpuref';
import { posTable, ropeTable, timeFeatures } from './model';
import { denseToF32, halfToFloat } from './weights';

/** Minimal GGUF v3 writer for the tests. */
function buildGGUF(
	kv: [string, 'str' | 'u32' | 'arr_u32' | 'arr_str', unknown][],
	tensors: { name: string; dims: number[]; type: number; bytes: number }[],
	alignment = 32
) {
	const parts: number[] = [];
	const u8 = (v: number) => parts.push(v & 255);
	const u32 = (v: number) => [0, 8, 16, 24].forEach((s) => u8(v >>> s));
	const u64 = (v: number) => {
		u32(v >>> 0);
		u32(Math.floor(v / 2 ** 32));
	};
	const str = (s: string) => {
		const b = new TextEncoder().encode(s);
		u64(b.length);
		b.forEach(u8);
	};
	u32(0x46554747);
	u32(3);
	u64(tensors.length);
	u64(kv.length);
	for (const [k, t, v] of kv) {
		str(k);
		if (t === 'str') {
			u32(8);
			str(v as string);
		} else if (t === 'u32') {
			u32(4);
			u32(v as number);
		} else if (t === 'arr_u32') {
			u32(9);
			u32(4);
			u64((v as number[]).length);
			(v as number[]).forEach(u32);
		} else {
			u32(9);
			u32(8);
			u64((v as string[]).length);
			(v as string[]).forEach(str);
		}
	}
	let off = 0;
	const offsets: number[] = [];
	for (const t of tensors) {
		str(t.name);
		u32(t.dims.length);
		t.dims.forEach(u64);
		u32(t.type);
		offsets.push(off);
		u64(off);
		off += Math.ceil(t.bytes / alignment) * alignment;
	}
	while (parts.length % alignment) u8(0);
	const dataStart = parts.length;
	for (let i = 0; i < off; i++) u8(i * 7);
	return { bytes: Uint8Array.from(parts), dataStart, offsets };
}

const source = (b: Uint8Array) => ({
	size: b.length,
	read: async (o: number, n: number) => b.slice(o, o + n)
});

describe('GGUF parser', () => {
	it('reads metadata, skips big arrays and places tensors after the aligned header', async () => {
		const tokens = Array.from({ length: 3000 }, (_, i) => `tok${i}`);
		const { bytes, dataStart, offsets } = buildGGUF(
			[
				['general.architecture', 'str', 'yue2'],
				['yue2.block_count', 'u32', 28],
				['yue2-vae.upsampling_ratios', 'arr_u32', [2, 2, 4, 4, 5, 6]],
				['tokenizer.ggml.tokens', 'arr_str', tokens]
			],
			[
				{ name: 'a.weight', dims: [256, 4], type: GGML.Q6_K, bytes: 4 * 210 },
				{ name: 'b.bias', dims: [64], type: GGML.F32, bytes: 256 }
			]
		);
		const f = await parseGGUF(source(bytes));
		expect(f.version).toBe(3);
		expect(f.metadata.get('general.architecture')).toBe('yue2');
		expect(f.metadata.get('yue2.block_count')).toBe(28);
		expect(f.metadata.get('yue2-vae.upsampling_ratios')).toEqual([2, 2, 4, 4, 5, 6]);
		expect(f.metadata.get('tokenizer.ggml.tokens')).toEqual([]);
		expect(f.dataOffset).toBe(dataStart);
		const a = f.tensors.get('a.weight')!;
		expect(a.dims).toEqual([256, 4]);
		expect(a.bytes).toBe(840);
		expect(a.offset).toBe(dataStart + offsets[0]);
		expect(f.tensors.get('b.bias')!.offset).toBe(dataStart + offsets[1]);
	});

	it('rejects an alignment that is not a power of two', async () => {
		const { bytes } = buildGGUF([['general.alignment', 'u32', 24]], []);
		await expect(parseGGUF(source(bytes))).rejects.toThrow(/power of two/);
	});

	it('rejects a short read of the header', async () => {
		const { bytes } = buildGGUF([['general.architecture', 'str', 'yue2']], []);
		const short = {
			size: bytes.length,
			read: async (o: number, n: number) => bytes.slice(o, o + n - 1)
		};
		await expect(parseGGUF(short)).rejects.toThrow(/short read/);
	});

	it('rejects a truncated file', async () => {
		const { bytes } = buildGGUF([], [{ name: 'x', dims: [32], type: GGML.F32, bytes: 128 }]);
		await expect(parseGGUF(source(bytes.slice(0, bytes.length - 64)))).rejects.toThrow(
			/past the end/
		);
	});
});

describe('dequantization', () => {
	it('Q8_0: d * q', () => {
		const b = new Uint8Array(34);
		b[0] = 0x00;
		b[1] = 0x3c; // f16 1.0
		for (let i = 0; i < 32; i++) b[2 + i] = (i - 16) & 255;
		const y = dequantQ8(b);
		expect(Array.from(y.subarray(0, 4))).toEqual([-16, -15, -14, -13]);
		expect(y[31]).toBe(15);
	});

	it('Q6_K: element layout of ggml (ql nibbles, qh pairs, int8 scale per 16)', () => {
		const b = new Uint8Array(210);
		// element e = n*128 + j*32 + l; set q = 33 (value 1) for element 5 and q = 0 (value -32) elsewhere
		// ql[l] low nibble of element l (j=0), qh[l] bits 0-1
		b[5] = 1; // ql low nibble of element 5 = 1
		b[128 + 5] = 2; // qh bits 0-1 = 2 -> q = 1 | (2 << 4) = 33
		for (let g = 0; g < 16; g++) b[192 + g] = g + 1; // scale of group g = g + 1
		b[208] = 0x00;
		b[209] = 0x3c; // d = 1
		const y = dequantQ6K(b);
		expect(y[5]).toBe(1 * 1 * (33 - 32));
		expect(y[0]).toBe(-32); // group 0, scale 1
		expect(y[16]).toBe(-64); // group 1, scale 2
		expect(y[255]).toBe(-32 * 16);
	});

	it('f16 and bf16', () => {
		expect(halfToFloat(0x3c00)).toBe(1);
		expect(halfToFloat(0xc000)).toBe(-2);
		expect(halfToFloat(0x0001)).toBeCloseTo(5.96e-8, 10);
		const bf = new Uint8Array([0x80, 0x3f, 0x00, 0xc0]); // 1.0, -2.0
		expect(Array.from(denseToF32(GGML.BF16, bf))).toEqual([1, -2]);
	});
});

describe('position tables', () => {
	it('NEOX rope: theta_i = pos * base^(-2i/128)', () => {
		const t = ropeTable([0, 3], 1e6);
		expect(t[0]).toBe(1);
		expect(t[1]).toBe(0);
		expect(t[128]).toBeCloseTo(Math.cos(3), 6);
		expect(t[129]).toBeCloseTo(Math.sin(3), 6);
		const i = 10;
		expect(t[128 + 2 * i]).toBeCloseTo(Math.cos(3 * Math.pow(1e6, (-2 * i) / 128)), 6);
	});

	it('NAR frame embedding: interleaved sin/cos', () => {
		const pe = posTable(3, 8);
		expect(Array.from(pe.subarray(0, 8))).toEqual([0, 1, 0, 1, 0, 1, 0, 1]);
		expect(pe[8]).toBeCloseTo(Math.sin(1), 6);
		expect(pe[9]).toBeCloseTo(Math.cos(1), 6);
	});

	it('time features: cosines first', () => {
		const f = timeFeatures(0.5);
		expect(f[0]).toBeCloseTo(Math.cos(0.5), 6);
		expect(f[128]).toBeCloseTo(Math.sin(0.5), 6);
		expect(f[127]).toBeCloseTo(Math.cos(0.5 * Math.exp((-Math.log(10000) * 127) / 128)), 6);
	});
});
