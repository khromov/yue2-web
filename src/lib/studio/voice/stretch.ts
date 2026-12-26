// Speech made longer, shorter, higher and lower by its own periods (PSOLA): the voice is taken apart
// where each vibration of it begins, and its pieces are laid down again closer or wider, some of them
// twice or not at all. What makes it that person's voice stays where it is. Our own, for one voice:
// music wants another way (analysis/stretch.ts).

/** Where a moment of the result comes from: straight on from one knot to the next. */
export interface Knot {
	/** Seconds in the result, and in the speech. */
	out: number;
	src: number;
	/** Silence up to the next one. */
	rest?: boolean;
}

/** Where each period begins; every 5 ms where the voice has none. In frames. */
export interface Marks {
	at: number[];
	period: number[];
	voiced: boolean[];
}

const UNVOICED = 0.005;
/** Two periods this much alike are of one voice. */
const ALIKE = 0.5;

export const hertz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** `pitch`: MIDI, NaN for none, one value every `hop` seconds. It may be off by a little. */
export function marksOf(
	sound: Float32Array,
	rate: number,
	pitch: Float32Array,
	hop: number
): Marks {
	const marks: Marks = { at: [], period: [], voiced: [] };
	const low = dull(sound, rate);
	const step = Math.round(UNVOICED * rate);
	const put = (at: number, period: number, voiced: boolean) => {
		marks.at.push(at);
		marks.period.push(period);
		marks.voiced.push(voiced);
	};
	let n = 0;
	let last = -1;
	while (n < sound.length) {
		const midi = pitch[Math.min(pitch.length - 1, Math.round(n / rate / hop))];
		const period = midi > 0 ? rate / hertz(midi) : 0;
		if (period && last < 0) {
			// its first: the strongest place in a period and a bit
			let best = n;
			for (let i = n; i < Math.min(sound.length, n + 1.2 * period); i++)
				if (low[i] > low[best]) best = i;
			if (likeness(low, best, best + Math.round(period), period) >= ALIKE) {
				put(best, period, true);
				last = best;
				n = Math.round(best + period);
				continue;
			}
		} else if (period) {
			// the place about a period on where it looks most like the last one
			const reach = Math.round(period * 0.18);
			let best = -Infinity;
			let at = n;
			for (let d = -reach; d <= reach; d++) {
				const like = likeness(low, last, n + d, period) * (1 - (0.15 * Math.abs(d)) / reach);
				if (like > best) {
					best = like;
					at = n + d;
				}
			}
			if (best >= ALIKE) {
				if (at <= last) at = Math.round(last + period);
				put(at, period, true);
				last = at;
				n = Math.round(at + period);
				continue;
			}
		}
		put(n, step, false);
		last = -1;
		n += step;
	}
	return marks;
}

/** How alike the periods around two places are: 1 for the same, whatever their loudness. */
function likeness(x: Float32Array, a: number, b: number, period: number): number {
	const half = Math.round(period / 2);
	let both = 0;
	let ea = 1e-9;
	let eb = 1e-9;
	for (let i = -half; i <= half; i += 2) {
		const u = x[a + i] ?? 0;
		const v = x[b + i] ?? 0;
		both += u * v;
		ea += u * u;
		eb += v * v;
	}
	return both / Math.sqrt(ea * eb);
}

/** Without its brightness, by which one period differs from the next. */
function dull(x: Float32Array, rate: number): Float32Array {
	const out = new Float32Array(x.length);
	const a = 1 - Math.exp((-2 * Math.PI * 900) / rate);
	let one = 0;
	let two = 0;
	for (let i = 0; i < x.length; i++) {
		one += a * (x[i] - one);
		two += a * (one - two);
		out[i] = two;
	}
	return out;
}

/**
 * The speech with its moments where `knots` puts them, `seconds` long. `want` gives the pitch wanted
 * at a moment of the result (MIDI, NaN: as it is). Where neither time nor pitch changes, by more than
 * `still` semitones, the samples come back as they were.
 */
export function stretchVoice(
	sound: Float32Array,
	rate: number,
	marks: Marks,
	knots: readonly Knot[],
	want: ((seconds: number) => number) | null,
	seconds: number,
	still = 0.02
): Float32Array<ArrayBuffer> {
	const out = new Float32Array(Math.ceil(seconds * rate));
	const weights = new Float32Array(out.length);
	if (!marks.at.length || knots.length < 2) return out;
	const { at, period, voiced } = marks;
	const noise = evenNoise();
	const end = Math.min(seconds, knots[knots.length - 1].out);
	let k = 0;
	let j = 0;
	let last = -1;
	let fresh = true;
	for (let t = knots[0].out; t < end;) {
		while (k + 2 < knots.length && knots[k + 1].out <= t) k++;
		const a = knots[k];
		const b = knots[k + 1];
		if (a.rest) {
			t = b.out + 1e-6;
			fresh = true;
			continue;
		}
		const pace = (b.src - a.src) / Math.max(1e-6, b.out - a.out);
		const src = (a.src + pace * (t - a.out)) * rate;
		while (j + 1 < at.length && Math.abs(at[j + 1] - src) <= Math.abs(at[j] - src)) j++;
		while (j > 0 && Math.abs(at[j - 1] - src) < Math.abs(at[j] - src)) j--;
		if (fresh) {
			// a period is laid where it begins, which is a little after where the speech does
			fresh = false;
			if (at[j] > src && pace > 0) {
				t += (at[j] - src) / rate / pace;
				continue;
			}
		}
		const steady = Math.abs(pace - 1) < 0.002;
		// at its own pace the next period is the next one, though another is as near by a hair
		const next = last + 1;
		if (steady && last >= 0 && next < at.length && Math.abs(at[next] - src) < 0.8 * period[next])
			j = next;

		const own = period[j];
		const midi = want && voiced[j] ? want(t) : NaN;
		const asked = midi > 0 ? rate / hertz(midi) : own;
		const before = j ? at[j] - at[j - 1] : own;
		const after = j + 1 < at.length ? at[j + 1] - at[j] : own;
		let from = at[j];
		let step: number;
		let left: number;
		let right: number;
		if (steady && j !== last && Math.abs(12 * Math.log2(own / asked)) < still) {
			step = right = after;
			left = before;
		} else if (voiced[j]) {
			// one period over and over is a machine: its neighbours take turns with it
			if (pace < 0.8) {
				const other = j + Math.round((noise() - 0.5) * 3);
				if (voiced[other] && Math.abs(period[other] / own - 1) < 0.1) from = at[other];
			}
			step = asked;
			left = right = Math.round(Math.min(own, Math.max(step, own * 0.75)));
		} else {
			// breath and hiss: longer pieces from about here and never the same twice, or it buzzes
			step = 0.007 * rate;
			left = right = Math.round(step);
			if (!steady) from = Math.round(src + (noise() - 0.5) * 0.012 * rate);
		}
		last = j;
		const to = Math.round(t * rate);
		for (let i = -left; i <= right; i++) {
			const x = sound[from + i];
			if (x === undefined || to + i < 0 || to + i >= out.length) continue;
			const g = 0.5 + 0.5 * Math.cos((Math.PI * i) / (i < 0 ? left : right));
			out[to + i] += g * x;
			weights[to + i] += g;
		}
		t = (to + Math.max(1, Math.round(step))) / rate;
	}
	for (let i = 0; i < out.length; i++) if (weights[i] > 1) out[i] /= weights[i];
	return out;
}

/** 0..1, the same ones every time: the same line is the same sound. */
function evenNoise(): () => number {
	let seed = 1;
	return () => (seed = (seed * 48271) % 2147483647) / 2147483647;
}

/** Seconds between two values of loudnessOf(). */
export const LOUD_STEP = 0.005;

/** How loud the voice is, dB every 5 ms, by what is between 300 and 3000 Hz: a vowel, not a hiss. */
export function loudnessOf(sound: Float32Array, rate: number): Float32Array {
	const step = Math.round(LOUD_STEP * rate);
	const high = 1 - Math.exp((-2 * Math.PI * 3000) / rate);
	const low = 1 - Math.exp((-2 * Math.PI * 300) / rate);
	const energy = new Float32Array(Math.floor(sound.length / step));
	let one = 0;
	let two = 0;
	let under = 0;
	for (let i = 0; i < energy.length * step; i++) {
		one += high * (sound[i] - one);
		two += high * (one - two);
		under += low * (two - under);
		energy[Math.floor(i / step)] += (two - under) ** 2 / step;
	}
	return energy.map((_, i) => {
		const near = energy.subarray(Math.max(0, i - 2), i + 3);
		return 10 * Math.log10(near.reduce((a, b) => a + b, 0) / near.length + 1e-7);
	});
}
