import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CancelledError } from '../../yue2/cancelled';
import { asset, clip, take, track } from '../audio/test-project';
import { planProject } from '../audio/plan';
import { frozen } from '../make/test-tools';
import type { Note, Project, StemKind, Track } from '../model';
import { guideTunes } from '../theory/tune';
import { voiceFiles, type VoiceId } from '../voice/catalog';
import { VoiceLostError, type VoiceMaker } from '../voice/client';
import { linesOf } from '../voice/lines';
import { SoundShelf } from '../voice/order';
import type { LineSound, VoiceLine, Way } from '../voice/types';
import type { HFFile } from '../../yue2/models';
import { unsungSections, withGuide } from './guide';
import { Reading, VOICE_TRACK, type ReadingNews } from './reading';
import { defaultStudioSettings } from './settings';
import { starterProject } from './starter';

const song = frozen(starterProject());
const tunes = guideTunes(song, 1);
const [, verse, chorus] = song.sections;
/** Quarter notes from the song's start: 4 bars, 8, 8. */
const VERSE = 16;
const CHORUS = 48;
const [first] = linesOf(song, tunes, 'read');

/** A second for each word, a word a second. */
const soundOf = (line: VoiceLine): LineSound => ({
	audio: new Int16Array(line.words.length * 48000).fill(1000),
	at: -0.1,
	words: line.words.map((_, i) => i + 0.1)
});

function rig(
	o: {
		maker?: Partial<VoiceMaker>;
		bring?: (signal: AbortSignal, files: readonly HFFile[]) => Promise<void>;
		most?: number;
	} = {}
) {
	const asked: string[] = [];
	const news: ReadingNews = { loading: false, progress: null, problem: null, lost: [] };
	const at = { beat: 0, playing: false, loop: null as { from: number; to: number } | null };
	const now = {
		p: song,
		way: 'read' as Way,
		notes: tunes as readonly (readonly Note[])[]
	};
	const shelf = new SoundShelf(o.most);
	let heard = song;
	const closed = vi.fn();
	const follow = () => {
		heard = reading.read(now.p, linesOf(now.p, now.notes, now.way), now.way, 0);
	};
	const reading: Reading = new Reading({
		shelf,
		mock: () => false,
		playhead: () => at,
		follow,
		tell: (n) => Object.assign(news, n),
		settle: 20,
		bring: async (files, _awaited, { signal }) => o.bring?.(signal, files),
		maker: () => ({
			make: async (_, line) => {
				asked.push(line.text);
				return soundOf(line);
			},
			close: closed,
			...o.maker
		})
	});
	return {
		reading,
		asked,
		news,
		at,
		now,
		shelf,
		closed,
		follow,
		voice: () => heard.tracks.find((t) => t.id === VOICE_TRACK),
		heard: () => heard,
		on() {
			reading.turn(true);
			follow();
		}
	};
}
/** All that is under way comes to its end. */
const settled = () => vi.advanceTimersByTimeAsync(2000);

const singing = (kind: StemKind, sectionIds: string[], o: Partial<Track> = {}, active?: null) => {
	const sound = asset([new Float32Array(100)]);
	const clips = sectionIds.map((sectionId) =>
		clip(0, 32, take(sound.id), { sectionId, ...(active === null ? { active } : {}) })
	);
	return { ...song, assets: [sound], tracks: [track(clips, { kind, ...o })] };
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('which sections are read', () => {
	const read = (p: Project) => [...unsungSections(p)];
	const all = song.sections.map((s) => s.id);
	const others = all.filter((id) => id !== verse.id);

	it('are those where no singing plays', () => {
		expect(read(song)).toEqual(all);
		expect(read(singing('vocals', [verse.id]))).toEqual(others);
		expect(read(singing('recording', [verse.id]))).toEqual(others);
		expect(read(singing('recording', [verse.id], { on: 'voice' }))).toEqual(others);
	});
	it('also those with a band, a recorded guitar, silence, or a voice that is muted', () => {
		expect(read(singing('piano', all))).toEqual(all);
		expect(read(singing('recording', all, { on: 'instrument' }))).toEqual(all);
		expect(read(singing('vocals', all, {}, null))).toEqual(all);
		expect(read(singing('vocals', all, { mute: true }))).toEqual(all);
	});
	it('leaves those out that a recording of its own place lies over', () => {
		const p = singing('recording', [verse.id]);
		p.tracks[0].clips[0] = { ...p.tracks[0].clips[0], sectionId: null, start: 20, length: 40 };
		expect(read(p)).toEqual(all.filter((id) => id !== verse.id && id !== chorus.id));
	});
});

describe('Reading', () => {
	it('does nothing until it is on, and then makes each line once', async () => {
		const r = rig();
		r.follow();
		await settled();
		expect(r.asked).toEqual([]);
		expect(r.heard()).toBe(song);
		r.on();
		await settled();
		// both choruses are one
		expect(r.asked).toHaveLength(12);
		expect(r.voice()!.clips).toHaveLength(16);
		expect(planProject(r.heard()).missing).toEqual([]);
		// the project has none of it
		expect(song.tracks).toEqual([]);
		expect(song.assets).toEqual([]);
	});

	it('lays each line where it is in the song: its first vowel on its first note', async () => {
		const r = rig();
		r.on();
		await settled();
		const { sources } = planProject(r.heard());
		const beat = 60 / song.tempo;
		expect(sources[0].at / 48000).toBeCloseTo((VERSE + first.start) * beat - 0.1, 3);
	});

	it('begins with what plays next', async () => {
		const r = rig();
		r.at.beat = CHORUS + 8;
		r.on();
		await settled();
		expect(r.asked[0]).toBe('Salt and summer in the air');
		expect(r.asked.at(-1)).toBe('A paper moon, a paper boat');
	});

	it('makes only what an edit touches, once the typing is over', async () => {
		const r = rig();
		r.on();
		await settled();
		r.asked.length = 0;
		for (const word of ['h', 'ha', 'hat']) {
			const lyrics = verse.lyrics.replace('coat', word);
			const sections = song.sections.map((s) => (s === verse ? { ...s, lyrics } : s));
			r.now.p = { ...song, sections };
			r.follow();
			await vi.advanceTimersByTimeAsync(5);
		}
		// what is wrong by now isn't heard meanwhile
		expect(r.voice()!.clips).toHaveLength(15);
		await settled();
		expect(r.asked).toEqual(['I keep your letter in my hat']);
		expect(r.voice()!.clips).toHaveLength(16);
		// undone: it is still there
		r.now.p = song;
		r.follow();
		await settled();
		expect(r.asked).toHaveLength(1);
	});

	it('is quiet as soon as a section has singing of its own', async () => {
		const r = rig();
		r.on();
		await settled();
		r.now.p = singing('vocals', [verse.id]);
		r.follow();
		expect(r.voice()!.clips.some((c) => c.sectionId === verse.id)).toBe(false);
		expect(r.voice()!.clips).toHaveLength(12);
	});

	it('is louder where a band plays than over the app’s own chords', async () => {
		const r = rig();
		r.on();
		r.now.p = singing('piano', [verse.id]);
		r.follow();
		await settled();
		const gain = (id: string) => r.voice()!.clips.find((c) => c.sectionId === id)!.gain;
		expect(gain(verse.id)).toBeGreaterThan(gain(chorus.id));
		r.now.p = withGuide(song, { ...defaultStudioSettings(), guide: 'on' }, tunes);
		r.follow();
		expect(gain(verse.id)).toBe(gain(chorus.id));
	});

	it('comes in at the next word where a line is late, and whole the next time', async () => {
		let give: (sound: LineSound) => void = () => {};
		const r = rig({ maker: { make: () => new Promise((done) => (give = done)) } });
		r.at.playing = true;
		r.at.beat = VERSE + first.start + 1;
		r.on();
		await settled();
		// 0.58 s into the line, with a quarter of a second to take it in and the 0.1 s before the note
		give(soundOf(first.line));
		await vi.advanceTimersByTimeAsync(1);
		const [cut] = r.voice()!.clips;
		const seconds = ((cut.start - first.start) * 60) / song.tempo + 0.1;
		expect(cut.takes[0].from).toBeCloseTo(1.09);
		expect(seconds).toBeCloseTo(1.09);
		r.at.beat = VERSE + 9;
		r.reading.passing(VERSE + 9);
		expect(r.voice()!.clips[0].takes[0].from).toBe(0);
	});

	it('takes the tune’s place where it sings, line by line, and never when it reads', async () => {
		const r = rig();
		const guided = withGuide(song, { ...defaultStudioSettings(), guide: 'on' }, tunes);
		const notes = () =>
			r
				.heard()
				.tracks.find((t) => t.id === 'guide-tune')!
				.clips.flatMap((c) => c.takes[0].notes).length;
		r.now.p = guided;
		r.on();
		await settled();
		expect(notes()).toBe(tunes.flat().length);
		r.now.way = 'sing';
		r.follow();
		await settled();
		expect(notes()).toBe(0);
		r.reading.turn(false);
		expect(r.reading.withoutSung(verse.id, tunes[1])).toEqual(tunes[1]);
	});

	it('goes on without a line it can’t say, and tries that again when it is switched on', async () => {
		const make = vi.fn(async (_: unknown, line: VoiceLine) => {
			if (line.text.includes('window')) throw new Error('no');
			return soundOf(line);
		});
		const r = rig({ maker: { make } });
		r.on();
		await settled();
		expect(r.voice()!.clips).toHaveLength(15);
		expect(r.news).toEqual({ loading: false, progress: null, problem: null, lost: [] });
		make.mockClear();
		r.reading.turn(true);
		await settled();
		expect(make).toHaveBeenCalledTimes(1);
	});

	it('stops when the voice can’t be had, says why, and tries again when asked', async () => {
		let online = false;
		const bring = async () => {
			if (!online) throw new Error('Failed to fetch');
		};
		const r = rig({ bring });
		r.on();
		await settled();
		expect(r.asked).toEqual([]);
		expect(r.news).toMatchObject({ loading: false, problem: { code: 'download' } });
		online = true;
		r.reading.retry();
		await settled();
		expect(r.news.problem).toBeNull();
		expect(r.asked).toHaveLength(12);

		const crashed = rig({ maker: { make: () => Promise.reject(new VoiceLostError('gone')) } });
		crashed.on();
		await settled();
		expect(crashed.news.problem).not.toBeNull();
	});

	/** A verse in Ukrainian and a chorus in English. */
	const mixed: Project = {
		...song,
		sections: song.sections.map((s) =>
			s.id === verse.id ? { ...s, lyrics: 'Вечір тихо йде до моря\nВ місті гаснуть ліхтарі' } : s
		)
	};
	/** A maker that writes down who was asked for which section. */
	const twoVoices = (lost?: VoiceId) => {
		const spoke: [VoiceId | null, string][] = [];
		const brought: string[] = [];
		const r = rig({
			bring: async (_, files) => {
				brought.push(files[0].repo);
				if (lost && files[0] === voiceFiles(lost)[0]) throw new Error('Failed to fetch');
			},
			maker: {
				make: async (voice, line) => {
					spoke.push([voice, line.lang]);
					return soundOf(line);
				}
			}
		});
		r.now.p = mixed;
		r.now.notes = guideTunes(mixed, 1);
		const sections = () => [...new Set(r.voice()?.clips.map((c) => c.sectionId))];
		return { ...r, spoke, brought, sections };
	};

	it('has each line of a mixed song read by the voice of its language', async () => {
		const r = twoVoices();
		r.on();
		await settled();
		const by = new Set(r.spoke.map((s) => s.join(' ')));
		expect(by).toEqual(new Set(['liltts uk', 'tiny-voca en']));
		expect(r.brought).toHaveLength(2);
		expect(r.sections()).toContain(verse.id);
		expect(r.sections()).toContain(chorus.id);

		// and fetches nothing for a language nobody sings in
		const english = twoVoices();
		english.now.p = song;
		english.on();
		await settled();
		expect(english.brought).toEqual([voiceFiles('tiny-voca')[0].repo]);
	});

	it.each([
		['liltts', 'verse', 'tiny-voca'],
		['tiny-voca', 'chorus', 'liltts']
	] as const)('goes on with the others without %s, and says so', async (lost, silent, other) => {
		const r = twoVoices(lost);
		r.on();
		await settled();
		expect(new Set(r.spoke.map(([voice]) => voice))).toEqual(new Set([other]));
		const [quiet, read] = silent === 'verse' ? [verse, chorus] : [chorus, verse];
		expect(r.sections()).toContain(read.id);
		expect(r.sections()).not.toContain(quiet.id);
		expect(r.news).toMatchObject({ loading: false, problem: { code: 'download' }, lost: [lost] });
		// asked for once, not with every line
		expect(r.brought).toHaveLength(2);
		r.reading.retry();
		expect(r.news).toMatchObject({ problem: null, lost: [] });
	});

	it('doesn’t keep the lines of a voice that is here waiting for the download of another', async () => {
		let arrive = () => {};
		const r = rig({
			bring: (_, files) =>
				files[0] === voiceFiles('liltts')[0]
					? new Promise<void>((done) => (arrive = done))
					: Promise.resolve()
		});
		// an English song, and then one of its verses is written in Ukrainian
		r.on();
		await settled();
		r.reading.leave();
		r.asked.length = 0;
		r.shelf.clear();
		r.now.p = mixed;
		r.now.notes = guideTunes(mixed, 1);
		r.follow();
		await settled();
		expect(r.asked.length).toBeGreaterThan(4);
		expect(r.asked.join()).not.toMatch(/[а-я]/);
		expect(r.voice()?.clips.some((c) => c.sectionId === chorus.id)).toBe(true);
		expect(r.news.loading).toBe(true);
		// nor one that is written meanwhile
		const edit = (s: (typeof mixed.sections)[number]) =>
			s.id === chorus.id ? { ...s, lyrics: 'A line that is new' } : s;
		r.now.p = { ...mixed, sections: mixed.sections.map(edit) };
		r.follow();
		await settled();
		expect(r.asked.at(-1)).toBe('A line that is new');
		arrive();
		await settled();
		expect(r.asked.slice(-2).join()).toMatch(/^Вечір тихо.*ліхтарі$/s);
		expect(r.news.loading).toBe(false);
	});

	it('goes on with the others when a voice breaks down in the worker', async () => {
		const r = rig({
			maker: {
				make: async (voice, line) => {
					if (voice === 'liltts') throw new VoiceLostError('out of memory');
					return soundOf(line);
				}
			}
		});
		r.now.p = mixed;
		r.now.notes = guideTunes(mixed, 1);
		r.on();
		await settled();
		expect(r.news.lost).toEqual(['liltts']);
		expect(r.voice()?.clips.some((c) => c.sectionId === chorus.id)).toBe(true);
	});

	it('ends a download when it is switched off, without a word', async () => {
		const bring = (signal: AbortSignal) =>
			new Promise<void>((_, fail) =>
				signal.addEventListener('abort', () => fail(new CancelledError()))
			);
		const r = rig({ bring });
		r.on();
		await settled();
		expect(r.news.loading).toBe(true);
		r.reading.turn(false);
		await settled();
		expect(r.news).toEqual({ loading: false, progress: null, problem: null, lost: [] });
		expect(r.asked).toEqual([]);
	});

	it('lets go of everything a while after it was switched off', async () => {
		const r = rig();
		r.on();
		await settled();
		r.reading.turn(false);
		r.follow();
		expect(r.voice()).toBeUndefined();
		expect(r.shelf.bytes).toBeGreaterThan(0);
		await vi.advanceTimersByTimeAsync(61_000);
		expect(r.shelf.bytes).toBe(0);
		expect(r.closed).toHaveBeenCalled();
	});

	it('keeps to its bound: the far end of a long song is made as it comes', async () => {
		// room for about five lines
		const r = rig({ most: 5 * 4.6 * 96000 });
		r.on();
		await settled();
		const before = r.asked.length;
		expect(before).toBeLessThan(8);
		expect(r.shelf.bytes).toBeLessThanOrEqual(r.shelf.most);
		r.at.beat = CHORUS + 33;
		r.reading.passing(r.at.beat);
		await settled();
		expect(r.asked.length).toBeGreaterThan(before);
		expect(r.shelf.bytes).toBeLessThanOrEqual(r.shelf.most);
	});
});
