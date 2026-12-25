// A take downloads as an MP3, encoded only on the click (mock engine: no GPU needed), and the
// browser decodes it back to the take's audio.
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { FRAME_SAMPLES, readFrameHeader, scanFrames } from '../src/lib/mp3/mpeg';
import { started } from './started';

/** Samples per channel the encoder takes at a time (encode.ts): its seams are checked. */
const CHUNK = FRAME_SAMPLES * 64;

test('Download MP3 encodes the take on demand and saves a 48 kHz stereo MP3', async ({ page }) => {
	test.setTimeout(180_000);
	const errors: string[] = [];
	page.on('pageerror', (e) => errors.push(e.message));

	await page.goto('/quick?mock');
	await started(page);
	// the engine picker is Pro mode's
	await page.getByRole('radio', { name: 'Pro' }).click();
	await expect(page.getByRole('radio', { name: 'Mock' })).toBeChecked();
	await page.getByRole('radio', { name: 'Simple' }).click();
	await page.getByRole('button', { name: 'Make the song' }).click();
	await expect(page.getByRole('heading', { name: 'Done' })).toBeVisible({ timeout: 120_000 });
	const take = page.locator('article.take').first();
	const [m, s] = (await take.locator('.len').innerText()).split(':').map(Number);
	const seconds = m * 60 + s;
	expect(seconds).toBeGreaterThan(0);

	// nothing was encoded when the take was made
	expect(page.workers().some((w) => w.url().includes('mp3.worker'))).toBe(false);

	const [download] = await Promise.all([
		page.waitForEvent('download', { timeout: 60_000 }),
		take.getByRole('button', { name: 'Download MP3' }).click()
	]);
	const wav = take.getByRole('link', { name: 'Download WAV' });
	const wavName = await wav.getAttribute('download');
	expect(download.suggestedFilename()).toBe(wavName!.replace(/\.wav$/, '.mp3'));
	const mp3 = new Uint8Array(await readFile(await download.path()));
	// made and saved: the button now offers the kept MP3, and screen readers heard so
	const save = take.getByRole('button', { name: 'Save MP3' });
	await expect(save).toBeVisible();
	await expect(take.getByRole('status')).toHaveText('MP3 saved');

	// an ID3v2 tag, then MPEG-1 Layer III frames: the Xing frame, then the audio
	expect(String.fromCharCode(...mp3.subarray(0, 3))).toBe('ID3');
	const tagSize = 10 + ((mp3[6] << 21) | (mp3[7] << 14) | (mp3[8] << 7) | mp3[9]);
	const audio = mp3.subarray(tagSize);
	expect([audio[0], audio[1] & 0xe0]).toEqual([0xff, 0xe0]);
	const xing = readFrameHeader(audio, 0)!;
	expect(String.fromCharCode(...audio.subarray(36, 40))).toBe('Xing');
	const frames = new DataView(audio.buffer, audio.byteOffset).getUint32(36 + 8);
	const stream = audio.subarray(xing.length);
	const offsets = scanFrames(stream);
	expect(offsets).toHaveLength(frames);
	const first = readFrameHeader(stream, 0)!;
	expect([first.sampleRate, first.channels]).toEqual([48000, 2]);

	// as long as the take (its card rounds to the second), and a plausible size for that length
	expect(Math.abs((frames * FRAME_SAMPLES) / 48000 - seconds)).toBeLessThanOrEqual(0.6);
	expect(mp3.length).toBeGreaterThan(seconds * 4_000); // above 32 kbit/s
	expect(mp3.length).toBeLessThan(seconds * 40_000 + 4_096); // within 320 kbit/s

	// Chrome decodes it back to the take's audio: no delay (it reads the LAME tag), 1 dB lower,
	// unclipped, left and right in place, and no seam where the encoder's pieces meet
	const decoded = await page.evaluate(
		async ({ b64, wavUrl, chunk }) => {
			const ctx = new OfflineAudioContext(2, 1, 48000);
			const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
			const a = await ctx.decodeAudioData(bytes.buffer);
			const b = await ctx.decodeAudioData(await (await fetch(wavUrl)).arrayBuffer());
			const pairs = [0, 1].map((c) => [a.getChannelData(c), b.getChannelData(c)]);
			// the lag that best lines the MP3 up with the WAV (0 if the decoder trims LAME's delay)
			let lag = 0;
			let best = -Infinity;
			const [aL, bL] = pairs[0];
			for (let d = 0; d <= 2400; d++) {
				let dot = 0;
				let energy = 0;
				for (let i = 48000; i < 72000; i++) {
					dot += aL[i + d] * bL[i];
					energy += aL[i + d] * aL[i + d];
				}
				if (dot / Math.sqrt(energy || 1) > best) [best, lag] = [dot / Math.sqrt(energy || 1), d];
			}
			const n = Math.min(b.length, a.length - lag);
			let ab = 0;
			let bb = 0;
			for (const [x, y] of pairs)
				for (let i = 0; i < n; i++) {
					ab += x[i + lag] * y[i];
					bb += y[i] * y[i];
				}
			const gain = ab / bb;
			/** Signal to error, in dB, of the MP3 against the scaled WAV over [from, to). */
			const snr = (from: number, to: number) => {
				let signal = 0;
				let error = 0;
				for (const [x, y] of pairs)
					for (let i = Math.max(0, from); i < Math.min(n, to); i++) {
						signal += (gain * y[i]) ** 2;
						error += (x[i + lag] - gain * y[i]) ** 2;
					}
				return 10 * Math.log10(signal / error);
			};
			const seams: number[] = [];
			for (let k = chunk; k < n - 2048; k += chunk) seams.push(snr(k - 2048, k + 2048));
			let peak = 0;
			for (const [x] of pairs) for (const v of x) peak = Math.max(peak, Math.abs(v));
			const rms = (x: Float32Array) => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);
			return {
				lengths: [a.length, b.length],
				lag,
				gain,
				snr: snr(0, n),
				seams,
				peak,
				balance: [rms(pairs[0][0]) / rms(pairs[1][0]), rms(pairs[0][1]) / rms(pairs[1][1])]
			};
		},
		{
			b64: Buffer.from(mp3).toString('base64'),
			wavUrl: (await wav.getAttribute('href'))!,
			chunk: CHUNK
		}
	);
	expect(decoded.lengths[0]).toBe(decoded.lengths[1]);
	expect(decoded.lag).toBe(0);
	expect(decoded.gain).toBeCloseTo(10 ** (-1 / 20), 2);
	expect(decoded.peak).toBeLessThan(0.95);
	// the mock's right channel is 0.9 of its left: a swap would turn 1.11 into 0.9
	expect(decoded.balance[0] / decoded.balance[1]).toBeCloseTo(1, 2);
	expect(decoded.snr).toBeGreaterThan(30);
	expect(decoded.seams.length).toBeGreaterThan(5);
	for (const seam of decoded.seams) expect(seam).toBeGreaterThan(30);

	// a second click saves the same MP3 again without encoding it again
	const [again] = await Promise.all([page.waitForEvent('download'), save.click()]);
	expect((await readFile(await again.path())).equals(Buffer.from(mp3))).toBe(true);
	expect(errors).toEqual([]);
});
