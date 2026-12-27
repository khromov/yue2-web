// The Ukrainian voice: liltts, a network of 74 MB that speaks a line in some tenths of a second on one
// core. It tells how long each of its sounds is, and could be told; but moving what it said costs no
// more words and no second run, so that is left to the stretcher (line.ts). Its text side is ours
// (ukrainian.ts), and so is the pitch: it is found in the sound, once a line.

import { ownPitchOf } from './own-pitch';
import type { LoadFinder, Ort, VoiceBytes } from './speakers';
import { StressBook } from './stress-book';
import { SPACE, type Sex, type Speaker, type Spoken, type SpokenSound } from './types';
import { readUkrainian } from './ukrainian';

/** Siren and Boyd. */
const VOICE: Record<Sex, number> = { woman: 0, man: 1 };
/** They speak that much more softly than the English voice, to which the player's level is set. */
const LOUDER: Record<Sex, number> = { woman: 2.8, man: 2.1 };
/** Plainly said: none of its moods, of which it has twelve and one for none. */
const MOODS = 13;

interface Config {
	hop: number;
	sample_rate: number;
	max_tokens: number;
	symbols: string[];
}

export async function liltts(
	ort: Ort,
	files: VoiceBytes,
	loadFinder: LoadFinder
): Promise<Speaker> {
	const config = JSON.parse(new TextDecoder().decode(files.config)) as Config;
	const { hop, sample_rate: rate, max_tokens: most, symbols } = config;
	const [book, find, session] = await Promise.all([
		unpacked(files.stresses).then((bytes) => new StressBook(bytes)),
		loadFinder(),
		ort.InferenceSession.create(files.network)
	]);
	const idOf = new Map(symbols.map((s, i) => [s, i]));
	const id = (sign: string) => {
		const found = idOf.get(sign === SPACE ? '<sp>' : sign);
		if (found === undefined) throw new Error(`The voice has no sound ${sign}.`);
		return found;
	};
	const whole = (list: readonly number[], dims = [1, list.length]) =>
		new ort.Tensor('int64', BigInt64Array.from(list, BigInt), dims);
	const floats = (list: readonly number[], dims = [list.length]) =>
		new ort.Tensor('float32', Float32Array.from(list), dims);

	return {
		rate,
		async speak(line, sex): Promise<Spoken | null> {
			const said = readUkrainian(line, book).slice(0, most - 2);
			if (!said.length) return null;
			const out = await session.run({
				tokens: whole([id('<bos>'), ...said.map((s) => id(s.sign)), id('<eos>')]),
				stress: whole([0, ...said.map((s) => s.stress), 0]),
				voice: whole([VOICE[sex]], [1]),
				speed: floats([1]),
				pitch_shift: floats([0]),
				pitch_range: floats([1]),
				style: whole([0], [1]),
				style_strength: floats([1]),
				style_weights: floats(Array(MOODS).fill(0), [1, MOODS])
			});
			const seconds = hop / rate;
			let at = 0;
			const sounds = Array.from(out.durations.data as BigInt64Array, (hops, i): SpokenSound => {
				const from = at * seconds;
				at += Number(hops);
				const { stress = 0, vowel = false, at: word = -1 } = said[i - 1] ?? {};
				return { from, to: at * seconds, stress, vowel, at: word };
			});
			const audio = Float32Array.from(out.audio.data as Float32Array, (x) => x * LOUDER[sex]);
			return { sounds, pitch: await ownPitchOf(find, audio, rate, seconds), hop: seconds, audio };
		}
	};
}

/** Of a gzip file. */
async function unpacked(file: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
	const stream = new Blob([file]).stream().pipeThrough(new DecompressionStream('gzip'));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}
