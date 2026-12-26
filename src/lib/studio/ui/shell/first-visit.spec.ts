import { describe, expect, it } from 'vitest';
import { emptyProject, starterProject } from '../../state/starter';
import { inThisTab, isStarter } from './first-visit';

describe('isStarter', () => {
	it('is the song a first visit finds, and no other', () => {
		expect(isStarter(starterProject(), 1)).toBe(true);
		// the list isn't there yet; there are other songs; it is an empty one
		expect(isStarter(starterProject(), undefined)).toBe(false);
		expect(isStarter(starterProject(), 2)).toBe(false);
		expect(isStarter(emptyProject(), 1)).toBe(false);
	});

	it('is it no longer once something was made', () => {
		const made = { ...starterProject(), songs: [{}] } as ReturnType<typeof starterProject>;
		expect(isStarter(made, 1)).toBe(false);
	});
});

describe('inThisTab', () => {
	/** The browser's locks, as far as they are used. */
	function locks() {
		let held = false;
		const request = async (_: string, __: unknown, use: (lock: object | null) => unknown) => {
			if (held) return use(null);
			held = true;
			await use({});
			held = false;
		};
		return { request } as unknown as Pick<LockManager, 'request'>;
	}

	it('is so in one tab at a time, until it is closed there', async () => {
		const all = locks();
		let close = () => {};
		const closed = new Promise<void>((resolve) => (close = resolve));
		expect(await inThisTab(closed, all)).toBe(true);
		expect(await inThisTab(closed, all)).toBe(false);
		close();
		await new Promise((r) => setTimeout(r));
		expect(await inThisTab(closed, all)).toBe(true);
	});

	it('is so where the browser has no locks, or refuses them', async () => {
		const refuses = { request: () => Promise.reject(new Error('no')) };
		expect(await inThisTab(Promise.resolve(), undefined)).toBe(true);
		expect(await inThisTab(Promise.resolve(), refuses as never)).toBe(true);
	});
});
