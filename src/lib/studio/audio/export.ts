// The files a song leaves the studio as: a mix (WAV or MP3), the stems as a ZIP that adds up to
// the mix, and chords and parts as MIDI. Encoders and packers are loaded when first used.

import type { Mp3WorkerRequest, Mp3WorkerResponse } from '../../mp3/mp3.worker';
import { CancelledError } from '../../yue2/cancelled';
import { encodeWav, type WavFormat } from '../../yue2/wav';
import {
	clipStart,
	sectionBeats,
	sectionStarts,
	type Meter,
	type Note,
	type Project,
	type Section
} from '../model';
import { cutChords, totalBeats } from '../theory/spans';
import { instrumentId } from './instruments';
import type { LimiterReport } from './limiter';
import { writeMidiFile, type MidiPart } from './midi';
import { heardTracks, mixdown, stems, type MixdownOptions, type Stereo } from './mixdown';
import { patternNotes, type Pattern, type VoicedChord } from './patterns';
import { planProject } from './plan';
import { beatOfFrame, gainToDb, RATE, type SampleSource } from './sound';

export type AudioFormat = WavFormat | 'mp3';

export interface MixExportOptions extends Omit<MixdownOptions, 'gain'> {
	format: AudioFormat;
	/** For the MP3's tag; the project's name when absent. */
	title?: string;
}

export interface MixExport {
	file: Blob;
	seconds: number;
	limiter: LimiterReport;
}

export async function exportMix(
	project: Project,
	source: SampleSource,
	{ format, title = project.name, onProgress, ...o }: MixExportOptions
): Promise<MixExport> {
	const share = format === 'mp3' ? 0.4 : 0.9; // of the time, roughly
	const mix = await mixdown(project, source, { ...o, onProgress: (f) => onProgress?.(f * share) });
	const wav = toWav(mix.channels, format === 'mp3' ? 'wav24' : format);
	const file =
		format === 'mp3'
			? await toMp3(wav, title, o.signal, (f) => onProgress?.(share + f * (1 - share)))
			: wav;
	onProgress?.(1);
	return { file, seconds: mix.channels[0].length / RATE, limiter: mix.limiter };
}

export interface StemsExportOptions extends Omit<MixdownOptions, 'gain'> {
	format: WavFormat;
	/** The mix as a file of its own beside them; true when absent. */
	mix?: boolean;
	/** The mix's file name, without ending. */
	mixName?: string;
}

export interface StemsExport {
	file: Blob;
	names: string[];
	limiter: LimiterReport;
	/** dB everything was turned down, as a stem by itself was above full scale; 0 as a rule. */
	lowered: number;
}

/**
 * The tracks that are heard, each as it is in the mix. Laid side by side at 0 dB they are the mix,
 * to the last bits of the format.
 */
export async function exportStems(
	project: Project,
	source: SampleSource,
	{ format, mix: withMix = true, mixName = 'Mix', onProgress, ...o }: StemsExportOptions
): Promise<StemsExport> {
	const total = heardTracks(project, o).length + 1;
	const way = new WayThrough(total, (f) => onProgress?.(0.95 * f));
	let gain = 1;
	for (;;) {
		const files: { name: string; input: Blob }[] = [];
		const taken = new Set<string>();
		const add = (name: string, channels: Stereo) => {
			const file = unique(cleanName(name) || 'Track', taken);
			files.push({ name: `${file}.wav`, input: toWav(channels, format) });
		};
		const mix = await mixdown(project, source, {
			...o,
			gain,
			onProgress: (f) => way.within(f)
		});
		way.next();
		if (withMix) add(mixName, mix.channels);
		let peak = 0;
		const each = stems(project, source, mix.curve, {
			...o,
			gain,
			onProgress: (f) => way.within(f * (total - 1) - way.done + 1)
		});
		for await (const s of each) {
			way.next();
			const was = peak;
			peak = Math.max(peak, peakOf(s.channels));
			// the others are still listened to, for all of it to be made again once and not once for each
			if (peak <= 1) add(s.name, s.channels);
			else if (was <= 1) {
				files.length = 0;
				way.again();
			}
		}
		if (peak > 1) {
			// Two stems can cancel out in the mix and each be too loud by itself. A file can't hold
			// that, and one that is clipped no longer adds up: all of it a little lower does
			gain *= 0.98 / peak;
			way.start();
			continue;
		}
		const { downloadZip } = await import('client-zip');
		const file = await downloadZip(files).blob();
		if (o.signal?.aborted) throw new CancelledError();
		onProgress?.(1);
		return {
			file,
			names: files.map((f) => f.name),
			limiter: mix.limiter,
			lowered: gain < 1 ? -gainToDb(gain) : 0
		};
	}
}

/**
 * How far something is that is made in `total` parts and may have to be made again: it goes on from
 * where it is then, more slowly, and never back.
 */
export class WayThrough {
	/** Parts done in this round. */
	done = 0;
	/** Of the whole way, when `left` was counted last, and the parts since then. */
	private behind = 0;
	private gone = 0;
	private left: number;

	constructor(
		private readonly total: number,
		private readonly tell: (fraction: number) => void
	) {
		this.left = total;
	}

	private at(parts: number): number {
		return this.behind + (1 - this.behind) * Math.min(1, parts / this.left);
	}

	/** So much of the part that is made now. */
	within(fraction: number) {
		this.tell(this.at(this.gone + Math.max(0, Math.min(1, fraction))));
	}

	next() {
		this.gone++;
		this.done++;
		this.tell(this.at(this.gone));
	}

	/** All of it will have to be made once more, after this round. */
	again() {
		this.behind = this.at(this.gone);
		this.left = 2 * this.total - this.done;
		this.gone = 0;
	}

	/** Another round. */
	start() {
		this.done = 0;
	}
}

export interface MidiExportOptions {
	/** The pitches of a chord by its name, low to high (theory/ voices them); [] for none. */
	voice(chord: string): readonly number[];
	/** How the chords are played; held when absent. */
	pattern?: Pattern;
	/** What a section is called on the timeline. */
	sectionName?(s: Section, index: number): string;
}

/**
 * The chords, the written tune and every MIDI take that is chosen, on tracks of their own, with the
 * sections as markers.
 */
export async function exportMidi(project: Project, o: MidiExportOptions): Promise<Blob> {
	const starts = sectionStarts(project);
	const parts: MidiPart[] = [];
	const chords = patternNotes(
		project.sections.flatMap((s) => voiced(s, project.meter, (chord) => o.voice(chord))),
		o.pattern ?? 'block',
		project.meter,
		project.tempo
	);
	if (chords.length) parts.push({ name: 'Chords', notes: chords });
	const melody = project.sections.flatMap((s, i) =>
		s.melody.map((n): Note => ({ ...n, start: starts[i] + n.start }))
	);
	if (melody.length) parts.push({ name: 'Melody', notes: melody, instrument: 'lead' });
	parts.push(...midiTracks(project));
	const bytes = await writeMidiFile({
		tempo: project.tempo,
		meter: project.meter,
		key: project.key,
		name: project.name,
		parts,
		markers: project.sections.map((s, i) => ({
			beat: starts[i],
			text: o.sectionName?.(s, i) ?? s.kind
		}))
	});
	return new Blob([bytes], { type: 'audio/midi' });
}

/**
 * A section's chords, exactly as long as it is, for the next section's to come where that begins:
 * one may have fewer than its bars take, or none at all (the model finds them), or too many.
 */
function voiced(
	s: Section,
	meter: Meter,
	voice: (chord: string) => readonly number[]
): VoicedChord[] {
	const beats = sectionBeats(s, meter);
	const chords = cutChords(s.chords, 0, beats);
	return [
		...chords.map((c) => ({ pitches: c.chord ? voice(c.chord) : [], beats: c.beats })),
		{ pitches: [], beats: Math.max(0, beats - totalBeats(chords)) }
	];
}

/** The notes of the MIDI takes that are chosen, a part for each track and instrument, muted or not. */
function midiTracks(project: Project): MidiPart[] {
	const plan = planProject(project);
	const parts = new Map<string, MidiPart & { notes: Note[] }>();
	for (const s of plan.sources) {
		if (s.type !== 'notes') continue;
		const track = project.tracks.find((t) => t.id === s.trackId)!;
		const key = `${s.trackId} ${s.instrument}`;
		const part = parts.get(key) ?? {
			name: track.name,
			instrument: instrumentId(s.instrument),
			notes: []
		};
		parts.set(key, part);
		// from the take itself: beats that went through frames and back are not round any more
		const clip = track.clips.find((c) => c.id === s.clipId)!;
		const take = clip.takes.find((t) => t.id === s.takeId)!;
		const from = clipStart(project, clip)!;
		const shift = from - beatOfFrame(take.from * RATE, project.tempo);
		for (const n of take.notes) {
			const start = shift + n.start;
			const end = Math.min(from + clip.length, start + n.length);
			if (start < from - 1e-3 || end <= start) continue;
			part.notes.push({ ...n, start: Math.max(0, start), length: end - Math.max(0, start) });
		}
	}
	return [...parts.values()];
}

// ------------------------------------------------------------------------------------ files

function toWav(channels: Stereo, format: WavFormat): Blob {
	return encodeWav(new Float32Array(channels[0].buffer), 2, RATE, format);
}

function peakOf(channels: Stereo): number {
	let peak = 0;
	for (const ch of channels) for (const x of ch) if (Math.abs(x) > peak) peak = Math.abs(x);
	return peak;
}

/** By the worker the old page's downloads use, one for each file. */
function toMp3(
	wav: Blob,
	title: string,
	signal: AbortSignal | undefined,
	onProgress: (fraction: number) => void
): Promise<Blob> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) return reject(new CancelledError());
		const worker = new Worker(new URL('../../mp3/mp3.worker.ts', import.meta.url), {
			type: 'module'
		});
		const end = () => {
			worker.terminate();
			signal?.removeEventListener('abort', cancel);
		};
		const cancel = () => {
			end();
			reject(new CancelledError());
		};
		signal?.addEventListener('abort', cancel);
		worker.onmessage = (e: MessageEvent<Mp3WorkerResponse>) => {
			if (e.data.type === 'progress') return onProgress(e.data.fraction);
			end();
			if (e.data.type === 'done') resolve(new Blob([e.data.mp3], { type: 'audio/mpeg' }));
			else reject(new Error(e.data.message));
		};
		worker.onerror = (e) => {
			e.preventDefault();
			end();
			reject(new Error(e.message || 'The MP3 encoder could not be loaded.'));
		};
		worker.postMessage({ wav, title } satisfies Mp3WorkerRequest);
	});
}

/** A name that every file system takes; '' if nothing is left of it. */
export function cleanName(name: string): string {
	const clean = name
		// eslint-disable-next-line no-control-regex -- control characters are what is looked for
		.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ')
		.replace(/\s+/g, ' ')
		.replace(/^[. ]+/, '');
	// by whole characters: half an emoji is no text
	const short = [...clean]
		.slice(0, 100)
		.join('')
		.replace(/[. ]+$/, '');
	// Windows keeps these for devices, whatever the ending: a track called Aux is one
	return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(short) ? `${short}_` : short;
}

function unique(name: string, taken: Set<string>): string {
	let out = name;
	// "Bass" and "bass" are one file on most systems
	for (let i = 2; taken.has(out.toLowerCase()); i++) out = `${name} ${i}`;
	taken.add(out.toLowerCase());
	return out;
}

/** Hands a file to the browser's downloads. */
export function saveFile(file: Blob, name: string) {
	const a = document.createElement('a');
	a.href = URL.createObjectURL(file);
	a.download = name;
	a.click();
	// the download has its own hold on the bytes by then; the delay is for slow browsers
	setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
