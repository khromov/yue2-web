// safetensors header parser over a random-access source: the same tensor table as parseGGUF's, for
// the decoder files Ruach Studio publishes in this format only (the 256 chain, float32).
//
// Format: https://github.com/huggingface/safetensors#format (u64 header length, a JSON header, data)

import { GGML, type ByteSource, type GGUFTensorInfo, type TensorFile } from './gguf';

/** More header than any file has (the format's own limit). */
const MAX_HEADER = 100_000_000;

/** `rename` gives the name a tensor is listed under. Only float32 tensors are taken. */
export async function parseSafetensors(
	src: ByteSource,
	rename: (name: string) => string = (n) => n
): Promise<TensorFile> {
	const bad = (what: string) => new Error(`Not a valid safetensors file (${what})`);
	if (src.size < 8) throw bad('too short');
	const head = await src.read(0, 8);
	const n = Number(new DataView(head.buffer, head.byteOffset, 8).getBigUint64(0, true));
	if (n < 2 || n > MAX_HEADER || 8 + n > src.size) throw bad(`a header of ${n} bytes`);
	let header: Record<string, unknown>;
	try {
		header = JSON.parse(new TextDecoder().decode(await src.read(8, n))) as typeof header;
	} catch {
		throw bad('its header is not JSON');
	}
	const base = 8 + n;
	const metadata: TensorFile['metadata'] = new Map();
	const tensors = new Map<string, GGUFTensorInfo>();
	for (const [key, value] of Object.entries(header)) {
		if (key === '__metadata__') {
			for (const [k, v] of Object.entries(value as Record<string, string>)) metadata.set(k, v);
			continue;
		}
		const t = value as { dtype: string; shape: number[]; data_offsets: [number, number] };
		if (t.dtype !== 'F32') throw new Error(`${key} is ${t.dtype}; only F32 is supported`);
		const elements = t.shape.reduce((a, b) => a * b, 1);
		const [from, to] = t.data_offsets;
		if (!(from >= 0 && to - from === elements * 4)) throw bad(`${key}: ${to - from} bytes`);
		if (base + to > src.size)
			throw new Error(`${key} runs past the end of the file (truncated download?)`);
		const name = rename(key);
		// the innermost dimension first, as ggml orders them
		const dims = [...t.shape].reverse();
		tensors.set(name, {
			name,
			dims,
			type: GGML.F32,
			offset: base + from,
			bytes: to - from,
			elements
		});
	}
	return { metadata, tensors };
}

const LEAVES: [string, string][] = [
	['.parametrizations.weight.original0', '.weight_g'],
	['.parametrizations.weight.original1', '.weight_v']
];

/**
 * A decoder tensor's name in Ruach Studio's PyTorch module -> its name in the decoders' GGUF files
 * (their vae_rs_gguf.py): blocks.2.units.0.conv1.… -> decoder.block.2.res_unit1.conv1.…. A name
 * that is no decoder's stays as it is.
 */
export function decoderTensorName(name: string): string {
	if (!/^(conv1|pre|blocks|snake1|conv2)\./.test(name)) return name;
	let n = name
		.replace(/^blocks\.(\d+)\./, 'block.$1.')
		.replace(/^(block\.\d+)\.units\.(\d+)\./, (_, b, u) => `${b}.res_unit${Number(u) + 1}.`);
	for (const [from, to] of LEAVES) if (n.endsWith(from)) n = n.slice(0, -from.length) + to;
	return `decoder.${n}`;
}
