// Listening to a file before it is saved: the file itself, as any player will have it, and not the
// song as the studio plays it. Either is heard, never both.

import { onFrame } from '../kit/frames';

export class FilePlayer {
	/** The id of the sound that plays, or stands where it was stopped; null: none. */
	current = $state<string | null>(null);
	playing = $state(false);
	/** Seconds into it. */
	at = $state(0);
	failed = $state(false);

	private audio: HTMLAudioElement | null = null;
	private url: string | null = null;
	private leave: (() => void) | null = null;
	/** What else sounds has to stop. */
	private readonly quiet: () => void;

	constructor(quiet: () => void) {
		this.quiet = quiet;
	}

	/** Plays a sound from where it was left, or from a second of it; the one that plays stops. */
	async play(id: string, sound: Blob, from?: number): Promise<void> {
		this.quiet();
		const audio = this.load(id, sound);
		if (from !== undefined) this.move(audio, from);
		else if (audio.ended) this.move(audio, 0);
		this.failed = false;
		try {
			await audio.play();
		} catch (e) {
			// stopped before it began, which is no failure
			if (e instanceof DOMException && e.name === 'AbortError') return;
			this.failed = true;
		}
	}

	pause() {
		this.audio?.pause();
	}

	toggle(id: string, sound: Blob): Promise<void> {
		if (this.playing && this.current === id) {
			this.pause();
			return Promise.resolve();
		}
		return this.play(id, sound);
	}

	seek(id: string, sound: Blob, seconds: number) {
		this.move(this.load(id, sound), seconds);
	}

	/** The files are gone, or the page is. */
	clear() {
		this.pause();
		this.leave?.();
		this.leave = null;
		if (this.url) URL.revokeObjectURL(this.url);
		this.audio = this.url = this.current = null;
		this.playing = false;
		this.at = 0;
	}

	private move(audio: HTMLAudioElement, seconds: number) {
		audio.currentTime = Math.max(0, seconds);
		this.at = audio.currentTime;
	}

	private load(id: string, sound: Blob): HTMLAudioElement {
		if (this.audio && this.current === id) return this.audio;
		this.clear();
		this.url = URL.createObjectURL(sound);
		const audio = new Audio(this.url);
		const follow = () => (this.at = audio.currentTime);
		audio.onplaying = () => {
			this.playing = true;
			this.leave ??= onFrame(follow);
		};
		audio.onpause = () => {
			this.playing = false;
			this.leave?.();
			this.leave = null;
			// at its end it stands at the beginning again
			this.at = audio.ended ? 0 : audio.currentTime;
		};
		audio.onerror = () => {
			if (this.audio === audio) this.failed = true;
		};
		this.audio = audio;
		this.current = id;
		this.at = 0;
		return audio;
	}
}
