// More inputs and outputs for a network that was exported without them: how long each sound is and
// how high are numbers inside it, and here they are led out and in again. An ONNX file is a protobuf
// message, and a second piece of a message appended to it is read as more of the same, so nothing in
// the file has to be parsed: a few names in it change by one letter, and some nodes come after it.
//
// It holds for one file only, byte for byte. So the file's sum is checked before (catalog.ts), and a
// name that isn't there exactly once ends it.

export interface MoreNode {
	op: 'Mul' | 'Add';
	inputs: readonly [string, string];
	output: string;
}

export interface More {
	/** Results of the network that go through nodes of ours before anything reads them. */
	taken: readonly string[];
	/** Nodes, in order. A taken result is read by its new name (`renamed`), and written by its old. */
	nodes: readonly MoreNode[];
	/** New inputs, of floats; a dimension by its name is free. */
	inputs: Readonly<Record<string, readonly (number | string)[]>>;
	/** Results that are outputs from now on. */
	outputs: readonly string[];
}

/** What a taken result is called. */
export const renamed = (name: string) => `${name.slice(0, -1)}#`;

const utf8 = new TextEncoder();

/** Protobuf: a number of any size, and a field that holds bytes. */
function varint(n: number): number[] {
	const out: number[] = [];
	for (; n > 127; n = Math.floor(n / 128)) out.push((n % 128) | 128);
	return [...out, n];
}
function field(id: number, body: string | readonly number[]): number[] {
	const bytes = typeof body === 'string' ? [...utf8.encode(body)] : body;
	return [...varint((id << 3) | 2), ...varint(bytes.length), ...bytes];
}
const number = (id: number, n: number) => [...varint(id << 3), ...varint(n)];

function find(bytes: Uint8Array, key: readonly number[], from = 0): number {
	for (let i = bytes.indexOf(key[0], from); i >= 0; i = bytes.indexOf(key[0], i + 1)) {
		let n = 1;
		while (n < key.length && bytes[i + n] === key[n]) n++;
		if (n === key.length) return i;
	}
	return -1;
}

/** Changes `model` itself, and gives it with the rest appended. */
export function withMore(model: Uint8Array, more: More): Uint8Array<ArrayBuffer> {
	for (const name of more.taken) {
		// NodeProto.output is field 2
		const key = field(2, name);
		const at = find(model, key);
		if (at < 0 || find(model, key, at + 1) >= 0)
			throw new Error(`The voice's network has no ${name}: it is not the file that is known.`);
		model[at + key.length - 1] = '#'.charCodeAt(0);
	}
	// GraphProto: 1 node, 11 input, 12 output; NodeProto: 1 input, 2 output, 3 name, 4 op_type
	const nodes = more.nodes.flatMap(({ op, inputs, output }) =>
		field(1, [
			...inputs.flatMap((i) => field(1, i)),
			...field(2, output),
			...field(3, `more ${output}`),
			...field(4, op)
		])
	);
	const inputs = Object.entries(more.inputs).flatMap(([name, dims]) => {
		const shape = dims.flatMap((d) => field(1, typeof d === 'number' ? number(1, d) : field(2, d)));
		// TypeProto.Tensor: 1 elem_type (float is 1), 2 shape
		return field(11, [
			...field(1, name),
			...field(2, field(1, [...number(1, 1), ...field(2, shape)]))
		]);
	});
	const outputs = more.outputs.flatMap((name) => field(12, field(1, name)));
	// ModelProto.graph
	const tail = field(7, [...nodes, ...inputs, ...outputs]);
	const out = new Uint8Array(model.length + tail.length);
	out.set(model);
	out.set(tail, model.length);
	return out;
}
