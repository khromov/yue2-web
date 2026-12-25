// Chord progressions to start from, by what part of a song they suit and how they feel, and laying
// one over a section. They are the common stock of popular music, written down by hand; the names
// are ours and describe the sound.

import { beatsPerBar, type ChordSpan, type Meter, type SectionKind } from '../model';
import { fromRoman, relativeKey, type Key, type Mode } from './keys';
import { mergeChords, SAME } from './spans';

export const MOODS = [
	'bright',
	'hopeful',
	'warm',
	'tender',
	'calm',
	'dreamy',
	'nostalgic',
	'sad',
	'dark',
	'tense',
	'driving',
	'epic',
	'playful',
	'soulful',
	'raw'
] as const;
export type Mood = (typeof MOODS)[number];

export interface Progression {
	id: string;
	/** Plain English; the interface translates by id. */
	name: string;
	mode: Mode;
	/** Roman numerals (keys.ts) by bar, those that share a bar in one list. */
	bars: readonly (readonly string[])[];
	kinds: readonly SectionKind[];
	moods: readonly Mood[];
	/** Much used since about 2000, which the Billboard table doesn't know. */
	modern: boolean;
}

type Row = [
	id: string,
	name: string,
	bars: string,
	kinds: SectionKind[],
	moods: Mood[],
	modern?: 1
];

// prettier-ignore
const MAJOR: Row[] = [
	['four-chords', 'The four chords', 'I|V|vi|IV', ['chorus', 'verse', 'outro'], ['bright', 'hopeful'], 1],
	['four-chords-sad', 'The four chords, sad side first', 'vi|IV|I|V', ['chorus', 'verse', 'intro'], ['hopeful', 'epic', 'driving'], 1],
	['four-chords-lift', 'The four chords from the lift', 'IV|I|V|vi', ['chorus', 'post-chorus', 'bridge'], ['hopeful', 'bright'], 1],
	['always-rising', 'Always rising', 'IV|V|vi|vi', ['chorus', 'pre-chorus', 'post-chorus'], ['epic', 'hopeful'], 1],
	['bright-loop', 'Bright loop', 'I|IV|vi|V', ['chorus', 'post-chorus', 'verse'], ['bright', 'driving'], 1],
	['fifties', 'Fifties ballad', 'I|vi|IV|V', ['verse', 'chorus'], ['nostalgic', 'warm']],
	['round-and-round', 'Round and round', 'I|vi|ii|V', ['verse', 'intro', 'interlude'], ['nostalgic', 'playful']],
	['campfire', 'Campfire', 'I|IV|V|I', ['verse', 'chorus'], ['bright', 'warm', 'playful']],
	['country-road', 'Country road', 'I|IV|I|V', ['verse', 'intro'], ['warm', 'calm']],
	['folk-verse', 'Long folk verse', 'I|I|IV|I|I|vi|V|V', ['verse'], ['warm', 'nostalgic']],
	['open-road', 'Open road', 'I|V|IV|IV', ['chorus', 'verse', 'lead'], ['driving', 'bright']],
	['down-from-the-top', 'Down from the top', 'V|IV|I|I', ['chorus', 'post-chorus', 'lead'], ['driving', 'raw']],
	['stadium', 'Stadium rock', 'I|bVII|IV|I', ['chorus', 'lead', 'outro'], ['raw', 'driving', 'epic']],
	['garage', 'Garage riff', 'I|IV|bVII|IV', ['verse', 'intro', 'lead'], ['raw', 'driving']],
	['rising-smile', 'Rising smile', 'I|iii|IV|V', ['verse', 'chorus'], ['bright', 'nostalgic']],
	['soft-morning', 'Soft morning', 'I|iii|vi|IV', ['verse', 'intro'], ['tender', 'calm'], 1],
	['quiet-confession', 'Quiet confession', 'vi|iii|IV|I', ['verse', 'bridge'], ['sad', 'tender'], 1],
	['acoustic-rain', 'Acoustic rain', 'I|V|ii7|IV', ['verse', 'chorus'], ['tender', 'nostalgic'], 1],
	['the-canon', 'The canon', 'I|V|vi|iii|IV|I|IV|V', ['verse', 'chorus', 'outro'], ['tender', 'nostalgic', 'epic']],
	['walking-down', 'The bass walks down', 'I|V/7|vi|I/5|IV|I/3|ii7|V', ['verse', 'chorus'], ['tender', 'nostalgic', 'sad']],
	['slow-melt', 'Slow melt', 'I|Imaj7|I7|IV', ['verse', 'bridge'], ['tender', 'nostalgic']],
	['bittersweet', 'Bittersweet', 'I|IV|iv|I', ['outro', 'verse', 'interlude'], ['nostalgic', 'tender', 'sad']],
	['old-heartbreak', 'Old heartbreak', 'I|III|IV|iv', ['verse', 'chorus'], ['sad', 'raw']],
	['turn-to-the-shade', 'Turn to the shade', 'I|III7|vi|IV', ['verse', 'chorus', 'bridge'], ['soulful', 'nostalgic']],
	['strange-light', 'Strange light', 'I|II|IV|I', ['verse', 'chorus'], ['dreamy', 'playful']],
	['royal-road', 'Royal road', 'IVmaj7|V7|iii7|vi', ['chorus', 'pre-chorus'], ['hopeful', 'epic', 'nostalgic'], 1],
	['late-night', 'Late night', 'IVmaj7|III7|vi7|v7 I7', ['verse', 'chorus', 'intro'], ['soulful', 'dreamy'], 1],
	['soul-circle', 'Soul circle', 'Imaj7|vi7|ii7|V7', ['verse', 'interlude', 'intro'], ['soulful', 'warm']],
	['jazz-homecoming', 'Jazz homecoming', 'ii7|V7|Imaj7|Imaj7', ['verse', 'interlude', 'bridge'], ['soulful', 'calm']],
	['floating', 'Floating', 'Imaj7|IVmaj7', ['intro', 'verse', 'interlude', 'outro'], ['dreamy', 'calm'], 1],
	['soft-steps-down', 'Soft steps down', 'IVmaj7|iii7|ii7|Imaj7', ['outro', 'interlude', 'bridge'], ['dreamy', 'calm']],
	['sway', 'Sway', 'I|IV', ['intro', 'outro', 'verse'], ['calm', 'warm']],
	['one-chord', 'Stay on one chord', 'I', ['intro', 'verse', 'interlude'], ['calm', 'driving']],
	['ramp', 'Ramp', 'ii|IV|V|V', ['pre-chorus'], ['tense', 'hopeful'], 1],
	['staircase', 'Staircase', 'ii|iii|IV|V', ['pre-chorus', 'bridge'], ['tense', 'hopeful']],
	['holding-back', 'Holding back', 'vi|V|IV|V', ['pre-chorus', 'verse'], ['tense', 'driving'], 1],
	['on-the-edge', 'On the edge', 'IV|V|IV|V', ['pre-chorus', 'bridge'], ['tense', 'driving']],
	['searching', 'Searching', 'vi|iii|IV|V', ['pre-chorus', 'verse', 'bridge'], ['sad', 'hopeful'], 1],
	['middle-eight', 'Middle eight', 'IV|IV|I|I|IV|IV|V|V', ['bridge'], ['warm', 'hopeful']],
	['turning-bridge', 'Turning bridge', 'IV|I/3|ii|V', ['bridge', 'pre-chorus'], ['warm', 'hopeful']],
	['borrowed-bridge', 'Clouds pass over', 'bVI|bVII|I|I', ['bridge', 'outro', 'interlude'], ['epic', 'hopeful']],
	['vaudeville-bridge', 'Vaudeville bridge', 'III7|III7|VI7|VI7|II7|II7|V7|V7', ['bridge'], ['playful', 'nostalgic']],
	['blues-12', 'Twelve-bar blues', 'I7|I7|I7|I7|IV7|IV7|I7|I7|V7|IV7|I7|V7', ['verse', 'lead'], ['raw', 'soulful']],
	['blues-8', 'Eight-bar blues', 'I7|V7|IV7|IV7|I7|V7|I7|V7', ['verse', 'lead'], ['raw', 'soulful']],
	['gospel', 'Gospel lift', 'I|I7|IV|#iv°7|I/5|V7sus4|I|V7', ['chorus', 'outro', 'bridge'], ['soulful', 'epic']],
	['amen', 'Amen', 'IV|I', ['outro'], ['calm', 'warm']]
];

// prettier-ignore
const MINOR: Row[] = [
	['minor-four-chords', 'Four chords in minor', 'i|bVI|bIII|bVII', ['chorus', 'verse', 'outro'], ['driving', 'epic', 'sad'], 1],
	['minor-lift', 'Minor lift', 'bVI|bVII|i|i', ['chorus', 'post-chorus', 'pre-chorus'], ['epic', 'driving'], 1],
	['wide-open', 'Wide open', 'bVI|bIII|bVII|i', ['chorus', 'post-chorus', 'bridge'], ['hopeful', 'epic'], 1],
	['longing', 'Longing', 'bVImaj7|bVII|v7|i', ['chorus', 'pre-chorus'], ['nostalgic', 'hopeful'], 1],
	['watchtower', 'Up and down the tower', 'i|bVII|bVI|bVII', ['verse', 'chorus', 'lead'], ['dark', 'driving']],
	['flamenco', 'Flamenco steps', 'i|bVII|bVI|V', ['verse', 'chorus', 'lead'], ['dark', 'tense']],
	['falling-leaves', 'Falling leaves', 'i|iv7|bVII7|bIIImaj7|bVImaj7|iiø7|V7|i', ['verse', 'chorus', 'interlude'], ['nostalgic', 'sad', 'soulful']],
	['plain-minor', 'Plain minor', 'i|iv|i|v', ['verse', 'intro'], ['dark', 'calm']],
	['tango', 'Tango', 'i|iv|V7|i', ['verse', 'chorus'], ['sad', 'tense']],
	['drama', 'Drama', 'i|bVI|iv|V', ['verse', 'pre-chorus', 'chorus'], ['sad', 'tense']],
	['stone-steps', 'Stone steps', 'i|v|bVI|bVII', ['verse', 'chorus'], ['dark', 'epic'], 1],
	['heroic-minor', 'Heroic minor', 'i|bIII|bVI|bVII', ['chorus', 'intro'], ['epic', 'driving'], 1],
	['night-drive', 'Night drive', 'i|bVII|iv|iv', ['verse', 'interlude'], ['dark', 'driving'], 1],
	['two-shadows', 'Two shadows', 'i|bVI', ['intro', 'verse', 'interlude'], ['dark', 'dreamy'], 1],
	['late-trap', 'Cold streets', 'i|i|bVI|V', ['verse', 'chorus'], ['dark', 'tense'], 1],
	['cellar', 'Cellar', 'i|i|bII|i', ['verse', 'interlude', 'intro'], ['dark', 'tense'], 1],
	['minor-groove', 'Minor groove', 'i7|IV7', ['verse', 'lead', 'interlude'], ['soulful', 'raw']],
	['midnight-sway', 'Midnight sway', 'i7|iv7', ['verse', 'intro', 'outro'], ['calm', 'soulful', 'dreamy'], 1],
	['neon-haze', 'Neon haze', 'bVImaj7|v7|i7|i7', ['verse', 'chorus'], ['dreamy', 'soulful'], 1],
	['old-soul', 'Old soul in minor', 'i|bIII|bVII|IV', ['verse', 'chorus'], ['nostalgic', 'raw']],
	['open-strings', 'Open strings', 'i7|bIII|bVIIsus4|IV7sus4', ['verse', 'intro'], ['nostalgic', 'raw'], 1],
	['spy-walk', 'Spy walk', 'i|i(maj7)|i7|i6', ['intro', 'verse', 'interlude'], ['tense', 'nostalgic']],
	['question', 'A question', 'iv|i|iv|V', ['bridge', 'pre-chorus'], ['sad', 'tense']],
	['long-hold', 'Long hold', 'bVI|bVI|V|V', ['pre-chorus', 'bridge'], ['tense', 'epic']],
	['climb-in-the-dark', 'Climb in the dark', 'iv|v|bVI|bVII', ['pre-chorus'], ['tense', 'epic'], 1],
	['light-breaks-in', 'Light breaks in', 'bIII|bVII|iv|V', ['bridge'], ['hopeful', 'warm']],
	['minor-blues', 'Minor blues', 'i7|i7|i7|i7|iv7|iv7|i7|i7|bVI7|V7|i7|V7', ['verse', 'lead'], ['soulful', 'raw']],
	['minor-ending', 'The end, in minor', 'iv|V|i|i', ['outro', 'interlude'], ['sad', 'calm']],
	['sunrise', 'Sunrise ending', 'bVI|bVII|I|I', ['outro'], ['hopeful', 'epic']]
];

const build =
	(mode: Mode) =>
	([id, name, bars, kinds, moods, modern]: Row): Progression => ({
		id,
		name,
		mode,
		bars: bars.split('|').map((bar) => bar.split(' ')),
		kinds,
		moods,
		modern: modern === 1
	});

export const PROGRESSIONS: readonly Progression[] = [
	...MAJOR.map(build('major')),
	...MINOR.map(build('minor'))
];

/** Those that suit, in the library's order: the most usual ones first. */
export function findProgressions(want: {
	mode?: Mode;
	kind?: SectionKind;
	mood?: Mood;
}): Progression[] {
	return PROGRESSIONS.filter(
		(p) =>
			(!want.mode || p.mode === want.mode) &&
			(!want.kind || p.kinds.includes(want.kind)) &&
			(!want.mood || p.moods.includes(want.mood))
	);
}

/** Its chords in a key, by bar. One in minor for a key in major is played in its relative minor. */
export function progressionChords(p: Progression, k: Key): string[][] {
	const own = k.mode === p.mode ? k : relativeKey(k);
	return p.bars.map((bar) => bar.map((roman) => fromRoman(roman, own)!));
}

/** The beats a bar is felt in: 6/8 and its like go in dotted quarters. */
function pulsesIn(meter: Meter): number {
	return meter.unit === 8 && meter.beats % 3 === 0 ? meter.beats / 3 : meter.beats;
}

/** How long each of n chords holds when they share a bar: whole beats, the first ones longer. */
export function shareBar(n: number, meter: Meter): number[] {
	const bar = beatsPerBar(meter);
	const pulses = pulsesIn(meter);
	if (n > pulses) return Array.from({ length: n }, () => bar / n);
	return Array.from({ length: n }, (_, i) => {
		const share = Math.floor(pulses / n) + (i < pulses % n ? 1 : 0);
		return (share * bar) / pulses;
	});
}

/**
 * A progression over a section: again and again until the bars are full, a chord a bar (a span
 * never crosses a bar line, so each can be changed by itself). In a shorter section it goes twice or
 * four times as fast, if it then comes out even and every chord still has a beat; else it is cut.
 */
export function applyProgression(p: Progression, k: Key, bars: number, meter: Meter): ChordSpan[] {
	const own = progressionChords(p, k);
	const lay = (chords: string[]) => {
		const beats = shareBar(chords.length, meter);
		return mergeChords(chords.map((chord, i) => ({ chord, beats: beats[i] })));
	};
	const length = own.length;
	const fits = (speed: number) =>
		length % speed === 0 &&
		bars % (length / speed) === 0 &&
		own.every((bar) => bar.length * speed <= pulsesIn(meter));
	const speed = bars >= length ? 1 : ([2, 4].find(fits) ?? 1);
	const pattern = Array.from({ length: length / speed }, (_, i) =>
		lay(own.slice(i * speed, (i + 1) * speed).flat())
	);
	return Array.from({ length: bars }, (_, i) => pattern[i % pattern.length]).flatMap((bar) =>
		bar.map((s) => ({ ...s }))
	);
}

/** Whether a section's chords are what this progression would lay over it, to mark it chosen. */
export function isProgression(
	spans: readonly ChordSpan[],
	p: Progression,
	k: Key,
	bars: number,
	meter: Meter
): boolean {
	const has = mergeChords(spans);
	const own = mergeChords(applyProgression(p, k, bars, meter));
	return (
		has.length === own.length &&
		has.every((s, i) => s.chord === own[i].chord && Math.abs(s.beats - own[i].beats) < SAME)
	);
}
