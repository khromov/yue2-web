// How the built-in instruments sound, one held note at a time, computed sample by sample: no
// downloads, the same in every browser, live and in a mixdown. Written from the textbook methods
// (decaying partials, frequency modulation, a plucked delay line, filtered saws).

import { RATE } from './sound';

/** Fills the next stretch of a note, one array a channel (all of one length). */
export type Voice = (out: Float32Array[]) => void;

const TAU = 2 * Math.PI;

export const frequencyOf = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);

/** What a sample is multiplied by for the level to fall by 60 dB in this many seconds. */
const decay = (seconds: number) => 10 ** (-3 / (seconds * RATE));

const cents = (c: number) => 2 ** (c / 1200);

/** Noise that is the same every time (xorshift32), -1..1. */
function noise(seed: number): () => number {
	let s = (Math.imul(seed + 1, 0x9e3779b1) ^ 0x5bd1e995) | 1;
	return () => {
		s ^= s << 13;
		s ^= s >>> 17;
		s ^= s << 5;
		return s / 0x80000000;
	};
}

/** A 12 dB/octave filter that takes a new cutoff at any time (trapezoidal state variable). */
class Filter {
	private s1 = 0;
	private s2 = 0;
	private a1 = 0;
	private a2 = 0;
	private a3 = 0;
	private k: number;
	band = 0;
	high = 0;

	constructor(cutoff: number, q = Math.SQRT1_2) {
		this.k = 1 / q;
		this.tune(cutoff);
	}

	tune(cutoff: number) {
		const g = Math.tan((Math.PI * Math.min(cutoff, RATE * 0.45)) / RATE);
		this.a1 = 1 / (1 + g * (g + this.k));
		this.a2 = g * this.a1;
		this.a3 = g * this.a2;
	}

	/** The low-pass output; `band` and `high` are those of the same sample. */
	run(x: number): number {
		const v3 = x - this.s2;
		const v1 = this.a1 * this.s1 + this.a2 * v3;
		const v2 = this.s2 + this.a2 * this.s1 + this.a3 * v3;
		this.s1 = 2 * v1 - this.s1;
		this.s2 = 2 * v2 - this.s2;
		this.band = v1;
		this.high = x - this.k * v1 - v2;
		return v2;
	}
}

/** The step of a saw or pulse, rounded off so that it doesn't alias much (polyBLEP). */
function step(phase: number, dt: number): number {
	if (phase < dt) {
		const t = phase / dt;
		return t + t - t * t - 1;
	}
	if (phase > 1 - dt) {
		const t = (phase - 1) / dt;
		return t * t + t + t + 1;
	}
	return 0;
}

class Saw {
	constructor(
		private readonly dt: number,
		private phase = 0.5
	) {}
	/** `bend` multiplies the frequency. */
	next(bend = 1): number {
		const dt = this.dt * bend;
		this.phase += dt;
		if (this.phase >= 1) this.phase -= 1;
		return 2 * this.phase - 1 - step(this.phase, dt);
	}
}

/** A note's rise from silence, without a corner at either end. */
const rise = (i: number, frames: number) =>
	i >= frames ? 1 : 0.5 - 0.5 * Math.cos((Math.PI * i) / frames);

/**
 * A struck string: partials a little sharper than harmonic, the high ones dying first, each on
 * two strings a hair apart, one loud and short, one soft and long.
 */
export function piano(f: number, velocity: number, pitch: number): Voice {
	const stiff = 0.00025 * 2 ** ((pitch - 48) / 14);
	const long = Math.min(16, Math.max(0.7, 9 * (262 / f) ** 0.65));
	const dull = 2.3 - 0.9 * velocity + Math.max(0, (pitch - 60) / 40);
	const partials: { y1: number; y2: number; b: number; c: number }[] = [];
	const count = Math.min(16, Math.max(1, Math.floor(9000 / f)));
	let power = 0;
	const hammer = noise(pitch);
	const add = (hz: number, amp: number, t60: number) => {
		const w = (TAU * hz) / RATE;
		const r = decay(t60);
		power += (amp * amp) / 2;
		// y[-1] and y[-2] of A r^n sin(wn + phase); all in one phase they would start with a spike
		const phase = Math.PI * hammer();
		partials.push({
			y1: (amp * Math.sin(phase - w)) / r,
			y2: (amp * Math.sin(phase - 2 * w)) / (r * r),
			b: 2 * r * Math.cos(w),
			c: -r * r
		});
	};
	for (let k = 1; k <= count; k++) {
		const hz = k * f * Math.sqrt(1 + stiff * k * k);
		if (hz > 14000) break;
		// the hammer strikes at about an eighth of the string: the eighth partial is missing
		const amp = k ** -dull * (0.25 + Math.abs(Math.sin((Math.PI * k) / 7.7)));
		const t = long / (1 + 0.35 * (k - 1));
		add(hz, 0.7 * amp, t * 0.3);
		add(hz * cents(0.7), 0.3 * amp, t);
	}
	const gain = 0.13 / Math.sqrt(power);
	const felt = new Filter(500 + 2200 * velocity);
	const thump = 0.05 * velocity;
	const attack = Math.round(RATE * (0.0035 - 0.002 * velocity));
	let n = 0;
	return ([out]) => {
		out.fill(0);
		for (const p of partials) {
			let { y1, y2 } = p;
			const { b, c } = p;
			for (let i = 0; i < out.length; i++) {
				const y = b * y1 + c * y2;
				y2 = y1;
				y1 = y;
				out[i] += y;
			}
			p.y1 = y1;
			p.y2 = y2;
		}
		for (let i = 0; i < out.length; i++, n++) {
			out[i] *= gain;
			if (n < 4800) {
				out[i] += felt.run(hammer()) * thump * Math.exp(-n / 700);
				if (n < attack) out[i] *= rise(n, attack);
			}
		}
	};
}

/** A tine and its tone bar, by frequency modulation; the two sides sway against each other. */
export function electricPiano(f: number, velocity: number): Voice {
	const w = (TAU * f) / RATE;
	const tine = Math.max(1, Math.min(14, Math.floor(8000 / f)));
	const long = Math.min(9, Math.max(1, 5 * (262 / f) ** 0.5));
	const body = decay(long);
	const bark = decay(long * 0.35);
	const ping = decay(0.35);
	let a = 0.2;
	let index = 0.25 + 1.5 * velocity;
	let b = 0.05 * (0.3 + velocity);
	let n = 0;
	return ([left, right]) => {
		for (let i = 0; i < left.length; i++, n++) {
			const p = w * n;
			const x =
				(a * Math.sin(p + index * Math.sin(p)) + b * Math.sin(p + 0.8 * Math.sin(tine * p))) *
				rise(n, 72);
			const sway = 0.12 * Math.sin((TAU * 4.4 * n) / RATE);
			left[i] = x * (1 + sway);
			right[i] = x * (1 - sway);
			a *= body;
			index *= bark;
			b *= ping;
		}
	};
}

/** A round bass: the string's first partial, and a saw whose filter closes after the pluck. */
export function bass(f: number, velocity: number): Voice {
	const saw = new Saw(f / RATE);
	const filter = new Filter(f, 0.9);
	const fall = decay(6);
	const low = f * 2.2;
	let open = f * (3 + 9 * velocity) + 200;
	const close = decay(0.9);
	const w = (TAU * f) / RATE;
	let a = 0.3;
	let n = 0;
	return ([out]) => {
		for (let i = 0; i < out.length; i++, n++) {
			if (n % 32 === 0) filter.tune(low + open);
			out[i] = (0.55 * filter.run(saw.next()) + 0.65 * Math.sin(w * n)) * a * rise(n, 150);
			a *= fall;
			open *= close;
		}
	};
}

/** Saws a few cents apart on each side, held for as long as the note is. */
function ensemble(
	f: number,
	detune: readonly (readonly number[])[],
	o: {
		gain: number;
		attack: number;
		cutoff: number;
		/** How far the filter moves, 0..1, and how often a second. */
		sweep: number;
		sway: number;
		/** Cents of vibrato, which comes in after the attack. */
		vibrato: number;
		/** Of a sine at the note itself. */
		body: number;
	}
): Voice {
	// Started apart, always the same way: together they would begin with a beat
	const start = noise(Math.round(f));
	const sides = detune.map((d) => ({
		saws: d.map((c) => new Saw((f * cents(c)) / RATE, 0.5 + 0.49 * start())),
		filter: new Filter(o.cutoff),
		thin: new Filter(Math.min(f * 0.5, 400))
	}));
	const attack = Math.round(o.attack * RATE);
	const w = (TAU * f) / RATE;
	const each = o.gain / Math.sqrt(detune[0].length);
	let n = 0;
	return (out) => {
		const from = n;
		sides.forEach(({ saws, filter, thin }, side) => {
			const ch = out[side];
			n = from;
			let bend = 1;
			for (let i = 0; i < ch.length; i++, n++) {
				if (n % 32 === 0) {
					const t = n / RATE;
					const come = Math.min(1, t / (o.attack + 0.5));
					bend = cents(o.vibrato * come * Math.sin(TAU * (5.1 + 0.3 * side) * t));
					filter.tune(o.cutoff * (1 + o.sweep * Math.sin(TAU * o.sway * t + side)));
				}
				let x = 0;
				for (const s of saws) x += s.next(bend);
				thin.run(filter.run(x));
				ch[i] = (each * thin.high + o.body * Math.sin(w * n)) * rise(n, attack);
			}
		});
	};
}

export function pad(f: number, velocity: number): Voice {
	return ensemble(
		f,
		[
			[-6, 4],
			[7, -3]
		],
		{
			// prettier-ignore
			gain: 0.13,
			attack: 0.28,
			cutoff: 500 + f + 900 * velocity,
			sweep: 0.25,
			sway: 0.17,
			vibrato: 0,
			body: 0.05
		}
	);
}

export function strings(f: number, velocity: number): Voice {
	return ensemble(
		f,
		[
			[-9, 2, 8],
			[10, -1, -7]
		],
		{
			// prettier-ignore
			gain: 0.12,
			attack: 0.1,
			cutoff: 1400 + f + 2000 * velocity,
			sweep: 0.05,
			sway: 0.3,
			vibrato: 7,
			body: 0.02
		}
	);
}

/** One saw and one an octave of colour above it, a filter that opens on the attack. */
export function lead(f: number, velocity: number): Voice {
	const a = new Saw(f / RATE);
	const b = new Saw((f * cents(6)) / RATE, 0.2);
	const filter = new Filter(1000, 1.1);
	const w = (TAU * f) / RATE;
	const open = 1200 + 3200 * velocity;
	let n = 0;
	return ([out]) => {
		let bend = 1;
		for (let i = 0; i < out.length; i++, n++) {
			if (n % 32 === 0) {
				const t = n / RATE;
				filter.tune(700 + 1.5 * f + open * (0.35 + 0.65 * Math.exp(-t / 0.18)));
				bend = cents(9 * Math.min(1, Math.max(0, t - 0.25) / 0.4) * Math.sin(TAU * 5.4 * t));
			}
			const x = 0.6 * a.next(bend) + 0.4 * b.next(bend);
			out[i] = (0.17 * filter.run(x) + 0.06 * Math.sin(w * n)) * rise(n, 240);
		}
	};
}

/**
 * A plucked string: a burst of noise going round a delay line as long as the note's period, duller
 * and weaker each time. The delays of the damping and of the all-pass that tunes it are counted in.
 */
export function guitar(f: number, velocity: number, pitch: number): Voice {
	const w = (TAU * f) / RATE;
	const t60 = Math.min(7, Math.max(0.8, 5.5 * (147 / f) ** 0.5));
	const damp = Math.min(0.5, 0.18 + 0.1 * (f / 330));
	const damping = Math.atan2(damp * Math.sin(w), 1 - damp + damp * Math.cos(w)) / w;
	const loss = Math.hypot(1 - damp + damp * Math.cos(w), damp * Math.sin(w));
	const keep = Math.min(0.99999, 10 ** (-3 / (f * t60)) / loss);
	const period = RATE / f - damping;
	const length = Math.floor(period - 0.3);
	const rest = period - length; // 0.3..1.3 samples, by an all-pass
	const c = Math.sin(((1 - rest) * w) / 2) / Math.sin(((1 + rest) * w) / 2);

	const line = new Float64Array(length);
	const pluck = noise(pitch * 7);
	const soft = new Filter(700 + 3800 * velocity);
	for (let i = 0; i < 200; i++) soft.run(pluck());
	const raw = Array.from({ length }, () => soft.run(pluck()));
	// plucked near the bridge: every so many partials are missing
	const at = Math.max(1, Math.round(length * 0.18));
	let mean = 0;
	for (let i = 0; i < length; i++) {
		line[i] = raw[i] - 0.85 * raw[(i - at + length) % length];
		mean += line[i] / length;
	}
	let power = 0;
	for (let i = 0; i < length; i++) {
		line[i] -= mean;
		power += line[i] ** 2 / length;
	}
	const gain = 0.13 / Math.sqrt(power);
	const body = new Filter(190, 1.6);
	let i0 = 0;
	let x1 = 0;
	let ax = 0;
	let ay = 0;
	let n = 0;
	return ([out]) => {
		for (let i = 0; i < out.length; i++, n++) {
			const x = line[i0];
			const y = keep * ((1 - damp) * x + damp * x1);
			x1 = x;
			const tuned = c * (y - ay) + ax;
			ax = y;
			ay = tuned;
			line[i0] = tuned;
			if (++i0 === length) i0 = 0;
			body.run(x);
			out[i] = gain * (x + 0.5 * body.band) * rise(n, 48);
		}
	};
}

// ------------------------------------------------------------------------------------ drums

const METAL = [2.0, 3.0, 4.16, 5.43, 6.79, 8.21];

/** One hit of the kit, by its number in General MIDI. */
export function drum(pitch: number, velocity: number): Voice {
	const hiss = noise(pitch * 31);
	const v = velocity;
	let n = 0;
	const each =
		(sample: (t: number, n: number) => number, pan = 0): Voice =>
		([left, right]) => {
			for (let i = 0; i < left.length; i++, n++) {
				const x = sample(n / RATE, n);
				left[i] = x * (1 - pan);
				right[i] = x * (1 + pan);
			}
		};
	/** A tone that falls to its pitch, as a struck skin does. */
	const skin = (hz: number, drop: number, fall: number) => (t: number) =>
		Math.sin(TAU * (hz * t + drop * fall * (1 - Math.exp(-t / fall))));
	const metal = (hz: number) => {
		const phases = METAL.map((_, i) => i * 0.13);
		return () => {
			let x = 0;
			for (let i = 0; i < METAL.length; i++) {
				phases[i] = (phases[i] + (hz * METAL[i]) / RATE) % 1;
				x += phases[i] < 0.5 ? 1 : -1;
			}
			return x / METAL.length;
		};
	};
	const cymbal = (hz: number, cut: number, ring: number, gain: number, pan: number, tone = 0.6) => {
		const plate = metal(hz);
		const f = new Filter(cut, 0.8);
		return each((t, i) => {
			f.run(tone * plate() + (1 - tone) * hiss());
			const fall = 0.7 * Math.exp(-t / ring) + 0.3 * Math.exp(-t / (ring * 0.2));
			return gain * f.high * fall * rise(i, 24);
		}, pan);
	};

	switch (pitch) {
		case 35:
		case 36: {
			const boom = skin(pitch === 35 ? 46 : 51, 170, 0.028);
			const tick = new Filter(3500);
			return each(
				(t, i) =>
					(0.62 * boom(t) * Math.exp(-t / 0.13) +
						0.25 * v * tick.run(hiss()) * Math.exp(-t / 0.004)) *
					rise(i, 24)
			);
		}
		case 37: {
			const wood = new Filter(1750, 6);
			return each(
				(t, i) =>
					(wood.run(hiss() * Math.exp(-t / 0.004)) +
						1.2 * wood.band +
						0.2 * Math.sin(TAU * 480 * t)) *
					0.5 *
					Math.exp(-t / 0.03) *
					rise(i, 12)
			);
		}
		case 38:
		case 40: {
			const low = skin(pitch === 38 ? 182 : 205, 60, 0.02);
			const high = skin(pitch === 38 ? 331 : 356, 70, 0.015);
			const wires = new Filter(1500, 0.6);
			return each((t, i) => {
				wires.run(hiss());
				const skinned = 0.34 * low(t) * Math.exp(-t / 0.075) + 0.16 * high(t) * Math.exp(-t / 0.05);
				return (skinned + 0.26 * wires.high * Math.exp(-t / (0.05 + 0.05 * v))) * rise(i, 18);
			});
		}
		case 39: {
			const hands = new Filter(1250, 1.4);
			return each((t, i) => {
				hands.run(hiss());
				// three or four hands that never quite meet, then the room
				const burst = t < 0.03 ? Math.exp(-(t % 0.0103) / 0.0035) : Math.exp(-(t - 0.03) / 0.07);
				return 0.75 * hands.band * burst * rise(i, 24);
			});
		}
		case 41:
		case 43:
		case 45:
		case 47:
		case 48:
		case 50: {
			const i0 = [41, 43, 45, 47, 48, 50].indexOf(pitch);
			const hz = [74, 88, 104, 122, 142, 166][i0];
			const tone = skin(hz, hz * 0.9, 0.035);
			const slap = new Filter(1800);
			return each(
				(t, i) =>
					(0.5 * tone(t) * Math.exp(-t / (0.2 - 0.015 * i0)) +
						0.12 * slap.run(hiss()) * Math.exp(-t / 0.012)) *
					rise(i, 24),
				0.3 - 0.12 * i0
			);
		}
		case 42:
		case 44:
			return cymbal(410, 7500, pitch === 42 ? 0.035 : 0.05, 0.4, 0.2);
		case 46:
			return cymbal(410, 7000, 0.24, 0.36, 0.2);
		case 49:
		case 57:
			return cymbal(pitch === 49 ? 290 : 330, 4200, 0.62, 0.42, pitch === 49 ? -0.3 : 0.35, 0.35);
		case 51:
		case 59:
			return cymbal(520, 5200, 0.45, 0.24, 0.3, 0.8);
		case 53: {
			const bell = [1, 1.52, 2.44];
			return each(
				(t, i) =>
					bell.reduce((x, r, k) => x + Math.sin(TAU * 820 * r * t) / (k + 1), 0) *
					0.12 *
					Math.exp(-t / 0.35) *
					rise(i, 12),
				0.3
			);
		}
		case 54:
			return cymbal(900, 8000, 0.09, 0.32, -0.2, 0.5);
		case 56: {
			const cow = new Filter(1500, 1.5);
			let [a, b] = [0, 0];
			return each((t, i) => {
				a = (a + 542 / RATE) % 1;
				b = (b + 805 / RATE) % 1;
				cow.run((a < 0.5 ? 0.3 : -0.3) + (b < 0.5 ? 0.3 : -0.3));
				return 0.6 * cow.band * Math.exp(-t / 0.09) * rise(i, 24);
			}, -0.1);
		}
		case 69:
		case 70:
		case 82: {
			const grains = new Filter(6000, 0.8);
			return each((t, i) => {
				grains.run(hiss());
				return 0.22 * grains.high * Math.exp(-t / 0.045) * rise(i, 700);
			}, -0.25);
		}
		default: {
			// a number the kit has no piece for: a soft wooden knock at about its place
			const hz = 300 + 25 * (Math.min(87, Math.max(27, pitch)) - 27);
			return each((t, i) => 0.3 * Math.sin(TAU * hz * t) * Math.exp(-t / 0.05) * rise(i, 48));
		}
	}
}
