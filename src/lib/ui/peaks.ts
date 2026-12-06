// Waveform peaks for the take player, and the deterministic bar silhouettes of the visualizers.

/** Resolution kept per take; the player shrinks it to as many bars as fit. */
export const PEAK_BINS = 1024;

/** The loudest |sample| of any channel in each of `bins` equal slices. */
export function computePeaks(channels: Float32Array[], bins = PEAK_BINS): Float32Array {
	const n = channels[0]?.length ?? 0;
	const out = new Float32Array(bins);
	if (!n) return out;
	for (let b = 0; b < bins; b++) {
		const start = Math.floor((b * n) / bins);
		const end = Math.max(start + 1, Math.floor(((b + 1) * n) / bins));
		let m = 0;
		for (const ch of channels) {
			for (let i = start; i < end && i < n; i++) {
				const v = ch[i] < 0 ? -ch[i] : ch[i];
				if (v > m && Number.isFinite(v)) m = v;
			}
		}
		out[b] = m;
	}
	return out;
}

/** `count` bars of 0–1 from peaks: the max of each group, scaled so the loudest bar is 1. */
export function barsFrom(peaks: Float32Array, count: number): number[] {
	const out = new Array<number>(Math.max(0, count)).fill(0);
	if (!peaks.length || count <= 0) return out;
	let top = 0;
	for (let i = 0; i < count; i++) {
		const start = Math.floor((i * peaks.length) / count);
		const end = Math.max(start + 1, Math.floor(((i + 1) * peaks.length) / count));
		let m = 0;
		for (let j = start; j < end && j < peaks.length; j++) if (peaks[j] > m) m = peaks[j];
		out[i] = m;
		if (m > top) top = m;
	}
	if (top <= 0) return out;
	// a gentle curve so quiet passages still read
	return out.map((v) => Math.pow(v / top, 0.8));
}

const cache = new Map<string, Float32Array>();
const pending = new Map<string, Promise<Float32Array>>();

/** Decodes run one at a time: a long take's PCM is hundreds of MB while it decodes. */
let decodeChain: Promise<unknown> = Promise.resolve();

/** Drop a deleted take's peaks. */
export function forgetPeaks(key: string) {
	cache.delete(key);
}

/** Decode a take's audio with Web Audio, once per key, and keep its peaks. */
export function loadPeaks(key: string, blob: Blob): Promise<Float32Array> {
	const hit = cache.get(key);
	if (hit) return Promise.resolve(hit);
	let p = pending.get(key);
	if (!p) {
		const run = async () => {
			if (typeof OfflineAudioContext === 'undefined') throw new Error('No Web Audio');
			const data = await blob.arrayBuffer();
			const ctx = new OfflineAudioContext(1, 1, 48000);
			const audio = await ctx.decodeAudioData(data);
			const channels = Array.from({ length: audio.numberOfChannels }, (_, c) =>
				audio.getChannelData(c)
			);
			const peaks = computePeaks(channels);
			cache.set(key, peaks);
			return peaks;
		};
		p = decodeChain.then(run, run);
		decodeChain = p.catch(() => {});
		pending.set(key, p);
		void p.finally(() => pending.delete(key)).catch(() => {});
	}
	return p;
}

function rand(i: number, seed: number): number {
	const x = Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453;
	return x - Math.floor(x);
}

/** A song-like row of bar heights (0.12–1), the same for the same count and seed. */
export function silhouette(count: number, seed = 7): number[] {
	return Array.from({ length: count }, (_, i) => {
		const t = count > 1 ? i / (count - 1) : 0.5;
		const envelope = 0.45 + 0.55 * Math.sin(Math.PI * (0.08 + 0.84 * t));
		const sections = 0.78 + 0.22 * Math.sin(i * 0.33 + seed);
		const texture = 0.5 + 0.5 * rand(i, seed);
		return Math.min(1, Math.max(0.12, envelope * sections * texture * 1.25));
	});
}
