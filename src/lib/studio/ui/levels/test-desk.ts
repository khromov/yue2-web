// For the specs: a small project with sounds of known loudness on its clips.

import { newId, type Clip, type Project, type StemKind, type Take, type Track } from '../../model';
import { testSection, testSong } from '../../make/test-tools';

export const SECONDS = 4.8; // two bars at 100 BPM

export const take = (assetId: string, over: Partial<Take> = {}): Take => ({
	id: newId(),
	createdAt: 0,
	origin: { type: 'split', songId: 'song' },
	assetId,
	from: 0,
	fit: null,
	notes: [],
	madeFor: null,
	kept: false,
	...over
});

export const clip = (sectionId: string | null, playing: Take, over: Partial<Clip> = {}): Clip => ({
	id: newId(),
	sectionId,
	start: 0,
	length: 8,
	takes: [playing],
	active: playing.id,
	gain: 0,
	fadeIn: 0,
	fadeOut: 0,
	...over
});

export const track = (kind: StemKind, clips: Clip[], over: Partial<Track> = {}): Track => ({
	id: `${kind}-${clips.length}`,
	name: '',
	kind,
	style: '',
	clips,
	level: 0,
	pan: 0,
	mute: false,
	solo: false,
	...over
});

/**
 * A verse and a chorus of two bars, and for each kind a track whose sound is as long as both: an
 * asset named after it.
 */
export function deskSong(kinds: readonly StemKind[], over: Partial<Project> = {}): Project {
	const sections = [testSection('verse', 2), testSection('chorus', 2)];
	return testSong(sections, {
		tracks: kinds.map((kind) =>
			track(
				kind,
				sections.map((s, i) => clip(s.id, take(kind, { from: i * SECONDS })))
			)
		),
		assets: kinds.map((id) => ({
			id,
			sampleRate: 48000,
			channels: 2,
			frames: 2 * SECONDS * 48000,
			scale: 1,
			bytes: 0
		})),
		...over
	});
}
