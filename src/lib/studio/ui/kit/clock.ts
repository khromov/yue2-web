// What the clocks of the transport say.

import { beatsPerBar, type Meter } from '../../model';

/** "0:42.3", from an hour on "1:02:03.4"; `tenths` off for a length. */
export function timeText(seconds: number, tenths = true): string {
	const unit = tenths ? 10 : 1;
	// down, so that a clock never shows a moment that hasn't come
	const n = Math.floor(Math.max(0, Number.isFinite(seconds) ? seconds : 0) * unit + 1e-6);
	const s = Math.floor(n / unit);
	const [h, m] = [Math.floor(s / 3600), Math.floor(s / 60) % 60];
	const text = `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`;
	return tenths ? `${text}.${n % 10}` : text;
}

/** "12.3": bar 12, beat 3 of the meter; both count from 1. `beat` in quarter notes. */
export function barText(beat: number, meter: Meter): string {
	const b = Math.max(0, beat) + 1e-6;
	const bar = Math.floor(b / beatsPerBar(meter));
	const inside = Math.floor(((b - bar * beatsPerBar(meter)) * meter.unit) / 4);
	return `${bar + 1}.${inside + 1}`;
}
