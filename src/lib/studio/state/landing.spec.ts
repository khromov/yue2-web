import { describe, expect, it } from 'vitest';
import { historySteps, record, redo, startHistory, undo, type History } from '../store/history';
import { jobLabel, land, landQuietly, plainLabel, type Arrival } from './landing';

// a state is a text: edits put letters in front, what a job makes comes at the end, in brackets where
// it is there and isn't heard
type H = History<string>;
const edit = (h: H, letter: string, at = 1) => record(h, letter + h.present, { label: letter, at });
const label = jobLabel('made.song', '7');
const heard = (s: string) => s.replace(/\(.*?\)/g, '');

/** What comes, put where it was before if it comes again. */
const put = (what: string) => (s: string) => s.replace(`(${what})`, '') + what;
const take = (what: string, o: Partial<Arrival<string>> = {}): Arrival<string> => ({
	label,
	change: put(what),
	keep: (s) => (s.includes(what) ? s : `${s}(${what})`),
	heard,
	asked: 9,
	...o
});
/** Found in what is there: notes, new stems. Undo takes all of it back. */
const find = (what: string, o: Partial<Arrival<string>> = {}): Arrival<string> => ({
	label,
	change: (s) => s + what,
	heard,
	asked: 9,
	...o
});

describe('a take', () => {
	it('is there in every state, and only that it is heard can be undone', () => {
		let h: H = edit(edit(startHistory(''), 'a'), 'b');
		h = land(h, take('1'));
		expect(h.present).toBe('ba1');
		expect(plainLabel(h.past.at(-1)!.label)).toBe('made.song');
		expect(historySteps(h)).toEqual(['(1)', 'a(1)', 'ba(1)', 'ba1']);
		// another edit empties redo, and it is still among the takes
		h = edit(undo(h), 'c');
		expect([h.present, h.future]).toEqual(['cba(1)', []]);
	});

	it('is no step at all where nobody hears it', () => {
		let h: H = undo(edit(edit(startHistory(''), 'a'), 'b'));
		h = land(h, take('1', { change: take('1').keep }));
		expect(historySteps(h)).toEqual(['(1)', 'a(1)', 'ba(1)']);
		expect([h.past.length, h.future.length]).toEqual([1, 1]);
	});

	it('is one step however often the job delivers', () => {
		let h: H = land(edit(startHistory(''), 'a'), take('1'));
		h = land(h, take('2', { change: take('2').keep }));
		expect([h.present, undo(h).present]).toEqual(['a1(2)', 'a(1)(2)']);
		expect(h.past.length).toBe(2);
		expect(redo(undo(h)).present).toBe('a1(2)');
	});

	it('comes before what was edited since it was asked for', () => {
		let h: H = edit(startHistory(''), 'a', 1);
		h = edit(edit(h, 'b', 11), 'c', 12);
		h = land(h, take('1', { asked: 10 }));
		expect(h.present).toBe('cba1');
		expect(historySteps(h)).toEqual(['(1)', 'a(1)', 'a1', 'ba1', 'cba1']);
		expect(h.past.map((s) => plainLabel(s.label))).toEqual(['a', 'made.song', 'b', 'c']);
	});

	it('lets words that are being typed go on being one step', () => {
		const typed = (h: H, at: number) => record(h, 'a' + h.present, { label: 'a', thing: 'a', at });
		let h: H = land(typed(startHistory(''), 11), take('1', { asked: 10 }));
		h = typed(h, 12);
		expect([h.present, h.past.length]).toEqual(['aa1', 2]);
		// one that comes last closes the step: what is typed next is no part of it
		h = land(typed(startHistory(''), 8), take('1'));
		expect(typed(h, 12).past.length).toBe(3);
	});

	it('is the last step where it was not heard before the edits', () => {
		// in a state without a "b" there is no place for it
		const change = (s: string) => (s.includes('b') ? put('1')(s) : s);
		const h = land(edit(startHistory(''), 'b', 11), take('1', { change, asked: 10 }));
		expect(h.past.map((s) => plainLabel(s.label))).toEqual(['b', 'made.song']);
	});

	it('stays unheard when that was undone, whatever else the job delivers', () => {
		let h: H = undo(land(startHistory('x'), take('1')));
		h = land(h, take('2'));
		expect([h.present, h.past.length]).toEqual(['x(1)(2)', 0]);
		expect(redo(h).present).toBe('x12');
	});
});

describe('what is found in what is there', () => {
	it('is taken back whole', () => {
		let h: H = edit(startHistory(''), 'a');
		h = land(h, find('1'));
		h = land(h, find('2'));
		expect(h.present).toBe('a12');
		expect(undo(h).present).toBe('a');
	});

	it('takes nothing away that could be redone', () => {
		let h: H = undo(edit(edit(startHistory(''), 'a'), 'b'));
		h = land(h, find('1'));
		expect(h.present).toBe('a1');
		expect(redo(h).present).toBe('ba1');
		expect(undo(h).present).toBe('a');
		expect(redo(redo(undo(h))).present).toBe('ba1');
	});

	it('goes to where the job was undone, if it is for that, else into the present', () => {
		const again = (s: string) => s.includes('1');
		const h: H = undo(land(startHistory('x'), find('1')));
		const there = land(h, find('!', { again }));
		expect([there.present, redo(there).present]).toEqual(['x', 'x1!']);
		const here = land(h, find('!', { again: () => false }));
		expect([here.present, undo(here).present, redo(here).present]).toEqual(['x!', 'x', 'x1!']);
	});
});

it('lands unseen in every state, as no step', () => {
	const h: H = landQuietly(undo(edit(edit(startHistory(''), 'a'), 'b')), (s) => s + '*');
	expect(historySteps(h)).toEqual(['*', 'a*', 'ba*']);
	expect([h.past.length, h.future.length]).toEqual([1, 1]);
});

it('changes nothing when nothing came', () => {
	const h: H = startHistory('a');
	expect(land(h, take('1', { change: (s) => s }))).toBe(h);
});
