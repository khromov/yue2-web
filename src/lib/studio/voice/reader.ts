// Makes lines, and remembers how each was spoken. What the worker does, without the worker.

import { makeLine } from './line';
import type { LineSound, Speaker, Spoken, VoiceLine } from './types';
import type { VoiceId } from './catalog';

/** Lines whose speech is kept: more than any song has. Each is a few kB, or a second or two of sound. */
const REMEMBERED = 200;

export class Reader {
	private readonly speakers = new Map<VoiceId | null, Promise<Speaker>>();
	/** The one used last at the end. */
	private readonly spoken = new Map<string, Spoken | null>();

	constructor(private readonly loadSpeaker: (voice: VoiceId | null) => Promise<Speaker>) {}

	load(voice: VoiceId | null): Promise<Speaker> {
		let speaker = this.speakers.get(voice);
		if (!speaker) {
			speaker = this.loadSpeaker(voice);
			this.speakers.set(voice, speaker);
			// a failed one must not stick: the next line tries again
			speaker.catch(() => this.speakers.delete(voice));
		}
		return speaker;
	}

	/** null: there is nothing to say in it. */
	async make(voice: VoiceId | null, line: VoiceLine): Promise<LineSound | null> {
		const speaker = await this.load(voice);
		const key = `${voice} ${line.sex} ${line.text}`;
		let spoken = this.spoken.get(key);
		if (spoken === undefined) spoken = await speaker.speak(line.text, line.sex);
		this.spoken.delete(key);
		this.spoken.set(key, spoken);
		if (this.spoken.size > REMEMBERED) this.spoken.delete(this.spoken.keys().next().value!);
		return spoken && makeLine(speaker, spoken, line);
	}
}
