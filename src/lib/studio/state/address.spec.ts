import { expect, it } from 'vitest';
import { readAddress, writeAddress } from './address';

it('reads the tab and the project, and none where it names none that there is', () => {
	expect(readAddress('?mock&tab=stems&project=a-1')).toEqual({ tab: 'stems', project: 'a-1' });
	expect(readAddress('')).toEqual({ tab: null, project: null });
	expect(readAddress('?tab=kitchen&project=')).toEqual({ tab: null, project: null });
});

it('changes its own words and leaves the others as they were typed', () => {
	expect(writeAddress('?mock&remote=http%3A%2F%2Flocalhost', { tab: 'levels', project: 'x' })).toBe(
		'?mock&remote=http%3A%2F%2Flocalhost&project=x&tab=levels'
	);
	expect(writeAddress('?tab=levels&project=x', { tab: 'song', project: null })).toBe('');
	expect(readAddress(writeAddress('?mock', { tab: 'record', project: 'y' }))).toEqual({
		tab: 'record',
		project: 'y'
	});
});
