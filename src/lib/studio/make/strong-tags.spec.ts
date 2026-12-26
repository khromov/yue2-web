import { describe, expect, it } from 'vitest';
import { hashSection, type TagStrength } from '../model';
import { bandJobs } from './band';
import { copySection, splitSection } from './sections';
import { soloJobs } from './solo';
import { sectionStates } from './stale';
import { emphasisFor, strongIn, tagWeights, withStyle } from './strong-tags';
import { placeMade } from './takes';
import { makeAll } from './test-make';
import { frozen, SELECTION, testSection, testSong, testTools } from './test-tools';

const sax: TagStrength = { tag: 'saxophone', weight: 1 };
const strong = (style: string, ...tags: TagStrength[]) => withStyle(testSong([]), style, tags);

describe('the tags that are heard more', () => {
	it('are those of the line, in whatever capitals, each once and three at most', () => {
		const all = ['a', 'b', 'c', 'd'].map((tag) => ({ tag, weight: 2 as const }));
		expect(strongIn('Pop, SAXOPHONE ', [sax])).toEqual([sax]);
		expect(strongIn('pop, sax', [sax])).toEqual([]);
		expect(strongIn('Saxophone, pop, saxophone', [sax, { ...sax, weight: 2 }])).toEqual([sax]);
		expect(strongIn('d, c, b, a', all)).toEqual(all.slice(0, 3));
		// these are the studio's own to say, so there is nothing to make stronger
		expect(strongIn('100 BPM, instrumental', [{ tag: '100 bpm', weight: 1 }])).toEqual([]);
		expect(strongIn('instrumental', [{ tag: 'instrumental', weight: 1 }])).toEqual([]);
	});

	it('are shown as they are written, beside those that are as usual', () => {
		expect(tagWeights(strong('Pop, Saxophone, drums, saxophone', sax))).toEqual([
			{ tag: 'Pop', weight: 0 },
			{ tag: 'Saxophone', weight: 1 },
			{ tag: 'drums', weight: 0 }
		]);
	});

	it('leave no field behind where there are none', () => {
		const p = strong('pop, saxophone', sax);
		expect(p.strongTags).toEqual([sax]);
		expect(withStyle(p, 'pop', p.strongTags!)).not.toHaveProperty('strongTags');
		expect(emphasisFor(p)).toEqual([{ kind: 'tag', text: 'saxophone', weight: 1 }]);
		expect(emphasisFor(strong('pop'))).toBeUndefined();
	});
});

describe('a song with a strong tag', () => {
	const sections = [testSection('verse', 2), testSection('chorus', 2)];
	const p = frozen(withStyle(testSong(sections), 'Pop, Saxophone', [{ ...sax, weight: 2 }]));
	const plain = frozen(withStyle(p, p.style, []));

	it('asks for it with the whole band, and an instrument alone does not', () => {
		const emphasis = [{ kind: 'tag', text: 'saxophone', weight: 2 }];
		for (const job of bandJobs(p, SELECTION, { takes: 2 }))
			expect(job.music).toMatchObject({ emphasis });
		expect(bandJobs(p, SELECTION, { run: { first: 1, last: 1 } })[0].music.emphasis).toEqual(
			emphasis
		);
		expect(bandJobs(plain, SELECTION)[0].music).not.toHaveProperty('emphasis');
		// also where its own words have the tag
		const alone = { run: { first: 0, last: 0 }, kind: 'lead', style: 'solo saxophone' } as const;
		expect(soloJobs(p, SELECTION, alone)[0].music).not.toHaveProperty('emphasis');
	});

	it('is up to date with another strength', async () => {
		const seeds = [{ lmSeed: 3, seed: 7 }];
		const [made] = await makeAll(testTools(), bandJobs(plain, SELECTION, { seeds }));
		const with_ = placeMade(plain, made);
		const states = (q: typeof p) => sectionStates(q);
		const later = withStyle(with_, with_.style, [sax]);
		expect(later.strongTags).toEqual([sax]);
		expect(states(later)).toEqual(states(with_));
		expect(hashSection(later, later.sections[0])).toBe(hashSection(plain, plain.sections[0]));
	});

	it('keeps it when a section is split or copied', () => {
		const [verse] = p.sections;
		for (const q of [splitSection(p, verse.id, 1), copySection(p, verse.id)]) {
			expect(q.sections).toHaveLength(3);
			expect(q.strongTags).toEqual(p.strongTags);
		}
	});
});
