// Which lines are made next, and which sounds are kept. Pure, but for the shelf.

import type { SampleSource } from '../audio/sound';
import type { LineSound } from './types';

/** Where a line is in the song, in quarter notes. */
export interface Span {
	from: number;
	to: number;
}

/** What is over by less than this is as good as over, in quarter notes. */
const NEARLY = 0.5;

/**
 * Lines in the order they will be heard from beat `at` on: those still to come, then those the loop,
 * or the next time the song is played, comes back to.
 */
export function inOrder<T extends Span>(lines: readonly T[], at: number, loop: Span | null): T[] {
	const inLoop = (l: Span) => !loop || (l.to > loop.from + 1e-3 && l.from < loop.to - 1e-3);
	const rank = (l: Span) => (inLoop(l) ? 0 : 2) + (l.to > at + NEARLY ? 0 : 1);
	return [...lines].sort((a, b) => rank(a) - rank(b) || a.from - b.from);
}

/** Bytes of sound that are kept: eight minutes of speech without a pause. */
export const MOST_BYTES = 48 << 20;

/** The first of the lines that fit in there together: what comes later is made later. */
export function withinBounds<T extends { bytes: number }>(
	lines: readonly T[],
	most = MOST_BYTES
): T[] {
	let sum = 0;
	const end = lines.findIndex((l) => (sum += l.bytes) > most);
	return end < 0 ? [...lines] : lines.slice(0, end);
}

/** Ids of the sounds on the shelf, among those of the project's own. */
const PREFIX = 'voice:';

interface Shelved {
	id: string;
	/** null: there was nothing to say. */
	sound: LineSound | null;
}

/** The lines made, by what they were made from. In memory only. */
export class SoundShelf {
	/** The one asked for last at the end. */
	private readonly sounds = new Map<string, Shelved>();
	private readonly byId = new Map<string, LineSound>();
	private count = 0;
	bytes = 0;

	constructor(readonly most = MOST_BYTES) {}

	get(key: string): Shelved | undefined {
		const found = this.sounds.get(key);
		if (found) {
			this.sounds.delete(key);
			this.sounds.set(key, found);
		}
		return found;
	}

	/** Puts one there, and takes away the oldest there is no room for, never one of `wanted`. */
	put(key: string, sound: LineSound | null, wanted: ReadonlySet<string>) {
		this.drop(key);
		const id = `${PREFIX}${++this.count}`;
		this.sounds.set(key, { id, sound });
		if (sound) {
			this.byId.set(id, sound);
			this.bytes += sound.audio.byteLength;
		}
		for (const old of [...this.sounds.keys()]) {
			if (this.bytes <= this.most) return;
			if (old !== key && !wanted.has(old)) this.drop(old);
		}
	}

	private drop(key: string) {
		const old = this.sounds.get(key);
		if (!old) return;
		this.sounds.delete(key);
		this.byId.delete(old.id);
		this.bytes -= old.sound?.audio.byteLength ?? 0;
	}

	clear() {
		this.sounds.clear();
		this.byId.clear();
		this.bytes = 0;
	}

	/** The project's sounds, and those here beside them, for the player. */
	beside(source: SampleSource): SampleSource {
		return {
			read: (id, from, frames, rate) => {
				if (!id.startsWith(PREFIX)) return source.read(id, from, frames, rate);
				// one that had to go while it was still played is silent
				const part = this.byId.get(id)?.audio.subarray(from, from + frames);
				return [Float32Array.from(part ?? [], (x) => x / 32767)];
			}
		};
	}
}
