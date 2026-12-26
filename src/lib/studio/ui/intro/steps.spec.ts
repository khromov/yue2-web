import { describe, expect, it } from 'vitest';
import type { RemoteInfo } from '../../../remote/protocol';
import { starterProject } from '../../state/starter';
import { SUNG } from './figures';
import { CHORDS, firstDownload, stepBy, STEPS, staysHere, swiped } from './steps';

describe('the steps', () => {
	it('end at both ends', () => {
		expect([stepBy(0, -1), stepBy(0, 1), stepBy(STEPS.length - 1, 1)]).toEqual([0, 1, 5]);
	});

	it('show the verse of the song that is open behind them', () => {
		const verse = starterProject().sections.find((s) => s.kind === 'verse')!;
		expect(verse.chords.slice(0, 4).map((c) => c.chord)).toEqual([...CHORDS]);
		const line = SUNG.map((s) => s.text).join(' ');
		expect(line.replaceAll('- ', '')).toBe(verse.lyrics.split('\n')[0]);
	});
});

describe('staysHere', () => {
	const server = (local?: boolean) => ({ local }) as RemoteInfo;

	it('is promised only where nothing is sent away', () => {
		expect(staysHere({ place: 'browser', server: server(false) })).toBe(true);
		expect(staysHere({ place: 'server', server: server(true) })).toBe(true);
		expect(staysHere({ place: 'server', server: server(false) })).toBe(false);
		// it hasn't said, or not yet
		expect(staysHere({ place: 'server', server: server() })).toBe(false);
		expect(staysHere({ place: 'server', server: null })).toBe(false);
	});
});

describe('firstDownload', () => {
	const of = (place: 'browser' | 'server', total: number | null) =>
		firstDownload({ place, downloads: total === null ? null : { total } });

	it('is as exact as "about" is', () => {
		expect(of('browser', 5_231_359_908)).toBe(5e9);
		expect(of('browser', 351_215_164)).toBe(350e6);
	});

	it('says nothing where nothing has to come, and the usual where it isn’t known', () => {
		expect(of('browser', 0)).toBeNull();
		expect(of('browser', null)).toBe(5e9);
		expect(of('server', null)).toBeNull();
		// the splitter still comes here
		expect(of('server', 85_034_606)).toBe(85e6);
	});
});

describe('swiped', () => {
	it('is a finger that goes sideways, far enough', () => {
		expect([swiped(-80, 10), swiped(80, -10)]).toEqual([1, -1]);
		expect([swiped(-30, 0), swiped(-80, 70), swiped(0, 200)]).toEqual([0, 0, 0]);
	});
});
