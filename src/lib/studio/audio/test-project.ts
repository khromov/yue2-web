// For the specs: small projects, and sounds to put in them.

import type { Asset, Clip, Project, Section, Take, Track } from '../model';
import { chunksOf, renderChunk } from './chunks';
import type { Plan } from './plan';
import { memorySource, RATE } from './sound';

let ids = 0;
const id = (kind: string) => `${kind}${++ids}`;

export const sounds = new Map<string, Float32Array[]>();
export const source = memorySource(sounds);

/** Every sample different, so that one out of place shows. */
export function noise(seconds: number, seed = 1, channels = 1): Float32Array[] {
	let s = seed * 7919 + 1;
	return Array.from({ length: channels }, () =>
		Float32Array.from({ length: Math.round(seconds * RATE) }, () => {
			s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
			return (s / 0x7fffffff - 0.5) * 0.4;
		})
	);
}

export function tone(seconds: number, hz: number, level = 0.3): Float32Array[] {
	const step = (2 * Math.PI * hz) / RATE;
	return [
		Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => level * Math.sin(step * i))
	];
}

export function asset(channels: Float32Array[]): Asset {
	const a: Asset = {
		id: id('asset'),
		sampleRate: 48000,
		channels: channels.length as 1 | 2,
		frames: channels[0].length,
		scale: 1,
		bytes: 0
	};
	sounds.set(a.id, channels);
	return a;
}

export function take(assetId: string | null, from = 0, o: Partial<Take> = {}): Take {
	return {
		id: id('take'),
		createdAt: 0,
		origin: { type: 'import', name: '' },
		assetId,
		from,
		fit: null,
		notes: [],
		madeFor: null,
		kept: false,
		...o
	};
}

export function clip(start: number, length: number, t: Take, o: Partial<Clip> = {}): Clip {
	return {
		id: id('clip'),
		sectionId: null,
		start,
		length,
		takes: [t],
		active: t.id,
		gain: 0,
		fadeIn: 0,
		fadeOut: 0,
		...o
	};
}

export function track(clips: Clip[], o: Partial<Track> = {}): Track {
	return {
		id: id('track'),
		name: 'Track',
		kind: 'other',
		style: '',
		clips,
		level: 0,
		pan: 0,
		mute: false,
		solo: false,
		...o
	};
}

export function section(bars: number, o: Partial<Section> = {}): Section {
	return {
		id: id('section'),
		kind: 'verse',
		bars,
		chords: [],
		lyrics: '',
		melody: [],
		strength: null,
		...o
	};
}

/** At 120 a minute a beat is 24000 frames. */
export function project(tracks: Track[], assets: Asset[], o: Partial<Project> = {}): Project {
	return {
		version: 1,
		id: 'project',
		name: 'Test',
		createdAt: 0,
		modifiedAt: 0,
		tempo: 120,
		meter: { beats: 4, unit: 4 },
		key: 'C',
		style: '',
		strength: { style: 1, lyrics: 1 },
		sections: [],
		tracks,
		songs: [],
		assets,
		masterLevel: 0,
		...o
	};
}

/** One side of a plan as it sounds, clip gains in, without the mixer. */
export async function rendered(plan: Plan, frames = plan.end): Promise<Float32Array> {
	const out = new Float32Array(frames);
	for (const c of chunksOf(plan, 0, frames, { cut: false })) {
		const [ch] = await renderChunk(source, c);
		for (let i = 0; i < ch.length; i++) out[c.at + i] += ch[i] * c.source.gain;
	}
	return out;
}

export function maxDifference(
	a: Float32Array,
	b: Float32Array,
	from = 0,
	to = Math.min(a.length, b.length),
	/** Sample 0 of `a` is this one of `b`. */
	shift = 0
): number {
	let most = 0;
	for (let i = from; i < to; i++) {
		const d = Math.abs(a[i] - b[i + shift]);
		// NaN too: a comparison past the end must not pass
		if (!(d <= most)) most = Number.isNaN(d) ? Infinity : d;
	}
	return most;
}

/** The largest step from one sample to the next: a click is one. */
export function largestStep(x: Float32Array, from = 0, to = x.length): number {
	let most = 0;
	for (let i = from + 1; i < to; i++) most = Math.max(most, Math.abs(x[i] - x[i - 1]));
	return most;
}
