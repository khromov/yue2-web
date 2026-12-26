import { beforeEach, describe, expect, it } from 'vitest';
import { newClip, newTrack } from '../../make/takes';
import { testSection, testSong } from '../../make/test-tools';
import type { StemKind, Take } from '../../model';
import { studio } from '../../state/studio.svelte';
import { choose, chooseBand, chooseEmpty, chooseTrack, followSections, usePicks } from './actions';
import { stemsView } from './stems-view.svelte';

const p = testSong([testSection('verse', 2), testSection('chorus', 2), testSection('outro', 1)]);
const [verse, chorus, outro] = p.sections.map((s) => s.id);

const take = (id: string): Take => ({
	id,
	createdAt: 0,
	origin: { type: 'recording', latency: 0 },
	assetId: null,
	from: 0,
	fit: null,
	notes: [],
	madeFor: null,
	kept: false
});
/** Two takes on a clip; the bass has nothing in the outro. */
const track = (kind: StemKind, ids: readonly string[]) => ({
	...newTrack(kind, ''),
	id: kind,
	clips: ids.map((id, i) => ({
		...newClip({ id }, 8),
		id: `${kind} ${i}`,
		takes: [take(`${kind} ${i} a`), take(`${kind} ${i} b`)],
		active: `${kind} ${i} a`
	}))
});

/** What the panel's title and "Make" are about, whose take it shows, and what the bin would delete. */
function panel() {
	const { target, view } = studio;
	const title = studio.project.sections.slice(target.first, target.last + 1).map((s) => s.id);
	return { title, clip: view.clip && [view.clip.id, view.clip.sectionId], scope: stemsView.scope };
}

beforeEach(() => {
	// as if a project were open; there is no storage here to open one from
	studio['doc'].readOnly = null;
	studio.edit('test', () => ({
		...p,
		tracks: [track('vocals', [verse, chorus, outro]), track('bass', [verse, chorus])]
	}));
	choose('bass 0');
});

describe('the panel is about one place', () => {
	it('when another section is selected: the clip of the same track there', () => {
		expect(panel()).toEqual({ title: [verse], clip: ['bass 0', verse], scope: 'stem' });
		studio.view.selectSection(chorus);
		followSections();
		expect(panel()).toEqual({ title: [chorus], clip: ['bass 1', chorus], scope: 'stem' });
	});

	it('when the track has nothing there, or several sections are selected: no clip', () => {
		studio.view.selectSection(outro);
		followSections();
		expect(panel()).toEqual({ title: [outro], clip: null, scope: 'stem' });
		studio.view.selectSection(verse);
		followSections();
		expect(panel().clip).toEqual(['bass 0', verse]);
		studio.view.selectSection(chorus, { extend: true });
		followSections();
		expect(panel()).toMatchObject({ title: [verse, chorus], clip: null });
	});

	it('when it is the whole band: no clip is left for the bin, and back to the stem it is there', () => {
		chooseBand();
		expect(panel()).toEqual({ title: [verse], clip: null, scope: 'band' });
		studio.view.selectSection(chorus);
		followSections();
		expect(panel()).toEqual({ title: [chorus], clip: null, scope: 'band' });
		chooseTrack('bass');
		expect(panel().clip).toEqual(['bass 1', chorus]);
	});

	it('when an empty place is pressed, or a clip was deleted: none is selected by itself', () => {
		chooseEmpty('bass', chorus, false);
		followSections();
		expect(panel()).toEqual({ title: [chorus], clip: null, scope: 'stem' });
		choose('bass 0');
		studio.edits.removeClip('bass 0');
		followSections();
		expect(panel().clip).toBeNull();
	});
});

it('uses a take in several sections in one step to undo', async () => {
	const active = () => studio.project.tracks[1].clips.map((c) => c.active);
	await usePicks([
		{ clipId: 'bass 0', takeId: 'bass 0 b' },
		{ clipId: 'bass 1', takeId: 'bass 1 b' }
	]);
	expect(active()).toEqual(['bass 0 b', 'bass 1 b']);
	studio.undo();
	expect(active()).toEqual(['bass 0 a', 'bass 1 a']);
});
