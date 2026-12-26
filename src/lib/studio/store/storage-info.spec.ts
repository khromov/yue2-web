import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noise } from './test-project';
import { TestStorage } from './test-storage';
import { tab, type Tab } from './test-tab';

let storage: TestStorage;
let t: Tab;
beforeEach(async () => {
	storage = new TestStorage();
	t = await tab(storage);
});
afterEach(() => vi.unstubAllGlobals());

describe('storageInfo', () => {
	it('adds the studio’s own files to what the browser says', async () => {
		storage.estimate = { usage: 5000, quota: 9000 };
		const { bytes } = await t.assets.writeSound(noise(10), 1);
		expect(await t.info.storageInfo()).toEqual({
			usage: 5000,
			quota: 9000,
			persistent: false,
			studio: { sounds: bytes, latents: 0, fitted: 0 }
		});
	});

	it('says what it doesn’t know, where the browser won’t', async () => {
		storage.estimate = null;
		expect(await t.info.storageInfo()).toMatchObject({ usage: null, persistent: false });
		vi.stubGlobal('navigator', {});
		expect(await t.info.storageInfo()).toMatchObject({
			usage: null,
			quota: null,
			persistent: null
		});
		expect(await t.info.askToPersist()).toBe(false);
	});

	it('asks to keep the data once', async () => {
		const persist = vi.spyOn(storage.navigator.storage, 'persist');
		expect(await t.info.askToPersist()).toBe(true);
		expect(await t.info.askToPersist()).toBe(true);
		expect(persist).toHaveBeenCalledTimes(1);
		expect((await t.info.storageInfo()).persistent).toBe(true);
	});
});
