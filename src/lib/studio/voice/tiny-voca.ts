// The English voice: tiny-voca, a network of 21 MB that speaks a line in some hundredths of a second
// on one core. How long each of its sounds is and how high can be told to it, which is what makes it
// follow a tune without losing a word. Everything around the network is ours (english.ts, graph.ts).

import { readDictionary, readEnglish } from './english';
import { renamed, withMore } from './graph';
import type { Ort, VoiceBytes } from './speakers';
import { SPACE, type Sex, type Speaker, type Spoken, type SpokenSound } from './types';

/** Inside the network: the lengths in hops, whether a pause is one, and the pitch, before each is used. */
const LENGTHS = '/Round_output_0';
const PAUSES = '/Gather_2_output_0';
const PITCH = '/Add_8_output_0';

/** What the pitch counts from: it is a natural logarithm of the ratio to this many Hz. */
const REFERENCE = 200;
const toMidi = (pitch: number) => 69 + 12 * Math.log2((REFERENCE * Math.exp(pitch)) / 440);
const fromMidi = (midi: number) => Math.log((440 * 2 ** ((midi - 69) / 12)) / REFERENCE);

/** What it was built for at most. */
const MOST_SIGNS = 512;
const MOST_HOPS = 3000;

const VOICE: Record<Sex, number> = { woman: 0, man: 1 };

interface Config {
	hop: number;
	sample_rate: number;
	vocab: Record<string, number>;
}

export async function tinyVoca(ort: Ort, files: VoiceBytes): Promise<Speaker> {
	const text = new TextDecoder();
	const { hop, sample_rate: rate, vocab } = JSON.parse(text.decode(files.config)) as Config;
	const dictionary = readDictionary(text.decode(files.dictionary));
	const session = await ort.InferenceSession.create(
		withMore(files.network, {
			taken: [LENGTHS, PAUSES, PITCH],
			nodes: [
				{ op: 'Mul', inputs: [renamed(LENGTHS), 'own_lengths'], output: 'kept_lengths' },
				{ op: 'Add', inputs: ['kept_lengths', 'lengths'], output: LENGTHS },
				{ op: 'Add', inputs: [renamed(PAUSES), 'pauses'], output: PAUSES },
				{ op: 'Mul', inputs: [renamed(PITCH), 'own_pitch'], output: 'kept_pitch' },
				{ op: 'Add', inputs: ['kept_pitch', 'pitch'], output: PITCH }
			],
			inputs: {
				own_lengths: [1],
				lengths: [1, 'signs'],
				pauses: [1, 'signs'],
				own_pitch: [1],
				pitch: [1, 'hops']
			},
			outputs: [renamed(PITCH)]
		})
	);

	const whole = (list: readonly number[], dims = [1, list.length]) =>
		new ort.Tensor('int64', BigInt64Array.from(list, BigInt), dims);
	const floats = (list: ArrayLike<number>, dims = [1, list.length]) =>
		new ort.Tensor('float32', Float32Array.from(list), dims);
	const one = (x: number) => floats([x], [1]);
	const signOf = (sign: string) => {
		const id = vocab[sign === SPACE ? '<sp>' : sign];
		if (id === undefined) throw new Error(`The voice has no sound ${sign}.`);
		return id;
	};

	function read(line: string) {
		const sounds = readEnglish(line, dictionary).slice(0, MOST_SIGNS - 2);
		if (!sounds.length) return null;
		return {
			sounds,
			tokens: [vocab['<bos>'], ...sounds.map((s) => signOf(s.sign)), vocab['<eos>']],
			stress: [0, ...sounds.map((s) => s.stress), 0]
		};
	}

	const feeds = (said: NonNullable<ReturnType<typeof read>>, sex: Sex) => ({
		tokens: whole(said.tokens),
		stress: whole(said.stress),
		voice: whole([VOICE[sex]], [1]),
		speed: one(1),
		pitch_shift: one(0),
		pitch_range: one(1),
		// as it would say it
		own_lengths: one(1),
		lengths: floats([0]),
		pauses: floats([0]),
		own_pitch: one(1),
		pitch: floats([0])
	});

	return {
		rate,

		async speak(line, sex): Promise<Spoken | null> {
			const said = read(line);
			if (!said) return null;
			const out = await session.run(feeds(said, sex));
			const seconds = hop / rate;
			let at = 0;
			const sounds = Array.from(out.durations.data as BigInt64Array, (hops, i): SpokenSound => {
				const from = at * seconds;
				at += Number(hops);
				const { stress = 0, vowel = false, at: word = -1 } = said.sounds[i - 1] ?? {};
				return { from, to: at * seconds, stress, vowel, at: word };
			});
			const pitch = Float32Array.from(out[renamed(PITCH)].data as Float32Array, toMidi);
			return { sounds, pitch, hop: seconds, audio: null };
		},

		async shape(line, sex, hops, pitch) {
			const said = read(line);
			if (!said) throw new Error('There is nothing to say.');
			const total = hops.reduce((sum, n) => sum + n, 0);
			if (total > MOST_HOPS) throw new Error('The line is too long for the voice.');
			const out = await session.run({
				...feeds(said, sex),
				own_lengths: one(0),
				lengths: floats(hops),
				// it says a pause of the length asked for, or none: it would leave out what it finds needless
				pauses: floats(hops.map((n) => (n ? 1000 : -1000))),
				own_pitch: one(0),
				pitch: floats(Array.from(pitch, fromMidi))
			});
			return Float32Array.from(out.audio.data as Float32Array);
		}
	};
}
