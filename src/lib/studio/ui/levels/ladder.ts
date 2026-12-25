// The kit's meter runs evenly from -60 dB to 0. Beside a fader stand the fader's own marks, where the
// 12 dB below 0 take a third of the way: a level has to stand at its mark there as well, or a song with
// room to spare looks full and is turned down for nothing.

import type { Level } from '../../audio/meters';
import { dbToGain, gainToDb } from '../../audio/sound';
import { faderPosition } from '../kit/taper';

/** The level the meter shows as high as the fader has this one. */
const moved = (gain: number) => dbToGain(60 * (faderPosition(gainToDb(gain)) - 1));

/** For LevelMeter beside a Fader. Above 0 dB it has room too, so its lamp for "too loud" is not lit. */
export const besideFader = ({ rms, peak }: Level): Level => ({
	rms: moved(rms),
	peak: moved(peak)
});
