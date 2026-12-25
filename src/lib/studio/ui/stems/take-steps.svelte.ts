// Going from take to take of a clip faster than each can be put in its place: a part made alone is
// measured first, so that it is as loud as the one before it. What was asked for last counts, the
// clip shows it at once, and the steps between are left out.

import { SvelteMap } from 'svelte/reactivity';
import type { Clip } from '../../model';
import { takeBeside } from './takes';

export class TakeSteps {
	private readonly wanted = new SvelteMap<string, string | null>();
	private readonly choose: (clipId: string, takeId: string | null) => Promise<unknown>;

	/** `choose`: edits.chooseTake. */
	constructor(choose: (clipId: string, takeId: string | null) => Promise<unknown>) {
		this.choose = choose;
	}

	/** The take a clip plays, or will in a moment. */
	of(clip: Pick<Clip, 'id' | 'active'>): string | null {
		const wanted = this.wanted.get(clip.id);
		return wanted === undefined ? clip.active : wanted;
	}

	/** One further, or one back; round and round. Gives the take it comes to. */
	step(clip: Pick<Clip, 'id' | 'active' | 'takes'>, by: 1 | -1): string | null {
		const next = takeBeside(clip.takes, this.of(clip), by);
		void this.take(clip.id, next);
		return next;
	}

	async take(clipId: string, takeId: string | null): Promise<void> {
		const busy = this.wanted.has(clipId);
		this.wanted.set(clipId, takeId);
		if (busy) return;
		try {
			let now: string | null | undefined;
			while (now !== this.wanted.get(clipId)) {
				now = this.wanted.get(clipId)!;
				await this.choose(clipId, now);
			}
		} finally {
			this.wanted.delete(clipId);
		}
	}
}
