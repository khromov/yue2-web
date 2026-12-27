import { writeMidi, type MidiEvent } from 'midi-file';
import { describe, expect, it } from 'vitest';
import type { Note } from '../model';
import { asPlayed, MOST_NOTES, readMidi, secondsAt, writeMidiFile } from './midi';

const note = (start: number, length: number, pitch: number, velocity = 100 / 127): Note => ({
	start,
	length,
	pitch,
	velocity
});
const FOUR = { beats: 4, unit: 4 } as const;
/** A file made event by event. */
const file = (format: 0 | 1 | 2, ...tracks: MidiEvent[][]) =>
	Uint8Array.from(
		writeMidi({
			header: { format, numTracks: tracks.length, ticksPerBeat: 100 },
			tracks: tracks.map((t) => [...t, { deltaTime: 0, type: 'endOfTrack' }])
		})
	);
const on = (deltaTime: number, noteNumber: number, channel = 0): MidiEvent => ({
	deltaTime,
	type: 'noteOn',
	channel,
	noteNumber,
	velocity: 127
});
const off = (deltaTime: number, noteNumber: number, channel = 0): MidiEvent => ({
	deltaTime,
	type: 'noteOff',
	channel,
	noteNumber,
	velocity: 0
});
const pedal = (deltaTime: number, value: number): MidiEvent => ({
	deltaTime,
	type: 'controller',
	channel: 0,
	controllerType: 64,
	value
});
const tempo = (deltaTime: number, bpm: number): MidiEvent => ({
	deltaTime,
	type: 'setTempo',
	microsecondsPerBeat: 60e6 / bpm
});

describe('writeMidiFile', () => {
	it('is read back as it was written', async () => {
		const melody = [note(0, 1, 60), note(1, 0.5, 62, 50 / 127), note(1.5, 2.5, 60)];
		const parts = [
			{ name: 'Sång – Пісня', notes: melody, instrument: 'lead' as const },
			{ name: 'Kit', notes: [note(0, 0.25, 36), note(0, 0.25, 42)], instrument: 'drums' as const },
			{ name: 'Bass', notes: [note(3, 4, 40)], instrument: 'bass' as const }
		];
		const bytes = await writeMidiFile({
			tempo: 97,
			meter: { beats: 6, unit: 8 },
			key: 'F#m',
			name: 'Test',
			parts,
			markers: [{ beat: 3, text: 'Chorus' }]
		});
		const read = await readMidi(bytes);
		expect(read.tempo).toBeCloseTo(97, 3);
		expect(read).toMatchObject({ meter: { beats: 6, unit: 8 }, key: 'F#m', beats: 7 });
		expect(read.tracks.map((t) => [t.name, t.instrument])).toEqual(
			parts.map((p) => [p.name, p.instrument])
		);
		read.tracks.forEach((t, i) =>
			t.notes.forEach((n, k) => {
				const want = parts[i].notes[k];
				expect([n.start, n.length, n.pitch]).toEqual([want.start, want.length, want.pitch]);
				expect(n.velocity).toBeCloseTo(want.velocity, 6);
			})
		);
	});

	it('keeps a repeated note apart, and ends one that runs into itself', async () => {
		const notes = [note(0, 1, 60), note(1, 1, 60), note(1.5, 1, 60)];
		const parts = [{ name: '', notes }];
		const { tracks } = await readMidi(await writeMidiFile({ tempo: 120, meter: FOUR, parts }));
		expect(tracks[0].notes.map((n) => [n.start, n.length])).toEqual([
			[0, 1],
			[1, 0.5],
			[1.5, 1]
		]);
	});

	it.each(['C', 'Am', 'Bb', 'Ebm', 'C#', 'G#m', 'Gm'])('writes the key of %s', async (key) => {
		const parts = [{ name: '', notes: [note(0, 1, 60)] }];
		const bytes = await writeMidiFile({ tempo: 120, meter: FOUR, key, parts });
		expect((await readMidi(bytes)).key).toBe(key);
	});

	it('writes a long part quickly enough to wait for', async () => {
		const notes = Array.from({ length: 5000 }, (_, i) => note(i / 4, 0.25, 40 + (i % 40)));
		const bytes = await writeMidiFile({ tempo: 120, meter: FOUR, parts: [{ name: 'x', notes }] });
		expect((await readMidi(bytes)).tracks[0].notes).toHaveLength(5000);
	});
});

describe('readMidi', () => {
	it('keeps the beats of the file through its tempo changes', async () => {
		const song = file(1, [tempo(0, 100), tempo(400, 50)], [on(400, 60), off(100, 60), on(100, 62), off(200, 62)]); // prettier-ignore
		const { tempos, tempo: first, tracks } = await readMidi(song);
		expect(first).toBe(100);
		expect(tempos).toEqual([
			{ beat: 0, bpm: 100 },
			{ beat: 4, bpm: 50 }
		]);
		expect(tracks[0].notes.map((n) => [n.start, n.length])).toEqual([
			[4, 1],
			[6, 2]
		]);
		// as it was played: 4 beats at 100, the rest half as fast, on a project at 100
		const played = asPlayed(tracks[0].notes, tempos, 100).flatMap((n) => [n.start, n.length]);
		[4, 2, 8, 4].forEach((x, i) => expect(played[i]).toBeCloseTo(x, 9));
		expect(secondsAt(tempos, 6)).toBeCloseTo(4 * 0.6 + 2 * 1.2, 9);
	});

	it('takes the channels of a one-track file apart, the drums by theirs', async () => {
		const program: MidiEvent = {
			deltaTime: 0,
			type: 'programChange',
			channel: 1,
			programNumber: 33
		};
		const { tracks } = await readMidi(
			file(0, [program, on(0, 60), on(0, 36, 1), on(0, 38, 9), off(50, 60), off(0, 36, 1), off(0, 38, 9)]) // prettier-ignore
		);
		expect(tracks.map((t) => [t.instrument, t.notes[0].pitch])).toEqual([
			['piano', 60],
			['bass', 36],
			['drums', 38]
		]);
	});

	it('goes by the last sound chosen before the first note', async () => {
		const choose = (deltaTime: number, programNumber: number): MidiEvent => ({
			deltaTime,
			type: 'programChange',
			channel: 0,
			programNumber
		});
		const instrument = async (...events: MidiEvent[]) =>
			(await readMidi(file(0, events))).tracks[0].instrument;
		const hit = [on(0, 40), off(50, 40)];
		expect(await instrument(choose(0, 0), choose(0, 33), ...hit)).toBe('bass');
		expect(await instrument(choose(0, 33), ...hit, choose(0, 48), ...hit)).toBe('bass');
		expect(await instrument(...hit, choose(0, 48), ...hit)).toBe('strings');
	});

	it('holds notes for as long as the pedal does', async () => {
		const { tracks } = await readMidi(
			file(0, [pedal(0, 127), on(0, 60), off(50, 60), on(50, 60), off(50, 60), on(0, 64), pedal(150, 0), off(50, 64)]) // prettier-ignore
		);
		expect(tracks[0].notes.map((n) => [n.pitch, n.start, n.length])).toEqual([
			[60, 0, 1], // until it is struck again
			[60, 1, 2], // until the pedal is up
			[64, 1.5, 2] // held longer than that by hand
		]);
	});

	it('ends notes that the file forgets to end, and hits that have no length', async () => {
		const { tracks } = await readMidi(file(0, [on(0, 60), on(0, 38, 9), off(0, 38, 9), on(100, 62), off(100, 62)])); // prettier-ignore
		expect(tracks[0].notes[0].length).toBe(2);
		expect(tracks[1].notes[0].length).toBeGreaterThan(0);
	});

	it("skips other programs' chunks, and refuses what is no MIDI file or half of one", async () => {
		const plain = file(1, [on(0, 60), off(100, 60)]);
		const extra = [...'XFIH'].map((c) => c.charCodeAt(0)).concat(0, 0, 0, 2, 7, 7);
		const mixed = Uint8Array.from([...plain.slice(0, 14), ...extra, ...plain.slice(14)]);
		expect((await readMidi(mixed)).tracks).toEqual((await readMidi(plain)).tracks);
		// a few bytes after the last track, which are no chunk
		const junk = Uint8Array.from([...plain, ...Array<number>(12).fill(0x20)]);
		expect((await readMidi(junk)).tracks).toEqual((await readMidi(plain)).tracks);
		const two = file(1, [on(0, 60), off(100, 60)], [on(0, 62), off(100, 62)]);
		await expect(readMidi(two.slice(0, -4))).rejects.toThrow('cut short');
		await expect(readMidi(plain.slice(0, 30))).rejects.toThrow('cut short');
		await expect(readMidi(new Uint8Array(100))).rejects.toThrow('Not a MIDI file');
	});

	/** One track of these bytes, as no program writes it. */
	const raw = (division: [number, number], ...events: number[]) =>
		Uint8Array.from([
			...[0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, ...division],
			...[0x4d, 0x54, 0x72, 0x6b, 0, 0, events.length >> 8, events.length & 255, ...events]
		]);
	const struck = [0, 0x90, 60, 64];
	/** So many notes on one key, and none of them let go. */
	const strikes = (count: number) => {
		const head = raw([0, 96]);
		const bytes = new Uint8Array(head.length + count * struck.length);
		bytes.set(head);
		for (let at = head.length; at < bytes.length; at += struck.length) bytes.set(struck, at);
		new DataView(bytes.buffer).setUint32(18, bytes.length - head.length);
		return bytes;
	};

	it('counts as if nothing was said where a frame has no ticks', async () => {
		const { tracks, beats } = await readMidi(raw([0x80, 0], ...struck, 0x60, 0x80, 60, 0));
		expect(tracks[0].notes).toHaveLength(1);
		expect(tracks[0].notes[0].start).toBe(0);
		expect(beats).toBeGreaterThan(0);
		expect(Number.isFinite(beats)).toBe(true);
	});

	it('leaves out notes that are broken, and keeps the others where they are', async () => {
		// cut off after the pitch, a pitch there is none of, and a wait of less than nothing
		const back = [0x8f, 0xff, 0xff, 0xff, 0x7f, 0x90, 62, 64];
		for (const broken of [[0, 0x90, 62], [0, 0x90, 200, 64], back]) {
			const { tracks } = await readMidi(raw([0, 96], ...struck, 0x60, 0x80, 60, 0, ...broken));
			const [first, ...others] = tracks[0].notes;
			expect(first).toEqual({ start: 0, length: 1, pitch: 60, velocity: 64 / 127 });
			for (const n of others) expect(n.start).toBeGreaterThanOrEqual(1);
			for (const n of tracks[0].notes) expect(Object.values(n).every(Number.isFinite)).toBe(true);
		}
	});

	it('refuses a length that leads back, instead of reading the same for ever', async () => {
		const text = [0, 0xff, 1, 0x8f, 0xff, 0xff, 0xff, 0x70];
		await expect(readMidi(raw([0, 96], ...struck, ...text))).rejects.toThrow('broken');
	});

	it('reads as many notes on one key as there are, in no more than their time', async () => {
		const long = strikes(MOST_NOTES);
		const from = performance.now();
		expect((await readMidi(long)).tracks[0].notes).toHaveLength(MOST_NOTES);
		// each was once copied for every one after it: seconds, where this is a few ms
		expect(performance.now() - from).toBeLessThan(1000);
	});

	it('refuses more notes than any song has', async () => {
		await expect(readMidi(strikes(MOST_NOTES + 1))).rejects.toThrow('more notes than any song');
	});
});
