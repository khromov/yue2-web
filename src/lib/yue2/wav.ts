// WAV encoding of planar float audio.

export type WavFormat = 'wav16' | 'wav24';

/** Encode planar audio ([ch0..., ch1...]) as interleaved PCM WAV. */
export function encodeWav(
	planar: Float32Array,
	channels: number,
	sampleRate: number,
	format: WavFormat = 'wav24'
): Blob {
	const frames = Math.floor(planar.length / channels);
	const bytesPerSample = format === 'wav16' ? 2 : 3;
	const dataBytes = frames * channels * bytesPerSample;
	const buf = new ArrayBuffer(44 + dataBytes);
	const v = new DataView(buf);
	const str = (at: number, s: string) => {
		for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i));
	};
	str(0, 'RIFF');
	v.setUint32(4, 36 + dataBytes, true);
	str(8, 'WAVE');
	str(12, 'fmt ');
	v.setUint32(16, 16, true);
	v.setUint16(20, 1, true); // PCM
	v.setUint16(22, channels, true);
	v.setUint32(24, sampleRate, true);
	v.setUint32(28, sampleRate * channels * bytesPerSample, true);
	v.setUint16(32, channels * bytesPerSample, true);
	v.setUint16(34, bytesPerSample * 8, true);
	str(36, 'data');
	v.setUint32(40, dataBytes, true);
	const out = new Uint8Array(buf);
	let at = 44;
	const max = format === 'wav16' ? 32767 : 8388607;
	for (let i = 0; i < frames; i++) {
		for (let c = 0; c < channels; c++) {
			const x = Math.max(-1, Math.min(1, planar[c * frames + i]));
			const q = Math.round(x * max);
			out[at++] = q & 0xff;
			out[at++] = (q >> 8) & 0xff;
			if (bytesPerSample === 3) out[at++] = (q >> 16) & 0xff;
		}
	}
	return new Blob([buf], { type: 'audio/wav' });
}

/**
 * yue2.cpp's audio_normalize (src/audio-io.h): scale so the (1 - peakClip / 1e6) percentile of
 * |sample| reaches full scale and hard-clip the rest (default: the top 0.001 % clip). Non-finite
 * samples are zeroed first, as its wav_sanitize does. In place.
 */
export function normalizeAudio(audio: Float32Array, peakClip = 10): Float32Array {
	const n = audio.length;
	if (n === 0) return audio;
	for (let i = 0; i < n; i++) if (!Number.isFinite(audio[i])) audio[i] = 0;
	const clip = Math.max(0, Math.min(999, peakClip));
	const idx = Math.floor((n - 1) * (1 - clip / 1e6));
	const ref = nthAbs(audio, idx);
	if (ref < 1e-6) return audio;
	const gain = Math.fround(1 / ref);
	for (let i = 0; i < n; i++) {
		const v = Math.fround(audio[i] * gain);
		audio[i] = v > 1 ? 1 : v < -1 ? -1 : v;
	}
	return audio;
}

/** The idx-th smallest |x| (0-based), like std::nth_element, without sorting the copy fully. */
function nthAbs(x: Float32Array, idx: number): number {
	// Histogram on the float bits of |x| (monotonic for non-negative floats), then refine
	const bits = new Uint32Array(Float32Array.from(x, Math.abs).buffer);
	let lo = 0;
	let hi = 0x7f800000; // +Inf: every finite |x| is below
	let k = idx;
	let pool: Uint32Array = bits;
	for (let pass = 0; pass < 4 && hi - lo > 1; pass++) {
		const buckets = 4096;
		const width = Math.max(1, Math.ceil((hi - lo) / buckets));
		const counts = new Uint32Array(buckets);
		for (const b of pool) if (b >= lo && b < hi) counts[Math.floor((b - lo) / width)]++;
		let acc = 0;
		let bucket = 0;
		while (bucket < buckets && acc + counts[bucket] <= k) acc += counts[bucket++];
		k -= acc;
		const nlo = lo + bucket * width;
		const nhi = Math.min(hi, nlo + width);
		pool = pool.filter((b) => b >= nlo && b < nhi);
		lo = nlo;
		hi = nhi;
		if (pool.length <= 4096) break;
	}
	const rest = Array.from(pool).sort((a, b) => a - b);
	return new Float32Array(Uint32Array.of(rest[Math.min(k, rest.length - 1)]).buffer)[0];
}

/** A short fade-in against the decoder's first-millisecond click (yue-server does 10 ms). */
export function softStart(planar: Float32Array, channels: number, sampleRate: number, ms = 10) {
	const frames = planar.length / channels;
	const n = Math.min(frames, Math.round((sampleRate * ms) / 1000));
	for (let c = 0; c < channels; c++) {
		for (let i = 0; i < n; i++) planar[c * frames + i] *= i / n;
	}
}
