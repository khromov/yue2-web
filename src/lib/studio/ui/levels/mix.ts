// The desk as a whole: every fader, knob and key, and each clip's own level, taken down and put back
// (for "Before" and "Now"), and the levels to start from. Pure.

import type { Clip, OnIt, Project, Track } from '../../model';
import { setClip, setSong, setTrack } from '../../state/edits';
import { sum, type Loud } from './balance';

type Fader = Pick<Track, 'level' | 'pan' | 'mute' | 'solo'>;

/** All that is set on the desk, and nothing of the song itself. */
export interface Levels {
	master: number;
	/** By track id. */
	tracks: Readonly<Partial<Record<string, Fader>>>;
	/** By clip id. A gain goes with its take: parts made alone are matched to what they replace. */
	clips: Readonly<Partial<Record<string, Pick<Clip, 'gain' | 'active'>>>>;
}

const clipsOf = (p: Project) => p.tracks.flatMap((t) => t.clips);

export const levelsOf = (p: Project): Levels => ({
	master: p.masterLevel,
	tracks: Object.fromEntries(
		p.tracks.map(({ id, level, pan, mute, solo }) => [id, { level, pan, mute, solo }])
	),
	clips: Object.fromEntries(clipsOf(p).map(({ id, gain, active }) => [id, { gain, active }]))
});

/**
 * The project with these levels: the same one if they are its own. What has come since they were
 * taken down, a track or another take, stays as it is.
 */
export function withLevels(p: Project, levels: Levels): Project {
	const faders = p.tracks.reduce(
		(q, { id }) => {
			const fader = levels.tracks[id];
			return fader ? setTrack(q, id, fader) : q;
		},
		setSong(p, { masterLevel: levels.master })
	);
	return clipsOf(p).reduce((q, { id, active, gain }) => {
		const clip = levels.clips[id];
		return clip && clip.active === active && clip.gain !== gain
			? setClip(q, id, { gain: clip.gain })
			: q;
	}, faders);
}

export const hasLevels = (p: Project, levels: Levels): boolean => withLevels(p, levels) === p;

/** The same levels, and those of tracks and takes they don't know yet; the same object if none. */
export function withNews(levels: Levels, p: Project): Levels {
	const now = levelsOf(p);
	const tracks = p.tracks.filter((t) => !levels.tracks[t.id]);
	const clips = clipsOf(p).filter((c) => levels.clips[c.id]?.active !== c.active);
	if (!tracks.length && !clips.length) return levels;
	return {
		...levels,
		tracks: {
			...levels.tracks,
			...Object.fromEntries(tracks.map((t) => [t.id, now.tracks[t.id]]))
		},
		clips: { ...levels.clips, ...Object.fromEntries(clips.map((c) => [c.id, now.clips[c.id]])) }
	};
}

// ------------------------------------------------------------------------------------ to start from

/** Levels to begin with: the voice above the band, all alike, no voice, and the faders at rest. */
export const STARTS = ['voice', 'even', 'instrumental', 'made'] as const;
export type Start = (typeof STARTS)[number];

/** Why one of them has nothing to do here. */
export type NoStart = 'no-sound' | 'no-voice' | 'one-stem';

/** By track id; none: it was not said. */
export type Said = (trackId: string) => OnIt | undefined;
const unsaid: Said = () => undefined;

/** Recordings of which it isn't known whether somebody sings: no quick start may decide it. */
export const unknownOf = (p: Project, sounds: (trackId: string) => boolean, said: Said): Track[] =>
	p.tracks.filter((t) => t.kind === 'recording' && sounds(t.id) && !said(t.id));

/**
 * The tracks that sing: the vocals and the recordings of a voice; without any, or with all of them
 * muted, what was recorded in their place.
 */
export function voicesOf(
	p: Project,
	sounds: (trackId: string) => boolean,
	said: Said = unsaid
): Track[] {
	const sung = p.tracks.filter(
		(t) => (t.kind === 'vocals' || said(t.id) === 'voice') && sounds(t.id)
	);
	const recorded = unknownOf(p, sounds, said).filter((t) => !t.mute);
	const open = sung.filter((t) => !t.mute);
	return open.length ? open : recorded.length ? recorded : sung;
}

/** `sounds`: whether anything of a track plays. */
export function whyNoStart(
	p: Project,
	start: Start,
	sounds: (trackId: string) => boolean,
	said: Said = unsaid
): NoStart | null {
	const playing = p.tracks.filter((t) => sounds(t.id));
	if (!playing.length) return 'no-sound';
	switch (start) {
		case 'voice': {
			const voices = voicesOf(p, sounds, said);
			if (!voices.length) return 'no-voice';
			const unknown = unknownOf(p, sounds, said);
			return playing.some((t) => !t.mute && !voices.includes(t) && !unknown.includes(t))
				? null
				: 'one-stem';
		}
		case 'instrumental':
			return playing.some((t) => t.kind === 'vocals' || said(t.id) === 'voice') ? null : 'no-voice';
		case 'even':
			return playing.filter((t) => !t.mute).length > 1 ? null : 'one-stem';
		case 'made':
			return null;
	}
}

/** The least and the most the voice is moved against the band, dB. */
const VOICE = [2, 9] as const;
/** The most of it that is the voice going up: the rest is the band going down. */
const VOICE_UP = 3;
/** The most a stem goes down or up to be as loud as the others, dB. */
const EVEN = [-12, 6] as const;

const clamp = (x: number, [low, high]: readonly [number, number]) =>
	Math.max(low, Math.min(high, x));
/** Faders at half decibels read better, and nobody hears the rest. */
const toHalf = (db: number) => Math.round(db * 2) / 2 || 0;

/**
 * The levels to start from. `loud`: of a track over the whole song with its fader at 0, null where it
 * is silent. `made`: the gain each clip had when it was made (loudness.svelte.ts).
 */
export function startLevels(
	p: Project,
	start: Start,
	loud: (trackId: string) => Loud,
	made: (clip: Clip) => number,
	said: Said = unsaid
): Levels {
	const now = levelsOf(p);
	const quiet = (t: Track): Fader => ({ level: t.level, pan: t.pan, mute: t.mute, solo: false });
	const set = (fader: (t: Track) => Partial<Fader>): Levels => ({
		...now,
		tracks: Object.fromEntries(p.tracks.map((t) => [t.id, { ...quiet(t), ...fader(t) }]))
	});

	switch (start) {
		case 'made':
			return {
				...set(() => ({ level: 0, pan: 0, mute: false })),
				master: 0,
				clips: Object.fromEntries(
					clipsOf(p).map((c) => [c.id, { gain: made(c), active: c.active }])
				)
			};
		case 'instrumental':
			return set((t) => (t.kind === 'vocals' || said(t.id) === 'voice' ? { mute: true } : {}));
		case 'voice': {
			const sounds = (id: string) => loud(id) !== null;
			const voices = voicesOf(p, sounds, said);
			// neither up nor down: it may be the singer
			const unknown = unknownOf(p, sounds, said);
			const band = p.tracks.filter((t) => !t.mute && !voices.includes(t) && !unknown.includes(t));
			const [voice, others] = [voices, band].map((ts) => sum(ts.map((t) => loud(t.id))));
			// as loud as all the others together
			const by = clamp((others ?? 0) - (voice ?? 0), VOICE);
			const up = toHalf(Math.min(VOICE_UP, by / 2));
			return set((t) =>
				voices.includes(t)
					? { level: up, mute: false }
					: band.includes(t)
						? { level: up - toHalf(by) }
						: {}
			);
		}
		case 'even': {
			const all = p.tracks.filter((t) => !t.mute && loud(t.id) !== null);
			// together as loud as they were: what is only louder always sounds better
			const each = sum(all.map((t) => loud(t.id)))! - 10 * Math.log10(all.length);
			return set((t) =>
				all.includes(t) ? { level: toHalf(clamp(each - loud(t.id)!, EVEN)) } : {}
			);
		}
	}
}
