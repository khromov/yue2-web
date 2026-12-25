import { describe, expect, it, vi } from 'vitest';
import { memorySource } from '../../audio/sound';
import { piecesOf } from './balance';
import { Loudness } from './loudness.svelte';
import { clip, deskSong, SECONDS, take, track } from './test-desk';

const tone = (gain: number, seconds = 2 * SECONDS) => {
	const x = Float32Array.from(
		{ length: Math.round(seconds * 48000) },
		(_, i) => gain * Math.sin((2 * Math.PI * 997 * i) / 48000)
	);
	return [x, x];
};

describe('how loud a sound is', () => {
	it('is measured once, however often it is asked for', async () => {
		const p = deskSong(['bass', 'drums']);
		const source = memorySource(
			new Map([
				['bass', tone(0.1)],
				['drums', tone(0.2)]
			])
		);
		const read = vi.spyOn(source, 'read');
		const loudness = new Loudness(source);
		const pieces = piecesOf(p);
		loudness.want([...pieces, ...pieces]);
		loudness.want(pieces);
		await loudness.ready();
		loudness.want(pieces);
		await loudness.ready();
		expect(read).toHaveBeenCalledTimes(4);
		const [bass, , drums] = pieces.map((x) => loudness.of(x.key)!);
		// a sine's power is half its peak's; the ear's curve adds 0.7 dB at 997 Hz
		expect(bass).toBeCloseTo(-23.01 + 0.69, 1);
		expect(drums - bass).toBeCloseTo(20 * Math.log10(2), 3);
	});

	it('is silence for one that is gone from storage, and goes on with the next', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const p = deskSong(['bass', 'drums']);
		const loudness = new Loudness(memorySource(new Map([['drums', tone(0.2)]])));
		const pieces = piecesOf(p);
		loudness.want(pieces);
		await loudness.ready();
		expect(pieces.map((x) => loudness.of(x.key) === null)).toEqual([true, true, false, false]);
		warn.mockRestore();
	});

	it('of notes is that of the instrument that plays them', async () => {
		const p = deskSong([]);
		const notes = [{ start: 0, length: 4, pitch: 60, velocity: 0.8 }];
		const origin = { type: 'midi', name: '', instrument: 'piano' } as const;
		const midi = take('', { assetId: null, origin, notes });
		const pieces = piecesOf({ ...p, tracks: [track('piano', [clip(p.sections[0].id, midi)])] });
		const loudness = new Loudness(memorySource(new Map()));
		loudness.want(pieces);
		await loudness.ready();
		expect(loudness.of(pieces[0].key)).toBeGreaterThan(-50);
	});

	it('gives a part made alone the gain it was fitted with, whatever was turned since', async () => {
		const p = deskSong([]);
		const [verse] = p.sections;
		const alone = take('alone', { origin: { type: 'solo', songId: 'solo' } });
		const band = take('band');
		const own = clip(verse.id, alone, { takes: [band, alone], gain: 5 });
		const other = clip(p.sections[1].id, band, { gain: 5 });
		const song = { ...p, tracks: [track('bass', [own, other])] };
		const loudness = new Loudness(
			memorySource(
				new Map([
					['band', tone(0.1)],
					['alone', tone(0.2)]
				])
			)
		);
		expect(loudness.madeGain(song, own)).toBe(0);
		await loudness.findMade(song);
		expect(loudness.madeGain(song, own)).toBeCloseTo(-20 * Math.log10(2), 2);
		expect(loudness.madeGain(song, other)).toBe(0);
	});
});
