// The style line as text with commas: what is left of it without the tag the caret is in, and a tag
// put where the caret is.

import { segmentAt } from '../../../ui/vocabulary';

/** Every tag of the line but the one that begins at `start`. */
export function othersThan(line: string, start: number): string[] {
	const out: string[] = [];
	let at = 0;
	for (const part of line.split(',')) {
		if (at !== start && part.trim()) out.push(part.trim());
		at += part.length + 1;
	}
	return out;
}

/** The line with a tag in place of what the caret is in, and where the caret is then. */
export function withTag(line: string, caret: number, tag: string): { line: string; at: number } {
	const { start, end } = segmentAt(line, caret);
	const after = line.slice(end);
	const last = !after.trim();
	const before = line.slice(0, start) + (start > 0 ? ' ' : '') + tag + (last ? ', ' : '');
	return { line: before + (last ? '' : after), at: before.length };
}
