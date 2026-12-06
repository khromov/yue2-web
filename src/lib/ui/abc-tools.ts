// Small ABC helpers for the score editor: chord symbols, header fields.

const HEADER = /^\s*[A-Za-z]:/;

/** A line without its % comment (a % inside a quoted chord or annotation is kept). */
function stripComment(line: string): string {
	let quoted = false;
	for (let i = 0; i < line.length; i++) {
		if (line[i] === '"') quoted = !quoted;
		else if (line[i] === '%' && !quoted && line[i - 1] !== '\\') return line.slice(0, i);
	}
	return line;
}

/** Is this a music line (not a header, lyric `w:` line or comment)? */
function isMusicLine(line: string): boolean {
	return !!line.trim() && !HEADER.test(line) && !line.trimStart().startsWith('%');
}

/** A quoted string is a chord symbol unless it starts with an annotation placement mark. */
const QUOTED = /"([^"]*)"/g;
const isChord = (s: string) => /^[A-G]/.test(s) && !/^[\^_<>@]/.test(s);

export interface ChordUse {
	chord: string;
	count: number;
	/** Index of its first use, to list chords in the order the song meets them. */
	first: number;
}

export function chordsOf(abc: string): ChordUse[] {
	const uses = new Map<string, ChordUse>();
	let n = 0;
	for (const line of abc.split('\n')) {
		if (!isMusicLine(line)) continue;
		for (const m of stripComment(line).matchAll(QUOTED)) {
			if (!isChord(m[1])) continue;
			const u = uses.get(m[1]);
			if (u) u.count++;
			else uses.set(m[1], { chord: m[1], count: 1, first: n });
			n++;
		}
	}
	return [...uses.values()].sort((a, b) => a.first - b.first);
}

/** Replace every use of one chord symbol (music lines only). */
export function replaceChord(abc: string, from: string, to: string): string {
	return abc
		.split('\n')
		.map((line) =>
			isMusicLine(line)
				? (() => {
						const code = stripComment(line);
						const fixed = code.replace(QUOTED, (all, inner: string) =>
							inner === from ? `"${to}"` : all
						);
						return fixed + line.slice(code.length);
					})()
				: line
		)
		.join('\n');
}

/** The chord symbols in order of appearance, one entry per bar line segment (for a progression view). */
export function progression(abc: string, maxBars = 64): string[][] {
	const bars: string[][] = [];
	for (const line of abc.split('\n')) {
		if (!isMusicLine(line)) continue;
		for (const seg of stripComment(line).split(/\|+:?|:\|/)) {
			const chords = [...seg.matchAll(QUOTED)].map((m) => m[1]).filter(isChord);
			if (chords.length) bars.push(chords);
			if (bars.length >= maxBars) return bars;
		}
	}
	return bars;
}

export function headerField(abc: string, field: string): string {
	const m = abc.match(new RegExp(`^\\s*${field}:\\s*(.*)$`, 'm'));
	return m ? m[1].trim() : '';
}
