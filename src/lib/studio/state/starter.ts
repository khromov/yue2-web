// The song a first visit finds: small and whole, so that every tab has something to show, and ready
// to be played as chords and to be made. In English in every language, as the app's other
// examples are: the model reads it. And an empty project, for who starts from nothing.

import { newId, PROJECT_VERSION, type Project, type Section, type SectionKind } from '../model';
import { newSection } from '../make/sections';
import { fitChords } from '../theory/spans';
import { sectionBeats } from '../model';
import { USUAL_STRENGTH } from './settings';

const FOUR = { beats: 4, unit: 4 } as const;

/** Before one is open: never shown, never saved, never changed. */
export const NO_PROJECT: Project = {
	version: PROJECT_VERSION,
	id: '',
	name: '',
	createdAt: 0,
	modifiedAt: 0,
	tempo: 100,
	meter: FOUR,
	key: 'C',
	style: '',
	strength: USUAL_STRENGTH,
	sections: [],
	tracks: [],
	songs: [],
	assets: [],
	masterLevel: 0
};

/** A project with one empty verse. Its name is '' until it gets one: the page says "Untitled". */
export function emptyProject(over: Partial<Project> = {}): Project {
	const now = Date.now();
	return {
		...NO_PROJECT,
		id: newId(),
		createdAt: now,
		modifiedAt: now,
		meter: { ...FOUR },
		strength: { ...USUAL_STRENGTH },
		sections: [newSection('verse', 8, FOUR)],
		...over
	};
}

const VERSE = ['Am', 'F', 'C', 'G'];
const CHORUS = ['F', 'G', 'Am', 'C'];

const part = (kind: SectionKind, bars: number, chords: string[], lines: string[] = []): Section => {
	const s = newSection(kind, bars, FOUR);
	const row = chords.map((chord) => ({ chord, beats: 4 }));
	return { ...s, chords: fitChords(row, sectionBeats(s, FOUR)), lyrics: lines.join('\n') };
};

const REFRAIN = [
	'Nearly there, I’m nearly there',
	'Salt and summer in the air',
	'Every mile a little prayer',
	'Nearly there, I’m nearly there'
];

export function starterProject(over: Partial<Project> = {}): Project {
	return emptyProject({
		name: 'Nearly there',
		tempo: 104,
		key: 'Am',
		style:
			'English, indie pop, warm female vocal, electric piano, clean electric guitar, bass guitar, drums',
		sections: [
			part('intro', 4, VERSE),
			part('verse', 8, VERSE, [
				'The last bus hums along the bay',
				'The window turns the town to grey',
				'I keep your letter in my coat',
				'A paper moon, a paper boat'
			]),
			part('chorus', 8, CHORUS, REFRAIN),
			part('verse', 8, VERSE, [
				'The harbour clock is running slow',
				'The morning has a way to go',
				'I know the hill, I know the door',
				'I never climbed so fast before'
			]),
			part('chorus', 8, CHORUS, REFRAIN),
			part('outro', 4, ['F', 'G', 'Am', 'Am'])
		],
		...over
	});
}
