// Lyrics that keep time: each line's syllables against the lines it has to go with, and against the
// bars of its section. Results are numbers and codes; the words for them are the editor's.

import {
	beatsPerBar,
	type Meter,
	type Note,
	type Project,
	type Section,
	type SectionKind
} from '../model';
import {
	countLine,
	detectLanguages,
	insideBrackets,
	withoutTags,
	type Lang,
	type SungWord
} from './syllables';

// ----------------------------------------------------------------------- lines against lines

/** Sections sung to the same kind of line: a bridge is measured with the verses. */
export type LineGroup = Exclude<SectionKind, 'bridge'>;

export type LengthCode = 'too-short' | 'slightly-short' | 'fits' | 'slightly-long' | 'too-long';

export interface LyricLine {
	/** Which row of section.lyrics it is, from 0; blank rows and rows of tags are left out here. */
	row: number;
	text: string;
	lang: Lang;
	/** Syllables outside (round brackets), and inside them. */
	sung: number;
	aside: number;
	words: SungWord[];
	group: LineGroup;
	/** The group's usual length: the median of its lines. */
	usual: number;
	/** sung - usual; 0 for a line all in brackets. */
	difference: number;
	/**
	 * What the line answers to more closely than the whole group: the same line of the other verses,
	 * or every other line where long and short ones take turns. null: nothing does.
	 */
	partner: number | null;
	/** By whichever of the two it is nearer to; null for a line all in brackets. */
	code: LengthCode | null;
}

export interface GroupLength {
	group: LineGroup;
	lines: number;
	usual: number;
}

export function groupOf(kind: SectionKind): LineGroup {
	return kind === 'bridge' ? 'verse' : kind;
}

/**
 * Section names that may stand in pasted lyrics, in the three languages. The Swedish "brygga" most
 * often leads into the chorus and "stick" is the bridge; where somebody means the bridge by it, its
 * lines are measured by themselves, which does the verse no harm.
 */
const NAMED: [string, LineGroup][] = [
	['pre-? ?chorus(?:es)?|(?:för|pre-?)refräng(?:en|er)?|bryggan?', 'pre-chorus'],
	['(?:перед|пред|пре)-?приспів[уи]?', 'pre-chorus'],
	['post-? ?chorus(?:es)?|(?:efter|post-?)refräng(?:en|er)?|пост-?приспів[уи]?', 'post-chorus'],
	['chorus(?:es)?|refrain|hook|\\p{L}*refräng(?:en|er|erna)?|приспів[уи]?|рефрен', 'chorus'],
	['verses?|vers(?:en|er)?|strof(?:en)?|куплет[уи]?|строфа', 'verse'],
	['bridge|middle ?(?:8|eight)|stick(?:et)?|бр[иі]дж|місток', 'verse']
];
/** Only as the first word: a "guitar intro" is a cue. */
const NAMED_FIRST: [string, LineGroup][] = [
	['intro|inledning|вступ|інтро', 'intro'],
	['outro|coda|ending|avslutning|slut|аутро|кода|кінцівка|фінал', 'outro']
];
const names = (list: [string, LineGroup][], before: string) =>
	list.map(([words, group]): [RegExp, LineGroup] => [
		new RegExp(`${before}(?:${words})(?!\\p{L})`, 'u'),
		group
	]);
const NAMES = [...names(NAMED, '(?<!\\p{L})'), ...names(NAMED_FIRST, '^')];
/** Before a section's name these make a cue of it: "break after the chorus", "guitar hook". */
const NOT_SUNG = new RegExp(
	'(?<!\\p{L})(?:(?:instrumental|break|build|guitar|piano|synth|drum|sax|gitarr|інструментал|програш|гітар)' +
		'|(?:solo|drop|riff|bass|organ|strings|to|into|after|before|until|no|without|end|till|efter' +
		'|före|innan|utan|mellan|соло|до|після|перед|без)(?!\\p{L}))',
	'u'
);

/**
 * The group a [tag] opens inside a section's text ("[Final Chorus]", "[Vers 2]", "[Приспів]"); null
 * for a cue ([Instrumental], [Break], [Guitar solo]), after which the group before goes on.
 */
export function groupOfTag(tag: string): LineGroup | null {
	const name = tag
		.normalize('NFC')
		.toLowerCase()
		.replace(/^\[\s*|\s*\]$/g, '');
	let first: { at: number; group: LineGroup } | null = null;
	for (const [pattern, group] of NAMES) {
		const at = name.search(pattern);
		if (at >= 0 && (!first || at < first.at)) first = { at, group };
	}
	return first && !NOT_SUNG.test(name.slice(0, first.at)) ? first.group : null;
}

const median = (values: readonly number[]): number => {
	if (!values.length) return 0;
	const sorted = [...values].sort((a, b) => a - b);
	const half = sorted.length >> 1;
	return sorted.length % 2 ? sorted[half] : Math.round((sorted[half - 1] + sorted[half]) / 2);
};

/** A syllable more or less is sung without a thought; a third of the line is another melody. */
function lengthCode(count: number, usual: number): LengthCode {
	const off = count - usual;
	if (Math.abs(off) <= Math.max(1, usual * 0.15)) return 'fits';
	const far = Math.abs(off) > Math.max(3, usual * 0.35);
	if (off > 0) return far ? 'too-long' : 'slightly-long';
	return far ? 'too-short' : 'slightly-short';
}

const plain = (text: string) =>
	text
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();

/** Long, short, long, short: what the lines of this one's turn have; null without such a pattern. */
function turnLength(counts: readonly number[], index: number): number | null {
	if (counts.length < 4) return null;
	const turns = [0, 1].map((t) => counts.filter((_, i) => i % 2 === t));
	const usual = turns.map(median);
	const steady = turns.every((turn, t) => turn.every((n) => Math.abs(n - usual[t]) <= 1));
	return steady && Math.abs(usual[0] - usual[1]) > 1 ? usual[index % 2] : null;
}

type LyricSection = Pick<Section, 'id' | 'kind' | 'lyrics'>;

/** Every sung line of the sections, counted and measured against its group. */
export function compareLines(
	sections: readonly LyricSection[],
	lang: Lang | null = null
): { sections: { sectionId: string; lines: LyricLine[] }[]; groups: GroupLength[] } {
	const rows = sections.flatMap((s) => {
		let group = groupOf(s.kind);
		const texts = s.lyrics.split('\n');
		const inside = insideBrackets(texts);
		return texts.flatMap((text, row) => {
			for (const [tag] of text.matchAll(/\[[^\]]*\]/g)) group = groupOfTag(tag) ?? group;
			return withoutTags(text).trim()
				? [{ section: s, row, text, group, inside: inside[row] }]
				: [];
		});
	});
	const langs = lang ? rows.map(() => lang) : detectLanguages(rows.map((r) => withoutTags(r.text)));
	const counted = rows.map((r, i) => ({ ...r, ...countLine(r.text, langs[i], r.inside) }));

	const usual = new Map<LineGroup, GroupLength>();
	for (const group of new Set(counted.map((l) => l.group))) {
		const counts = counted.filter((l) => l.group === group && l.sung).map((l) => l.sung);
		usual.set(group, { group, lines: counts.length, usual: median(counts) });
	}

	const sung = sections.map((s) => counted.filter((l) => l.section === s && l.sung));
	const partnerOf = (line: (typeof counted)[number]): number | null => {
		const s = sections.indexOf(line.section);
		const place = sung[s].indexOf(line);
		// The same words again (a chorus) say nothing about their length
		const twins = sung
			.filter((_, i) => i !== s && sections[i].kind === line.section.kind)
			.flatMap((lines) => lines[place] ?? [])
			.filter((l) => l.group === line.group && plain(l.text) !== plain(line.text));
		if (twins.length) return median(twins.map((l) => l.sung));
		return turnLength(
			sung[s].map((l) => l.sung),
			place
		);
	};

	const measured = (l: (typeof counted)[number]): LyricLine => {
		const whole = usual.get(l.group)!.usual;
		const partner = l.sung ? partnerOf(l) : null;
		const nearest =
			partner !== null && Math.abs(l.sung - partner) < Math.abs(l.sung - whole) ? partner : whole;
		return {
			row: l.row,
			text: l.text,
			lang: l.lang,
			sung: l.sung,
			aside: l.aside,
			words: l.words,
			group: l.group,
			usual: whole,
			difference: l.sung ? l.sung - whole : 0,
			partner,
			code: l.sung ? lengthCode(l.sung, nearest) : null
		};
	};
	return {
		sections: sections.map((s) => ({
			sectionId: s.id,
			lines: counted.filter((l) => l.section === s).map(measured)
		})),
		groups: [...usual.values()]
	};
}

// ----------------------------------------------------------------------- lines against bars

/** How long singing takes, in quarter notes. */
export interface Pace {
	/** One syllable. */
	syllable: number;
	/** What a line's end takes on top: the last note held a little, and air. */
	breath: number;
}

/**
 * The pace assumed where no tune is written: an eighth note a syllable between 80 and 130 BPM.
 * Slower songs mix in sixteenths and faster ones quarters, so that a syllable stays between 0.23 and
 * 0.38 s. The scores the model writes agree: one note a syllable, in verses 0.3 to 0.4 s each with
 * the held ones, at 74 to 108 BPM and at 146. This is the pace a line needs, not the one it must
 * have: choruses often take twice the time. A style line that asks for rap gets sixteenths, down to
 * 0.14 s.
 */
export function paceOf(tempo: number, style = ''): Pace {
	const beats = (seconds: number) => (seconds * tempo) / 60;
	const breath = Math.max(0.5, beats(0.3));
	if (/\brap(?:s|ped|pers?)?\b/i.test(style))
		return { syllable: Math.max(0.25, beats(0.14)), breath };
	const eighth = 0.5 * (tempo < 80 ? tempo / 80 : Math.max(1, tempo / 130));
	return { syllable: Math.min(1, Math.max(0.25, eighth)), breath };
}

export function beatsNeeded(syllables: number, pace: Pace): number {
	return syllables ? syllables * pace.syllable + pace.breath : 0;
}

/**
 * `short`: words for a small part of the room only; the rest is held notes or the band alone.
 */
export type FitCode = 'fits' | 'slightly-long' | 'too-long' | 'short';

export interface LineFit {
	row: number;
	syllables: number;
	/**
	 * Quarter notes from the section's start where the line begins, and how many it has there. A tune
	 * may run past the section's end; what lies there is no room.
	 */
	start: number;
	room: number;
	/** Quarter notes it takes: at the pace assumed, or as its notes have it. */
	needs: number;
	/** Notes of the written tune that fall to it; null without a tune. */
	notes: number | null;
	/** Where each syllable falls, in quarter notes from the section's start. */
	beats: number[];
	code: FitCode;
}

export interface SectionFit {
	/** What it was measured by: the written tune, or the pace assumed. */
	by: 'melody' | 'pace';
	code: FitCode;
	/** Quarter notes the section has and its lines take together. */
	room: number;
	needs: number;
	/**
	 * Bars it has, the fewest its lines go into, and how many would suit them: `now` where it fits,
	 * fewer where it is short, more where the bars are what is missing.
	 */
	bars: { now: number; least: number; suit: number };
	lines: LineFit[];
}

/** Below this part of its room a line is lost in it. */
const SPARSE = 0.2;
/** A line this much over its room can be hurried. */
const HURRIED = 1.3;

function fitCode(needs: number, room: number): FitCode {
	const full = needs / room;
	if (full > HURRIED) return 'too-long';
	if (full > 1 + 1e-6) return 'slightly-long';
	return full < SPARSE ? 'short' : 'fits';
}

interface Slot {
	start: number;
	length: number;
}

const inTurn = (lengths: readonly number[]): Slot[] => {
	let start = 0;
	return lengths.map((length) => ({ start: (start += length) - length, length }));
};

/** Whether half a bar is whole beats: in 4/4 and 6/8, not in 3/4. */
const halves = (barBeats: number, beat: number) => (barBeats / 2) % beat === 0;

/** Too few beats for all: short lines keep what they need, the long ones share the rest alike. */
function squeeze(needs: readonly number[], room: number): number[] {
	let left = room;
	let share = 0;
	const sorted = [...needs].sort((a, b) => a - b);
	for (const [i, need] of sorted.entries()) {
		share = left / (sorted.length - i);
		if (need > share) break;
		left -= need;
	}
	return needs.map((need) => Math.min(need, share));
}

/**
 * Where lines that take `needs` quarter notes go in so many bars: all alike, on phrases of 4, 2, 1
 * or half a bar, where that holds the longest; else each on whole bars of its own, on half bars, on
 * beats, on eighths, wherever they all find room first; else one right after the other, and
 * overfull only if the section is. What is left over stays at the end. `beat`: quarter notes from beat to beat.
 */
export function layOut(needs: readonly number[], bars: number, barBeats: number, beat = 1): Slot[] {
	const n = needs.length;
	if (!n) return [];
	const half = halves(barBeats, beat) ? [0.5] : [];
	const alike = [4, 2, 1, ...half].find(
		(p) => p * n <= bars && needs.every((need) => need <= p * barBeats + 1e-6)
	);
	if (alike !== undefined) return inTurn(needs.map(() => alike * barBeats));

	const room = bars * barBeats;
	const on = (grid: number) =>
		needs.map((need) => Math.max(1, Math.ceil(need / grid - 1e-6)) * grid);
	const whole = on(barBeats);
	const even = whole.map((l) =>
		l > 2 * barBeats ? Math.ceil(l / 2 / barBeats) * 2 * barBeats : l
	);
	const own = [even, whole, ...half.map((h) => on(h * barBeats)), on(beat), on(0.5)].find(
		(lengths) => lengths.reduce((a, b) => a + b, 0) <= room + 1e-6
	);
	return inTurn(own ?? squeeze(needs, room));
}

const roundUpBars = (bars: number) =>
	bars <= 1 ? 1 : bars <= 2 ? 2 : Math.ceil(bars / 4 - 1e-6) * 4;

/**
 * The bars that suit lines: whole ones for each, half of one for a call of a word or two, with a
 * tenth to spare, and together a number songs are made of.
 */
function suitingBars(needs: readonly number[], barBeats: number, beat: number): [number, number] {
	const smallest = halves(barBeats, beat) ? 0.5 : 1;
	const own = needs.map((need) => {
		const bars = (need * 1.1) / barBeats;
		return bars <= smallest ? smallest : Math.ceil(bars - 1e-6);
	});
	const sum = Math.ceil(own.reduce((a, b) => a + b, 0));
	return [sum, roundUpBars(sum)];
}

/** Syllables of a line one after the other from its start, hurried if the room is too small. */
function atPace(count: number, slot: Slot, pace: Pace): number[] {
	const step = Math.min(pace.syllable, slot.length / (count + pace.breath / pace.syllable));
	return Array.from({ length: count }, (_, i) => slot.start + i * step);
}

/**
 * Which notes of a tune fall to which line: runs of notes as long as the lines, parted where the
 * tune rests or holds. Returns the first note of every line, and the number of notes at the end.
 */
export function notesToLines(starts: readonly number[], syllables: readonly number[]): number[] {
	const notes = starts.length;
	const gaps = starts.slice(1).map((s, i) => s - starts[i]);
	const usualGap = Math.max(1e-3, [...gaps].sort((a, b) => a - b)[gaps.length >> 1] ?? 1);
	// Parting two notes as close as any costs two syllables' misfit; the longer the tune waits
	// between them the cheaper, and a long rest inside a line is worse than a syllable too many
	const parting = (at: number) =>
		at === 0 || at === notes ? 2 : 2 - Math.min(3, Math.max(0, Math.log2(gaps[at - 1] / usualGap)));

	// A syllable over several notes is everyday, two on one note are not
	const misfit = (count: number, line: number) => {
		const spare = count - (syllables[line] ?? 0);
		return spare < 0 ? -1.5 * spare : spare;
	};

	let cost = Array.from({ length: notes + 1 }, (_, end) => misfit(end, 0));
	const cameFrom: number[][] = [];
	for (let line = 1; line < syllables.length; line++) {
		const next = new Array<number>(notes + 1).fill(Infinity);
		const from = new Array<number>(notes + 1).fill(0);
		for (let cut = 0; cut <= notes; cut++) {
			const before = cost[cut] + parting(cut);
			for (let end = cut; end <= notes; end++) {
				const c = before + misfit(end - cut, line);
				if (c < next[end]) {
					next[end] = c;
					from[end] = cut;
				}
			}
		}
		cameFrom.push(from);
		cost = next;
	}
	const cuts = [notes];
	for (let line = cameFrom.length - 1; line >= 0; line--) cuts.unshift(cameFrom[line][cuts[0]]);
	return [0, ...cuts];
}

/** More notes than syllables is a syllable held over several; fewer and somebody has to hurry. */
function melodyCode(syllables: number, notes: number): FitCode {
	const over = syllables - notes;
	if (over > Math.max(1, notes * 0.2)) return 'too-long';
	if (over > 0) return 'slightly-long';
	return notes > syllables * 1.6 + 1 ? 'short' : 'fits';
}

/** Quarter notes closer than this are the same moment. */
const SAME = 1e-3;

/** Notes that begin past the section's end are not sung in it, whatever words fall to them. */
function tuneCode(own: readonly Note[], room: number, syllables: number): FitCode {
	const sung = own.filter((n) => n.start < room - SAME).length;
	const code = melodyCode(syllables, sung);
	return sung < own.length && code !== 'too-long' ? 'slightly-long' : code;
}

function fitMelody(
	counts: readonly { row: number; syllables: number }[],
	melody: readonly Note[],
	room: number
): LineFit[] {
	const sorted = [...melody].sort((a, b) => a.start - b.start);
	// Notes struck together are one to sing
	const tune = sorted.filter((n, i) => i === 0 || n.start - sorted[i - 1].start > SAME);
	const cuts = notesToLines(
		tune.map((n) => n.start),
		counts.map((c) => c.syllables)
	);
	const startOf = (note: number) => tune[note]?.start ?? room;
	return counts.map(({ row, syllables }, i) => {
		const own = tune.slice(cuts[i], cuts[i + 1]);
		const start = startOf(cuts[i]);
		const last = own.at(-1);
		return {
			row,
			syllables,
			start,
			room: Math.max(0, Math.min(startOf(cuts[i + 1]), room) - start),
			needs: last ? last.start + last.length - start : 0,
			notes: own.length,
			beats: Array.from({ length: syllables }, (_, s) =>
				own.length
					? own[syllables > own.length ? Math.floor((s * own.length) / syllables) : s].start
					: start
			),
			code: tuneCode(own, room, syllables)
		};
	});
}

const WORST: FitCode[] = ['too-long', 'slightly-long'];

/**
 * A section's lines against its bars; null when nothing is sung in it. What is in brackets takes no
 * time of its own, unless the whole section is.
 */
export function fitSection(
	section: Pick<Section, 'bars' | 'melody'>,
	lines: readonly Pick<LyricLine, 'row' | 'sung' | 'aside'>[],
	meter: Meter,
	pace: Pace
): SectionFit | null {
	const allAside = lines.every((l) => !l.sung);
	const counts = lines
		.map((l) => ({ row: l.row, syllables: allAside ? l.aside : l.sung }))
		.filter((l) => l.syllables);
	if (!counts.length) return null;

	const barBeats = beatsPerBar(meter);
	// 6/8 goes in dotted quarters
	const beat = meter.unit === 4 ? 1 : meter.beats % 3 ? 0.5 : 1.5;
	const room = section.bars * barBeats;
	const needs = counts.map((c) => beatsNeeded(c.syllables, pace));
	const total = needs.reduce((a, b) => a + b, 0);

	if (section.melody.length) {
		const fits = fitMelody(counts, section.melody, room);
		// To where the last note begins: held over the end it rings on into the next section
		const last = Math.max(...section.melody.map((n) => n.start));
		const least = Math.max(1, Math.floor((last + SAME) / barBeats) + 1);
		return {
			by: 'melody',
			code:
				WORST.find((code) => fits.some((l) => l.code === code)) ??
				(fits.every((l) => l.code === 'short') ? 'short' : 'fits'),
			room,
			needs: fits.reduce((sum, l) => sum + l.needs, 0),
			bars: {
				now: section.bars,
				least,
				suit: least > section.bars ? roundUpBars(least) : section.bars
			},
			lines: fits
		};
	}

	const slots = layOut(needs, section.bars, barBeats, beat);
	const fits = counts.map(({ row, syllables }, i): LineFit => ({
		row,
		syllables,
		start: slots[i].start,
		room: slots[i].length,
		needs: needs[i],
		notes: null,
		beats: atPace(syllables, slots[i], pace),
		code: fitCode(needs[i], slots[i].length)
	}));
	const [bare, suiting] = suitingBars(needs, barBeats, beat);
	const fewer = suiting < section.bars ? suiting : bare;
	let code = WORST.find((c) => fits.some((l) => l.code === c)) ?? 'fits';
	// Short only where fewer bars would do: one word in one bar is as it should be
	if (code === 'fits' && total < SPARSE * room && fewer < section.bars) code = 'short';
	return {
		by: 'pace',
		code,
		room,
		needs: total,
		bars: {
			now: section.bars,
			least: Math.max(1, Math.ceil(total / barBeats - 1e-6)),
			suit: code === 'fits' ? section.bars : code === 'short' ? fewer : suiting
		},
		lines: fits
	};
}

// ----------------------------------------------------------------------- the whole song

export interface SectionLyrics {
	sectionId: string;
	lines: LyricLine[];
	/** null: nothing is sung in it. */
	fit: SectionFit | null;
}

export interface LyricsReport {
	sections: SectionLyrics[];
	groups: GroupLength[];
}

/** Both measures for every section of a project, in its order. `lang` null: every line tells. */
export function measureLyrics(
	p: Pick<Project, 'sections' | 'meter' | 'tempo' | 'style'>,
	options: { lang?: Lang | null; pace?: Pace } = {}
): LyricsReport {
	const compared = compareLines(p.sections, options.lang ?? null);
	const pace = options.pace ?? paceOf(p.tempo, p.style);
	return {
		sections: p.sections.map((s, i) => {
			const { lines } = compared.sections[i];
			return { sectionId: s.id, lines, fit: fitSection(s, lines, p.meter, pace) };
		}),
		groups: compared.groups
	};
}
