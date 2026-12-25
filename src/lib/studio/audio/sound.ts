// What everything in here counts in, and where the samples come from.

/** Every sound and every audio context of the studio runs at this rate. */
export const RATE = 48000;

/**
 * An hour: longer than any song, and 1.4 GB in memory. How long a project says it is is no measure for
 * what to make room for: one from a file can say anything.
 */
export const LONGEST = 3600 * RATE;

/** As many frames as there may be at once; past an hour it throws. */
export function roomFor(frames: number): number {
	if (!(frames <= LONGEST)) throw new RangeError('That is longer than an hour.');
	return frames;
}

/** At and below this many dB a level is silence (Track.level). */
export const SILENT_DB = -60;

/** The provider of samples: the sounds are in storage, and long projects don't fit in memory. */
export interface SampleSource {
	/**
	 * Frames [from, from + frames) of a sound, one array a channel, as they were made
	 * (Asset.scale undone). `from` is never below 0. What lies past the sound's end may be left off
	 * or be silence.
	 *
	 * `rate` is Fit.rate. Other than 1, the frames are those of the sound stretched as a whole, at
	 * the same pitch, its first frame staying the first: frame k of it is what the stored sound has
	 * at k * rate, and it is round(asset.frames / rate) long. Stretching (and keeping the result,
	 * store/assets.ts fittedId) is the provider's business; Fit.offset is the planner's. Rates that
	 * analysis/stretch.ts finds too close to 1 to stretch for are never asked for.
	 */
	read(
		assetId: string,
		from: number,
		frames: number,
		rate: number
	): Promise<Float32Array[]> | Float32Array[];
}

/** Sounds that are in memory: a fresh recording, the tests. It has no stretcher. */
export function memorySource(sounds: ReadonlyMap<string, readonly Float32Array[]>): SampleSource {
	return {
		read(assetId, from, frames, rate) {
			const sound = sounds.get(assetId);
			if (!sound) throw new Error(`No sound ${assetId}`);
			if (rate !== 1) throw new Error('This source does not stretch.');
			return sound.map((ch) => ch.slice(from, from + frames));
		}
	};
}

export function dbToGain(db: number): number {
	return db <= SILENT_DB ? 0 : 10 ** (db / 20);
}

/** -Infinity for silence. */
export function gainToDb(gain: number): number {
	return gain > 0 ? 20 * Math.log10(gain) : -Infinity;
}

/** The frame a beat falls on. Every place in the studio's audio is rounded here, and only here. */
export function frameOfBeat(beat: number, tempo: number): number {
	return Math.round(((beat * 60) / tempo) * RATE);
}

export function beatOfFrame(frame: number, tempo: number): number {
	return ((frame / RATE) * tempo) / 60;
}

/**
 * The time to start a buffer at for its first sample to fall exactly on a frame: a hair late, as
 * frame / 48000 is not a whole number of samples again in every engine, and a start between two
 * samples interpolates them.
 */
export function startTime(frame: number): number {
	return (frame + 0.0001) / RATE;
}

/**
 * The first frame that can still be promised. The audio thread computes ahead of what currentTime
 * says, by a buffer or so: a change asked for at currentTime comes too late, as a jump.
 */
export function soonFrame(ctx: BaseAudioContext, margin = 0.03): number {
	// Firefox says 0, and works ahead all the same
	const buffer = Math.min(0.1, (ctx as Partial<AudioContext>).baseLatency || 0.01);
	return Math.ceil((ctx.currentTime + margin + 2 * buffer) * RATE);
}
