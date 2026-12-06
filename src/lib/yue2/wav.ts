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

/** Peak-safe gain so the loudest sample sits at -1 dBFS when the decoder overshoots. */
export function peakNormalize(planar: Float32Array, ceiling = 0.891): Float32Array {
	let peak = 0;
	for (let i = 0; i < planar.length; i++) peak = Math.max(peak, Math.abs(planar[i]));
	if (peak <= ceiling || peak === 0) return planar;
	const g = ceiling / peak;
	const out = new Float32Array(planar.length);
	for (let i = 0; i < planar.length; i++) out[i] = planar[i] * g;
	return out;
}

/** A short fade-in against the decoder's first-millisecond click (yue-server does 10 ms). */
export function softStart(planar: Float32Array, channels: number, sampleRate: number, ms = 10) {
	const frames = planar.length / channels;
	const n = Math.min(frames, Math.round((sampleRate * ms) / 1000));
	for (let c = 0; c < channels; c++) {
		for (let i = 0; i < n; i++) planar[c * frames + i] *= i / n;
	}
}
