import { describe, expect, it } from 'vitest';
import { asset, clip, noise, project, section, take, track } from '../../audio/test-project';
import { ownClips, runUnder, singersUnder, trackFor, NEW_TRACK } from './takes';

const sound = asset(noise(20));
const recording = (from = 0) =>
	take(sound.id, from, { origin: { type: 'recording', latency: 0.02 } });
const split = () => take(sound.id, 0, { origin: { type: 'split', songId: 's' } });

describe('the takes that are the person’s own', () => {
	const [a, b] = [section(2), section(2)];
	const mixed = clip(0, 8, split(), { sectionId: b.id });
	mixed.takes.push(recording());
	const p = project(
		[
			track([mixed], { id: 'vocals', kind: 'vocals' }),
			track([clip(0, 8, split(), { sectionId: a.id })], { id: 'drums' }),
			track([clip(2, 4, recording(), { sectionId: a.id }), clip(16, 4, recording())], {
				id: 'mine',
				kind: 'recording'
			})
		],
		[sound],
		{ sections: [a, b] }
	);

	it('are listed in the song’s order, with their number in the clip', () => {
		expect(ownClips(p).map((c) => [c.track.id, c.start, c.takes.map((t) => t.number)])).toEqual([
			['mine', 2, [1]],
			['vocals', 8, [2]],
			['mine', 16, [1]]
		]);
	});

	it('or only those over some sections', () => {
		expect(ownClips(p, { first: 1, last: 1 }).map((c) => c.start)).toEqual([8]);
		expect(ownClips(p, { first: 0, last: 1 }).map((c) => c.start)).toEqual([2, 8]);
	});

	it('go to the track chosen, else to the last one recorded to, else to a new one', () => {
		expect(trackFor(p, 'vocals', 'mine')).toBe('vocals');
		expect(trackFor(p, 'gone', 'mine')).toBe('mine');
		expect(trackFor(p, null, null)).toBe('mine');
		expect(trackFor(p, NEW_TRACK, 'mine')).toBeNull();
		expect(trackFor({ tracks: [] }, null, 'mine')).toBeNull();
	});
});

describe('the sections under a clip', () => {
	const p = project([], [], { sections: [section(2), section(2), section(1)] });
	it.each([
		[0, 8, { first: 0, last: 0 }],
		[4, 8, { first: 0, last: 1 }],
		// a pick-up before the bar line, and a last note held over the next
		[7.75, 8.5, { first: 1, last: 1 }],
		[20, 4, null]
	])('from %s, %s long', (start, length, run) => {
		expect(runUnder(p, clip(start, length, recording()))).toEqual(run);
	});
	it('are its own', () => {
		const own = clip(1, 2, recording(), { sectionId: p.sections[2].id });
		expect(runUnder(p, own)).toEqual({ first: 2, last: 2 });
	});
});

describe('the singer under a recording', () => {
	const sections = [
		section(2, { lyrics: 'some words' }),
		section(2, { lyrics: 'other words' }),
		section(2)
	];
	const sung = sections.map((s) => clip(0, 8, split(), { sectionId: s.id }));
	const mine = clip(0, 8, recording(), { sectionId: sections[0].id });
	const song = (kind: 'recording' | 'guitar', own = mine, mute = false) => {
		const track_ = track([own], { id: 'mine', kind });
		const p = project([track(sung, { kind: 'vocals', mute }), track_], [sound], { sections });
		return singersUnder(p, { track: track_, clip: own }).map((c) => c.id);
	};

	it('is the one in the sections it lies over, where there are words', () => {
		expect(song('recording')).toEqual([sung[0].id]);
		const long = clip(8, 16, recording());
		expect(song('recording', long)).toEqual([sung[1].id]);
	});

	it('is nobody where the recording is an instrument, is silent, or the singer is', () => {
		expect(song('guitar')).toEqual([]);
		expect(song('recording', { ...mine, active: null })).toEqual([]);
		expect(song('recording', mine, true)).toEqual([]);
	});

	it('is nobody where the recording took the singer’s own place', () => {
		const own = { ...sung[0], takes: [...sung[0].takes, recording()] };
		const vocals = track([{ ...own, active: own.takes[1].id }], { kind: 'vocals' });
		const p = project([vocals], [sound], { sections });
		expect(singersUnder(p, { track: vocals, clip: vocals.clips[0] })).toEqual([]);
	});
});
