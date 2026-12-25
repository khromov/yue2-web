#!/usr/bin/env bun
// Builds the reference dumps the webgpu-gguf validation page compares against.
//
//   bun tools/webgpu-gguf/make-reference.mjs --bin <yue2.cpp build dir> --models ~/yue2-models \
//        --out ~/yue2-models/_webgpu-gguf-ref [--rs-npz yue2_vae_rs_reference.npz]
//        [--only lm,nar,vae,rs] [--model yue2-3b,ftw-4.6b] [--quant Q6_K,Q8_0] [--force]
//
// yue2.cpp (ServeurpersoCom/yue2.cpp @ e646d52, built with its tests: test-lm, test-nar, test-vae)
// runs on fixed inputs drawn from a seeded generator; every input and output is raw little-endian
// float32 / int32, listed in manifest.json. The RS x3 decoder is not in that yue2.cpp revision:
// its reference is Ruach Studio's own (VAE-RS/kit/reference/yue2_vae_rs_reference.npz from
// goldhub/YuE2-VAE-RS-x3), converted here to the same raw layout. It lacks the 256 chain:
// chain-reference.py adds that to a copy of the npz.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { inflateRawSync } from 'node:zlib';

const args = Object.fromEntries(
	process.argv
		.slice(2)
		.map((a, i, all) => (a.startsWith('--') ? [a.slice(2), all[i + 1] ?? ''] : null))
		.filter(Boolean)
);
const tilde = (p) => (p ? p.replace(/^~/, homedir()) : p);
const BIN = resolve(tilde(args.bin ?? ''));
const MODELS = resolve(tilde(args.models ?? '~/yue2-models'));
const OUT = resolve(tilde(args.out ?? '~/yue2-models/_webgpu-gguf-ref'));
const ONLY = new Set((args.only ?? 'lm,nar,vae,rs').split(','));
mkdirSync(OUT, { recursive: true });

const MODEL_FILES = {
	'yue2-3b': {
		Q6_K: 'Serveurperso/YuE2-GGUF/YuE2-3B-Q6_K.gguf',
		Q8_0: 'Serveurperso/YuE2-GGUF/YuE2-3B-Q8_0.gguf'
	},
	'ftw-4.6b': {
		Q6_K: 'goldhub/YuE2-RS-FTW-4.6B_v2/YuE2-RS-FTW-4.6B-Q6_K.gguf',
		Q8_0: 'goldhub/YuE2-RS-FTW-4.6B_v2/YuE2-RS-FTW-4.6B-Q8_0.gguf'
	}
};
const MAP_VAE = 'Serveurperso/YuE2-GGUF/YuE2-Vae-F32.gguf';

// Seeded normal draws (mulberry32 + Box-Muller): only needs to be reproducible here
function normals(seed, n, scale = 1) {
	let a = seed >>> 0;
	const u = () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	const out = new Float32Array(n);
	for (let i = 0; i < n; i += 2) {
		const r = Math.sqrt(-2 * Math.log(u() + 1e-12));
		const th = 2 * Math.PI * u();
		out[i] = r * Math.cos(th) * scale;
		if (i + 1 < n) out[i + 1] = r * Math.sin(th) * scale;
	}
	return out;
}

function ints(seed, n, lo, hi) {
	const x = normals(seed, n);
	return Int32Array.from(x, (v, i) => lo + (Math.abs(Math.floor(v * 1e6) + i * 7919) % (hi - lo)));
}

const save = (name, arr) =>
	writeFileSync(join(OUT, name), Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength));
const manifest = existsSync(join(OUT, 'manifest.json'))
	? JSON.parse(readFileSync(join(OUT, 'manifest.json'), 'utf8'))
	: { lm: [], nar: [], vae: [], rs: [] };
const put = (kind, entry) => {
	manifest[kind] = (manifest[kind] ?? []).filter((e) => e.name !== entry.name);
	manifest[kind].push(entry);
};
// test-lm never frees its model, and ggml-metal asserts on its residency sets at exit (SIGABRT
// after the dumps are written): a failed exit is accepted when every expected output exists.
const run = (exe, argv, outputs = []) => {
	console.log(`$ ${exe} ${argv.join(' ').slice(0, 300)}`);
	try {
		execFileSync(join(BIN, exe), argv, { stdio: ['ignore', 'inherit', 'inherit'] });
	} catch (e) {
		if (!outputs.length || !outputs.every((f) => existsSync(f))) throw e;
		console.log(`  (${exe} exited with ${e.signal ?? e.status} after writing its outputs)`);
	}
};

// The prompt of yue2.cpp's tests/test-lm.py: EOD, short text, empty score, codec tokens
const IDS = [
	151643, 22574, 11, 33897, 2220, 3122, 11, 8205, 2990, 25407, 198, 151847, 151848, 151851, 153087,
	161729
];
const IDS2 = [151643, 22574, 11, 33897, 198, 151847, 151848, 151851, 161729, 153087];

function lmCases(model, quant) {
	const gguf = join(MODELS, MODEL_FILES[model][quant]);
	if (!existsSync(gguf)) return console.log(`skip lm ${model} ${quant}: no ${gguf}`);
	// A longer prompt too (text + codes), so the prefill crosses several attention tiles
	const long = [
		151643,
		...ints(11, 300, 200, 150000),
		151847,
		151848,
		151851,
		...ints(12, 200, 151853, 184621)
	];
	// and one whose prefill crosses the engine's 2048-token chunk (the second chunk attends causally
	// to the first: causal0 > 0)
	const longer = [
		151643,
		...ints(13, 2000, 200, 150000),
		151847,
		151848,
		151851,
		...ints(14, 300, 151853, 184621)
	];
	const seqs = [IDS, IDS2, long, longer];
	const name = `lm-${model}-${quant}`;
	// One run per sequence: upstream test-lm gives every set the whole 24,576-row context
	// (2.8 GiB a set for 28 layers), so three sets at once would not fit beside the model.
	// Outputs: <name>-s<i>_prefill_0_logits.bin (all ids but the last), _decode_0_ (the last id).
	seqs.forEach((s, i) => {
		const pre = join(OUT, `${name}-s${i}`);
		const outs = [`${pre}_prefill_0_logits.bin`, `${pre}_decode_0_logits.bin`];
		// dumps of a sequence already made are kept (pass --force to redo them)
		if (args.force || !outs.every((f) => existsSync(f)))
			run('test-lm', [gguf, pre, ...s.map(String)], outs);
		save(`${name}_ids_${i}.i32`, Int32Array.from(s));
	});
	put('lm', { name, model, quant, seqs: seqs.length, vocab: 184704 });
}

function narCases(model, quant) {
	const gguf = join(MODELS, MODEL_FILES[model][quant]);
	if (!existsSync(gguf)) return console.log(`skip nar ${model} ${quant}: no ${gguf}`);
	for (const [tag, promptLen, T, rawT, seed] of [
		['small', 40, 50, 0.8472979, 21], // t = sigmoid(raw) = 0.7
		['large', 600, 1100, -1.3862944, 22] // t = 0.2, crosses the 1024-row chunks
	]) {
		const prompt = [151643, ...ints(seed, promptLen, 200, 150000), 151847, 151848, 151851];
		const codes = ints(seed + 100, T, 151853, 184621);
		const ids = Int32Array.from([...prompt, ...codes, 151852]);
		const x = normals(seed + 200, T * 64);
		const name = `nar-${model}-${quant}-${tag}`;
		save(`${name}_ids.i32`, ids);
		save(`${name}_x.f32`, x);
		const v = join(OUT, `${name}_v.f32`);
		run(
			'test-nar',
			[
				gguf,
				join(OUT, `${name}_ids.i32`),
				join(OUT, `${name}_x.f32`),
				String(T),
				'1',
				'velocity',
				String(rawT),
				v
			],
			[v]
		);
		put('nar', { name, model, quant, T, arLen: ids.length, t: 1 / (1 + Math.exp(-rawT)), rawT });
	}
}

function vaeCases() {
	const gguf = join(MODELS, MAP_VAE);
	if (!existsSync(gguf)) return console.log(`skip vae: no ${gguf}`);
	for (const [tag, T, core, seed] of [
		['short', 100, 0, 31],
		['tiled', 1300, 512, 32]
	]) {
		const name = `vae-map-${tag}`;
		const lat = normals(seed, T * 64);
		save(`${name}_lat.f32`, lat);
		const argv = [gguf, join(OUT, `${name}_lat.f32`), String(T), join(OUT, `${name}_audio.f32`)];
		if (core) argv.push(String(core));
		run('test-vae', argv, [argv[3]]);
		put('vae', { name, decoder: 'map-vae', T, samples: 1920 * T - 64 });
	}
}

// ---- RS x3 / Standard reference of Ruach Studio (npz)
function readNpz(path) {
	const buf = readFileSync(path);
	let eocd = buf.length - 22;
	while (buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
	const n = buf.readUInt16LE(eocd + 10);
	let cd = buf.readUInt32LE(eocd + 16);
	const out = {};
	for (let i = 0; i < n; i++) {
		const method = buf.readUInt16LE(cd + 10);
		const csize = buf.readUInt32LE(cd + 20);
		const nlen = buf.readUInt16LE(cd + 28);
		const xlen = buf.readUInt16LE(cd + 30);
		const clen = buf.readUInt16LE(cd + 32);
		const lho = buf.readUInt32LE(cd + 42);
		const name = buf.toString('utf8', cd + 46, cd + 46 + nlen);
		cd += 46 + nlen + xlen + clen;
		const lnl = buf.readUInt16LE(lho + 26);
		const lxl = buf.readUInt16LE(lho + 28);
		const data = buf.subarray(lho + 30 + lnl + lxl, lho + 30 + lnl + lxl + csize);
		const raw = method === 8 ? inflateRawSync(data) : data;
		const hl = raw.readUInt16LE(8);
		const header = raw.toString('latin1', 10, 10 + hl);
		const descr = /'descr':\s*'([^']+)'/.exec(header)[1];
		const shape = /'shape':\s*\(([^)]*)\)/
			.exec(header)[1]
			.split(',')
			.map((s) => s.trim())
			.filter(Boolean)
			.map(Number);
		const body = raw.subarray(10 + hl);
		const ab = body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength);
		const arr =
			descr === '<f4'
				? new Float32Array(ab)
				: descr === '<i8'
					? new BigInt64Array(ab)
					: descr === '<f8'
						? new Float64Array(ab)
						: new Uint8Array(ab);
		out[name.replace(/\.npy$/, '')] = { descr, shape, arr };
	}
	return out;
}

function rsCases() {
	const path = tilde(args['rs-npz'] ?? '');
	if (!path || !existsSync(path))
		return console.log('skip rs: pass --rs-npz yue2_vae_rs_reference.npz');
	const z = readNpz(path);
	const [, C, T] = z.latents.shape; // [1, 64, T]
	const lat = new Float32Array(T * C);
	for (let c = 0; c < C; c++) for (let t = 0; t < T; t++) lat[t * C + c] = z.latents.arr[c * T + t];
	save('rs_lat.f32', lat);
	const offsets = Array.from(z.offsets.arr, Number);
	for (const which of ['v1', 'v2', 'standard', 'chain']) {
		const e = z[`${which}_excerpts`];
		if (!e) continue;
		save(`rs_${which}_excerpts.f32`, e.arr); // [5, 2, 4096]
	}
	put('rs', {
		name: 'rs-reference',
		T,
		offsets,
		win: 4096,
		decoders: {
			'rs-x3-v1': 'v1',
			'rs-x3-v2': 'v2',
			'map-vae': 'standard',
			...(z.chain_excerpts && { 'rs-256': 'chain' })
		}
	});
}

const MODELS_SEL = (args.model ?? Object.keys(MODEL_FILES).join(',')).split(',');
const QUANTS_SEL = (args.quant ?? 'Q6_K,Q8_0').split(',');
if (ONLY.has('lm')) for (const m of MODELS_SEL) for (const q of QUANTS_SEL) lmCases(m, q);
if (ONLY.has('nar')) for (const m of MODELS_SEL) for (const q of QUANTS_SEL) narCases(m, q);
if (ONLY.has('vae')) vaeCases();
if (ONLY.has('rs')) rsCases();
writeFileSync(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1));
console.log(`wrote ${join(OUT, 'manifest.json')}`);
