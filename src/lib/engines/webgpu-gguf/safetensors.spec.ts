import { describe, expect, it } from 'vitest';
import { decoderTensorName, parseSafetensors } from './safetensors';

type Entry = { dtype: string; shape: number[]; data_offsets: [number, number] };

/** A safetensors file of this header with `data` bytes of data behind it. */
function file(header: Record<string, Entry | Record<string, string>> | string, data: number) {
	const json = new TextEncoder().encode(
		typeof header === 'string' ? header : JSON.stringify(header)
	);
	const bytes = new Uint8Array(8 + json.length + data);
	new DataView(bytes.buffer).setBigUint64(0, BigInt(json.length), true);
	bytes.set(json, 8);
	return {
		header: 8 + json.length,
		size: bytes.length,
		read: async (o: number, n: number) => bytes.slice(o, o + n)
	};
}
const f32 = (shape: number[], from: number, to: number): Entry => ({
	dtype: 'F32',
	shape,
	data_offsets: [from, to]
});

describe('parseSafetensors', () => {
	it('lists the tensors as a GGUF does: innermost dimension first, offsets in the file', async () => {
		const src = file(
			{ __metadata__: { step: '7' }, w: f32([2, 3, 5], 8, 128), b: f32([2], 0, 8) },
			128
		);
		const f = await parseSafetensors(src, (n) => `x.${n}`);
		expect(f.metadata.get('step')).toBe('7');
		expect([...f.tensors.keys()].sort()).toEqual(['x.b', 'x.w']);
		expect(f.tensors.get('x.w')).toEqual({
			name: 'x.w',
			dims: [5, 3, 2],
			type: 0,
			offset: src.header + 8,
			bytes: 120,
			elements: 30
		});
	});

	it('refuses what is not one: cut short, wrong sizes, another type, no JSON', async () => {
		await expect(parseSafetensors(file({ w: f32([4], 0, 16) }, 12))).rejects.toThrow('truncated');
		await expect(parseSafetensors(file({ w: f32([4], 0, 12) }, 16))).rejects.toThrow('12 bytes');
		const half = { w: { ...f32([4], 0, 8), dtype: 'F16' } };
		await expect(parseSafetensors(file(half, 8))).rejects.toThrow('only F32');
		await expect(parseSafetensors(file('{"w":', 0))).rejects.toThrow('not JSON');
		const zeros = { size: 64, read: async (_: number, n: number) => new Uint8Array(n) };
		await expect(parseSafetensors(zeros)).rejects.toThrow('a header of 0 bytes');
		// a GGUF by mistake: its first bytes are no plausible header length
		const gguf = { size: 64, read: async (_: number, n: number) => new Uint8Array(n).fill(71) };
		await expect(parseSafetensors(gguf)).rejects.toThrow('Not a valid safetensors file');
	});
});

describe('decoderTensorName', () => {
	it('gives the names of the decoders’ GGUF files, and leaves the upscaler’s alone', () => {
		const names: [string, string][] = [
			['conv1.parametrizations.weight.original1', 'decoder.conv1.weight_v'],
			['conv1.bias', 'decoder.conv1.bias'],
			['pre.2.snake1.alpha', 'decoder.pre.2.snake1.alpha'],
			['blocks.0.conv_t1.parametrizations.weight.original0', 'decoder.block.0.conv_t1.weight_g'],
			['blocks.5.units.0.conv2.bias', 'decoder.block.5.res_unit1.conv2.bias'],
			['blocks.3.units.5.snake2.beta', 'decoder.block.3.res_unit6.snake2.beta'],
			['snake1.beta', 'decoder.snake1.beta'],
			['up.1.weight', 'up.1.weight'],
			['a.0.c1.weight', 'a.0.c1.weight']
		];
		for (const [from, to] of names) expect(decoderTensorName(from)).toBe(to);
	});
});
