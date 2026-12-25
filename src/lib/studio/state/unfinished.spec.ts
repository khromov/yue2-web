import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { StudioJob } from './queue.svelte';
import { keepUnfinished, takeUnfinished } from './unfinished';

const kept = new Map<string, string>();
beforeEach(() => {
	kept.clear();
	vi.stubGlobal('localStorage', {
		getItem: (key: string) => kept.get(key) ?? null,
		setItem: (key: string, value: string) => void kept.set(key, value),
		removeItem: (key: string) => void kept.delete(key)
	});
});
afterEach(() => vi.unstubAllGlobals());

const job = (kind: 'song' | 'notes', active: boolean) =>
	({
		id: 'not kept',
		kind,
		stem: null,
		sectionIds: ['a'],
		projectId: 'p',
		order: { kind, takes: 1 },
		active,
		lane: kind === 'song' ? 'gpu' : 'ear'
	}) as unknown as StudioJob;

it('tells the next visit, once, what was still being made', () => {
	keepUnfinished([job('song', true), job('song', false), job('notes', true)]);
	const [one, ...others] = takeUnfinished();
	expect(one).toEqual({
		kind: 'song',
		stem: null,
		sectionIds: ['a'],
		projectId: 'p',
		order: { kind: 'song', takes: 1 }
	});
	expect([others, takeUnfinished()]).toEqual([[], []]);
});

it('keeps what was not told yet when a page closes with nothing to do', () => {
	keepUnfinished([job('song', true)]);
	keepUnfinished([]);
	expect(takeUnfinished()).toHaveLength(1);
});

it('makes nothing of what is no such list', () => {
	for (const text of ['{', '{}', '[null, 1, {"projectId": "p"}]']) {
		kept.set('yue2.studio.unfinished', text);
		expect(takeUnfinished()).toEqual([]);
	}
});
