// What chord could come next. Three opinions are blended: what followed these chords on the
// charts (billboard.ts), how the progressions of progressions.ts go on from here (they know the
// last twenty years), and a few rules of harmony. In the table the kind of section counts at its
// two ends only: tested on songs left out of it, knowing the kind made the guess in between no
// better, while knowing two chords instead of one did. The progressions weigh it everywhere.

import { beatsPerBar, type ChordSpan, type Meter, type SectionKind } from '../model';
import { BILLBOARD } from './billboard';
import { parseChord, type Chord } from './chords';
import { fromRoman, keyOf, respellChord, romanOf, type Key, type Mode } from './keys';
import { mod, noteClass } from './notes';
import { findProgressions, PROGRESSIONS } from './progressions';
import { chordAt, mergeChords, placeChords, SAME } from './spans';

/** safe: the key's own chords; colourful: those with a tint; bold: those that turn heads. */
export type SuggestionGroup = 'safe' | 'colourful' | 'bold';

/** Why a chord is offered, for the interface to say in words. */
export type SuggestionReason =
	/** The key's own chord: it feels like arriving. */
	| 'home'
	/** Often comes after the chord before. */
	| 'often'
	/** Goes on with a well-known progression (`progression`). */
	| 'known'
	/** Wants to go home: tension. */
	| 'tension'
	/** What the chord before was leading to. */
	| 'resolves'
	/** Closes the section. */
	| 'ending'
	/** Ends the section open, so that the next one arrives. */
	| 'opens'
	/** One of the key's own chords, for a change. */
	| 'family'
	/** A softer or richer version of a plain chord. */
	| 'richer'
	/** The third or another note in the bass: a smoother step. */
	| 'smooth-bass'
	/** Borrowed from the key's other mode. */
	| 'borrowed'
	/** Leads strongly to another chord (`toward`). */
	| 'leads-to'
	/** Slides between two chords. */
	| 'passing'
	/** From outside the key. */
	| 'surprise';

export interface Suggestion {
	chord: string;
	roman: string;
	group: SuggestionGroup;
	reason: SuggestionReason;
	/** With 'leads-to': the chord it leads to. */
	toward?: string;
	/** With 'known': the progression's id. */
	progression?: string;
	/** For ordering within a group only. */
	score: number;
}

export interface SuggestContext {
	key: Key;
	kind: SectionKind;
	/** The chords before the place, in order, from the section's start. */
	before: readonly string[];
	/** The bar the place is in, from 0, and how many the section has. */
	bar: number;
	bars: number;
	/** What follows the place in the section; '' when nothing does yet. */
	after?: string;
	/** The first chord of the next section, if there is one. */
	next?: string;
}

interface Candidate {
	roman: string;
	group: SuggestionGroup;
	reason: SuggestionReason;
	/** How often it is worth showing, against the others of its group. */
	weight: number;
	toward?: string;
	/** Numerals before it, or after it, that make it fit especially well. */
	from?: string[];
	to?: string[];
}

const c = (
	group: SuggestionGroup,
	reason: SuggestionReason,
	roman: string,
	weight: number,
	fit: Pick<Candidate, 'toward' | 'from' | 'to'> = {}
): Candidate => ({ group, reason, roman, weight, ...fit });

const CANDIDATES: Record<Mode, readonly Candidate[]> = {
	major: [
		c('safe', 'home', 'I', 1),
		c('safe', 'family', 'IV', 1),
		c('safe', 'tension', 'V', 1),
		c('safe', 'family', 'vi', 1),
		c('safe', 'family', 'ii', 1),
		c('safe', 'family', 'iii', 1),
		c('colourful', 'richer', 'IVmaj7', 1),
		c('colourful', 'richer', 'Imaj7', 0.8),
		c('colourful', 'tension', 'V7', 1),
		c('colourful', 'tension', 'Vsus4', 0.7, { to: ['V'] }),
		c('colourful', 'tension', 'V7sus4', 0.6, { from: ['IV', 'ii'] }),
		c('colourful', 'richer', 'vi7', 0.7),
		c('colourful', 'richer', 'ii7', 0.9),
		c('colourful', 'borrowed', 'iv', 1, { from: ['IV'], to: ['I'] }),
		c('colourful', 'borrowed', 'bVII', 1.1, { to: ['IV', 'I'] }),
		c('colourful', 'smooth-bass', 'I/3', 0.8, { from: ['IV', 'ii', 'V'], to: ['IV', 'ii'] }),
		c('colourful', 'smooth-bass', 'V/7', 0.9, { from: ['I'], to: ['vi', 'I'] }),
		c('colourful', 'leads-to', 'III7', 1, { toward: 'vi' }),
		c('colourful', 'leads-to', 'VI7', 0.9, { toward: 'ii' }),
		c('colourful', 'leads-to', 'II7', 1, { toward: 'V' }),
		c('colourful', 'leads-to', 'I7', 0.9, { toward: 'IV', from: ['I'] }),
		c('bold', 'borrowed', 'bVI', 1, { to: ['bVII', 'V'] }),
		c('bold', 'borrowed', 'bIII', 1, { to: ['IV', 'bVII'] }),
		c('bold', 'borrowed', 'v', 0.7, { from: ['I'], to: ['IV'] }),
		c('bold', 'borrowed', 'bVII7', 0.8, { from: ['iv', 'IV'], to: ['I'] }),
		c('bold', 'surprise', 'II', 0.7, { from: ['I'], to: ['IV'] }),
		c('bold', 'passing', '#iv°7', 0.7, { from: ['IV'], to: ['V', 'I'] }),
		c('bold', 'passing', '#i°7', 0.6, { from: ['I'], to: ['ii'] }),
		c('bold', 'passing', 'I+', 0.5, { from: ['I'], to: ['IV', 'vi'] }),
		c('bold', 'leads-to', 'VII7', 0.5, { toward: 'iii' }),
		c('bold', 'surprise', 'bIImaj7', 0.5, { from: ['ii', 'V'], to: ['I'] }),
		c('bold', 'surprise', 'i', 0.5, { from: ['V', 'bVII'] })
	],
	minor: [
		c('safe', 'home', 'i', 1),
		c('safe', 'family', 'bVI', 1),
		c('safe', 'family', 'bVII', 1),
		c('safe', 'family', 'iv', 1),
		c('safe', 'family', 'bIII', 1),
		c('safe', 'family', 'v', 0.9),
		c('safe', 'tension', 'V', 1),
		c('colourful', 'richer', 'i7', 0.8),
		c('colourful', 'richer', 'iv7', 0.9),
		c('colourful', 'richer', 'bVImaj7', 1),
		c('colourful', 'richer', 'bIIImaj7', 0.8),
		c('colourful', 'tension', 'V7', 1),
		c('colourful', 'tension', 'V7sus4', 0.6, { from: ['iv', 'bVI'] }),
		c('colourful', 'tension', 'iiø7', 0.9, { from: ['bVI', 'i', 'iv'], to: ['V'] }),
		c('colourful', 'borrowed', 'IV', 1.1, { from: ['i', 'bIII'] }),
		c('colourful', 'smooth-bass', 'i/b3', 0.7, { from: ['iv', 'V'], to: ['iv'] }),
		c('colourful', 'smooth-bass', 'bVII/2', 0.6, { from: ['i', 'bIII'], to: ['bIII', 'i'] }),
		c('colourful', 'smooth-bass', 'i/b7', 0.8, { from: ['i'], to: ['bVI', 'IV'] }),
		c('colourful', 'leads-to', 'bVII7', 0.8, { toward: 'bIII' }),
		c('bold', 'surprise', 'bII', 1, { from: ['iv', 'i'], to: ['V', 'i'] }),
		c('bold', 'borrowed', 'I', 0.8, { from: ['V', 'iv', 'bVII'] }),
		c('bold', 'leads-to', 'I7', 0.9, { toward: 'iv', from: ['i'] }),
		c('bold', 'leads-to', 'II7', 0.6, { toward: 'V' }),
		c('bold', 'surprise', 'bVI7', 0.8, { to: ['V'] }),
		c('bold', 'borrowed', 'ii', 0.6, { from: ['i', 'bIII'] }),
		c('bold', 'passing', 'vii°7', 0.8, { from: ['iv', 'bVI'], to: ['i'] }),
		c('bold', 'passing', '#iv°7', 0.6, { from: ['iv'], to: ['V'] }),
		c('bold', 'richer', 'i(maj7)', 0.6, { from: ['i'] }),
		c('bold', 'surprise', 'vi', 0.4, { from: ['bVI', 'i'] })
	]
};

// ------------------------------------------------------------------------------------ the table

type Shares = ReadonlyMap<string, number>;
const NONE: Shares = new Map();
const parsed = new Map<string, Shares>();

/** 'IV 30 V 22' as shares of 1. */
function shares(row: string | undefined): Shares {
	if (!row) return NONE;
	let out = parsed.get(row);
	if (!out) {
		const words = row.split(' ');
		out = new Map(words.flatMap((w, i) => (i % 2 ? [] : [[w, Number(words[i + 1]) / 100]])));
		parsed.set(row, out);
	}
	return out;
}

/** A numeral without its sevenths, suspensions and bass: the table and the comparing go by these. */
export function plainRoman(roman: string): string {
	const m = /^([#b]?[ivIV]+)([°ø+]?)/.exec(roman);
	return m ? m[1] + m[2].replace('ø', '°') : roman;
}

/** How often a triad followed the one or two before it, 0..1. */
function onTheCharts(mode: Mode, before: readonly string[], triad: string): number {
	const { next } = BILLBOARD[mode];
	const one = before.at(-1);
	if (!one) return 0;
	const byOne = shares(next[one]).get(triad) ?? 0;
	const two = next[`${before.at(-2)} ${one}`];
	return two ? (byOne + (shares(two).get(triad) ?? 0)) / 2 : byOne;
}

interface GoingOn {
	/** Triads that would come next, by share, and the longest-matched progression that has it. */
	shares: Map<string, number>;
	by: Map<string, { id: string; matched: number }>;
}

/** The library's progressions, each as the triads it goes round in. */
const LOOPS = PROGRESSIONS.map((p) => ({
	id: p.id,
	mode: p.mode,
	kinds: p.kinds,
	weight: p.modern ? 1.5 : 1,
	triads: p.bars
		.flat()
		.map(plainRoman)
		.filter((t, i, all) => t !== all[i - 1])
})).filter((p) => p.triads.length > 1);

function inTheLibrary(mode: Mode, kind: SectionKind, before: readonly string[]): GoingOn {
	const out: GoingOn = { shares: new Map(), by: new Map() };
	let sum = 0;
	for (const p of LOOPS) {
		if (p.mode !== mode) continue;
		const n = p.triads.length;
		for (let i = 0; i < n; i++) {
			// How many of the chords before this place in the loop are the ones just played
			let matched = 0;
			while (
				matched < Math.min(before.length, 4) &&
				before.at(-1 - matched) === p.triads[mod(i - 1 - matched, n)]
			)
				matched++;
			if (!matched) continue;
			const share = matched ** 2 * p.weight * (p.kinds.includes(kind) ? 2 : 1);
			const triad = p.triads[i];
			out.shares.set(triad, (out.shares.get(triad) ?? 0) + share);
			sum += share;
			if (matched > (out.by.get(triad)?.matched ?? 0)) out.by.set(triad, { id: p.id, matched });
		}
	}
	for (const [triad, share] of out.shares) out.shares.set(triad, share / sum);
	return out;
}

/** How sections of a kind begin: on the charts, and in the library. */
function firstChords(mode: Mode, kind: SectionKind, triad: string): number {
	const charts = shares(BILLBOARD[mode].start[kind === 'post-chorus' ? 'chorus' : kind]);
	const own = findProgressions({ mode, kind });
	const begin = own.filter((p) => plainRoman(p.bars[0][0]) === triad).length;
	return ((charts.get(triad) ?? 0) + begin / Math.max(own.length, 1)) / 2;
}

// ------------------------------------------------------------------------------------ the rules

/** The root a chord pulls to, if it pulls: a fifth down from a seventh, a semitone up from a °. */
function pullsTo(ch: Chord): number | null {
	const root = noteClass(ch.root)!;
	if (ch.quality === '7' || ch.quality === '7sus4' || ch.quality === 'aug')
		return mod(root + 5, 12);
	return ch.quality === 'dim' || ch.quality === 'dim7' ? mod(root + 1, 12) : null;
}

const HOME: Record<Mode, string> = { major: 'I', minor: 'i' };

/**
 * Chords for a place, best first in each group: the same question always has the same answer.
 * The chord that is already before or after the place is not offered.
 */
export function suggestChords(
	ctx: SuggestContext,
	limit: Record<SuggestionGroup, number> = { safe: 6, colourful: 6, bold: 4 }
): Record<SuggestionGroup, Suggestion[]> {
	const { key, kind } = ctx;
	const { mode } = key;
	const triads = (names: readonly string[]) =>
		names.flatMap((n) => romanOf(n, key) ?? []).map(plainRoman);
	const before = triads(ctx.before).filter((t, i, all) => t !== all[i - 1]);
	const previous = parseChord(ctx.before.at(-1) ?? '');
	const last = before.at(-1);
	const [after] = triads([ctx.after ?? '']);
	// Closing the section: nothing follows inside it, and this is its last bar
	const closing = !ctx.after && ctx.bars > 1 && ctx.bar >= ctx.bars - 1;
	const [next] = closing ? triads([ctx.next ?? '']) : [];
	const phraseEnd = !closing && ctx.bar % 4 === 3;
	const home = HOME[mode];
	const goingOn = inTheLibrary(mode, kind, before);
	const ends = shares(BILLBOARD[mode].end[kind === 'post-chorus' ? 'chorus' : kind]);
	const pulled = previous ? pullsTo(previous) : null;

	/** How likely a triad is here, about 0..1. */
	const likely = (triad: string): number => {
		let p: number;
		if (!last) p = firstChords(mode, kind, triad);
		else {
			const charts = onTheCharts(mode, before, triad);
			p = goingOn.shares.size ? (charts + (goingOn.shares.get(triad) ?? 0)) / 2 : charts;
		}
		p += 0.02;
		if (closing) {
			const ending = ends.get(triad) ?? 0;
			p *= kind === 'outro' ? (triad === home ? 4 : 0.5) : 0.4 + 3 * ending;
		} else if (phraseEnd && (triad === 'V' || triad === 'IV' || triad === 'bVII')) p *= 1.3;
		if (after) p *= 0.25 + 3 * onTheCharts(mode, [triad], after);
		if (next) p *= 0.6 + onTheCharts(mode, [triad], next);
		return p;
	};

	// By the names the key has for them, as the candidates are: A# in F is the Bb offered here
	const skip = new Set([ctx.before.at(-1) ?? '', ctx.after ?? ''].map((n) => respellChord(n, key)));
	const found: Suggestion[] = [];
	for (const cand of CANDIDATES[mode]) {
		const chord = fromRoman(cand.roman, key)!;
		if (skip.has(chord)) continue;
		const own = parseChord(chord)!;
		const triad = plainRoman(cand.roman);
		const safe = cand.group === 'safe';
		let score = safe ? likely(triad) : 0.1 + likely(triad);
		let { reason } = cand;
		const { toward } = cand;

		if (toward) score += 0.3 * likely(toward) + (after === toward ? 0.6 : 0);
		if (cand.from) score *= last && cand.from.includes(last) ? 1.8 : 0.7;
		if (cand.to && after) score *= cand.to.includes(after) ? 2 : 0.7;
		// A chord's own shades after it are a small step: good to have, not the first idea
		if (!safe && last === triad && cand.reason !== 'smooth-bass' && !cand.from) score *= 0.5;
		// A bass in motion neither opens a section nor closes it, and a song ends on no question
		if (cand.reason === 'smooth-bass' && (!last || closing)) score *= 0.2;
		if (closing && kind === 'outro' && triad === home && cand.reason !== 'richer' && !safe)
			score *= 0.1;

		const settles =
			previous?.quality === 'sus4' && own.quality === '' && own.root === previous.root;
		const resolves = !own.bass && (settles || noteClass(own.root) === pulled);
		if (settles) score += 0.6;
		else if (resolves) score *= safe ? 3 : 1.5;

		const known = goingOn.by.get(triad);
		if (safe) {
			const often = last ? onTheCharts(mode, before, triad) : firstChords(mode, kind, triad);
			if (closing && triad === home) reason = 'ending';
			else if (closing && (triad === 'V' || triad === 'bVII' || triad === 'IV')) reason = 'opens';
			else if (resolves) reason = 'resolves';
			else if (known && known.matched >= (triad === home ? 3 : 2)) reason = 'known';
			else if (reason === 'family' && often >= 0.2) reason = 'often';
		}
		found.push({
			chord,
			roman: cand.roman,
			group: cand.group,
			reason,
			...(reason === 'leads-to' && toward ? { toward: fromRoman(toward, key)! } : {}),
			...(reason === 'known' ? { progression: known!.id } : {}),
			score: Math.round(score * cand.weight * 1e6) / 1e6
		});
	}
	const group = (g: SuggestionGroup) =>
		found
			.filter((s) => s.group === g)
			.sort((a, b) => b.score - a.score)
			.slice(0, limit[g]);
	return { safe: group('safe'), colourful: group('colourful'), bold: group('bold') };
}

/**
 * The question for a place in a song: the chord that starts at a beat of a section. In the middle
 * of a long chord that one is what comes before.
 */
export function contextAt(
	song: {
		key: string;
		meter: Meter;
		sections: readonly { kind: SectionKind; bars: number; chords: readonly ChordSpan[] }[];
	},
	section: number,
	beat: number
): SuggestContext {
	const { kind, bars, chords } = song.sections[section];
	const own = placeChords(chords).filter((s) => s.chord);
	const here = own.find((s) => s.start <= beat + SAME && s.start + s.beats > beat + SAME);
	const nextSection = song.sections[section + 1];
	return {
		key: keyOf(song.key),
		kind,
		before: mergeChords(own.filter((s) => s.start < beat - SAME)).map((s) => s.chord),
		bar: Math.floor(beat / beatsPerBar(song.meter) + SAME),
		bars,
		after: chordAt(chords, here ? here.start + here.beats : beat),
		next: nextSection?.chords.find((s) => s.chord)?.chord ?? ''
	};
}
