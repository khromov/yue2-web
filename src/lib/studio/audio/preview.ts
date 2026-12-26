// Hearing chords, lines and tunes at once with a built-in instrument, apart from the song's
// transport: a chord under the pointer, a progression from the list, a melody being corrected.

import type { Meter, Note } from '../model';
import { chunksOf, renderChunk } from './chunks';
import { audioHost, outputLatency, type AudioHost } from './context';
import { instrumentChannels, instrumentTail, type InstrumentId } from './instruments';
import { patternNotes, type Pattern, type VoicedChord } from './patterns';
import type { Plan } from './plan';
import { Scheduler, type Piece } from './scheduler';
import { beatOfFrame, frameOfBeat, memorySource, RATE } from './sound';

const FOUR: Meter = { beats: 4, unit: 4 };

export interface PreviewOptions {
	host?: AudioHost;
	/** Linear. */
	level?: number;
	destination?(ctx: AudioContext): AudioNode;
}

export interface NotesOptions {
	instrument?: InstrumentId;
	tempo?: number;
	/** Beats after which it begins again; absent: it plays once. */
	loop?: number;
	/**
	 * Told once, however it ends: it has died away, or was stopped or replaced, also before it could
	 * be heard, or the browser didn't let it start. One that is replaced is told after the call for
	 * the other: a button that goes out then must be its own.
	 */
	onEnd?(): void;
}

export interface ChordsOptions extends Omit<NotesOptions, 'loop'> {
	pattern?: Pattern;
	meter?: Meter;
	/** Over and over. */
	loop?: boolean;
}

interface Tune {
	plan: Plan;
	start: number;
	loop: number | null;
	onEnd: () => void;
}

export class Preview {
	private readonly host: AudioHost;
	private scheduler: Scheduler | null = null;
	private ctx: AudioContext | null = null;
	private out: GainNode | null = null;
	/** What plays, and what was asked for since and is being made ready. */
	private tune: Tune | null = null;
	private next: Tune | null = null;
	private release: (() => void) | null = null;

	constructor(private readonly options: PreviewOptions = {}) {
		this.host = options.host ?? audioHost;
	}

	/** One chord; two seconds long unless told. */
	chord(pitches: readonly number[], o: ChordsOptions & { beats?: number } = {}): Promise<void> {
		return this.progression([{ pitches, beats: o.beats ?? 4 }], o);
	}

	progression(chords: readonly VoicedChord[], o: ChordsOptions = {}): Promise<void> {
		const { pattern = 'block', meter = FOUR, tempo = 120 } = o;
		const beats = chords.reduce((sum, c) => sum + c.beats, 0);
		return this.notes(patternNotes(chords, pattern, meter, tempo), {
			instrument: o.instrument ?? (pattern === 'strum' ? 'guitar' : 'piano'),
			tempo,
			loop: o.loop ? beats : undefined,
			onEnd: () => o.onEnd?.()
		});
	}

	/** Notes from beat 0 on. What played before gives way. */
	async notes(notes: readonly Note[], o: NotesOptions = {}): Promise<void> {
		const { instrument = 'piano', tempo = 120 } = o;
		const planned = notes
			.map((n) => {
				const at = frameOfBeat(n.start, tempo);
				const frames = frameOfBeat(n.start + n.length, tempo) - at;
				return { at, frames, pitch: n.pitch, velocity: n.velocity };
			})
			.filter((n) => n.at >= 0 && n.frames > 0)
			.sort((a, b) => a.at - b.at);
		const last = planned.reduce((end, n) => Math.max(end, n.at + n.frames), 0);
		const frames = last + instrumentTail(instrument);
		const tune: Tune = {
			start: 0,
			loop: o.loop ? frameOfBeat(o.loop, tempo) : null,
			onEnd: () => o.onEnd?.(),
			plan: {
				tempo,
				meter: FOUR,
				frames: last,
				end: frames,
				missing: [],
				sources: [
					{
						type: 'notes',
						trackId: 'preview',
						clipId: 'preview',
						takeId: 'preview',
						at: 0,
						frames,
						gain: 1,
						fadeIn: null,
						fadeOut: null,
						instrument,
						notes: planned
					}
				]
			}
		};
		const waiting = this.next;
		this.next = tune;
		waiting?.onEnd();
		// `next` is another one from here on when this has been stopped or replaced
		if (this.next !== tune) return;
		this.release ??= this.host.use();
		try {
			const ctx = await this.host.open();
			if (this.next !== tune) return;
			const s = (this.scheduler ??= this.begin(ctx));
			tune.start = s.soon;
			// computed first, started then: or the first attack would be cut short by the time it took
			await s.prepare(this.pieces(tune, tune.start, tune.start + RATE), tune.start);
			if (this.next !== tune) return;
			const before = this.tune;
			tune.start = s.soon;
			this.tune = tune;
			this.next = null;
			s.start();
			s.swap(tune.start);
			before?.onEnd();
		} catch (e) {
			if (this.next === tune) this.stop();
			throw e;
		}
	}

	/** Beats since it began (a loop's round begins at 0 again); null when nothing plays. */
	get beat(): number | null {
		if (!this.tune || !this.scheduler || !this.ctx) return null;
		const { start, loop, plan } = this.tune;
		const heard = this.scheduler.now - Math.round(outputLatency(this.ctx) * RATE) - start;
		if (heard < 0) return 0;
		return beatOfFrame(loop ? heard % loop : heard, plan.tempo);
	}

	stop() {
		const { tune, next } = this;
		this.tune = null;
		this.next = null;
		this.scheduler?.stop();
		this.release?.();
		this.release = null;
		tune?.onEnd();
		next?.onEnd();
	}

	private begin(ctx: AudioContext): Scheduler {
		const out = ctx.createGain();
		out.gain.value = this.options.level ?? 1;
		out.connect(this.options.destination?.(ctx) ?? ctx.destination);
		this.ctx = ctx;
		this.out = out;
		return new Scheduler(ctx, {
			wanted: (from, to) => (this.tune ? this.pieces(this.tune, from, to) : []),
			onTick: (now) => {
				const t = this.tune;
				if (t && !t.loop && now > t.start + t.plan.end) this.stop();
			}
		});
	}

	private pieces(t: Tune, from: number, to: number): Piece[] {
		const out: Piece[] = [];
		const { plan, loop } = t;
		// Rounds overlap: the end of one rings on into the next
		const first = loop ? Math.max(0, Math.floor((from - t.start - plan.end) / loop)) : 0;
		const last = loop ? Math.floor((to - t.start) / loop) : 0;
		for (let round = first; round <= last; round++) {
			const shift = t.start + round * (loop ?? 0);
			const near = { from: from - shift, to: to - shift };
			for (const c of chunksOf(plan, 0, plan.end, { cut: false, near }))
				out.push({
					data: c.key,
					when: c.at + shift,
					frames: c.frames,
					channels: c.source.type === 'notes' ? instrumentChannels(c.source.instrument) : 2,
					out: 'preview',
					render: () => renderChunk(NO_SOUNDS, c),
					output: () => this.out!
				});
		}
		return out;
	}
}

const NO_SOUNDS = memorySource(new Map());
