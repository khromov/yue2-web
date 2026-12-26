import { expect, it } from 'vitest';
import { renamed, withMore } from './graph';

const bytes = (...parts: (string | number[])[]) =>
	Uint8Array.from(
		parts.flatMap((p) => (typeof p === 'string' ? [...new TextEncoder().encode(p)] : p))
	);
/** A node's output called "/Len_0", as protobuf has it, and something that reads it. */
const model = () => bytes('head', [0x12, 6], '/Len_0', [0x0a, 6], '/Len_0', 'tail');
const more = {
	taken: ['/Len_0'],
	nodes: [{ op: 'Add', inputs: [renamed('/Len_0'), 'extra'], output: '/Len_0' }],
	inputs: { extra: [1, 'n'] },
	outputs: [renamed('/Len_0')]
} as const;

/** The fields of a protobuf message: number and bytes, or a number. */
function fields(b: Uint8Array): [number, Uint8Array | number][] {
	const out: [number, Uint8Array | number][] = [];
	let at = 0;
	const varint = () => {
		let n = 0;
		for (let shift = 1; ; shift *= 128) {
			const x = b[at++];
			n += (x & 127) * shift;
			if (x < 128) return n;
		}
	};
	while (at < b.length) {
		const tag = varint();
		const size = varint();
		if ((tag & 7) === 0) out.push([tag >> 3, size]);
		else out.push([tag >> 3, b.subarray(at, (at += size))]);
	}
	return out;
}
const text = (b: Uint8Array | number) => new TextDecoder().decode(b as Uint8Array);

it('changes one letter of the file, and says the rest after it', () => {
	const before = model();
	const after = withMore(model(), more);
	const at = [...before.keys()].filter((i) => before[i] !== after[i]);
	// the name where it is written, not where it is read
	expect(at).toEqual([4 + 2 + 5]);
	expect(String.fromCharCode(after[at[0]])).toBe('#');

	const [[graphId, graph], ...none] = fields(after.subarray(before.length));
	expect([graphId, none]).toEqual([7, []]);
	const parts = fields(graph as Uint8Array);
	expect(parts.map(([id]) => id)).toEqual([1, 11, 12]);
	const node = fields(parts[0][1] as Uint8Array);
	expect(node.map(([id, v]) => [id, text(v)])).toEqual([
		[1, '/Len_#'],
		[1, 'extra'],
		[2, '/Len_0'],
		[3, 'more /Len_0'],
		[4, 'Add']
	]);
	expect(text(fields(parts[1][1] as Uint8Array)[0][1])).toBe('extra');
	expect(text(fields(parts[2][1] as Uint8Array)[0][1])).toBe('/Len_#');
});

it('refuses a file that it doesn’t know', () => {
	expect(() => withMore(bytes('nothing here'), more)).toThrow(/not the file/);
	const twice = bytes([0x12, 6], '/Len_0', [0x12, 6], '/Len_0');
	expect(() => withMore(twice, more)).toThrow(/not the file/);
});
