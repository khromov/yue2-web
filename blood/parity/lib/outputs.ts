// The files a command leaves, and whether they are whole.

import { existsSync, readFileSync, statSync } from 'node:fs';
import type { Invocation } from './contract.ts';

export const VOCAB = 184704;
export const LATENT_DIM = 64;
/** Audio samples a latent frame decodes to, and how many the decoder drops at the end. */
export const HOP = 1920;
export const TAIL = 64;

export type OutputKind = 'logits' | 'velocity' | 'latents' | 'audio' | 'wav' | 'score' | 'tokens';

export interface Output {
	kind: OutputKind;
	path: string;
	/** Exact size, where the command line tells it. */
	bytes?: number;
}

export function sequences(idsFile: string): number[][] {
	return readFileSync(idsFile, 'utf8')
		.split('/')
		.map((s) => s.split(/\s+/).filter(Boolean).map(Number));
}

export function outputsOf(inv: Invocation, scored: boolean): Output[] {
	switch (inv.command) {
		case 'probe lm': {
			const n = sequences(inv.ids).length;
			const bytes = VOCAB * 4;
			return ['prefill', 'decode'].flatMap((pass) =>
				Array.from({ length: n }, (_, s): Output => {
					return { kind: 'logits', path: `${inv.out}_${pass}_${s}_logits.bin`, bytes };
				})
			);
		}
		case 'probe nar': {
			const kind = 'rawT' in inv.at ? 'velocity' : 'latents';
			return [{ kind, path: inv.out, bytes: inv.frames * LATENT_DIM * 4 }];
		}
		case 'probe vae':
			return [{ kind: 'audio', path: inv.out, bytes: 2 * (inv.frames * HOP - TAIL) * 4 }];
		case 'generate': {
			const out: Output[] = [];
			if (inv.score && scored) out.push({ kind: 'score', path: inv.score });
			if (inv.tokens) out.push({ kind: 'tokens', path: inv.tokens });
			if (inv.latent) out.push({ kind: 'latents', path: inv.latent });
			out.push({ kind: 'wav', path: inv.out });
			return out;
		}
	}
}

/** What is wrong with the files, or nothing. */
export function incomplete(outputs: Output[]): string | undefined {
	for (const { path, bytes } of outputs) {
		if (!existsSync(path)) return `${path} was not written`;
		const size = statSync(path).size;
		if (bytes !== undefined && size !== bytes) return `${path} has ${size} bytes, not ${bytes}`;
		if (size === 0) return `${path} is empty`;
	}
	const latents = outputs.find((o) => o.kind === 'latents');
	const wav = outputs.find((o) => o.kind === 'wav');
	if (latents && wav) {
		const frames = statSync(latents.path).size / (LATENT_DIM * 4);
		let audio: Wav;
		try {
			audio = readWav(readFileSync(wav.path));
		} catch (e) {
			return `${wav.path}: ${(e as Error).message}`;
		}
		const samples = audio.data.length / (audio.channels * (audio.bits / 8));
		if (samples !== frames * HOP - TAIL) {
			return `${wav.path} has ${samples} samples for ${frames} latent frames, not ${frames * HOP - TAIL}`;
		}
	}
	return undefined;
}

export interface Wav {
	format: number;
	channels: number;
	rate: number;
	bits: number;
	/** Where the samples start. */
	offset: number;
	data: Buffer;
}

export function readWav(file: Buffer): Wav {
	if (file.toString('latin1', 0, 4) !== 'RIFF' || file.toString('latin1', 8, 12) !== 'WAVE') {
		throw new Error('not a WAV file');
	}
	let format: Omit<Wav, 'offset' | 'data'> | undefined;
	for (let at = 12; at + 8 <= file.length;) {
		const id = file.toString('latin1', at, at + 4);
		const size = file.readUInt32LE(at + 4);
		const body = at + 8;
		if (id === 'fmt ') {
			format = {
				format: file.readUInt16LE(body),
				channels: file.readUInt16LE(body + 2),
				rate: file.readUInt32LE(body + 4),
				bits: file.readUInt16LE(body + 14)
			};
		} else if (id === 'data' && format) {
			if (body + size > file.length) throw new Error('the WAV file is cut short');
			return { ...format, offset: body, data: file.subarray(body, body + size) };
		}
		at = body + size + (size % 2);
	}
	throw new Error('a WAV file with no samples');
}
