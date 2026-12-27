// Making files of the song. Sound is made first, to be looked at and listened to, and saved when
// the person says so; it goes on, and stays, while another tab is shown. What is neither is saved
// at once. One thing at a time: the page's key is either "make", "stop" or "save".

import type { AudioFormat, exportMix, exportStems, saveFile } from '../../audio/export';
import type { LimiterReport } from '../../audio/limiter';
import type { SampleSource } from '../../audio/sound';
import type { Run } from '../../make/jobs';
import type { Project, StemKind } from '../../model';
import { asStudioError, type StudioError } from '../../state/errors';
import { SoundMissingError } from '../../store/errors';
import type { packProject } from '../../store/file';
import { CancelledError } from '../../../yue2/cancelled';
import type { WavFormat } from '../../../yue2/wav';
import { exportTexts } from '../../i18n/export';
import { lyricsName, lyricsOf, midiFile, midiName, projectName, soundName } from './files';
import { fileKey, whatGoes } from './going';
import type { Kind, SoundKind } from './kinds';
import type { LyricsStyle } from './lyrics-text';
import type { measureFile, SoundFacts } from './measure';
import { withNames } from './parts';
import { filesIn } from './zip-files';

/** A sound that was made: the whole file, or one of those in the ZIP. */
export interface MadeSound {
	/** For the page: 'mix', or the track's id. */
	id: string;
	/** In a ZIP, with its ending. */
	name: string;
	/** null: the mix. */
	stem: StemKind | null;
	blob: Blob;
	/** null: this browser could not read it back. It can be saved all the same. */
	facts: SoundFacts | null;
}

export interface Made {
	kind: SoundKind;
	format: AudioFormat;
	projectId: string;
	/** What it was made from (going.ts): another one now is out of date. */
	key: string;
	file: Blob;
	/** The mix first. */
	sounds: MadeSound[];
	limiter: LimiterReport;
	/** dB all files of a ZIP were turned down by. */
	lowered: number;
}

export interface Work {
	kind: Kind;
	/** 0..1 */
	done: number;
}

/** What it works with; a spec has its own. */
export interface ExporterTools {
	source: SampleSource;
	mix: typeof exportMix;
	stems: typeof exportStems;
	filesIn: typeof filesIn;
	measure: typeof measureFile;
	pack: typeof packProject;
	save: typeof saveFile;
	/** Called when a sound is ready, or could not be made. */
	onDone?: (made: Made | null) => void;
}

/** Reading a file back takes about this share of the time. */
const MEASURING = 0.1;

export class Exporter {
	/** What is under way; null: nothing is. */
	work = $state.raw<Work | null>(null);
	made = $state.raw<Made | null>(null);
	/** What went wrong with the last thing asked of it. */
	problem = $state.raw<StudioError | null>(null);
	/** The name of the last file handed to the browser, until something else is asked for. */
	saved = $state<string | null>(null);
	/** Sounds found to be gone from storage: files are made with silence in their place. */
	lost = $state.raw<readonly string[]>([]);

	private abort: AbortController | null = null;
	private readonly tools: ExporterTools;

	constructor(tools: ExporterTools) {
		this.tools = tools;
	}

	/** Makes the mix, or the stems, of these sections. */
	async make(p: Project, run: Run, kind: SoundKind, format: AudioFormat): Promise<void> {
		const { tools } = this;
		const project = withNames(p);
		const going = whatGoes(project, run, this.lost);
		// the old one's memory first: a ZIP of stems can take half a gigabyte
		this.made = null;
		const made = await this.does(kind, async (signal, progress) => {
			const options = {
				range: going.span.range,
				signal,
				onProgress: (f: number) => progress(f * (1 - MEASURING))
			};
			const result =
				kind === 'mix'
					? await this.mixOf(going.project, { ...options, format }, p.name)
					: await this.stemsOf(going.project, {
							...options,
							format: format as WavFormat,
							// a track with nothing in this part would be a file of silence
							tracks: going.heard.map((t) => t.id)
						});
			const sounds: MadeSound[] = [];
			for (const [i, s] of result.sounds.entries()) {
				const facts = await tools.measure(s.blob, signal).catch(() => null);
				if (signal.aborted) throw new CancelledError();
				sounds.push({ ...s, facts });
				progress(1 - MEASURING * (1 - (i + 1) / result.sounds.length));
			}
			return {
				...result,
				sounds,
				kind,
				format,
				projectId: p.id,
				key: fileKey(going, kind, format)
			};
		});
		if (made) this.made = made;
		if (made || this.problem) tools.onDone?.(made);
	}

	private async mixOf(
		p: Project,
		o: Omit<Parameters<typeof exportMix>[2], 'title'>,
		title: string
	) {
		const { file, limiter } = await this.tools.mix(p, this.tools.source, { ...o, title });
		const sound = { id: 'mix', name: '', stem: null, blob: file };
		return { file, limiter, lowered: 0, sounds: [sound] };
	}

	private async stemsOf(p: Project, o: Parameters<typeof exportStems>[2] & { tracks: string[] }) {
		const made = await this.tools.stems(p, this.tools.source, {
			...o,
			mixName: exportTexts.t('file.mix')
		});
		const files = await this.tools.filesIn(made.file, 'audio/wav');
		// the mix, then the tracks in their order
		const sounds = made.names.map((name, i) => {
			const track = p.tracks.filter((t) => o.tracks.includes(t.id))[i - 1];
			return { id: track?.id ?? 'mix', name, stem: track?.kind ?? null, blob: files.get(name)! };
		});
		return { file: made.file, limiter: made.limiter, lowered: made.lowered, sounds };
	}

	/** Hands what was made to the browser's downloads. */
	saveMade(p: Project, run: Run) {
		const { made } = this;
		if (!made) return;
		this.save(made.file, soundName(p, run, made.kind, made.format));
	}

	/** Chords, tunes and MIDI parts of these sections. */
	async saveMidi(p: Project, run: Run): Promise<void> {
		const file = await this.does('midi', () => midiFile(p, run));
		if (file) this.save(file, midiName(p, run));
	}

	saveLyrics(p: Project, run: Run, style: LyricsStyle) {
		this.saved = null;
		this.problem = null;
		const text = lyricsOf(p, run, style);
		this.save(new Blob([text], { type: 'text/plain;charset=utf-8' }), lyricsName(p, run));
	}

	/** The whole project with all its sounds. */
	async saveProject(p: Project): Promise<void> {
		const file = await this.does('project', async (signal, progress) => {
			const packed = await this.tools.pack(p);
			if (packed.missing.length) this.lost = [...this.lost, ...packed.missing];
			let done = 0;
			const counted = packed.stream().pipeThrough(
				new TransformStream<Uint8Array, Uint8Array>({
					transform(piece, out) {
						done += piece.byteLength;
						progress(done / packed.size);
						out.enqueue(piece);
					}
				}),
				{ signal }
			);
			const headers = { 'Content-Type': 'application/octet-stream' };
			return new Response(counted as ReadableStream<Uint8Array<ArrayBuffer>>, { headers }).blob();
		});
		if (file) this.save(file, projectName(p));
	}

	cancel() {
		this.abort?.abort(new CancelledError());
	}

	/** Another song, or the person is done with it: its memory is given back. */
	forget() {
		this.cancel();
		this.made = null;
		this.problem = null;
		this.saved = null;
	}

	private save(file: Blob, name: string) {
		this.tools.save(file, name);
		this.saved = name;
	}

	/** One thing at a time; null: it was stopped, or `problem` says why it failed. */
	private async does<T>(
		kind: Kind,
		work: (signal: AbortSignal, progress: (done: number) => void) => Promise<T>
	): Promise<T | null> {
		if (this.work) return null;
		const abort = new AbortController();
		const { signal } = abort;
		this.abort = abort;
		// closing the page would end it: the browser asks first
		const stay = (e: Event) => e.preventDefault();
		globalThis.addEventListener?.('beforeunload', stay);
		this.work = { kind, done: 0 };
		this.problem = null;
		this.saved = null;
		try {
			const result = await work(signal, (done) => {
				if (!signal.aborted) this.work = { kind, done: Math.max(this.work?.done ?? 0, done) };
			});
			if (signal.aborted) return null;
			return result;
		} catch (e) {
			if (signal.aborted) return null;
			// next time it is left out, and said so
			if (e instanceof SoundMissingError) this.lost = [...this.lost, e.id];
			this.problem = asStudioError(e);
			return null;
		} finally {
			globalThis.removeEventListener?.('beforeunload', stay);
			this.work = null;
			this.abort = null;
		}
	}
}
