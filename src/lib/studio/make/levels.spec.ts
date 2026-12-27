import { describe, expect, it } from 'vitest';
import type { Clip, Project, Take, TakeOrigin } from '../model';
import { gainFor, loudness, MOST_TRIM, stretchOf, type SoundReader } from './levels';
import { checkSolo, soloJobs } from './solo';
import { makeSolos } from './test-make';
import { make } from './run';
import { splitSection } from './sections';
import { chooseTake, newClip, newTrack, placeMade } from './takes';
import { frozen, SELECTION, testSection, testSong, testTools, type TestTools } from './test-tools';

const RATE = 48000;

/** A tone at a level in dB: its RMS, and nearly what it is to the ear. */
const tone = (seconds: number, level: number, hz = 500) => {
	const top = Math.SQRT2 * 10 ** (level / 20);
	return Float32Array.from(
		{ length: Math.round(seconds * RATE) },
		(_, i) => top * Math.sin((2 * Math.PI * hz * i) / RATE)
	);
};
const both = (side: Float32Array) => {
	const planar = new Float32Array(2 * side.length);
	planar.set(side);
	planar.set(side, side.length);
	return planar;
};
const join = (...parts: Float32Array[]) => Float32Array.from(parts.flatMap((p) => [...p]));

describe('how loud a sound is', () => {
	it('is measured as BS.1770 has it', () => {
		// a full tone of 997 Hz on one side is -3.01 there, and 0.69 of that is a constant we leave out
		expect(loudness([tone(2, -3.01, 997)])).toBeCloseTo(-2.32, 1);
		const side = tone(2, -20);
		expect(loudness([side, side])! - loudness([side.map((x) => x / 2)])!).toBeCloseTo(6.02, 2);
		// what is too low to hear counts for less
		expect(loudness([tone(2, -20, 25)])).toBeLessThan(-26);
	});

	it('leaves rests out', () => {
		const sung = tone(2, -20);
		const rests = join(sung, new Float32Array(3 * RATE), sung, tone(2, -55));
		expect(loudness([rests])).toBeCloseTo(loudness([sung])!, 0);
		expect(loudness([new Float32Array(RATE)])).toBeNull();
		expect(loudness([new Float32Array(0)])).toBeNull();
		expect(loudness([])).toBeNull();
		// also of a sound shorter than a block
		expect(loudness([tone(0.2, -20)])).toBeCloseTo(-20, -1);
	});
});

const ORIGINS: Record<string, TakeOrigin> = {
	band: { type: 'split', songId: 's' },
	again: { type: 'split', songId: 't' },
	quiet: { type: 'solo', songId: 'a' },
	loud: { type: 'solo', songId: 'b' },
	whisper: { type: 'solo', songId: 'c' },
	recording: { type: 'recording', latency: 0 }
};
const LEVELS: Record<string, number> = {
	band: -20,
	again: -26,
	quiet: -27,
	loud: -14,
	whisper: -45,
	recording: -40
};

/** A clip of 4 beats at 120 BPM with these takes, the first of them playing. */
function onClip(names: string[], over: Partial<Clip> = {}) {
	const sounds = new Map(Object.entries(LEVELS).map(([id, level]) => [id, tone(2.5, level)]));
	const reader: SoundReader = {
		readSound: (id, from, frames) => {
			const sound = sounds.get(id);
			return sound
				? Promise.resolve([sound.slice(from, from + frames)])
				: Promise.reject(new Error('It is gone.'));
		}
	};
	const takes = names.map((id): Take => ({
		id,
		createdAt: 0,
		origin: ORIGINS[id],
		assetId: id,
		from: 0.25,
		fit: null,
		notes: [],
		madeFor: null,
		kept: false
	}));
	const s = testSection('verse', 1);
	const clip: Clip = { ...newClip(s, 4), takes, active: names[0], ...over };
	const track = { ...newTrack('bass', ''), clips: [clip] };
	let p = frozen(testSong([s], { tempo: 120, tracks: [track] }));
	return {
		sounds,
		/** Chooses a take as the page does; the clip's gain then. */
		async choose(id: string | null) {
			p = chooseTake(p, clip.id, id, await gainFor(reader, p, clip.id, id));
			return p.tracks[0].clips[0].gain;
		}
	};
}

describe('choosing another take', () => {
	it('makes a part made alone as loud as the band’s, and back again', async () => {
		const clip = onClip(['band', 'quiet', 'loud'], { gain: -3 });
		// what the person set stays: 3 dB down
		expect(await clip.choose('quiet')).toBeCloseTo(4, 1);
		expect(await clip.choose('loud')).toBeCloseTo(-9, 1);
		expect(await clip.choose(null)).toBeCloseTo(-3, 1);
		expect(await clip.choose('loud')).toBeCloseTo(-9, 1);
		expect(await clip.choose('band')).toBeCloseTo(-3, 6);
	});

	it('never turns it by more than a part can be wrong', async () => {
		const clip = onClip(['band', 'whisper']);
		expect(await clip.choose('whisper')).toBe(MOST_TRIM);
		expect(await clip.choose('band')).toBe(0);
	});

	it('leaves the band’s own stems and what the person recorded as they are', async () => {
		const clip = onClip(['band', 'again', 'recording']);
		expect(await clip.choose('again')).toBe(0);
		expect(await clip.choose('recording')).toBe(0);
	});

	it('goes by the stem that plays, and by the band’s before what else is there', async () => {
		const second = onClip(['again', 'band', 'quiet']);
		expect(await second.choose('quiet')).toBeCloseTo(1, 1);
		const first = onClip(['quiet', 'recording', 'band', 'loud']);
		// beside the recording both would be as far off as is allowed
		expect(await first.choose('loud')).toBeCloseTo(-13, 1);
	});

	it('goes by a recording that was turned up to be heard, not by the band', async () => {
		const clip = onClip(['recording', 'band', 'quiet'], { gain: 20 });
		expect(await clip.choose('quiet')).toBe(20 - MOST_TRIM);
		expect(await clip.choose('recording')).toBe(20);
	});

	it('goes by the recording where there is no band, else by the first of its kind', async () => {
		const recorded = onClip(['recording', 'quiet']);
		expect(await recorded.choose('quiet')).toBe(-MOST_TRIM);
		expect(await recorded.choose('recording')).toBe(0);
		const alone = onClip(['quiet', 'loud']);
		// 13 dB would be one too many
		expect(await alone.choose('loud')).toBe(-MOST_TRIM);
		expect(await alone.choose('quiet')).toBeCloseTo(0, 6);
	});

	it('changes nothing where a sound can’t be read', async () => {
		const clip = onClip(['band', 'quiet']);
		clip.sounds.delete('band');
		expect(await clip.choose('quiet')).toBe(0);
	});
});

it('measures what a clip plays: from its place in the sound, by the fit', () => {
	const take = { assetId: 'a', from: 2, fit: { offset: 0.5, rate: 1.01, confidence: 1 } };
	expect(stretchOf(take, 4, 120)).toEqual({ assetId: 'a', from: 2.52 * RATE, frames: 2.02 * RATE });
	expect(stretchOf({ ...take, assetId: null }, 4, 120)).toBeNull();
});

describe('a part made alone', () => {
	const p = frozen(testSong([testSection('verse', 2), testSection('chorus', 2)]));
	const run = { first: 0, last: 1 };

	/** The next song has these levels in its sections, 4.8 s each, on one side after the other. */
	function plays(tools: TestTools, ...levels: number[]) {
		const { engine } = tools;
		tools.engine = {
			...engine,
			async render(job, h, signal) {
				const made = await engine.render(job, h, signal);
				const side = join(...levels.map((l) => tone(4.8, l)), new Float32Array(RATE * 3));
				return { ...made, audio: both(side.slice(0, made.audioFrames * 1920)) };
			}
		};
	}

	const solo = (q: Project, lmSeed: number) =>
		soloJobs(q, SELECTION, { run, kind: 'bass', style: 'bass', seeds: [{ lmSeed, seed: 0 }] })[0];

	/** The project with a bass of the band at -20 dB. */
	function withBand(tools: TestTools, over: Partial<Clip> = {}) {
		const id = 'band';
		tools.stored.set(id, both(tone(12, -20)));
		const clips = p.sections.map((s, i): Clip => {
			const take: Take = {
				id: `band-${i}`,
				createdAt: 0,
				origin: { type: 'split', songId: 's' },
				assetId: id,
				from: 4.8 * i,
				fit: { offset: 0, rate: 1, confidence: 1 },
				notes: [],
				madeFor: null,
				kept: false
			};
			return { ...newClip(s, 8), takes: [take], active: take.id, ...over };
		});
		return frozen({ ...p, tracks: [{ ...newTrack('bass', p.style), clips }] });
	}
	const gains = (q: Project) => q.tracks[0].clips.map((c) => Math.round(c.gain));

	it('comes in as loud as what it replaces, section by section', async () => {
		const tools = testTools();
		const q = withBand(tools);
		plays(tools, -14, -27);
		const made = await make(tools, solo(q, 5));
		const placed = placeMade(q, made, { use: true });
		expect(gains(placed)).toEqual([-6, 7]);
		// not chosen, it changes nothing
		expect(gains(placeMade(q, made))).toEqual([0, 0]);
		// nor does it when it comes again, and the person has turned it meanwhile
		const [clip] = placed.tracks[0].clips;
		const turned = chooseTake(placed, clip.id, clip.active, -2);
		expect(gains(placeMade(turned, made, { use: true }))).toEqual([-2, 7]);
	});

	it('keeps what the person has turned, before or meanwhile', async () => {
		const tools = testTools();
		const q = withBand(tools, { gain: 2 });
		plays(tools, -14, -27);
		const job = solo(q, 5);
		const made = await make(tools, job);
		expect(gains(placeMade(q, made, { use: true }))).toEqual([-4, 9]);
		const { clips } = q.tracks[0];
		const louder = chooseTake(q, clips[0].id, clips[0].active, 5);
		expect(gains(placeMade(louder, made, { use: true }))).toEqual([-1, 9]);
	});

	it('is measured against the band also when others have come in between', async () => {
		const tools = testTools();
		const q = withBand(tools);
		const jobs = [solo(q, 5), solo(q, 6)];
		plays(tools, -14, -14);
		const first = await make(tools, jobs[0]);
		const one = placeMade(q, first, { use: true });
		expect(gains(one)).toEqual([-6, -6]);
		tools.engine = testTools().engine;
		plays(tools, -26, -23);
		const second = await make(tools, { ...jobs[1] });
		// asked for while the band's played
		expect(gains(placeMade(one, second, { use: true }))).toEqual([6, 3]);
		// or while the first one did
		const third = await make(tools, solo(one, 7));
		expect(gains(placeMade(one, third, { use: true }))).toEqual([6, 3]);
	});

	it('is measured again when the splitter has taken something away', async () => {
		const tools = testTools();
		const q = withBand(tools);
		plays(tools, -14, -20);
		const [made] = await makeSolos(tools, [solo(q, 5)], { clean: true });
		// a quarter of the sound is a bass's: 12 dB less of it
		expect(gains(placeMade(q, made, { use: true }))).toEqual([6, 12]);
	});

	it('is as loud as before once it is cleaned, if it was heard meanwhile', async () => {
		const tools = testTools();
		const q = withBand(tools);
		plays(tools, -14, -20);
		const made = await make(tools, solo(q, 5));
		const clean = await checkSolo(tools, made, { clean: true });
		const placed = placeMade(q, made, { use: true });
		expect(gains(placed)).toEqual([-6, 0]);
		const cleaned = placeMade(placed, clean, { use: true });
		expect(gains(cleaned)).toEqual([6, 12]);
		// what the person has turned in between stays, and it is not done twice
		const [clip] = placed.tracks[0].clips;
		const turned = placeMade(chooseTake(placed, clip.id, clip.active, -4), clean, { use: true });
		expect(gains(turned)).toEqual([8, 12]);
		expect(gains(placeMade(turned, clean, { use: true }))).toEqual([8, 12]);
		expect(gains(placeMade(turned, await checkSolo(tools, clean, { clean: true })))).toEqual([
			8, 12
		]);
		// nor to a clip that plays another take
		expect(gains(placeMade(placeMade(q, made), clean))).toEqual([0, 0]);
	});

	it('is so too in the parts of a section that was split while it was being cleaned', async () => {
		const verse = p.sections[0].id;
		for (const [levels, before] of [
			[
				[-14, -20],
				[-6, -6, 0]
			],
			[
				[-14, -30],
				[-6, -6, 10]
			]
		]) {
			const tools = testTools();
			const q = withBand(tools);
			plays(tools, ...levels);
			const made = await make(tools, solo(q, 5));
			const clean = await checkSolo(tools, made, { clean: true });
			const split = splitSection(placeMade(q, made, { use: true }), verse, 1);
			expect(gains(split)).toEqual(before);
			expect(gains(placeMade(split, clean, { use: true }))).toEqual([6, 6, 12]);
		}
	});

	it('has the gain of its clip where there is nothing to go by', async () => {
		const tools = testTools();
		plays(tools, -14, -27);
		const made = await make(tools, solo(p, 5));
		expect(made.stems[0].levels).toEqual([null, null]);
		expect(gains(placeMade(p, made))).toEqual([0, 0]);
	});
});
