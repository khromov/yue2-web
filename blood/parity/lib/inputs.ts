// The inputs, from a seeded generator: the same bytes on every machine and in every run.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CACHE } from './config.ts';

export const sha256 = (data: string | Uint8Array) =>
	createHash('sha256').update(data).digest('hex');

/** Token ids with a meaning of their own (vendor .../src/prompt.h). */
export const EOD = 151643;
export const MUSIC_START = 151851;
export const MUSIC_END = 151852;
const CODEC_OFFSET = 151853;
const CODEC_SIZE = 32768;

/** splitmix32: small, seeded, and good enough for test data. */
export class Random {
	constructor(private state: number) {}

	uint32(): number {
		this.state = (this.state + 0x9e3779b9) >>> 0;
		let z = this.state;
		z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
		z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
		return (z ^ (z >>> 15)) >>> 0;
	}

	below(n: number): number {
		return Math.floor((this.uint32() / 2 ** 32) * n);
	}

	/** Close to a normal distribution: the sum of twelve uniform numbers, with no libm in it. */
	normal(): number {
		let sum = -6;
		for (let i = 0; i < 12; i++) sum += this.uint32() / 2 ** 32;
		return sum;
	}
}

/** A prompt of the shape the model gets: text, then music tokens. */
export function promptIds(seed: number, length: number): number[] {
	const random = new Random(seed);
	const text = Math.ceil(length / 3);
	return Array.from({ length }, (_, i) => {
		if (i === 0) return EOD;
		if (i < text) return random.below(EOD);
		return i === text ? MUSIC_START : CODEC_OFFSET + random.below(CODEC_SIZE);
	});
}

export function codecValues(seed: number, length: number): number[] {
	const random = new Random(seed);
	return Array.from({ length }, () => random.below(CODEC_SIZE));
}

/** The start of the solver: noise. */
export function noise(seed: number, count: number): Float32Array {
	const random = new Random(seed);
	return Float32Array.from({ length: count }, () => random.normal());
}

/** Latents that move slowly from frame to frame, as a song's do. */
export function latents(seed: number, frames: number, dim: number): Float32Array {
	const random = new Random(seed);
	const out = new Float32Array(frames * dim);
	for (let i = 0; i < out.length; i++) {
		out[i] = i < dim ? random.normal() : 0.9 * out[i - dim] + 0.43 * random.normal();
	}
	return out;
}

/** Writes an input once, under a name that holds its hash. Returns the path and the hash. */
export function store(name: string, data: string | Float32Array | Int32Array) {
	const bytes = typeof data === 'string' ? Buffer.from(data) : new Uint8Array(data.buffer);
	const hash = sha256(bytes);
	const dir = join(CACHE, 'inputs');
	const path = join(dir, `${hash.slice(0, 12)}-${name}`);
	if (!existsSync(path)) {
		mkdirSync(dir, { recursive: true });
		const part = `${path}.${process.pid}`;
		writeFileSync(part, bytes);
		renameSync(part, path);
	}
	return { path, hash };
}
