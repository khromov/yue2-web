import { describe, expect, test } from 'bun:test';
import { encodeWav } from '../../src/lib/yue2/wav';
import { readFloatWav } from '../src/float-wav';

/** 48 kHz stereo float samples, with an odd-sized chunk before them. */
function wav(samples: number[], format = 3): ArrayBuffer {
	const b = Buffer.alloc(12 + 24 + 12 + 8 + samples.length * 4);
	b.write('RIFF', 0);
	b.write('WAVEfmt ', 8);
	b.writeUInt32LE(16, 16);
	b.writeUInt16LE(format, 20);
	b.writeUInt16LE(2, 22);
	b.writeUInt32LE(48000, 24);
	b.writeUInt16LE(32, 34);
	b.write('LIST', 36);
	b.writeUInt32LE(3, 40);
	b.write('data', 48);
	b.writeUInt32LE(samples.length * 4, 52);
	samples.forEach((x, i) => b.writeFloatLE(x, 56 + 4 * i));
	return new Uint8Array(b).buffer;
}

describe('readFloatWav', () => {
	test('gives the channels one after the other, samples past 1 too', () => {
		expect([...readFloatWav(wav([0.5, -0.5, 1.5, -2, 0.25, 0]))]).toEqual([
			0.5, 1.5, 0.25, -0.5, -2, 0
		]);
	});

	test('refuses another format rather than reading noise', async () => {
		const whole = await encodeWav(new Float32Array(8), 2, 48000).arrayBuffer();
		expect(() => readFloatWav(whole)).toThrow('float');
		expect(() => readFloatWav(new ArrayBuffer(4))).toThrow('WAV');
	});
});
