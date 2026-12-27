import { describe, expect, it } from 'vitest';
import { newId, PROJECT_VERSION, type Asset, type Project } from '../model';
import { migrate, parseProject, TooManyItems } from './parse';
import { testProject } from './test-project';

const asset = (): Asset => ({
	id: newId(),
	sampleRate: 48000,
	channels: 2,
	frames: 1000,
	scale: 1.5,
	bytes: 6060
});

/** The project after `damage`, read again. */
function damaged(p: Project, damage: (raw: Record<string, unknown> & Project) => void) {
	const raw = structuredClone(p) as Record<string, unknown> & Project;
	damage(raw);
	return parseProject(raw)!;
}
/** Sets a field to what its type forbids. */
const put = (o: object, key: string, v: unknown) => void ((o as Record<string, unknown>)[key] = v);

describe('parseProject', () => {
	it('gives back a sound project as it was, stored or as JSON', () => {
		const p = testProject([asset(), asset(), asset()]);
		const same = { project: p, problems: [], newer: false };
		expect(parseProject(structuredClone(p))).toEqual(same);
		expect(parseProject(JSON.parse(JSON.stringify(p)))).toEqual(same);
	});

	it('reads the strong tags that are in the style line', () => {
		const p = testProject([asset(), asset(), asset()]);
		// a project from before there were any
		expect(p).not.toHaveProperty('strongTags');
		p.style = 'Pop, Saxophone, fiddle, a, b';
		p.strongTags = [
			{ tag: 'saxophone', weight: 2 },
			{ tag: 'fiddle', weight: 1 }
		];
		expect(parseProject(structuredClone(p))).toEqual({ project: p, problems: [], newer: false });

		const read = (strongTags: unknown) => {
			const { project, problems } = damaged(p, (raw) => put(raw, 'strongTags', strongTags));
			return [project.strongTags, problems];
		};
		const [sax] = p.strongTags;
		expect(read([sax, { tag: 'cello', weight: 1 }])).toEqual([[sax], ['strongTags']]);
		expect(read([{ tag: ' SAXOPHONE', weight: 2 }, sax])).toEqual([[sax], ['strongTags']]);
		expect(read([{ ...sax, weight: 9 }])).toEqual([
			[{ ...sax, weight: 1 }],
			['strongTags[0].weight']
		]);
		expect(read([{ weight: 1 }, sax])).toEqual([[sax], ['strongTags[0]']]);
		const many = ['pop', 'fiddle', 'a', 'b'].map((tag) => ({ tag, weight: 1 }));
		expect(read(many)).toEqual([many.slice(0, 3), ['strongTags']]);
		expect(read('all')).toEqual([undefined, ['strongTags']]);
	});

	it('keeps everything else when one field is damaged, and says which', () => {
		const p = testProject([asset(), asset(), asset()]);
		const { project, problems } = damaged(p, (raw) => {
			put(raw, 'tempo', 'fast');
			put(raw.sections[0], 'kind', 'drop');
			put(raw.sections[0].melody[0], 'velocity', 7);
			put(raw.tracks[0], 'pan', null);
			put(raw.tracks[1].clips[0], 'gain', -Infinity);
			put(raw.songs[0].fit, 'rate', undefined);
			delete (raw as Partial<Project>).masterLevel;
		});
		const expected = structuredClone(p);
		expected.tempo = 100;
		expected.sections[0].kind = 'verse';
		expected.sections[0].melody[0].velocity = 1;
		expected.tracks[0].pan = 0;
		expected.tracks[1].clips[0].gain = -200;
		expected.songs[0].fit.rate = 1;
		expected.masterLevel = 0;
		expect(project).toEqual(expected);
		expect(problems.sort()).toEqual([
			'masterLevel',
			'sections[0].kind',
			'sections[0].melody[0].velocity',
			'songs[0].fit.rate',
			'tempo',
			'tracks[0].pan',
			'tracks[1].clips[0].gain'
		]);
	});

	it('rounds what is counted: the score has whole bars, and the timeline has to agree', () => {
		const p = testProject();
		const { project, problems } = damaged(p, (raw) => {
			raw.sections[0].bars = 2.5;
			raw.meter.beats = 3.7;
			raw.sections[0].melody[0].pitch = 60.4;
		});
		expect(project.sections[0].bars).toBe(3);
		expect(project.meter.beats).toBe(4);
		expect(project.sections[0].melody[0].pitch).toBe(60);
		expect(problems).toEqual(['meter.beats', 'sections[0].bars', 'sections[0].melody[0].pitch']);
	});

	it('keeps what a track was said to be of, and nothing else in its place', () => {
		const p = testProject();
		const on = (value: unknown) =>
			parseProject({ ...p, tracks: [{ ...p.tracks[0], on: value }] })!.project.tracks[0];
		expect(on('voice').on).toBe('voice');
		expect(on('trumpet')).not.toHaveProperty('on');
		expect(on(undefined)).not.toHaveProperty('on');
	});

	it('takes no date that a calendar can’t show', () => {
		const p = testProject();
		const { project, problems } = damaged(p, (raw) => {
			raw.modifiedAt = 9e15;
			raw.createdAt = -5;
			raw.songs[0].createdAt = Infinity;
			raw.tracks[0].clips[0].takes[0].createdAt = 8e14;
		});
		const dates = [
			project.modifiedAt,
			project.createdAt,
			project.songs[0].createdAt,
			project.tracks[0].clips[0].takes[0].createdAt
		];
		expect(dates.map((d) => new Date(d).getUTCFullYear())).toEqual([2100, 1970, 2100, 2100]);
		expect(problems).toHaveLength(4);
	});

	it('leaves out list items that are nothing, not their neighbours', () => {
		const p = testProject([asset(), asset()]);
		const { project, problems } = damaged(p, (raw) => {
			raw.tracks.splice(1, 0, 'x' as never);
			put(raw.sections[0].melody, '1', { start: NaN, length: 1, pitch: 60, velocity: 1 });
			put(raw.sections[0].chords[0], 'beats', 0);
			put(raw.assets[0], 'frames', -1);
		});
		expect(project.tracks).toEqual(p.tracks);
		expect(project.sections[0].melody).toEqual(p.sections[0].melody);
		expect(project.sections[0].chords).toEqual([p.sections[0].chords[1]]);
		expect(project.assets).toEqual([p.assets[1]]);
		expect(problems).toContain('tracks[1]');
	});

	it('gives things without an id of their own one, and keeps what points at the others', () => {
		const p = testProject();
		const { project } = damaged(p, (raw) => {
			raw.sections[1].id = raw.sections[0].id;
			put(raw.tracks[0], 'id', '../../etc');
		});
		expect(project.sections[0].id).toBe(p.sections[0].id);
		expect(new Set(project.sections.map((s) => s.id)).size).toBe(2);
		expect(project.tracks[0].clips[0].sectionId).toBe(p.sections[0].id);
		expect(project.tracks[0].id).toMatch(/^[\w-]{36}$/);
	});

	it('plays the newest take when the chosen one is gone, and silence only when chosen', () => {
		const p = testProject();
		const read = (active: string | null) =>
			damaged(p, (raw) => void (raw.tracks[0].clips[0].active = active)).project.tracks[0].clips[0];
		expect(read(newId()).active).toBe(p.tracks[0].clips[0].takes[1].id);
		expect(read(null).active).toBeNull();
	});

	it('keeps a take whose sound is not listed: it may still be in storage', () => {
		const p = testProject([asset()]);
		const { project } = damaged(p, (raw) => void (raw.assets = []));
		expect(project.tracks[0].clips[0].takes[0]).toEqual(p.tracks[0].clips[0].takes[0]);
	});

	it('keeps a song’s music up to where it is damaged, and drops the latents of the whole', () => {
		const p = testProject();
		const { project } = damaged(p, (raw) => {
			put(raw.songs[0], 'tokens', [5, 6, 40000, 7]);
			put(raw.songs[0], 'abcIds', [1, -2]);
			put(raw.songs[0].request, 'steps', 0);
		});
		const [song] = project.songs;
		expect(song).toMatchObject({ tokens: [5, 6], latents: false, abcIds: null });
		expect(song.request).toEqual({ ...p.songs[0].request, steps: 48 });
	});

	it('takes a song that nobody has listened to as one that is not known, and no nonsense', () => {
		const p = testProject([asset(), asset(), asset()]);
		const read = (outcome: unknown) => damaged(p, (raw) => put(raw.songs[0], 'outcome', outcome));
		const unknown = { share: null, heard: null, slip: null };
		expect([read(undefined).project.songs[0].outcome, read(undefined).problems]).toEqual([
			unknown,
			[]
		]);
		const { project, problems } = read({ share: 7, heard: 'well' });
		expect(project.songs[0].outcome).toEqual({ share: 1, heard: null, slip: null });
		expect(problems).toEqual(['songs[0].outcome.share', 'songs[0].outcome.heard']);
	});

	it('keeps a request’s missing fast mode missing: it means the default, whatever that is', () => {
		const p = testProject();
		delete p.songs[0].request.fast;
		const { project, problems } = parseProject(p)!;
		expect(project.songs[0].request).not.toHaveProperty('fast');
		expect(problems).toEqual([]);
	});

	it('says so when a later version wrote it', () => {
		const p = testProject();
		const read = damaged(p, (raw) => {
			put(raw, 'version', PROJECT_VERSION + 1);
			raw.mood = 'blue';
		});
		expect(read.newer).toBe(true);
		expect(read.project).toEqual(p);
	});

	it('is null for what is no project', () => {
		for (const v of [null, 5, 'x', [], {}, { sections: 1 }]) expect(parseProject(v)).toBeNull();
		expect(parseProject({ tracks: [] })?.project).toMatchObject({ tracks: [], tempo: 100 });
	});

	it('stops at what no song has, wherever it is', () => {
		const p = testProject();
		p.tracks[1].clips[0].takes[0].notes = Array.from({ length: 2000 }, () => ({
			start: 0,
			length: 1,
			pitch: 60,
			velocity: 1
		}));
		expect(() => parseProject(p, 1000)).toThrow(TooManyItems);
		expect(parseProject(p, 3000)?.project).toEqual(p);
		// Far more comes of an empty song than was in the file
		const songs = Array.from({ length: 100 }, () => ({ tokens: [] }));
		expect(() => parseProject({ songs }, 4999)).toThrow(TooManyItems);
		expect(parseProject({ songs }, 5000)?.project.songs).toHaveLength(100);
		const some = Array.from({ length: 100 }, () => ({}));
		for (const project of [
			{ sections: some },
			{ tracks: some },
			{ tracks: [{ clips: some }] },
			{ tracks: [{ clips: [{ takes: some }] }] }
		])
			expect(() => parseProject(project, 999)).toThrow(TooManyItems);
	});
});

describe('migrate', () => {
	it('takes a project through every version from its own on', () => {
		const steps = {
			1: (raw: object) => ({ ...raw, one: true }),
			2: (raw: object) => ({ ...raw, two: true })
		};
		expect(migrate({ version: 1 }, steps, 3)).toEqual({ version: 1, one: true, two: true });
		expect(migrate({ version: 2 }, steps, 3)).toEqual({ version: 2, two: true });
		expect(migrate({}, steps, 2)).toEqual({ one: true });
		expect(migrate({ version: 5 }, steps, 3)).toEqual({ version: 5 });
	});
});
