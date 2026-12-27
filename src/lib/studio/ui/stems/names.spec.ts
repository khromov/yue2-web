import { expect, it } from 'vitest';
import { nameEnds, shortName } from './names';

it('cuts a name for a key in its middle when it is long', () => {
	expect(shortName('Fortepiano')).toBe('Fortepiano');
	expect(shortName('Backing vocals, high')).toBe('Backing…s, high');
	expect(shortName('Backing vocals, low')).not.toBe(shortName('Backing vocals, high'));
	expect(shortName('The bass from the rehearsal').length).toBeLessThanOrEqual(16);
});

it('keeps the end of a long name apart, and all of it is still there', () => {
	expect(nameEnds('Vocals')).toEqual(['Vocals', '']);
	expect(nameEnds('Backing vocals, high')).toEqual(['Backing vocal', 's, high']);
	expect(nameEnds('Backing vocals, high').join('')).toBe('Backing vocals, high');
});
