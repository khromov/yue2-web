// Makes billboard.ts. Not part of the app: run it by hand on the unpacked "salami_chords" archive
// of the McGill Billboard annotations (CC0; the citation is in what it writes):
//   bun src/lib/studio/theory/billboard.build.ts <McGill-Billboard folder> > …/billboard.ts

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { SectionKind } from '../model';
import { noteClass } from './notes';
import type { Mode } from './keys';

/** A song that rocks between two chords all along counts for a change this often, not fifty times. */
const MAX_PER_SONG = 4;
/** Fewer songs than this say nothing about a context (one chord before, two before). */
const MIN_SONGS = [8, 12];
const MIN_PERCENT = 3;

const KINDS: Record<string, SectionKind> = {
	intro: 'intro',
	verse: 'verse',
	'pre-chorus': 'pre-chorus',
	prechorus: 'pre-chorus',
	'pre chorus': 'pre-chorus',
	chorus: 'chorus',
	refrain: 'chorus',
	bridge: 'bridge',
	solo: 'lead',
	instrumental: 'interlude',
	interlude: 'interlude',
	outro: 'outro',
	coda: 'outro',
	fadeout: 'outro',
	ending: 'outro'
};
const STEPS = ['I', 'bII', 'II', 'bIII', 'III', 'IV', '#IV', 'V', 'bVI', 'VI', 'bVII', 'VII'];

interface Row {
	songs: Set<string>;
	chords: Map<string, number>;
}
type Counts = Map<string, Row>;

/** How often the song being read has had each change. */
let had = new Map<string, number>();

function count(to: Counts, song: string, context: string, chord: string) {
	const change = `${context}>${chord}`;
	const times = (had.get(change) ?? 0) + 1;
	had.set(change, times);
	if (times > MAX_PER_SONG) return;
	const row = to.get(context) ?? { songs: new Set(), chords: new Map() };
	row.songs.add(song);
	row.chords.set(chord, (row.chords.get(chord) ?? 0) + 1);
	to.set(context, row);
}

/** "D:min7/b3" over a tonic as a triad's numeral; a suspended chord counts as the plain one. */
function triad(name: string, tonic: number): string {
	const [root, quality] = name.split(':');
	const step = STEPS[(noteClass(root)! - tonic + 12) % 12];
	if (quality.startsWith('min')) return step.toLowerCase();
	if (/^h?dim/.test(quality)) return step.toLowerCase() + '°';
	return quality.startsWith('aug') ? step + '+' : step;
}

const folder = process.argv[2];
const seen = new Set<string>();
const songs: Record<Mode, number> = { major: 0, minor: 0 };
const next: Record<Mode, Counts> = { major: new Map(), minor: new Map() };
const start: Record<Mode, Counts> = { major: new Map(), minor: new Map() };
const end: Record<Mode, Counts> = { major: new Map(), minor: new Map() };

for (const id of readdirSync(folder).sort()) {
	const lines = readFileSync(join(folder, id, 'salami_chords.txt'), 'utf8').split(/\r?\n/);
	const song = lines.filter((l) => /^# (title|artist):/.test(l)).join('\n');
	if (seen.has(song)) continue; // on the chart in several weeks
	seen.add(song);
	had = new Map();

	let tonic: number | null = null;
	const home = { I: 0, i: 0 };
	const sections: { kind: SectionKind | undefined; chords: string[] }[] = [];
	for (const line of lines) {
		if (line.startsWith('# tonic:')) tonic = noteClass(line.slice(8).trim());
		const text = line.split('\t')[1];
		if (line.startsWith('#') || !text) continue;
		const label = /^(?:[A-Z]'*, )?([a-z][a-z -]+?)(?: (?:one|two|three|four|five|a|b))?,/.exec(
			text
		);
		if (label || !sections.length) sections.push({ kind: KINDS[label?.[1] ?? ''], chords: [] });
		if (tonic === null) continue;
		const { chords } = sections.at(-1)!;
		for (const [name] of text.matchAll(/[A-G][#b]*:[^\s|,]+/g)) {
			const chord = triad(name, tonic);
			if (chord === 'I' || chord === 'i') home[chord]++;
			if (chords.at(-1) !== chord) chords.push(chord);
		}
	}
	// The annotations name the tonic, not the mode: the commoner chord on it decides
	const mode = home.i > home.I ? 'minor' : 'major';
	songs[mode]++;
	for (const { kind, chords } of sections) {
		if (!chords.length) continue;
		if (kind) {
			count(start[mode], song, `start ${kind}`, chords[0]);
			count(end[mode], song, `end ${kind}`, chords.at(-1)!);
		}
		for (let i = 1; i < chords.length; i++) {
			count(next[mode], song, chords[i - 1], chords[i]);
			if (i > 1) count(next[mode], song, `${chords[i - 2]} ${chords[i - 1]}`, chords[i]);
		}
	}
}

function table(counts: Counts, order = 1): string {
	const total = (row: Row) => [...row.chords.values()].reduce((a, b) => a + b, 0);
	return [...counts]
		.filter(([, row]) => row.songs.size >= MIN_SONGS[order - 1])
		.sort(([, x], [, y]) => total(y) - total(x))
		.map(([context, row]) => {
			const shares = [...row.chords]
				.map(([chord, n]) => [chord, Math.round((100 * n) / total(row))] as const)
				.filter(([, share]) => share >= MIN_PERCENT)
				.sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1));
			return `'${context.replace(/^(start|end) /, '')}': '${shares.flat().join(' ')}'`;
		})
		.join(',\n');
}

const pairs = (counts: Counts, order: number) =>
	table(new Map([...counts].filter(([context]) => context.split(' ').length === order)), order);
const tables = (mode: Mode) =>
	`{ next: {${pairs(next[mode], 1)}, ${pairs(next[mode], 2)}}, start: {${table(start[mode])}}, end: {${table(end[mode])}} }`;

console.log(`// Made by billboard.build.ts: don't edit.
//
// Which chord follows which in ${songs.major} songs in major and ${songs.minor} in minor of the American
// charts, 1958 to 1991. Counted from the McGill Billboard annotations
// (https://ddmal.ca/research/The_McGill_Billboard_Project_(Chord_Analysis_Dataset)/), which are
// free to use (CC0); their authors ask to be cited:
//   John Ashley Burgoyne, Jonathan Wild and Ichiro Fujinaga, "An Expert Ground Truth Set for Audio
//   Chord Recognition and Music Analysis", Proc. 12th ISMIR Conference, 2011, pp. 633-638.
//
// Triads as roman numerals (keys.ts), each followed by its share in percent. The rows of \`next\`
// are for the chord before, or for the two before; \`start\` and \`end\` for a section's first and last.

import type { Mode } from './keys';

type Rows = Partial<Record<string, string>>;

export const BILLBOARD: Record<Mode, { next: Rows; start: Rows; end: Rows }> = {
	major: ${tables('major')},
	minor: ${tables('minor')}
};`);
