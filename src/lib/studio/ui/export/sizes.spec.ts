import { expect, it } from 'vitest';
import { asset, clip, project, take, tone, track } from '../../audio/test-project';
import { encodeWav } from '../../../yue2/wav';
import { projectBytes, soundBytes } from './sizes';

it('knows a WAV to the byte, and an MP3 roughly', () => {
	const planar = new Float32Array(2 * 72000);
	expect(soundBytes(1.5, 'wav24')).toBe(encodeWav(planar, 2, 48000, 'wav24').size);
	expect(soundBytes(1.5, 'wav16')).toBe(encodeWav(planar, 2, 48000, 'wav16').size);
	expect(soundBytes(180, 'mp3')).toBeGreaterThan(4e6);
	expect(soundBytes(180, 'mp3')).toBeLessThan(7e6);
});

it('counts the sounds a project plays, takes that are not chosen too', () => {
	const [a, b, c] = [1, 2, 4].map((bytes) => ({ ...asset(tone(0.1, 100)), bytes }));
	const chosen = clip(0, 1, take(a.id));
	const p = project([track([{ ...chosen, takes: [...chosen.takes, take(b.id)] }])], [a, b, c]);
	expect(projectBytes(p)).toBe(3);
});
