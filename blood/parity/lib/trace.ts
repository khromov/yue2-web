// Reads dispatch traces: which kernel ran on what, in order. README.md describes the format.

import { readFileSync } from 'node:fs';

export interface Field {
	name: string;
	type: string;
	offset: number;
	count: number;
}
export interface Struct {
	name: string;
	size: number;
	fields: Field[];
}

const TYPES: Record<string, [size: number, read: (v: DataView, at: number) => number | bigint]> = {
	bool: [1, (v, at) => v.getUint8(at)],
	int16_t: [2, (v, at) => v.getInt16(at, true)],
	int: [4, (v, at) => v.getInt32(at, true)],
	int32_t: [4, (v, at) => v.getInt32(at, true)],
	uint32_t: [4, (v, at) => v.getUint32(at, true)],
	float: [4, (v, at) => v.getFloat32(at, true)],
	int64_t: [8, (v, at) => v.getBigInt64(at, true)],
	uint64_t: [8, (v, at) => v.getBigUint64(at, true)],
	size_t: [8, (v, at) => v.getBigUint64(at, true)]
};

const withoutComments = (header: string) =>
	header.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

/** One struct, laid out as C lays it out. */
function layOut(name: string, body: string): Struct {
	const fields: Field[] = [];
	let at = 0;
	let widest = 1;
	for (const [, type, names] of body.matchAll(/(\w+)\s+([^;]+);/g)) {
		if (!TYPES[type]) throw new Error(`${name}: unknown type ${type}`);
		const size = TYPES[type][0];
		for (const one of names.split(',')) {
			const m = /^\s*(\w+)\s*(?:\[(\d+)\])?\s*$/.exec(one);
			if (!m) throw new Error(`${name}: cannot read "${one}"`);
			at = Math.ceil(at / size) * size;
			const count = Number(m[2] ?? 1);
			fields.push({ name: m[1], type, offset: at, count });
			at += size * count;
			widest = Math.max(widest, size);
		}
	}
	return { name, size: Math.ceil(at / widest) * widest, fields };
}

/** The ggml_metal_kargs_* structs of ggml-metal-impl.h. */
export function parseStructs(header: string): Map<string, Struct> {
	const out = new Map<string, Struct>();
	for (const [, body, name] of withoutComments(header).matchAll(
		/typedef struct\s*\{([^}]*)\} ggml_metal_kargs_(\w+);/g
	)) {
		out.set(name, layOut(name, body));
	}
	return out;
}

const NORM_AND_ROPE = 'vk_op_rms_norm_mul_rope';

/** The push constants of ggml-vulkan-push-constants.h. Their names start with "vk_", unlike Metal's. */
export function parsePushConstants(header: string): Map<string, Struct> {
	const out = new Map<string, Struct>();
	const wanted = new Set(Object.values(PIPELINES));
	wanted.delete(NORM_AND_ROPE);
	for (const [, name, body] of withoutComments(header).matchAll(
		/^struct (vk_\w+)_push_constants\s*\{([^}]*)\};/gm
	)) {
		// The others are for operations the engine has no use for, and some of them are laid out oddly
		if (wanted.has(name)) out.set(name, layOut(name, body));
	}
	// This one is two others, one after the other
	const [binary, rope] = [out.get('vk_op_binary'), out.get('vk_op_rope')];
	if (binary && rope) {
		const after = rope.fields.map((f) => ({
			...f,
			name: `rope.${f.name}`,
			offset: f.offset + binary.size
		}));
		const name = NORM_AND_ROPE;
		out.set(name, { name, size: binary.size + rope.size, fields: [...binary.fields, ...after] });
	}
	return out;
}

/** The struct a kernel's arguments have. The longest start of its name decides. */
const KERNELS: Record<string, string> = {
	bin_fuse: 'bin',
	col2im_1d: 'col2im_1d',
	concat: 'concat',
	conv_transpose_1d: 'conv_transpose_1d',
	cpy: 'cpy',
	flash_attn_ext: 'flash_attn_ext',
	flash_attn_ext_blk: 'flash_attn_ext_blk',
	flash_attn_ext_kv_f16: 'flash_attn_ext_kv_f16',
	flash_attn_ext_pad: 'flash_attn_ext_pad',
	flash_attn_ext_vec: 'flash_attn_ext_vec',
	flash_attn_ext_vec_reduce: 'flash_attn_ext_vec_reduce',
	geglu: 'glu',
	get_rows: 'get_rows',
	im2col: 'im2col',
	mul_mm: 'mul_mm',
	mul_mv: 'mul_mv',
	mul_mv_ext: 'mul_mv_ext',
	norm: 'norm',
	op_sum: 'sum',
	reglu: 'glu',
	repeat: 'repeat',
	rms_norm: 'norm',
	rope: 'rope',
	set_rows: 'set_rows',
	snake: 'snake',
	soft_max: 'soft_max',
	swiglu: 'glu',
	unary: 'unary'
};

/** The same for ggml's Vulkan pipelines, whose names have no "kernel_" in front. */
const PIPELINES: Record<string, string> = {
	add_f32: 'vk_op_binary',
	col2im_1d: 'vk_op_col2im_1d',
	concat: 'vk_op_binary',
	contig_cpy: 'vk_op_unary',
	cpy: 'vk_op_unary',
	fa_mask_opt: 'vk_op_flash_attn_mask_opt',
	fa_split_k_reduce: 'vk_op_flash_attn_split_k_reduce',
	flash_attn: 'vk_flash_attn',
	get_rows: 'vk_op_binary',
	im2col: 'vk_op_im2col',
	matmul: 'vk_mat_mat',
	mul_f32: 'vk_op_binary',
	mul_mat_vec: 'vk_mat_vec',
	quantize_q8_1: 'vk_quantize_q8_1',
	rms_norm: 'vk_op_binary',
	rms_norm_mul_rope: NORM_AND_ROPE,
	rope: 'vk_op_rope',
	set_rows: 'vk_op_binary',
	silu: 'vk_op_unary',
	snake: 'vk_op_snake',
	sum_rows: 'vk_op_sum_rows',
	swiglu: 'vk_op_glu'
};

export function structFor(pipeline: string, size: number, structs: Map<string, Struct>) {
	const metal = pipeline.startsWith('kernel_');
	const table = metal ? KERNELS : PIPELINES;
	const name = pipeline.replace(/^kernel_/, '');
	const key = Object.keys(table)
		.filter((k) => name.startsWith(k))
		.sort((a, b) => b.length - a.length)[0];
	const struct = key ? structs.get(table[key]) : undefined;
	return struct?.size === size ? struct : undefined;
}

/** Arguments that say where something lies. They mean nothing from one allocator to another. */
const PLACES = ['o1', 'misalign_offsets', 'dst_addr'];

export type Args = [name: string, value: string][];

const show = (x: number | bigint) =>
	typeof x === 'bigint' || Number.isInteger(x) ? String(x) : String(Number(x.toPrecision(9)));

/** Argument names and values; the raw words when nobody knows the struct. */
export function decodeArgs(
	pipeline: string,
	size: number,
	hex: string,
	structs: Map<string, Struct>
): Args {
	const bytes = Buffer.from(hex, 'hex');
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
	const struct = structFor(pipeline, size, structs);
	if (!struct || bytes.length < size) {
		return (hex.match(/.{1,8}/g) ?? []).map((word, i): [string, string] => [
			`+${4 * i}`,
			`0x${word}`
		]);
	}
	return struct.fields.map(({ name, type, offset, count }): [string, string] => {
		const [step, read] = TYPES[type];
		const values = Array.from({ length: count }, (_, i) => show(read(view, offset + i * step)));
		return [name, count > 1 ? `[${values.join(' ')}]` : values[0]];
	});
}

export interface Binding {
	index: number;
	/** Letter names in order of appearance: addresses mean nothing from one run to the next. */
	buffer: string;
	offset: number;
	/** Bytes the shader may touch, where the binding says so. */
	range?: number;
}

export interface Dispatch {
	/** From 0, over the whole file. */
	index: number;
	encoder: number;
	/** The graph node that was being encoded: "MUL_MAT node_86". */
	node: string;
	/** A barrier came between this and the dispatch before it. */
	barrier: boolean;
	pipeline: string;
	/** Set for this dispatch: index, size, hex. */
	bytes: { index: number; size: number; hex: string }[];
	buffers: Binding[];
	threadgroupMemory: [index: number, size: number][];
	/** "groups / threads per group", or the groups alone: Vulkan's shaders know their threads. */
	size: string;
}

export function parseTrace(text: string): Dispatch[] {
	const out: Dispatch[] = [];
	const names = new Map<string, string>();
	const fresh = () => ({ bytes: [], buffers: [], threadgroupMemory: [] });
	let encoder = -1;
	let node = '';
	let pipeline = '';
	let barrier = false;
	let set: Pick<Dispatch, 'bytes' | 'buffers' | 'threadgroupMemory'> = fresh();
	const lines = text.split('\n');
	for (const [i, line] of lines.entries()) {
		const [word, ...rest] = line.trim().split(' ');
		switch (word) {
			case '':
				break;
			case 'encoder':
				encoder++;
				barrier = false;
				set = fresh();
				break;
			case 'node':
				node = rest.join(' ');
				break;
			case 'barrier':
				barrier = true;
				break;
			case 'pipeline':
				pipeline = rest.join(' ');
				break;
			case 'bytes':
				set.bytes.push({ index: Number(rest[0]), size: Number(rest[1]), hex: rest[2] ?? '' });
				break;
			case 'buffer': {
				const [address, place] = rest[1].split('+');
				const [offset, range] = place.split(':').map(Number);
				if (!names.has(address)) names.set(address, letters(names.size));
				const buffer = names.get(address) as string;
				set.buffers.push({ index: Number(rest[0]), buffer, offset, range });
				break;
			}
			case 'tgmem':
				set.threadgroupMemory.push([Number(rest[0]), Number(rest[1])]);
				break;
			case 'dispatch':
				out.push({
					index: out.length,
					encoder,
					node,
					barrier,
					pipeline,
					...set,
					size: rest.join(' ')
				});
				barrier = false;
				set = fresh();
				break;
			default:
				throw new Error(`line ${i + 1} is not a trace: ${line.slice(0, 80)}`);
		}
	}
	return out;
}

function letters(n: number): string {
	const last = String.fromCharCode(65 + (n % 26));
	return n < 26 ? last : letters(Math.floor(n / 26) - 1) + last;
}

export const readTrace = (path: string) => parseTrace(readFileSync(path, 'utf8'));

/**
 * What makes two pipelines the same one. A Vulkan shader goes by the hash of its file, its constants,
 * its subgroups and its flags: ggml and a port call one file by different names, and only ggml has
 * `denoms`. A kernel without a hash goes by all that is written of it.
 */
export function pipelineKey(pipeline: string): string {
	const words = pipeline.split(' ');
	if (!words.some((w) => w.startsWith('spv='))) return pipeline;
	return words
		.slice(1)
		.filter((w) => !w.startsWith('denoms='))
		.join(' ');
}

const denomsOf = (pipeline: string) => pipeline.split(' ').find((w) => w.startsWith('denoms='));

export interface DiffOptions {
	/** Compare buffer offsets too: only of use between two runs of the same program. */
	offsets?: boolean;
}

/** What two dispatches do differently, one line each. */
export function differences(
	a: Dispatch,
	b: Dispatch,
	structs: Map<string, Struct>,
	options: DiffOptions = {}
): string[] {
	const out: string[] = [];
	const say = (what: string, x: string, y: string) => {
		if (x !== y) out.push(`${what}: ${x} | ${y}`);
	};
	if (pipelineKey(a.pipeline) !== pipelineKey(b.pipeline)) say('pipeline', a.pipeline, b.pipeline);
	// Between two runs of ggml, what it divides the elements by counts as well
	const [x, y] = [denomsOf(a.pipeline), denomsOf(b.pipeline)];
	if (x && y) say('denoms', x, y);
	for (const index of new Set([...a.bytes, ...b.bytes].map((x) => x.index))) {
		const x = a.bytes.find((s) => s.index === index);
		const y = b.bytes.find((s) => s.index === index);
		if (x?.hex === y?.hex && x?.size === y?.size) continue;
		if (!x || !y || x.size !== y.size) {
			say(`bytes ${index}`, x ? `${x.size} bytes` : 'none', y ? `${y.size} bytes` : 'none');
			continue;
		}
		const xs = decodeArgs(a.pipeline, x.size, x.hex, structs);
		const ys = decodeArgs(b.pipeline, y.size, y.hex, structs);
		xs.forEach(([name, value], i) => {
			if (PLACES.includes(name) && !options.offsets) return;
			say(`args.${name}`, value, ys[i]?.[1] ?? 'none');
		});
	}
	const bound = (d: Dispatch) => d.buffers.map((s) => s.index).join(' ');
	say('buffers bound', bound(a), bound(b));
	if (options.offsets) {
		for (const x of a.buffers) {
			const y = b.buffers.find((s) => s.index === x.index);
			if (!y) continue;
			say(`buffer ${x.index} offset`, String(x.offset), String(y.offset));
			say(`buffer ${x.index} range`, String(x.range), String(y.range));
		}
	}
	const memory = (d: Dispatch) => d.threadgroupMemory.map(([i, n]) => `${i}: ${n}`).join(', ');
	say('threadgroup memory', memory(a) || 'none', memory(b) || 'none');
	say('dispatch', a.size, b.size);
	return out;
}

/**
 * Pairs up two lists by a key, in order, with as few left over as possible (Myers' algorithm).
 * Entries without a partner have undefined on the other side.
 */
export function align<T>(a: T[], b: T[], key: (x: T) => string): [T | undefined, T | undefined][] {
	const ka = a.map(key);
	const kb = b.map(key);
	const trace: Map<number, number>[] = [];
	let v = new Map<number, number>([[1, 0]]);
	let edits = 0;
	search: for (; ; edits++) {
		trace.push(new Map(v));
		for (let k = -edits; k <= edits; k += 2) {
			const down = k === -edits || (k !== edits && (v.get(k - 1) ?? -1) < (v.get(k + 1) ?? -1));
			let x = down ? (v.get(k + 1) ?? 0) : (v.get(k - 1) ?? 0) + 1;
			while (x < ka.length && x - k < kb.length && ka[x] === kb[x - k]) x++;
			v.set(k, x);
			if (x >= ka.length && x - k >= kb.length) break search;
		}
	}
	const out: [T | undefined, T | undefined][] = [];
	let x = a.length;
	let y = b.length;
	for (; edits >= 0; edits--) {
		v = trace[edits];
		const k = x - y;
		const down = k === -edits || (k !== edits && (v.get(k - 1) ?? -1) < (v.get(k + 1) ?? -1));
		const before = down ? k + 1 : k - 1;
		const px = edits === 0 ? 0 : (v.get(before) ?? 0);
		const py = edits === 0 ? 0 : px - before;
		while (x > px && y > py) {
			if (edits > 0 && x === (down ? px : px + 1) && y === (down ? py + 1 : py)) break;
			out.push([a[--x], b[--y]]);
		}
		if (edits > 0) {
			out.push(down ? [undefined, b[--y]] : [a[--x], undefined]);
		}
	}
	return out.reverse();
}
