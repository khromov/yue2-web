import { expect, it } from 'vitest';
import type { Song } from '../../model';
import { starterProject } from '../../state/starter';
import { studioTab } from '../../state/test-rig';
import { TestStorage } from '../../store/test-storage';
import { goOf, whyNotGo } from './go';

const p = starterProject();
/** Nothing of it is there yet, so all of it can be made. */
const made = { ...p, songs: [{ kind: 'band' } as Song] };

it('makes the song first, then what has changed, then more takes', () => {
	expect(goOf(p, [{ first: 0, last: 5 }])).toEqual({ what: 'first' });
	expect(goOf({ ...p, songs: [{ kind: 'solo' } as Song] }, [])).toEqual({ what: 'first' });
	expect(goOf(made, [])).toEqual({ what: 'again', run: null });
	const pending = [
		{ first: 1, last: 2 },
		{ first: 4, last: 4 }
	];
	expect(goOf(made, pending)).toEqual({ what: 'changed', runs: pending, sections: 3 });
});

it('is about what is selected, once nothing has changed', () => {
	const two = { first: 1, last: 2 };
	expect(goOf(made, [], two)).toEqual({ what: 'again', run: two });
	// all of it is the song
	expect(goOf(made, [], { first: 0, last: 5 })).toEqual({ what: 'again', run: null });
	expect(goOf(p, [], two)).toEqual({ what: 'first' });
	expect(goOf(made, [{ first: 4, last: 4 }], two)).toMatchObject({ what: 'changed', sections: 1 });
});

it('makes the song anew when all of it has changed', () => {
	expect(goOf(made, [{ first: 0, last: 5 }])).toEqual({ what: 'first' });
});

it('makes a section that has changed also where the song is too long to be made at once', async () => {
	const { studio } = await studioTab(new TestStorage());
	for (const s of studio.project.sections) studio.edits.resizeSection(s.id, 50);
	const { queue } = studio;
	expect(whyNotGo(queue, { what: 'first' })).toBe('too-long');
	const whole = { first: 0, last: studio.project.sections.length - 1 };
	const one = { first: 1, last: 1 };
	expect(whyNotGo(queue, { what: 'changed', runs: [one], sections: 1 })).toBeNull();
	// what can be made of it is made
	expect(whyNotGo(queue, { what: 'changed', runs: [whole, one], sections: 2 })).toBeNull();
	expect(whyNotGo(queue, { what: 'changed', runs: [whole], sections: 6 })).toBe('too-long');
});
