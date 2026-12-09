import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepAwake } from './wake-lock';

/** A stand-in for the Screen Wake Lock API, its sentinels and the page's visibility. */
class FakeSentinel extends EventTarget {
	released = false;
	readonly type = 'screen';
	release = vi.fn(async () => {
		this.drop();
	});
	/** The lock ends, by release() or by the browser: 'release' fires once. */
	drop() {
		if (this.released) return;
		this.released = true;
		this.dispatchEvent(new Event('release'));
	}
}

class FakePage extends EventTarget {
	visibilityState: DocumentVisibilityState = 'visible';
	sentinels: FakeSentinel[] = [];
	/** Each request waits for this to settle it, when set (a request still in flight). */
	gate: { promise: Promise<void>; open: () => void; refuse: () => void } | null = null;
	refuse = false;
	request = vi.fn(async (type: string) => {
		expect(type).toBe('screen');
		if (this.gate) await this.gate.promise;
		if (this.refuse) throw new DOMException('Refused', 'NotAllowedError');
		const s = new FakeSentinel();
		this.sentinels.push(s);
		return s;
	});

	hold() {
		let open!: () => void;
		let refuse!: () => void;
		const promise = new Promise<void>((resolve, reject) => {
			open = resolve;
			refuse = () => reject(new DOMException('Refused', 'NotAllowedError'));
		});
		this.gate = { promise, open, refuse };
		return this.gate;
	}

	/** Hidden: the browser releases every lock. */
	hide() {
		this.visibilityState = 'hidden';
		for (const s of this.sentinels) s.drop();
		this.dispatchEvent(new Event('visibilitychange'));
	}

	show() {
		this.visibilityState = 'visible';
		this.dispatchEvent(new Event('visibilitychange'));
	}

	get held() {
		return this.sentinels.filter((s) => !s.released).length;
	}
}

const settle = () => new Promise((r) => setTimeout(r, 0));

let page: FakePage;

beforeEach(() => {
	page = new FakePage();
	vi.stubGlobal('document', page);
	vi.stubGlobal('navigator', { wakeLock: { request: page.request } });
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('keepAwake', () => {
	it('holds a screen lock until released', async () => {
		const release = keepAwake();
		await settle();
		expect(page.request).toHaveBeenCalledTimes(1);
		expect(page.held).toBe(1);
		release();
		await settle();
		expect(page.held).toBe(0);
		expect(page.sentinels[0].release).toHaveBeenCalledTimes(1);
		// Twice is harmless
		release();
		expect(page.sentinels[0].release).toHaveBeenCalledTimes(1);
	});

	it('asks again each time the page shows, and not once released', async () => {
		const release = keepAwake();
		await settle();
		page.hide();
		await settle();
		expect(page.held).toBe(0);
		expect(page.request).toHaveBeenCalledTimes(1);
		page.show();
		await settle();
		expect(page.request).toHaveBeenCalledTimes(2);
		expect(page.held).toBe(1);
		// Shown again while held: no second lock
		page.show();
		await settle();
		expect(page.request).toHaveBeenCalledTimes(2);

		release();
		page.hide();
		page.show();
		await settle();
		expect(page.request).toHaveBeenCalledTimes(2);
		expect(page.held).toBe(0);
	});

	it('waits for a hidden page to show', async () => {
		page.visibilityState = 'hidden';
		const release = keepAwake();
		await settle();
		expect(page.request).not.toHaveBeenCalled();
		page.show();
		await settle();
		expect(page.held).toBe(1);
		release();
	});

	it('releases a lock granted after it was let go', async () => {
		const gate = page.hold();
		const release = keepAwake();
		release();
		gate.open();
		await settle();
		expect(page.request).toHaveBeenCalledTimes(1);
		expect(page.sentinels).toHaveLength(1);
		expect(page.held).toBe(0);
	});

	it('asks again when the page showed while a request was refused for hiding', async () => {
		const gate = page.hold();
		const release = keepAwake();
		page.hide();
		page.show();
		expect(page.request).toHaveBeenCalledTimes(1);
		page.gate = null;
		gate.refuse();
		await settle();
		expect(page.request).toHaveBeenCalledTimes(2);
		expect(page.held).toBe(1);
		release();
	});

	it('takes a refusal quietly, and does not insist', async () => {
		page.refuse = true;
		const release = keepAwake();
		await settle();
		expect(page.request).toHaveBeenCalledTimes(1);
		expect(page.held).toBe(0);
		release();
	});

	it('does nothing without the API', async () => {
		vi.stubGlobal('navigator', {});
		const release = keepAwake();
		await settle();
		expect(page.request).not.toHaveBeenCalled();
		expect(() => release()).not.toThrow();
	});
});
