import { describe, expect, it } from 'vitest';
import {
	closeStep,
	historySteps,
	MAX_STEPS,
	MERGE_WITHIN,
	record,
	redo,
	redoLabel,
	startHistory,
	undo,
	undoLabel
} from './history';

const level = (at: number, thing = 'track 1 level') => ({ label: 'level', thing, at });

describe('history', () => {
	it('goes back and forth over the states themselves, naming the edits', () => {
		const states = [{ n: 0 }, { n: 1 }, { n: 2 }];
		let h = startHistory(states[0]);
		expect([undoLabel(h), redoLabel(h)]).toEqual([null, null]);
		h = record(h, states[1], { label: 'chord' });
		h = record(h, states[2], { label: 'mute' });
		expect(undoLabel(h)).toBe('mute');
		h = undo(h);
		expect(h.present).toBe(states[1]);
		expect([undoLabel(h), redoLabel(h)]).toEqual(['chord', 'mute']);
		h = undo(undo(h));
		expect(h.present).toBe(states[0]);
		h = redo(redo(redo(h)));
		expect(h.present).toBe(states[2]);
		expect([undoLabel(h), redoLabel(h)]).toEqual(['mute', null]);
	});

	it('forgets what was undone at the next edit', () => {
		let h = record(startHistory('a'), 'b', { label: '1' });
		h = record(undo(h), 'c', { label: '2' });
		expect(redoLabel(h)).toBeNull();
		expect(historySteps(h)).toEqual(['a', 'c']);
	});

	it('takes quick edits of one thing as one step', () => {
		let h = startHistory(0);
		for (let i = 1; i <= 50; i++) h = record(h, i, level(i * 100));
		expect(h.past).toHaveLength(1);
		expect(undo(h).present).toBe(0);
		expect(redo(undo(h)).present).toBe(50);
	});

	it('starts another for a pause, another thing, an edit in between, an undo or a closed step', () => {
		const h = record(startHistory(0), 1, level(0));
		const steps = (next: typeof h) => next.past.length;
		expect(steps(record(h, 2, level(MERGE_WITHIN)))).toBe(1);
		expect(steps(record(h, 2, level(MERGE_WITHIN + 1)))).toBe(2);
		expect(steps(record(h, 2, level(1, 'track 2 level')))).toBe(2);
		expect(steps(record(closeStep(h), 2, level(1)))).toBe(2);
		const between = record(h, 2, { label: 'mute', at: 1 });
		expect(steps(record(between, 3, level(2)))).toBe(3);
		const undone = undo(record(h, 2, { label: 'mute', at: 1 }));
		expect(steps(record(undone, 3, level(2)))).toBe(2);
	});

	it('is untouched by an edit that changed nothing', () => {
		const state = {};
		const h = startHistory(state);
		expect(record(h, state, { label: 'x' })).toBe(h);
	});

	it('keeps the last steps only', () => {
		let h = startHistory(0);
		for (let i = 1; i <= MAX_STEPS + 5; i++) h = record(h, i, { label: `${i}` });
		expect(historySteps(h)).toHaveLength(MAX_STEPS + 1);
		for (let i = 0; i <= MAX_STEPS + 5; i++) h = undo(h);
		expect(h.present).toBe(5);
		expect(historySteps(h)).toHaveLength(MAX_STEPS + 1);
	});
});
