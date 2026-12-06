import { describe, expect, it } from 'vitest';
import { chordsOf, replaceChord } from './abc-tools';

const ABC = 'X:1\nM:4/4\nK:C\n"C" C2 E2 | "Am" A4 % "G" in a comment\n"F" F4 | "C" c4 |]\n';

describe('abc-tools', () => {
	it('ignores chords inside % comments', () => {
		expect(chordsOf(ABC).map((c) => c.chord)).toEqual(['C', 'Am', 'F']);
	});

	it('replaces every use of a chord and keeps comments', () => {
		const out = replaceChord(ABC, 'C', 'Cmaj7');
		expect(out).toContain('"Cmaj7" C2 E2');
		expect(out).toContain('"Cmaj7" c4');
		expect(out).toContain('% "G" in a comment');
	});
});
