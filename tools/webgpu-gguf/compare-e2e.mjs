#!/usr/bin/env node
// Compare an end-to-end run of the app (run-validate.mjs --run song --out ours.json --wav ours.wav)
// with yue2.cpp's yue-synth on the same request (tools/webgpu-gguf/e2e-request.json):
//
//   yue-synth --model <gguf> --vae <gguf> --request tools/webgpu-gguf/e2e-request.json \
//     --out ref.wav --score ref.abc --tokens ref.tokens.csv --max-seq 8192
//   node tools/webgpu-gguf/compare-e2e.mjs <dir with ref.* and ours.*>

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2] ?? '.';
const ours = JSON.parse(readFileSync(join(dir, 'ours.json'), 'utf8')).results.song;
const refAbc = readFileSync(join(dir, 'ref.abc'), 'utf8');
const refTok = readFileSync(join(dir, 'ref.tokens.csv'), 'utf8').trim().split(',').map(Number);

const a = ours.score.trimEnd();
const b = refAbc.trimEnd();
let i = 0;
while (i < a.length && i < b.length && a[i] === b[i]) i++;
console.log(
	`score: ${a === b ? 'IDENTICAL' : `differs at char ${i} of ${b.length}`} (ours ${a.length} chars, yue2.cpp ${b.length})`
);
if (a !== b)
	console.log(
		`  ours: ${JSON.stringify(a.slice(Math.max(0, i - 40), i + 40))}\n  ref:  ${JSON.stringify(b.slice(Math.max(0, i - 40), i + 40))}`
	);

const t = ours.tokens;
let k = 0;
while (k < t.length && k < refTok.length && t[k] === refTok[k]) k++;
console.log(
	`music tokens: first ${k} of the ${t.length} returned match yue2.cpp (it wrote ${refTok.length})`
);

function wav(path) {
	const buf = readFileSync(path);
	let o = 12;
	let ch = 2,
		data = null;
	while (o < buf.length) {
		const id = buf.toString('ascii', o, o + 4);
		const n = buf.readUInt32LE(o + 4);
		if (id === 'fmt ') ch = buf.readUInt16LE(o + 10);
		if (id === 'data') data = buf.subarray(o + 8, o + 8 + n);
		o += 8 + n + (n & 1);
	}
	const s = new Float32Array(data.length / 2);
	for (let j = 0; j < s.length; j++) s[j] = data.readInt16LE(2 * j) / 32768;
	return { ch, s };
}
try {
	const x = wav(join(dir, 'ours.wav')).s;
	const y = wav(join(dir, 'ref.wav')).s;
	const n = Math.min(x.length, y.length);
	let d = 0,
		xx = 0,
		yy = 0;
	for (let j = 0; j < n; j++) {
		d += x[j] * y[j];
		xx += x[j] * x[j];
		yy += y[j] * y[j];
	}
	console.log(
		`audio: correlation ${(d / Math.sqrt(xx * yy)).toFixed(4)} over ${n} samples (rms ours ${Math.sqrt(xx / n).toFixed(4)}, yue2.cpp ${Math.sqrt(yy / n).toFixed(4)})`
	);
} catch (e) {
	console.log(`audio: not compared (${e.message})`);
}
