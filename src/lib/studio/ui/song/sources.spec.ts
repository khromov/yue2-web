import { expect, it } from 'vitest';
import type { Clip, StemKind, Take, TakeOrigin, Track } from '../../model';
import { starterProject } from '../../state/starter';
import { tuneSources } from './sources';

const take = (id: string, origin: TakeOrigin, over: Partial<Take> = {}): Take => ({
	id,
	createdAt: 0,
	origin,
	assetId: 'a',
	from: 0,
	fit: null,
	notes: [],
	madeFor: null,
	kept: false,
	...over
});
const clip = (sectionId: string | null, start: number, length: number, takes: Take[]): Clip => ({
	id: `c${start}`,
	sectionId,
	start,
	length,
	takes,
	active: takes[0]?.id ?? null,
	gain: 0,
	fadeIn: 0,
	fadeOut: 0
});
const track = (kind: StemKind, clips: Clip[], name = ''): Track => ({
	id: kind,
	name,
	kind,
	style: '',
	clips,
	level: 0,
	pan: 0,
	mute: false,
	solo: false
});
const note = { start: 0, length: 1, pitch: 60, velocity: 1 };

it('finds what was sung, brought in or played over a section', () => {
	const p = starterProject();
	const [intro, verse] = p.sections;
	const sung = take('sung', { type: 'recording', latency: 0 });
	const older = take('older', { type: 'recording', latency: 0 }, { notes: [note] });
	const midi = take(
		'midi',
		{ type: 'midi', name: 'hook.mid', instrument: 'lead' },
		{ assetId: null, notes: [note, note] }
	);
	const nothing = take('no', { type: 'midi', name: '', instrument: 'lead' }, { assetId: null });
	const made = take('made', { type: 'split', songId: 's' });
	const file = take('file', { type: 'import', name: 'humming.wav' });
	p.tracks = [
		track('recording', [clip(verse.id, 0, 32, [sung, older])], 'My voice'),
		track('lead', [clip(null, 40, 8, [midi, nothing])]),
		track('vocals', [clip(verse.id, 0, 32, [made])]),
		track('drums', [clip(verse.id, 0, 32, [file])]),
		// over the intro alone
		track('other', [clip(null, 0, 16, [file])])
	];
	expect(tuneSources(p, verse.id)).toEqual([
		{ takeId: 'sung', kind: 'recording', track: 'My voice', name: '', notes: null },
		{ takeId: 'midi', kind: 'lead', track: '', name: 'hook.mid', notes: 2 },
		{ takeId: 'older', kind: 'recording', track: 'My voice', name: '', notes: 1 }
	]);
	expect(tuneSources(p, intro.id).map((s) => s.takeId)).toEqual(['file']);
	expect(tuneSources(p, 'gone')).toEqual([]);
});
