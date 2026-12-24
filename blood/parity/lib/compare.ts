// Compares an output with the reference's: byte for byte, or within the tolerances of fast mode.

import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { LATENT_DIM, readWav, VOCAB, type Output } from './outputs.ts';

/**
 * docs/PORT.md, set by how far the reference's own two sets of kernels are apart. Fixed on purpose: a
 * change that needs a wider one is not a rounding change.
 */
export const TOLERANCE = {
	/** Relative RMS of the logits, and the top token must agree. */
	logitsRms: 3e-4,
	/** Cosine of a velocity, and of the latents a solver makes of the same tokens. */
	cosine: 0.9999
};

export interface Verdict {
	file: string;
	ok: boolean;
	/** Not judged in this mode: reported for people. */
	info?: boolean;
	/** One line. */
	says: string;
	/** More lines, for a failure. */
	more?: string[];
}

export interface Stats {
	count: number;
	differing: number;
	first: number;
	maxError: number;
	maxAt: number;
	/** RMS of the error over the RMS of the reference. */
	relativeRms: number;
	cosine: number;
	/** Values that are NaN or infinite, in the candidate only. */
	notFinite: number;
}

/** Bitwise difference: -0 is not 0, and a NaN equals the same NaN. */
export function compareNumbers(
	want: Float32Array | Int16Array,
	got: Float32Array | Int16Array
): Stats {
	const bits = (a: Float32Array | Int16Array) =>
		a instanceof Float32Array ? new Uint32Array(a.buffer, a.byteOffset, a.length) : a;
	const wantBits = bits(want);
	const gotBits = bits(got);
	const s: Stats = {
		count: want.length,
		differing: 0,
		first: -1,
		maxError: 0,
		maxAt: -1,
		relativeRms: 0,
		cosine: 1,
		notFinite: 0
	};
	let error = 0;
	let ww = 0;
	let gg = 0;
	let wg = 0;
	for (let i = 0; i < want.length; i++) {
		if (wantBits[i] !== gotBits[i]) {
			s.differing++;
			if (s.first < 0) s.first = i;
		}
		const w = want[i];
		const g = got[i];
		if (!Number.isFinite(g) && Number.isFinite(w)) {
			s.notFinite++;
			continue;
		}
		if (!Number.isFinite(w)) continue;
		const d = Math.abs(w - g);
		if (d > s.maxError) {
			s.maxError = d;
			s.maxAt = i;
		}
		error += d * d;
		ww += w * w;
		gg += g * g;
		wg += w * g;
	}
	s.relativeRms = error === 0 ? 0 : Math.sqrt(error / ww);
	s.cosine = ww === 0 && gg === 0 ? 1 : wg / Math.sqrt(ww * gg);
	return s;
}

export function argmax(a: Float32Array): number {
	let best = 0;
	for (let i = 1; i < a.length; i++) if (a[i] > a[best]) best = i;
	return best;
}

const e = (x: number) => (x === 0 ? '0' : x.toExponential(2));
const floats = (b: Buffer) => {
	const copy = new Uint8Array(b.length - (b.length % 4));
	copy.set(b.subarray(0, copy.length));
	return new Float32Array(copy.buffer);
};
const shorts = (b: Buffer) => {
	const copy = new Uint8Array(b.length - (b.length % 2));
	copy.set(b.subarray(0, copy.length));
	return new Int16Array(copy.buffer);
};

/** Where value `i` is, in the words of its stage. */
function place(kind: Output['kind'], i: number, count: number): string {
	switch (kind) {
		case 'logits':
			return `token id ${i}`;
		case 'velocity':
		case 'latents':
			return `frame ${Math.floor(i / LATENT_DIM)}, channel ${i % LATENT_DIM}`;
		case 'audio': {
			const samples = count / 2;
			return `${i < samples ? 'left' : 'right'} sample ${i % samples}`;
		}
		case 'wav':
			return `${i % 2 ? 'right' : 'left'} sample ${i >> 1} (${((i >> 1) / 48000).toFixed(3)} s)`;
		default:
			return `byte ${i}`;
	}
}

function explain(kind: Output['kind'], s: Stats, want: ArrayLike<number>, got: ArrayLike<number>) {
	const more = [
		`first difference at [${s.first}] (${place(kind, s.first, s.count)}): ${got[s.first]}, should be ${want[s.first]}`,
		`largest error ${e(s.maxError)} at [${s.maxAt}] (${place(kind, s.maxAt, s.count)}), relative RMS ${e(s.relativeRms)}, cosine ${s.cosine.toFixed(8)}`
	];
	if (s.maxAt < 0) more[1] = 'the values are equal as numbers: only the sign of a zero differs';
	if (s.notFinite) more.push(`${s.notFinite} values are NaN or infinite`);
	return more;
}

const differ = (s: Stats) => {
	const percent = (100 * s.differing) / s.count;
	const share = percent < 0.1 ? 'under 0.1%' : `${percent.toFixed(1)}%`;
	return `${s.differing} of ${s.count} values differ (${share})`;
};

/** The first line and column where two texts part, with a little of both. */
function textDifference(want: string, got: string): string[] {
	let i = 0;
	while (i < want.length && i < got.length && want[i] === got[i]) i++;
	const before = want.slice(0, i);
	const line = before.split('\n').length;
	const column = i - before.lastIndexOf('\n');
	const near = (s: string) => JSON.stringify(s.slice(i, i + 40));
	return [
		`they part at character ${i} (line ${line}, column ${column}) of ${want.length}: ${near(got)}, should be ${near(want)}`
	];
}

const tokenList = (text: string) => text.trim().split(',').map(Number);

function commonPrefix(a: number[], b: number[]): number {
	let i = 0;
	while (i < a.length && i < b.length && a[i] === b[i]) i++;
	return i;
}

export function compareFiles(kind: Output['kind'], wantPath: string, gotPath: string): Verdict {
	const file = basename(wantPath);
	const want = readFileSync(wantPath);
	const got = readFileSync(gotPath);
	if (want.equals(got)) return { file, ok: true, says: 'identical' };
	const fail = (says: string, more: string[] = []): Verdict => ({ file, ok: false, says, more });
	if (kind === 'score') {
		return fail('the score differs', textDifference(want.toString(), got.toString()));
	}
	if (kind === 'tokens') {
		const w = tokenList(want.toString());
		const g = tokenList(got.toString());
		const same = commonPrefix(w, g);
		if (same === w.length && same === g.length) {
			return fail('the tokens agree, the text around them does not', [
				`the file is the numbers joined with "," and a line feed at the end: ${got.length} bytes, should be ${want.length}`
			]);
		}
		return fail(`the first ${same} of ${w.length} music tokens agree`, [
			`token [${same}] is ${g[same] ?? 'missing'}, should be ${w[same] ?? 'the end'} (${g.length} tokens written)`
		]);
	}
	let w: Float32Array | Int16Array;
	let g: Float32Array | Int16Array;
	if (kind === 'wav') {
		let a;
		let b;
		try {
			a = readWav(want);
			b = readWav(got);
		} catch (error) {
			return fail(`cannot be read: ${(error as Error).message}`);
		}
		for (const key of ['format', 'channels', 'rate', 'bits', 'offset'] as const) {
			if (a[key] !== b[key]) return fail(`WAV header: ${key} is ${b[key]}, should be ${a[key]}`);
		}
		w = shorts(a.data);
		g = shorts(b.data);
		if (w.length === g.length && a.data.equals(b.data)) {
			return fail('the samples agree, the WAV header does not');
		}
	} else {
		w = floats(want);
		g = floats(got);
	}
	if (w.length !== g.length) return fail(`${g.length} values, should be ${w.length}`);
	const s = compareNumbers(w, g);
	const more = explain(kind, s, w, g);
	if (kind === 'logits' && w.length === VOCAB) {
		const [wantTop, gotTop] = [argmax(w as Float32Array), argmax(g as Float32Array)];
		more.push(
			wantTop === gotTop
				? `the top token agrees (${wantTop})`
				: `the top token is ${gotTop}, should be ${wantTop}`
		);
	}
	return fail(differ(s), more);
}

/** Fast mode, for the outputs of one forward pass, or of a solver on the same tokens. */
export function compareWithin(
	kind: 'logits' | 'velocity' | 'latents',
	wantPath: string,
	gotPath: string
): Verdict {
	const file = basename(wantPath);
	const w = floats(readFileSync(wantPath));
	const g = floats(readFileSync(gotPath));
	if (w.length !== g.length) {
		return { file, ok: false, says: `${g.length} values, should be ${w.length}` };
	}
	const s = compareNumbers(w, g);
	const verdict = (ok: boolean, says: string): Verdict => ({
		file,
		ok: ok && s.notFinite === 0,
		says,
		more: explain(kind, s, w, g)
	});
	if (s.differing === 0) return { file, ok: true, says: 'identical' };
	if (kind === 'logits') {
		const [wantTop, gotTop] = [argmax(w), argmax(g)];
		return verdict(
			s.relativeRms <= TOLERANCE.logitsRms && wantTop === gotTop,
			`relative RMS ${e(s.relativeRms)} (at most ${e(TOLERANCE.logitsRms)}), top token ` +
				(wantTop === gotTop ? 'the same' : `${gotTop}, should be ${wantTop}`)
		);
	}
	return verdict(
		s.cosine >= TOLERANCE.cosine,
		`cosine ${s.cosine.toFixed(8)} (at least ${TOLERANCE.cosine})`
	);
}

/**
 * Fast mode, for a decode. The reference's own kernels round weights and activations to half, so its
 * output is no yardstick for a more exact one: both are measured against a decode in float32, and the
 * candidate may not be further from it than the reference is.
 */
export function compareDecodes(float32: string, wantPath: string, gotPath: string): Verdict {
	const file = basename(wantPath);
	const exact = floats(readFileSync(float32));
	const got = floats(readFileSync(gotPath));
	if (got.length !== exact.length) {
		return { file, ok: false, says: `${got.length} values, should be ${exact.length}` };
	}
	const reference = compareNumbers(exact, floats(readFileSync(wantPath)));
	const candidate = compareNumbers(exact, got);
	return {
		file,
		ok:
			candidate.notFinite === 0 &&
			candidate.maxError <= reference.maxError &&
			candidate.relativeRms <= reference.relativeRms,
		says:
			`from the float32 decode: largest error ${e(candidate.maxError)}, relative RMS ` +
			`${e(candidate.relativeRms)} (the reference ${e(reference.maxError)} and ${e(reference.relativeRms)})`,
		more: explain('audio', candidate, exact, got)
	};
}

/**
 * Fast mode, for a whole song. A draw that lands on the other side of a rounding error makes
 * another song, and that is allowed, so past the first differing token only the shape is judged.
 */
export function compareSongLoosely(want: Output[], got: Output[]): Verdict[] {
	const out: Verdict[] = [];
	let same = true;
	for (const [i, { kind, path }] of want.entries()) {
		const file = basename(path);
		const other = got[i].path;
		if (readFileSync(path).equals(readFileSync(other))) {
			out.push({ file, ok: true, says: 'identical' });
			continue;
		}
		if (kind === 'latents' && same) {
			out.push(compareWithin('latents', path, other));
			continue;
		}
		if (kind === 'tokens') {
			const exact = compareFiles(kind, path, other);
			out.push({ ...exact, ok: true, info: true });
			same = false;
			continue;
		}
		if (kind === 'score') same = false;
		const exact = compareFiles(kind, path, other);
		out.push({ file, ok: true, info: true, says: same ? exact.says : 'another song' });
	}
	return out;
}
