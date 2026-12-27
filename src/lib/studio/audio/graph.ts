// The mixer as an audio graph: clip gain, pan and level per track, then the master. Built alike on
// the live context and on an offline one, so that a mixdown is what was heard. It is made when
// playing starts and thrown away when it stops: so its faders stand in their places from the first
// sample on, and nothing of a track or a project from before is left in it.

import { instrumentChannels } from './instruments';
import { MeterTap, NO_LEVEL, type Level } from './meters';
import type { Mix, Plan, Source, TrackMix } from './plan';
import { RATE, soonFrame } from './sound';

/** Seconds a fader takes for 63 % of its way: fast to the ear, slow enough not to click. */
const GLIDE = 0.008;

/** What was stopped or swapped out has surely faded away after so long, on any machine. */
export const FADED_MS = 1000;

/** How many channels a source's samples have. */
export function sourceChannels(s: Source): 1 | 2 {
	return s.type === 'sound' ? s.channels : instrumentChannels(s.instrument);
}

/** Moves a parameter without a click from wherever it is, from context time `at` on (soonFrame). */
function glide(param: AudioParam, value: number, at: number) {
	param.cancelScheduledValues(at);
	param.setTargetAtTime(value, at, GLIDE);
	param.setValueAtTime(value, at + 15 * GLIDE);
}

/** A gain that is moved by glides, and only when it is to be another. */
class Fader {
	readonly node: GainNode;

	constructor(
		ctx: BaseAudioContext,
		private value: number
	) {
		this.node = ctx.createGain();
		this.node.gain.value = value;
	}

	move(value: number, at: number) {
		if (value === this.value) return;
		this.value = value;
		glide(this.node.gain, value, at);
	}
}

class Strip {
	/** By clipKey. They go into this strip and no other, so they live as long as it does. */
	readonly clips = new Map<string, Fader>();
	private readonly level: Fader;
	/**
	 * A mono sound keeps its loudness wherever it is panned; a stereo one is folded towards the
	 * side. The panner does both, by the number of channels, so each kind has its own.
	 */
	private readonly inputs: Record<1 | 2, StereoPannerNode>;
	private pan: number;
	private tap: MeterTap | null = null;

	constructor(
		private readonly ctx: BaseAudioContext,
		out: AudioNode,
		mix: TrackMix
	) {
		this.level = new Fader(ctx, mix.gain);
		this.level.node.connect(out);
		this.pan = mix.pan;
		const panner = (channels: 1 | 2) => {
			const p = ctx.createStereoPanner();
			p.channelCount = channels;
			p.channelCountMode = 'explicit';
			p.pan.value = mix.pan;
			return p;
		};
		this.inputs = { 1: panner(1), 2: panner(2) };
		// in the middle a mono sound has 0.707 on each side: make that 1, as a stereo one has
		const full = ctx.createGain();
		full.gain.value = Math.SQRT2;
		this.inputs[1].connect(full).connect(this.level.node);
		this.inputs[2].connect(this.level.node);
	}

	move(mix: Pick<TrackMix, 'gain' | 'pan'>, at: number) {
		this.level.move(mix.gain, at);
		if (mix.pan === this.pan) return;
		this.pan = mix.pan;
		glide(this.inputs[1].pan, mix.pan, at);
		glide(this.inputs[2].pan, mix.pan, at);
	}

	silence(at: number) {
		this.level.move(0, at);
	}

	clip(key: string, channels: 1 | 2, gain: number): AudioNode {
		let clip = this.clips.get(key);
		if (!clip) {
			clip = new Fader(this.ctx, gain);
			clip.node.connect(this.inputs[channels]);
			this.clips.set(key, clip);
		}
		return clip.node;
	}

	/** After the fader, since the last call. */
	meter(): Level {
		this.tap ??= new MeterTap(this.ctx, this.level.node);
		return this.tap.level();
	}

	close() {
		this.tap?.close();
		this.level.node.disconnect();
	}
}

export class MixGraph {
	private readonly master: Fader;
	private readonly strips = new Map<string, Strip>();
	/** Tracks there are now; one that is gone keeps its strip until its pieces have ended. */
	private tracks: Set<string>;
	/** The clips' gains as they are now, by clipKey: a source may be from before one was moved. */
	private gains = new Map<string, number>();
	private tap: MeterTap | null = null;

	constructor(
		private readonly ctx: BaseAudioContext,
		out: AudioNode,
		mix: Mix
	) {
		this.master = new Fader(ctx, mix.master);
		// silence is stereo too: what comes after must not see the channels change
		this.master.node.channelCount = 2;
		this.master.node.channelCountMode = 'explicit';
		this.master.node.connect(out);
		this.tracks = new Set(mix.tracks.map((t) => t.id));
		for (const t of mix.tracks) this.add(t);
	}

	/** The faders while sound may be playing: they glide. */
	setMix(mix: Mix) {
		const at = soonFrame(this.ctx) / RATE;
		this.tracks = new Set(mix.tracks.map((t) => t.id));
		for (const t of mix.tracks) {
			const strip = this.strips.get(t.id);
			if (strip) strip.move(t, at);
			else this.add(t);
		}
		for (const [id, strip] of this.strips) if (!this.tracks.has(id)) strip.silence(at);
		this.master.move(mix.master, at);
	}

	/** The clips' gains, for what plays already and for what comes. */
	setClips(plan: Plan) {
		const at = soonFrame(this.ctx) / RATE;
		this.gains = new Map(plan.sources.map((s) => [clipKey(s), s.gain]));
		for (const { clips } of this.strips.values())
			for (const [key, clip] of clips) {
				const gain = this.gains.get(key);
				if (gain !== undefined) clip.move(gain, at);
			}
	}

	/**
	 * Lets go of what a plan doesn't have: call it when no other is played any more. Not before,
	 * as a track or clip may come back while its pieces still play.
	 */
	keepOnly(plan: Plan) {
		const wanted = new Set(plan.sources.map(clipKey));
		for (const [id, strip] of this.strips) {
			// what is fading out holds on to its node
			for (const key of strip.clips.keys()) if (!wanted.has(key)) strip.clips.delete(key);
			if (strip.clips.size || this.tracks.has(id)) continue;
			this.strips.delete(id);
			setTimeout(() => strip.close(), FADED_MS);
		}
	}

	/** Where a source's samples go in. */
	input(s: Source): AudioNode {
		const key = clipKey(s);
		// a track that is gone is silent, though its pieces may still be coming
		const strip = this.strips.get(s.trackId) ?? this.add({ id: s.trackId, gain: 0, pan: 0 });
		return strip.clip(key, sourceChannels(s), this.gains.get(key) ?? s.gain);
	}

	/** A track's level after its fader, since the last call. */
	level(trackId: string): Level {
		return this.strips.get(trackId)?.meter() ?? NO_LEVEL;
	}

	masterLevel(): Level {
		this.tap ??= new MeterTap(this.ctx, this.master.node);
		return this.tap.level();
	}

	/** For good, at once: what still plays is cut off. */
	close() {
		for (const strip of this.strips.values()) strip.close();
		this.strips.clear();
		this.tap?.close();
		this.master.node.disconnect();
	}

	private add(t: TrackMix): Strip {
		const strip = new Strip(this.ctx, this.master.node, t);
		this.strips.set(t.id, strip);
		return strip;
	}
}

function clipKey(s: Source): string {
	return `${s.trackId}/${s.clipId}/${sourceChannels(s)}`;
}
