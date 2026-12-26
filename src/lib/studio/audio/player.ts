// The transport: plays a project from a beat, stops, seeks, loops, counts in, and follows the
// project while it plays. Faders move at once; a changed or moved clip is swapped within a
// fraction of a second, and what didn't change goes on as it was.

import { beatsPerBar, type Project } from '../model';
import { chunksOf, renderChunk } from './chunks';
import { audioHost, outputLatency, type AudioHost, type Output } from './context';
import { FADED_MS, MixGraph, sourceChannels } from './graph';
import { NO_LEVEL, type Level } from './meters';
import { CLICK_FRAMES, clickBeats, clicksBetween, clickSound, countInFrames } from './metronome';
import { CUT, mixOf, planProject, type Mix, type Plan } from './plan';
import { Scheduler, type Piece } from './scheduler';
import { beatOfFrame, frameOfBeat, gainToDb, RATE, type SampleSource } from './sound';

/** Quarter notes from the song's start. */
export interface BeatRange {
	from: number;
	to: number;
}

/** starting: its first samples are being read; counting: the count-in clicks. */
export type PlayState = 'stopped' | 'starting' | 'counting' | 'playing';

export interface PlayOptions {
	/**
	 * Quarter notes. Absent: where it stands, or the loop's start if that is outside it, or the
	 * song's if that is its end.
	 */
	from?: number;
	/** Bars clicked before it starts. */
	countIn?: number;
	/** Go on past the song's end until it is stopped: a recording may be longer. */
	endless?: boolean;
}

export interface PlayerOptions {
	host?: AudioHost;
	/** The state changed, or playing came to the song's end (`ended`). */
	onState?(state: PlayState, ended: boolean): void;
	/** A sound could not be read: the rest plays on. Said once per message while it plays. */
	onError?(e: Error): void;
	/** Where the sound goes, for tests; the speakers when absent. */
	destination?(ctx: AudioContext): AudioNode;
}

export interface Levels {
	/** Every track of the project by its id. */
	tracks: Map<string, Level>;
	/** Before the limiter: above 1 is what it has to take away. */
	master: Level;
	/** dB the limiter turned down lately, 0 when it had nothing to do. */
	limited: number;
}

/** A stretch of the song on the context's clock: frame `from` is played at frame `when`. */
export interface Pass {
	when: number;
	from: number;
	/** Where a loop turns round, else Infinity. */
	to: number;
	/** Frames of clicks before it. */
	countIn: number;
	/** Another took its place: kept to tell where the song was. */
	over: boolean;
	/** The song's when it was played: frames are no beats without it. */
	tempo: number;
}

interface Rig {
	ctx: AudioContext;
	out: Output;
	clicks: GainNode;
	/** Past the level of the clicks: what goes in comes out as late as the song. */
	late: AudioNode;
	scheduler: Scheduler;
}

/** A change that waits longer than this for its samples happens without them. */
const PATIENCE_MS = 1500;

/** Frames a new tempo is given to have its first samples read; twice as many each time it fails. */
const LEAD = RATE / 10;

/**
 * What to change, beside following the project, which every change does. Newer wishes add to the one
 * that waits.
 */
interface Wish {
	/** Beat to go to; null: go on. */
	seek: number | null;
	/** Bars clicked before that. */
	countIn: number;
	/** The loop is another one. */
	loop: boolean;
}

export class Player {
	private readonly host: AudioHost;
	private rig: Rig | null = null;
	private building: Promise<Rig> | null = null;
	/** There from the start of playing until it is stopped. */
	private graph: MixGraph | null = null;
	private release: (() => void) | null = null;

	private mix: Mix = { tracks: [], master: 1 };
	/** The project as it is now. */
	private song: Plan = {
		tempo: 120,
		meter: { beats: 4, unit: 4 },
		sources: [],
		frames: 0,
		end: 0,
		missing: []
	};
	/** The one that plays: `song`, or an older one until the samples for that are there. */
	private plan = this.song;
	private passes: Pass[] = [];
	/** Those of the last time it played, once it has stopped. */
	private past: Pass[] = [];
	private loop: BeatRange | null = null;
	private clicking = false;
	private clickLevel = 1;
	private endless = false;

	private current: PlayState = 'stopped';
	/** Beat it stands at while it is stopped. */
	private at = 0;
	private wish: Wish | null = null;
	/** The last change; `busy` while it is being carried out. */
	private changing: Promise<void> = Promise.resolve();
	private busy = false;
	/** Counts starts and stops: what was begun for an older one gives up. */
	private run = 0;
	/** The context frame of the last change, which may still be ahead. */
	private changed = 0;
	/** Ends the wait for samples that nobody needs any more. */
	private giveUp: () => void = () => {};
	private limited = 1;
	private readonly told = new Set<string>();

	constructor(
		private readonly source: SampleSource,
		private readonly options: PlayerOptions = {}
	) {
		this.host = options.host ?? audioHost;
	}

	get state(): PlayState {
		return this.current;
	}

	get range(): BeatRange | null {
		return this.loop;
	}

	/** The beat that is heard now; where it will start while it is stopped. */
	get beat(): number {
		if (!this.rig || this.current === 'stopped') return this.at;
		const heard = this.heard(this.rig);
		const pass = this.passAt(heard);
		// it stands at the start while it counts in
		return pass ? beatOfFrame(pass.from + Math.max(0, heard - pass.when), pass.tempo) : this.at;
	}

	/** Beats of the meter left of the count-in, counting down to 1; null when it isn't counting. */
	get countdown(): number | null {
		if (this.current !== 'counting' || !this.rig) return null;
		const heard = this.heard(this.rig);
		const pass = this.passNow(heard);
		if (!pass) return null;
		// before the first click is heard it stands at the full count
		const left = Math.min(pass.countIn, pass.when - heard);
		if (left <= 0) return null;
		return Math.ceil(beatOfFrame(left, pass.tempo) / clickBeats(this.plan.meter) - 1e-3);
	}

	/** The beat that was heard at a moment of performance.now(): a key's, for writing it down. */
	beatAt(moment: number): number {
		return this.beat - (((performance.now() - moment) / 1000) * this.plan.tempo) / 60;
	}

	/** Beats, to the end of the last section or clip. */
	get length(): number {
		return beatOfFrame(this.plan.frames, this.plan.tempo);
	}

	/** Quarter notes a minute, as it plays now. */
	get tempo(): number {
		return this.plan.tempo;
	}

	/** How often samples came too late since it was started: the disk or the page can't keep up. */
	get late(): number {
		return this.rig?.scheduler.late ?? 0;
	}

	// -------------------------------------------------------------------------- following

	/** The project as it is now. Cheap when little changed: call it for every edit. */
	update(project: Project) {
		this.mix = mixOf(project);
		this.song = planProject(project);
		if (!this.graph) {
			this.plan = this.song;
			return;
		}
		this.graph.setMix(this.mix);
		this.graph.setClips(this.song);
		this.change({});
	}

	/** Loops a range, or no longer. Playing past its end it goes to its start. */
	setLoop(range: BeatRange | null) {
		const r = range && range.to - range.from > 0.01 ? { ...range } : null;
		if (r?.from === this.loop?.from && r?.to === this.loop?.to) return;
		this.loop = r;
		if (this.current === 'stopped') return;
		this.change({ loop: true });
	}

	setMetronome(on: boolean, level = 1) {
		this.clicking = on;
		this.clickLevel = level;
		if (this.rig) this.rig.clicks.gain.value = level;
		if (this.current !== 'stopped') this.change({});
	}

	get metronome(): boolean {
		return this.clicking;
	}

	// -------------------------------------------------------------------------- transport

	/**
	 * Plays. Resolves when it has started (the count-in counts), or was stopped before it could.
	 * Call it from a click or a key press: browsers want one before the first sound.
	 */
	async play(o: PlayOptions = {}): Promise<void> {
		const run = this.begin();
		const from = Math.max(0, o.from ?? this.whereToStart());
		this.endless = o.endless ?? false;
		this.at = from;
		this.told.clear();
		this.release ??= this.host.use();
		if (this.current === 'stopped') this.become('starting');
		try {
			const rig = await this.rigged();
			if (run !== this.run) return;
			this.graph ??= new MixGraph(rig.ctx, rig.out.input, this.mix);
			rig.scheduler.start();
			this.change({ seek: from, countIn: Math.max(0, Math.round(o.countIn ?? 0)) });
			await this.changing;
		} catch (e) {
			if (run === this.run) this.stop();
			throw e;
		}
	}

	private whereToStart(): number {
		const { at, loop } = this;
		if (loop) return at >= loop.from && at < loop.to ? at : loop.from;
		return at < this.length ? at : 0;
	}

	/** Stops; returns the beat that was heard last, where `play` can go on from. */
	stop(): number {
		return this.halt(this.beat, false);
	}

	/** Goes to a beat: at once while it plays, else that is where it will stand. */
	seek(beat: number) {
		const to = Math.max(0, beat);
		if (this.current === 'stopped') this.at = to;
		else this.change({ seek: to, countIn: 0 });
	}

	/** Ends it for good. */
	close() {
		this.stop();
		const { building } = this;
		this.rig = null;
		this.building = null;
		// it may still be being built; and what was just stopped is fading out
		const end = (rig: Rig) =>
			setTimeout(() => {
				rig.out.close();
				rig.late.disconnect();
			}, FADED_MS);
		building?.then(end, () => {});
	}

	/** What waits for an older start or stop is off. */
	private begin(): number {
		this.giveUp();
		return ++this.run;
	}

	private halt(beat: number, ended: boolean): number {
		this.begin();
		this.wish = null;
		this.changed = 0;
		this.at = beat;
		this.rig?.scheduler.stop();
		const { graph } = this;
		this.graph = null;
		if (graph) setTimeout(() => graph.close(), FADED_MS);
		// an edit may still have been waiting for its samples
		this.plan = this.song;
		if (this.passes.length) this.past = this.passes;
		this.passes = [];
		this.release?.();
		this.release = null;
		if (this.current !== 'stopped') this.become('stopped', ended);
		return beat;
	}

	private become(state: PlayState, ended = false) {
		this.current = state;
		this.options.onState?.(state, ended);
	}

	// -------------------------------------------------------------------------- for a recorder

	/** Opens the sound ahead of playing: a recorder needs the context to listen on. */
	async open(): Promise<AudioContext> {
		return (await this.rigged()).ctx;
	}

	/**
	 * Where test sounds go in for them to come out as late as the song does, and as loud as they are:
	 * the clicks of the metronome may be turned down to nothing.
	 */
	get testInput(): AudioNode | null {
		return this.rig?.late ?? null;
	}

	/**
	 * The song frame that is computed at a context frame, below the start in a count-in; null when
	 * nothing plays then.
	 */
	songFrameAt(frame: number): number | null {
		const pass = this.passAt(frame);
		return pass && pass.from + (frame - pass.when);
	}

	/** Every stretch played since `play`, a loop's rounds one by one; there until the next one. */
	get history(): Pass[] {
		return (this.current === 'stopped' ? this.past : this.passes).map((p) => ({ ...p }));
	}

	/** Seconds from a frame being computed to its being heard; the limiter's look-ahead is in it. */
	get delay(): number {
		return this.rig ? this.rig.out.delay / RATE + outputLatency(this.rig.ctx) : 0;
	}

	/**
	 * Levels since the last call: ask once a drawn frame. Nothing while it is stopped, and in the
	 * first call after a start or for a new track, which only begins to listen.
	 */
	levels(): Levels {
		const { graph } = this;
		return {
			tracks: new Map(this.mix.tracks.map(({ id }) => [id, graph?.level(id) ?? NO_LEVEL])),
			master: graph?.masterLevel() ?? NO_LEVEL,
			limited: -gainToDb(this.limited) || 0
		};
	}

	// -------------------------------------------------------------------------- within

	private rigged(): Promise<Rig> {
		const building = (this.building ??= this.build().catch((e: unknown) => {
			this.building = null;
			throw e;
		}));
		return building.then(async (rig) => {
			if (this.building === building) this.rig = rig; // else it was closed meanwhile
			await this.host.open(); // it may have gone to sleep since
			return rig;
		});
	}

	private async build(): Promise<Rig> {
		const ctx = await this.host.open();
		const to = this.options.destination?.(ctx) ?? ctx.destination;
		const out = await this.host.output(ctx, to);
		out.onGain = (lowest) => (this.limited = lowest);
		// The clicks are no part of the mix, but as late as it
		const clicks = ctx.createGain();
		clicks.gain.value = this.clickLevel;
		const late = ctx.createDelay(1);
		late.delayTime.value = out.delay / RATE;
		clicks.connect(late).connect(to);
		const scheduler = new Scheduler(ctx, {
			wanted: (from, end) => {
				this.turnRound(this.passes, end, this.plan.tempo);
				return this.pieces(this.plan, this.passes, from, end);
			},
			onTick: () => this.tick(),
			onError: (e) => {
				if (this.told.has(e.message)) return;
				this.told.add(e.message);
				this.options.onError?.(e);
			}
		});
		return { ctx, out, clicks, late, scheduler };
	}

	private change(w: Partial<Wish>) {
		const waiting = this.wish;
		this.wish = {
			seek: w.seek ?? waiting?.seek ?? null,
			countIn: w.countIn ?? waiting?.countIn ?? 0,
			loop: w.loop ?? waiting?.loop ?? false
		};
		if (!this.busy) this.changing = this.carryOut();
	}

	/** One change at a time: loads what it needs while the old plays on, then swaps. */
	private async carryOut(): Promise<void> {
		this.busy = true;
		try {
			// before the graph is there `play` hasn't got so far: its own wish takes this one along
			while (this.wish && this.rig && this.graph) {
				const w = this.wish;
				const plan = this.song;
				this.wish = null;
				const { scheduler } = this.rig;
				const { graph, run } = this;
				const until = performance.now() + PATIENCE_MS;
				/** The frame it happens at: not before the change that was made last. */
				let at = this.soonest(scheduler);
				let ahead = LEAD;
				for (;;) {
					// A new tempo goes on from the beat the old one has come to, so what it begins with
					// depends on the moment: that is set some way ahead, and kept for as long as it can be
					if (this.movesWith(plan, w)) {
						if (at <= scheduler.soon) {
							at = this.soonest(scheduler) + ahead;
							ahead *= 2;
						}
					} else at = this.soonest(scheduler);
					const trial = this.after(w, plan, at);
					this.turnRound(trial, at + 2 * RATE, plan.tempo);
					const missing = scheduler.prepare(this.pieces(plan, trial, at, at + 2 * RATE), at);
					const left = until - performance.now();
					if (!missing || left <= 0) break;
					let timer: ReturnType<typeof setTimeout> | undefined;
					const late = new Promise<void>((done) => {
						this.giveUp = done;
						timer = setTimeout(done, left);
					});
					await Promise.race([missing, late]);
					clearTimeout(timer);
					if (run !== this.run) break;
				}
				if (run !== this.run) continue; // stopped, perhaps started again: that has its own wish
				this.passes = this.after(w, plan, at);
				this.plan = plan;
				this.changed = at;
				scheduler.swap(at);
				graph.keepOnly(plan);
				this.tick();
			}
		} finally {
			this.busy = false;
		}
	}

	private soonest(scheduler: Scheduler): number {
		return Math.max(scheduler.soon, this.changed);
	}

	/** Whether where a wish leads to depends on when it is granted. */
	private movesWith(plan: Plan, w: Wish): boolean {
		return w.seek === null && this.passes.some((p) => !p.over && p.tempo !== plan.tempo);
	}

	/** The passes once a wish is granted at context frame `at`. */
	private after(w: Wish, plan: Plan, at: number): Pass[] {
		const { tempo } = plan;
		const { loop } = this;
		// what was playing goes out from `at` on, while the new comes in over the 5 ms before this
		const next = at + CUT;
		const begun = this.passes.filter((p) => p.when - p.countIn <= next).map((p) => ({ ...p }));
		const now = begun.at(-1);
		const loopEnd = loop ? frameOfBeat(loop.to, tempo) : Infinity;
		let { seek } = w;
		/** Quarter notes counted in. */
		let count = w.countIn * beatsPerBar(plan.meter);
		if (seek === null && now) {
			const beat = beatOfFrame(now.from + Math.max(0, next - now.when), now.tempo);
			if (tempo !== now.tempo) seek = beat;
			if (w.loop && loop && beat >= loop.to) seek = loop.from;
			// nobody asked to go anywhere: it goes on counting from where it was
			count = beatOfFrame(Math.max(0, now.when - next), now.tempo);
		}
		if (seek === null) {
			if (!w.loop || !now) return this.passes.map((p) => ({ ...p }));
			now.to = loopEnd;
			return begun;
		}
		const from = frameOfBeat(seek, tempo);
		const countIn = countInFrames(tempo, seek, count);
		return [
			...begun.map((p) => ({ ...p, over: true })),
			{
				when: next + countIn,
				from,
				to: from < loopEnd ? loopEnd : Infinity,
				countIn,
				over: false,
				tempo
			}
		];
	}

	/** Adds a loop's next rounds, up to context frame `until`. */
	private turnRound(passes: Pass[], until: number, tempo: number) {
		if (!this.loop) return;
		const from = frameOfBeat(this.loop.from, tempo);
		const to = frameOfBeat(this.loop.to, tempo);
		for (let last = passes.at(-1); last && last.to < Infinity;) {
			const when = last.when + last.to - last.from;
			if (when >= until + CUT || to <= from) return;
			last = { when, from, to, countIn: 0, over: false, tempo };
			passes.push(last);
		}
	}

	/** Everything that sounds in context frames [from, end). */
	private pieces(plan: Plan, passes: Pass[], from: number, end: number): Piece[] {
		const out: Piece[] = [];
		for (const p of passes) {
			const shift = p.when - p.from; // from a song frame to the context's
			if (p.over || p.when - p.countIn - CUT >= end || p.to + shift <= from) continue;
			const near = { from: from - shift, to: end - shift };
			for (const c of chunksOf(plan, p.from, p.to, { cut: 'before', near })) {
				out.push({
					data: c.key,
					when: c.at + shift,
					frames: c.frames,
					channels: sourceChannels(c.source),
					out: `${c.source.trackId}/${c.source.clipId}`,
					render: () => renderChunk(this.source, c),
					output: () => this.graph!.input(c.source)
				});
			}
			const first = this.clicking || p.countIn ? p.from - p.countIn : Infinity;
			const last = Math.min(this.clicking ? p.to : p.from, near.to);
			const begin = Math.max(first, near.from - CLICK_FRAMES);
			if (begin >= last) continue;
			for (const c of clicksBetween(plan.meter, plan.tempo, begin, last)) {
				out.push({
					data: `click ${c.accent}`,
					when: c.at + shift,
					frames: CLICK_FRAMES,
					channels: 1,
					out: 'click',
					render: () => [clickSound(c.accent)],
					output: () => this.rig!.clicks
				});
			}
		}
		return out;
	}

	private tick() {
		if (!this.rig || this.current === 'stopped') return;
		const heard = this.heard(this.rig);
		const pass = this.passNow(heard);
		if (!pass) return;
		const counting = heard < pass.when && pass.countIn > 0;
		if (counting !== (this.current === 'counting') || this.current === 'starting')
			this.become(counting ? 'counting' : 'playing');
		const frame = pass.from + (heard - pass.when);
		if (!this.endless && pass.to === Infinity && frame >= this.plan.end)
			this.halt(this.length, true);
	}

	/** The context frame that is heard now. */
	private heard({ scheduler }: Rig): number {
		return scheduler.now - Math.round(this.delay * RATE);
	}

	/**
	 * The pass that is heard at a context frame, or the one that is about to be: not the last there
	 * is, as a loop's rounds are listed seconds before they come.
	 */
	private passNow(frame: number): Pass | undefined {
		return this.passes.find((p) => !p.over && frame < p.when + p.to - p.from) ?? this.passes.at(-1);
	}

	/** The last pass begun by a context frame, its count-in included. */
	private passAt(frame: number): Pass | null {
		for (let i = this.passes.length - 1; i >= 0; i--)
			if (this.passes[i].when - this.passes[i].countIn <= frame) return this.passes[i];
		return null;
	}
}
