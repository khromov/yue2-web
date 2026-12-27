// A mix into its stems with one of the networks: everything around the network (net.ts), which
// itself only turns the spectra of one window into the spectra of its stems.
//
// The networks run at 44.1 kHz. What they don't see (above about 20 kHz) and what they leave over
// goes to the stem `other`, which is made as the mix minus all the rest: so the stems always add up
// to the mix, and the network's own idea of `other` isn't needed.
//
// A Blood server does the same in C++ (blood/ggmlengine/lib/separate.h): what changes here changes there.

import type { StemKind } from '../model';
import type { NetSpec } from './catalog';
import { OverlapAdd, planWindows } from './overlap';
import {
	StreamResampler,
	filterFromNet,
	filterToNet,
	resampleInto,
	resampledLength,
	type Stretch
} from './resample';
import { Stft } from './stft';

/** One window: its spectra, [channel][bin][frame], and its samples, [channel][sample]. */
export interface NetInput {
	re: Float32Array;
	im: Float32Array;
	audio: Float32Array;
}

/** What the network makes of it: the same for every stem, one after the other in its own order. */
export interface NetOutput {
	re: Float32Array;
	im: Float32Array;
	/** Of a network with a waveform branch. */
	wave: Float32Array | null;
}

export interface StemNet {
	/** Reads `input` until it resolves: the caller leaves it alone that long. */
	run(input: NetInput): Promise<NetOutput>;
}

export interface Stem {
	kind: StemKind;
	/** Planar stereo at 48 kHz, as long as the mix. */
	audio: Float32Array;
}

export interface SeparateOptions {
	onWindow?: (done: number, total: number) => void;
	/** Also return the network's own `other`: to measure what the stems leave over. */
	ownOther?: boolean;
}

/** Below this (-100 dB) a window holds nothing to split. */
const SILENCE = 1e-5;

function stretch(audio: Float32Array): Stretch {
	const n = audio.length / 2;
	return { start: 0, left: audio.subarray(0, n), right: audio.subarray(n) };
}

function peakOf(...channels: Float32Array[]): number {
	let peak = 0;
	for (const c of channels) {
		for (let i = 0; i < c.length; i++) {
			const x = Math.abs(c[i]);
			if (x > peak) peak = x;
		}
	}
	return peak;
}

/** What the network gets is (sound - offset) / scale. */
function levelFor(spec: NetSpec, mix: Stretch): { offset: number; scale: number } {
	const { left, right } = mix;
	const n = left.length;
	// raw music may go beyond full scale, which this kind never met in training
	if (!spec.waveform) return { offset: 0, scale: Math.max(1, peakOf(left, right)) };
	let sum = 0;
	for (let i = 0; i < n; i++) sum += left[i] + right[i];
	const offset = sum / (2 * n);
	let squares = 0;
	for (let i = 0; i < n; i++) squares += ((left[i] + right[i]) / 2 - offset) ** 2;
	return { offset, scale: 1e-5 + Math.sqrt(squares / Math.max(1, n - 1)) };
}

/**
 * `mix`: planar stereo at 48 kHz. It is used up: the array comes back as the stem `other`. Holds
 * one window of everything besides the results.
 */
export async function separate(
	net: StemNet,
	spec: NetSpec,
	mix: Float32Array,
	{ onWindow, ownOther = false }: SeparateOptions = {}
): Promise<{ stems: Stem[]; ownOther: Float32Array | null }> {
	const source = stretch(mix);
	const length = source.left.length;
	const { segment, waveform } = spec;
	const stft = new Stft(spec.stft, segment);
	const { offset, scale } = levelFor(spec, source);

	const made = spec.order
		.map((kind, index) => ({ kind, index, audio: new Float32Array(0) }))
		.filter((s) => ownOther || s.kind !== 'other');
	const writers = made.map((s) => {
		s.audio = new Float32Array(mix.length);
		return new StreamResampler(filterFromNet(), stretch(s.audio));
	});

	const netLength = resampledLength(filterToNet(), length);
	const windows = planWindows(netLength, segment);
	let left: Float32Array | null = null;
	const overlap = new OverlapAdd(2 * made.length, segment, netLength, (signal, block) => {
		// a stem's channels come one after the other
		if (left) {
			writers[signal >> 1].push(left, block);
			left = null;
		} else left = block;
	});

	// Two of them: the next window is prepared while the network reads this one
	const inputs = Array.from({ length: Math.min(2, windows.length) }, () => ({
		re: new Float32Array(stft.size),
		im: new Float32Array(stft.size),
		audio: new Float32Array(2 * segment)
	}));

	/** The window's input, or null when there is nothing to hear in it. */
	const prepare = (w: number): NetInput | null => {
		const input = inputs[w % 2];
		const window = { ...stretch(input.audio), start: windows[w] };
		resampleInto(filterToNet(), source, window);
		if (peakOf(input.audio) < SILENCE) return null;
		for (let i = 0; i < input.audio.length; i++) input.audio[i] = (input.audio[i] - offset) / scale;
		stft.forward(window.left, window.right, input.re, input.im);
		return input;
	};

	const l = new Float32Array(segment);
	const r = new Float32Array(segment);
	const collect = (w: number, out: NetOutput | null) => {
		overlap.begin(windows[w]);
		if (!out) return;
		made.forEach(({ kind, index }, s) => {
			stft.inverse(out.re, out.im, index * stft.size, l, r);
			const wave = waveform ? out.wave : null;
			const at = index * 2 * segment;
			let sum = 0;
			for (let i = 0; i < segment; i++) {
				l[i] = (l[i] + (wave ? wave[at + i] : 0)) * scale;
				r[i] = (r[i] + (wave ? wave[at + segment + i] : 0)) * scale;
				sum += l[i] + r[i];
			}
			if (!Number.isFinite(sum)) {
				throw new Error(`The splitter gave broken numbers for ${kind} on this GPU.`);
			}
			overlap.add(2 * s, l);
			overlap.add(2 * s + 1, r);
		});
	};

	onWindow?.(0, windows.length);
	let input = windows.length ? prepare(0) : null;
	let before: NetOutput | null = null;
	for (let w = 0; w < windows.length; w++) {
		const running = input ? net.run(input) : Promise.resolve(null);
		running.catch(() => {}); // it is awaited below, unless something here fails first
		// let it reach the GPU, which then works while the rest is done here
		await new Promise((r) => setTimeout(r));
		if (w > 0) {
			collect(w - 1, before);
			onWindow?.(w, windows.length);
		}
		input = w + 1 < windows.length ? prepare(w + 1) : null;
		before = await running;
	}
	if (windows.length) {
		collect(windows.length - 1, before);
		overlap.finish();
		for (const writer of writers) writer.finish();
		onWindow?.(windows.length, windows.length);
	}

	const stems = made.filter((s) => s.kind !== 'other');
	for (const { audio } of stems) {
		for (let i = 0; i < mix.length; i++) mix[i] -= audio[i];
	}
	return {
		stems: [
			...stems.map(({ kind, audio }) => ({ kind, audio })),
			{ kind: 'other' as const, audio: mix }
		],
		ownOther: made.find((s) => s.kind === 'other')?.audio ?? null
	};
}
