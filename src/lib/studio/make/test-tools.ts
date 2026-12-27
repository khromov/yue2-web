// For the specs: an engine, a splitter, a beat finder and a store that know what they are given. A
// token says which seed wrote it and how long after a beat it comes; a frame of latents and a
// frame of sound say which token they were painted from. So a test can tell from the samples
// alone what a song is made of and whether its beat goes on over a join.

import { CancelledError } from '../../yue2/cancelled';
import { FRAME_RATE, HOP, LATENT_DIM } from '../../yue2/constants';
import { validateMusicJob, validateRenderJob, windowFrames } from '../../yue2/edit-request';
import type { MusicJob, RenderJob } from '../../yue2/edit-types';
import type { Selection } from '../../yue2/pipeline';
import {
	beatsPerBar,
	newId,
	PROJECT_VERSION,
	secondsPerBeat,
	type Asset,
	type Project,
	type Section,
	type SectionKind,
	type StemKind,
	type Take
} from '../model';
import { decodeFrames, encodeFrames, scaleFor, wavBytes } from '../store/wav';
import type { FitScore } from '../analysis/fit';
import { emptyTrack } from '../analysis/pitch';
import type { MakeTools } from './run';
import { askedNotes, songHead } from './songs';

export const SELECTION: Selection = {
	engine: 'mock',
	model: 'ftw-4.6b',
	weights: 'mock',
	decoder: 'rs-x3-v2'
};

// ------------------------------------------------------------------------------------ tokens

/** The mark of a token before the first beat. */
const BEFORE = 99;
const code = (seed: number, place: number) => (seed % 300) * 100 + place;
export const seedOf = (token: number) => Math.floor(token / 100);
/** Frames since the last beat. */
export const placeOf = (token: number) => token % 100;

/** Frames a take of this seed sets off late: 0 to 4, at 40 ms each. */
export const lateOf = (seed: number) => seed % 5;

/** The token a frame of sound was painted from. Its middle is free of crossfades but at a join. */
export const tokenAt = (left: Float32Array, frame: number, at = HOP / 2) =>
	Math.round(left[frame * HOP + at] * 65536) - 1;

function latentsOf(tokens: readonly number[], seed: number): Float32Array {
	const out = new Float32Array(tokens.length * LATENT_DIM);
	for (const [k, t] of tokens.entries())
		for (let c = 0; c < LATENT_DIM; c++) out[k * LATENT_DIM + c] = t / 1000 + c + (seed % 7);
	return out;
}

function soundOf(tokens: readonly number[]): Float32Array {
	const n = tokens.length * HOP;
	const out = new Float32Array(2 * n);
	for (const [k, t] of tokens.entries()) {
		out.fill((t + 1) / 65536, k * HOP, (k + 1) * HOP);
		out.fill(-(t + 1) / 131072, n + k * HOP, n + (k + 1) * HOP);
	}
	return out;
}

// ------------------------------------------------------------------------------------ tools

/** What each fake stem takes of the mix: powers of two, so that they add up to it exactly. */
export const SPLIT: [StemKind, number][] = [
	['vocals', 0.5],
	['drums', 0.25],
	['bass', 0.125],
	['other', 0.125]
];

export interface TestTools extends MakeTools {
	music: MusicJob[];
	renders: RenderJob[];
	/** Samples a channel of each sound that was split. */
	splits: number[];
	/** Each sound as it is read back: through the 24 bits of the real store's files. */
	stored: Map<string, Float32Array>;
	latents: Map<string, Float32Array>;
	stems: [StemKind, number][];
	/** 0: the beat finder is never sure. */
	confidence: number;
	/** What part of its line the last song sings or plays, an octave below what is written. */
	sings: number;
	/** Sounds and scores the beat finder was given. */
	fits: { frames: number; score: FitScore }[];
}

export function testTools(): TestTools {
	let onGpu: 'engine' | 'splitter' | null = null;
	const claim = (who: 'engine' | 'splitter', signal?: AbortSignal) => {
		if (signal?.aborted) throw new CancelledError();
		if (onGpu && onGpu !== who) throw new Error(`The ${onGpu} still has the GPU.`);
		onGpu = who;
	};
	const free = (who: 'engine' | 'splitter') => {
		if (onGpu === who) onGpu = null;
		return Promise.resolve();
	};
	const tools: TestTools = {
		music: [],
		renders: [],
		splits: [],
		stored: new Map(),
		latents: new Map(),
		stems: SPLIT,
		confidence: 0.9,
		sings: 1,
		fits: [],
		splitModel: 'htdemucs',
		engine: {
			place: 'browser',
			resolve: (s) => Promise.resolve(s),
			plan: () => Promise.reject(new Error('not used')),
			release: () => free('engine'),
			async music(job, _h, signal) {
				claim('engine', signal);
				const problem = validateMusicJob(job);
				if (problem) throw new Error(problem);
				tools.music.push(job);
				const { request, keep = [] } = job;
				const beat = framesPerBeat(request);
				const { lmSeed } = request;
				const budget = Math.floor(request.duration * FRAME_RATE);
				const end = Math.min(
					budget,
					Math.max(request.semanticSampling.minTokens + (lmSeed % 7), 1)
				);
				if (keep.length + 2 > budget) throw new Error('no room to go on');
				const tokens = [...keep];
				// it goes on in the beat it hears, and sets off late without one
				let place = keep.length ? placeOf(keep[keep.length - 1]) + 1 : -lateOf(lmSeed);
				for (; tokens.length < end; place++)
					tokens.push(code(lmSeed, place < 0 ? BEFORE : place % beat));
				return Promise.resolve({
					tokens,
					kept: keep.length,
					lmSeed,
					truncated: end === budget,
					timings: {}
				});
			},
			async render(job, _h, signal) {
				claim('engine', signal);
				const problem = validateRenderJob(job);
				if (problem) throw new Error(problem);
				tools.renders.push(job);
				const { tokens, window } = job;
				const f = windowFrames(window, tokens.length);
				const latents = latentsOf(tokens, job.request.seed);
				if (window?.known) {
					const { from, to, lo, hi } = f;
					const held = latents.slice(lo * LATENT_DIM, hi * LATENT_DIM);
					held.fill(0, (from - lo) * LATENT_DIM, (to - lo) * LATENT_DIM);
					if (held.some((v, i) => v !== window.known![i]))
						throw new Error('The margins are not those of the tokens beside them.');
				}
				return Promise.resolve({
					audio: soundOf(tokens.slice(f.audioFrom, f.audioTo)),
					audioFrom: f.audioFrom,
					audioFrames: f.audioTo - f.audioFrom,
					latents: latents.slice(f.from * LATENT_DIM, f.to * LATENT_DIM),
					seed: job.request.seed,
					timings: {}
				});
			}
		},
		analysis: {
			hear() {
				const { request } = tools.music.at(-1)!;
				const beat = secondsPerBeat(songHead({ request })!.tempo);
				const late = lateOf(request.lmSeed) / FRAME_RATE;
				const rate = 100;
				const track = emptyTrack(Math.ceil(request.duration * rate), rate);
				const notes = [...askedNotes({ request }, 'vocal'), ...askedNotes({ request }, 'ins')];
				for (const n of notes) {
					const from = Math.round((late + n.start * beat) * rate);
					const to = Math.round((late + (n.start + n.length) * beat) * rate);
					track.confidence.fill(1, from, to);
					track.pitch.fill(n.pitch - 12, from, from + tools.sings * (to - from));
				}
				return Promise.resolve({ notes: [], tuning: 0, track });
			},
			fit(sound, score) {
				tools.fits.push({ frames: sound.channels[0].length, score });
				const beat = Math.round(secondsPerBeat(score.tempo) * FRAME_RATE);
				const votes = new Map<number, number>();
				const [left] = sound.channels;
				for (let k = 0; k < left.length / HOP; k++) {
					const place = placeOf(tokenAt(left, k));
					if (place >= beat) continue;
					const first = (((k - place) % beat) + beat) % beat;
					votes.set(first, (votes.get(first) ?? 0) + 1);
				}
				const [first] = [...votes].reduce((a, b) => (b[1] > a[1] ? b : a), [0, 0]);
				// nobody is more than half a beat late: rather early
				const offset = (first > beat / 2 ? first - beat : first) / FRAME_RATE;
				return Promise.resolve({ offset, rate: 1, confidence: tools.confidence });
			}
		},
		splitter: {
			release: () => free('splitter'),
			async split({ audio, signal }) {
				claim('splitter', signal);
				tools.splits.push(audio.length / 2);
				return Promise.resolve({
					stems: tools.stems.map(([kind, share]) => ({ kind, audio: audio.map((x) => x * share) }))
				});
			}
		},
		sounds: {
			writeSound(planar, channels) {
				const id = newId();
				const frames = planar.length / channels;
				const info = { channels, frames, scale: scaleFor(planar) };
				const read = new Float32Array(planar.length);
				for (const [c, side] of decodeFrames(encodeFrames(planar, info, 0, frames), info).entries())
					read.set(side, c * frames);
				tools.stored.set(id, read);
				const bytes = wavBytes(info);
				return Promise.resolve({ id, sampleRate: 48000, ...info, bytes } satisfies Asset);
			},
			readSound(id, from, frames) {
				const planar = tools.stored.get(id)!;
				const n = planar.length / 2;
				return Promise.resolve(
					[0, 1].map((c) => {
						const out = new Float32Array(frames);
						out.set(planar.subarray(c * n + from, c * n + Math.min(n, from + frames)));
						return out;
					})
				);
			},
			readWholeSound(id) {
				const planar = tools.stored.get(id)!.slice();
				const frames = planar.length / 2;
				return Promise.resolve({
					planar,
					info: { id, sampleRate: 48000, channels: 2, frames, scale: 1, bytes: 0 }
				});
			},
			writeLatents(id, latents) {
				tools.latents.set(id, latents.slice());
				return Promise.resolve();
			},
			readLatents: (id) => Promise.resolve(tools.latents.get(id)?.slice() ?? null)
		}
	};
	return tools;
}

const framesPerBeat = (request: MusicJob['request']) =>
	Math.round(secondsPerBeat(songHead({ request })!.tempo) * FRAME_RATE);

// ------------------------------------------------------------------------------------ projects

const CHORDS = ['Am', 'F', 'C', 'G', 'Dm', 'E'];

export function testSection(kind: SectionKind, bars: number, over: Partial<Section> = {}): Section {
	return {
		id: newId(),
		kind,
		bars,
		chords: Array.from({ length: bars }, (_, i) => ({
			chord: CHORDS[(i + kind.length) % CHORDS.length],
			beats: 4
		})),
		lyrics: ['intro', 'lead', 'interlude', 'outro'].includes(kind)
			? ''
			: Array.from({ length: bars }, (_, i) => `${kind} line ${i + 1}`).join('\n'),
		melody: [],
		strength: null,
		...over
	};
}

/** 100 BPM, 4/4: a beat is 15 music frames. */
export function testSong(sections: Section[], over: Partial<Project> = {}): Project {
	return {
		version: PROJECT_VERSION,
		id: newId(),
		name: '',
		createdAt: 0,
		modifiedAt: 0,
		tempo: 100,
		meter: { beats: 4, unit: 4 },
		key: 'Am',
		style: 'pop rock, female vocal, electric bass, piano',
		strength: { style: 2.4, lyrics: 1.6 },
		sections,
		tracks: [],
		songs: [],
		assets: [],
		masterLevel: 0,
		...over
	};
}

/** Any object of it changed in place is an error from here on. */
export function frozen<T>(value: T): T {
	if (typeof value === 'object' && value !== null && !ArrayBuffer.isView(value)) {
		Object.values(value).forEach(frozen);
		Object.freeze(value);
	}
	return value;
}

/** What is wrong with where the clips are; each clip of a section must lie in it. */
export function misplaced(p: Project): string[] {
	const ids = new Set<string>();
	const wrong: string[] = [];
	const own = (id: string) => {
		if (ids.has(id)) wrong.push(`${id} twice`);
		ids.add(id);
	};
	for (const s of p.sections) own(s.id);
	for (const c of p.tracks.flatMap((t) => t.clips)) {
		own(c.id);
		c.takes.forEach((t) => own(t.id));
		if (c.active !== null && !c.takes.some((t) => t.id === c.active)) wrong.push('no such take');
		if (c.sectionId === null) continue;
		const s = p.sections.find((section) => section.id === c.sectionId);
		if (!s) wrong.push('its section is gone');
		else if (c.start < -1e-6 || c.start + c.length > s.bars * beatsPerBar(p.meter) + 1e-6)
			wrong.push(`${c.start} + ${c.length} in ${s.bars} bars`);
		if (!(c.length > 1e-6)) wrong.push('nothing long');
	}
	return wrong;
}

/** Numbers in 0..1, the same for the same seed. */
export function dice(seed: number): () => number {
	let s = seed;
	return () => {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		return s / 2 ** 32;
	};
}

/** Where in a take's sound its clip begins, in samples. */
export function clipSample(t: Take): number {
	const { offset, rate } = t.fit!;
	return Math.round((offset + t.from * rate) * 48000);
}
