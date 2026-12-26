import { describe, expect, it } from 'vitest';
import { dbToGain } from '../../audio/sound';
import { Loudness, verdictOf } from './loudness';

describe('the level of a microphone', () => {
	it.each([
		[-70, 'silent'],
		[-40, 'quiet'],
		[-12, 'good'],
		[-0.5, 'loud']
	] as const)('%s dB is %s', (db, word) => expect(verdictOf(dbToGain(db))).toBe(word));

	it('goes by the loudest of the last seconds, not by the breath after it', () => {
		const l = new Loudness();
		l.add(dbToGain(-10), 0);
		for (let t = 0.1; t < 2.9; t += 0.1) l.add(dbToGain(-60), t);
		expect(l.verdict).toBe('good');
		for (let t = 2.9; t < 6.2; t += 0.1) l.add(dbToGain(-60), t);
		expect(l.verdict).toBe('silent');
	});

	it('remembers for longer that it was too loud', () => {
		const l = new Loudness().add(1, 0).add(dbToGain(-20), 5);
		expect(l.verdict).toBe('loud');
		expect(l.add(dbToGain(-20), 6.5).verdict).toBe('good');
	});

	it('starts anew when it is cleared', () => {
		const l = new Loudness().add(1, 0);
		l.clear();
		expect(l.peak).toBe(0);
	});
});
