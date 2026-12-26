// Reads a WAV of 32-bit float samples, which the Blood engine writes a song in.

/** Planar stereo ([left..., right...]). Throws unless it is 48 kHz stereo in 32-bit float. */
export function readFloatWav(buf: ArrayBuffer): Float32Array {
	const v = new DataView(buf);
	const tag = (at: number) => String.fromCharCode(...new Uint8Array(buf, at, 4));
	if (buf.byteLength < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE')
		throw new Error('The song is not a WAV file.');
	let known = false;
	for (let at = 12; at + 8 <= buf.byteLength;) {
		const size = v.getUint32(at + 4, true);
		const body = at + 8;
		if (tag(at) === 'fmt ') {
			known =
				v.getUint16(body, true) === 3 &&
				v.getUint16(body + 2, true) === 2 &&
				v.getUint32(body + 4, true) === 48000 &&
				v.getUint16(body + 14, true) === 32;
		} else if (tag(at) === 'data' && known) {
			const frames = Math.floor(Math.min(size, buf.byteLength - body) / 8);
			const out = new Float32Array(2 * frames);
			for (let i = 0; i < frames; i++) {
				out[i] = v.getFloat32(body + 8 * i, true);
				out[frames + i] = v.getFloat32(body + 8 * i + 4, true);
			}
			return out;
		}
		// chunks are padded to an even size
		at = body + size + (size % 2);
	}
	throw new Error('The song is not in 48 kHz stereo float samples.');
}
