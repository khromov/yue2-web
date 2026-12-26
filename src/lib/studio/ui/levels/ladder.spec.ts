import { expect, it } from 'vitest';
import { meterPosition } from '../../audio/meters';
import { dbToGain } from '../../audio/sound';
import { faderPosition, MARKS } from '../kit/taper';
import { besideFader } from './ladder';

it('stands at the mark of its level beside a fader', () => {
	for (const db of [...MARKS, -12.4, -3]) {
		const { rms, peak } = besideFader({ rms: dbToGain(db), peak: dbToGain(db) });
		expect(meterPosition(peak)).toBeCloseTo(faderPosition(db), 6);
		expect(meterPosition(rms)).toBeCloseTo(faderPosition(db), 6);
	}
	// what has 12 dB to spare is in the middle, not at the top
	expect(meterPosition(besideFader({ rms: 0, peak: dbToGain(-12) }).peak)).toBeCloseTo(0.5, 6);
	expect(meterPosition(besideFader({ rms: 0, peak: 0 }).rms)).toBe(0);
});
