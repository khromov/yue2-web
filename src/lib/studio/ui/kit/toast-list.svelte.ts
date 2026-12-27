// Short messages at the edge of the studio: what happened, and the one thing to do about it. News
// goes away by itself, or for the next; what went wrong stays until it is read. Toasts.svelte shows them,
// and the bar of the tabs the news (shell/NewsLine.svelte).

export type ToastTone = 'news' | 'warning' | 'error';

/** Text, or a function that gives it in the language shown: it follows the switch. */
export type Words = string | (() => string);

export interface ToastOptions {
	text: Words;
	tone?: ToastTone;
	/** One thing to do: the button's words, and what it does (the message goes then). */
	action?: { label: Words; run(): void };
	/** How long it stays, in seconds; null: until it is closed. News 6, with an action 10. */
	seconds?: number | null;
	/** The same key takes the place of the one before: "3 takes made" after "2 takes made". */
	key?: string;
}

export interface Toast extends ToastOptions {
	id: number;
	tone: ToastTone;
}

/** Older warnings make room. */
const MOST = 4;

export const words = (w: Words): string => (typeof w === 'function' ? w() : w);

export class ToastList {
	items = $state.raw<readonly Toast[]>([]);
	private next = 1;
	private readonly timers: Partial<Record<number, ReturnType<typeof setTimeout>>> = {};
	private paused = false;

	/** Shows a message; the number takes it away again. */
	show(options: ToastOptions): number {
		const tone = options.tone ?? 'news';
		const toast: Toast = { ...options, tone, id: this.next++ };
		const before = options.key ? this.items.find((x) => x.key === options.key) : undefined;
		const kept = this.items.filter((x) => {
			const goes = x === before || (tone === 'news' && x.tone === 'news');
			if (goes) this.stopTimer(x.id);
			return !goes;
		});
		// what needs reading stays; of the rest the oldest goes
		while (kept.length >= MOST) {
			const old = kept.findIndex((x) => this.secondsOf(x) !== null);
			this.stopTimer(kept.splice(Math.max(0, old), 1)[0].id);
		}
		this.items = [...kept, toast];
		if (!this.paused) this.startTimer(toast);
		return toast.id;
	}

	dismiss(id: number) {
		this.stopTimer(id);
		this.items = this.items.filter((x) => x.id !== id);
		// closed by its own key, the focus goes with it, and no event says so
		if (!this.items.length) this.paused = false;
	}

	/** What was said is over: the same was tried again. Of a key that ends in "*", all that begin so. */
	drop(key: string) {
		const start = key.endsWith('*') ? key.slice(0, -1) : null;
		for (const x of this.items)
			if (start === null ? x.key === key : x.key?.startsWith(start)) this.dismiss(x.id);
	}

	/** While the pointer or the focus is on them they stay. */
	pause() {
		this.paused = true;
		for (const x of this.items) this.stopTimer(x.id);
	}

	resume() {
		if (!this.paused) return;
		this.paused = false;
		for (const x of this.items) this.startTimer(x);
	}

	private secondsOf(x: Toast): number | null {
		if (x.seconds !== undefined) return x.seconds;
		return x.tone === 'news' ? (x.action ? 10 : 6) : null;
	}

	private startTimer(x: Toast) {
		const seconds = this.secondsOf(x);
		if (seconds === null) return;
		this.timers[x.id] = setTimeout(() => this.dismiss(x.id), seconds * 1000);
	}

	private stopTimer(id: number) {
		clearTimeout(this.timers[id]);
		delete this.timers[id];
	}
}

/** The studio's list: `toasts.show({ text: () => t('made') })`. */
export const toasts = new ToastList();
