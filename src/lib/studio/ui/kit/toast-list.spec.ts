import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastList, words } from './toast-list.svelte';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const texts = (list: ToastList) => list.items.map((x) => words(x.text));

describe('messages', () => {
	it('of news go by themselves, those with something to do later', () => {
		const list = new ToastList();
		list.show({ text: 'Saved' });
		vi.advanceTimersByTime(6000);
		expect(texts(list)).toEqual([]);
		list.show({ text: 'Deleted', action: { label: 'Undo', run: () => {} } });
		vi.advanceTimersByTime(6000);
		expect(texts(list)).toEqual(['Deleted']);
		vi.advanceTimersByTime(4000);
		expect(texts(list)).toEqual([]);
	});

	it('of trouble stay until they are closed', () => {
		const list = new ToastList();
		const id = list.show({ text: 'The server is gone', tone: 'error' });
		vi.advanceTimersByTime(3_600_000);
		expect(texts(list)).toEqual(['The server is gone']);
		list.dismiss(id);
		expect(texts(list)).toEqual([]);
	});

	it('wait while they are looked at', () => {
		const list = new ToastList();
		list.show({ text: 'Saved' });
		vi.advanceTimersByTime(5000);
		list.pause();
		list.show({ text: 'Saved again' });
		vi.advanceTimersByTime(60_000);
		expect(texts(list)).toEqual(['Saved again']);
		list.resume();
		vi.advanceTimersByTime(6000);
		expect(texts(list)).toEqual([]);
	});

	it('go by themselves again after one was closed with the focus in it', () => {
		const list = new ToastList();
		const id = list.show({ text: 'Saved' });
		list.pause();
		list.dismiss(id);
		list.show({ text: 'Saved again' });
		vi.advanceTimersByTime(6000);
		expect(texts(list)).toEqual([]);
	});

	it('of the same key take each other’s place', () => {
		const list = new ToastList();
		list.show({ text: '1 take', key: 'made' });
		vi.advanceTimersByTime(4000);
		list.show({ text: '2 takes', key: 'made' });
		expect(texts(list)).toEqual(['2 takes']);
		// with a time of its own
		vi.advanceTimersByTime(4000);
		expect(texts(list)).toEqual(['2 takes']);
	});

	it('never pile up: news is only the newest, and trouble stays beside it', () => {
		const list = new ToastList();
		list.show({ text: 'trouble', tone: 'error' });
		for (let i = 1; i <= 6; i++) list.show({ text: `news ${i}` });
		expect(texts(list)).toEqual(['trouble', 'news 6']);
	});

	it('go when what they were about is tried again', () => {
		const list = new ToastList();
		list.show({ text: 'a.wav is too big', tone: 'error', key: 'file a.wav' });
		list.show({ text: 'b.wav is too big', tone: 'error', key: 'file b.wav' });
		list.show({ text: 'No sound', tone: 'error', key: 'play' });
		list.drop('file');
		expect(texts(list)).toHaveLength(3);
		list.drop('file *');
		expect(texts(list)).toEqual(['No sound']);
		list.drop('play');
		expect(texts(list)).toEqual([]);
	});
});
