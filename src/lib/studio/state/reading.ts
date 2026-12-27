// The lines that are read aloud, made and laid into what the player gets: those that play next first,
// each a clip on a track beside the guide's. What the page shows of it is in reader.svelte.ts.
//
// Playing never waits for a line. One that isn't there yet comes in at its next word.

import { CancelledError } from '../../yue2/cancelled';
import { RATE } from '../audio/sound';
import { sectionStarts, secondsPerBeat, type Asset, type Note, type Project } from '../model';
import { voiceFiles, voiceFor, type VoiceId } from '../voice/catalog';
import { createVoiceMaker, VoiceLostError, type VoiceMaker } from '../voice/client';
import type { PlacedLine } from '../voice/lines';
import { inOrder, withinBounds, type SoundShelf, type Span } from '../voice/order';
import type { LineSound, Way } from '../voice/types';
import { download, type DownloadProgress } from './downloads';
import { asStudioError, type StudioError } from './errors';
import { GUIDE_TRACKS, guidedSections, unsungSections } from './guide';

/** The track it is on, for the player and the headphones. */
export const VOICE_TRACK = 'guide-voice';
/**
 * dB of its sounds: some 3 dB over the app's own chords, which are quiet, and as much as there is over
 * a band that was made and has nobody to sing.
 */
const LEVEL = -7;
const OVER_A_BAND = -1;

/** An edit is waited out this long before what it touched is made, ms: another letter may follow. */
const SETTLE = 250;
/** Lines that aren't about to be heard go to the player together, at most this often, ms. */
const TOGETHER = 500;
/** What plays within this many quarter notes goes to it at once. */
const SOON = 4;
/** Switched off, the voice and its lines stay in memory this long: it may be switched on again, ms. */
const LINGER = 60_000;
/** Seconds the player needs to take a line in. */
const TAKE_IN = 0.25;

interface Wanted extends PlacedLine, Span {
	voice: VoiceId;
}

/** What the page is told. */
export interface ReadingNews {
	/** The voice is being fetched, or made ready: until the first line is made. */
	loading: boolean;
	/** Of its download; null: there is none. */
	progress: DownloadProgress | null;
	/** What went wrong with a voice itself. */
	problem: StudioError | null;
	/** Voices that can't be had for now. */
	lost: readonly VoiceId[];
}

export interface ReadingParts {
	shelf: SoundShelf;
	/** ?mock: tones instead of words, and nothing to download. */
	mock(): boolean;
	playhead(): { beat: number; playing: boolean; loop: Span | null };
	/** What is made has to go to the player: it asks for read() again. */
	follow(): void;
	tell(news: Partial<ReadingNews>): void;
	/** For the specs. */
	maker?: () => VoiceMaker;
	bring?: typeof download;
	settle?: number;
}

export class Reading {
	private on = false;
	private way: Way = 'read';
	private maker: VoiceMaker | null = null;
	private stopDownload: AbortController | null = null;
	/** Voices whose files are here. */
	private readonly brought = new Set<VoiceId>();
	/** One that is on its way; the lines of those that are here don't wait for it. */
	private fetching: Promise<void> | null = null;
	private wake = () => {};
	/** What a stopped download goes on counting from. */
	private readonly awaited = new Set<string>();
	/** Voices that can't be had: their lines wait for another try, and those of others go on. */
	private readonly lost = new Set<VoiceId>();

	private wanted: readonly Wanted[] = [];
	private wantedKeys: ReadonlySet<string> = new Set();
	/** The keys of those that are kept: the rest of a very long song comes later. */
	private near: ReadonlySet<string> = new Set();
	/** Lines the voice failed at: they stay silent. */
	private readonly failed = new Set<string>();
	/**
	 * Lines that came too late for this round: from which second of theirs on they are heard; null: not
	 * at all.
	 */
	private readonly late = new Map<string, { after: number | null; line: Wanted }>();

	private busy = false;
	private loading = false;
	/** When the last edit has settled, when the player was told last, and when passing() last looked. */
	private settled = 0;
	private told = 0;
	private looked = 0;
	private lingering: ReturnType<typeof setTimeout> | undefined;
	/** Lines are made that the player hasn't been told of. */
	private untold = false;

	constructor(private readonly parts: ReadingParts) {}

	// -------------------------------------------------------------------------------- the switch

	/** On or off. Called again it forgets what failed: whoever presses it again means another try. */
	turn(on: boolean) {
		this.on = on;
		this.late.clear();
		this.retry();
		clearTimeout(this.lingering);
		if (on) return;
		this.wanted = [];
		this.stopDownload?.abort();
		this.lingering = setTimeout(() => this.letGo(), LINGER);
	}

	retry() {
		this.lost.clear();
		this.failed.clear();
		this.parts.tell({ problem: null, lost: [] });
		void this.work();
	}

	/** Nothing of it stays in memory. */
	private letGo() {
		clearTimeout(this.lingering);
		this.maker?.close();
		this.maker = null;
		this.parts.shelf.clear();
	}

	/** Its files are about to be deleted. */
	forget() {
		this.turn(false);
		this.letGo();
		this.brought.clear();
		this.awaited.clear();
	}

	/** Another project is opened. */
	leave() {
		this.late.clear();
		this.failed.clear();
	}

	// -------------------------------------------------------------------------------- the player

	/**
	 * The project with the lines that are made on a track of their own, and without the tune where it is
	 * sung. Of `lines` it wants those where nobody sings, and goes on to make what is missing.
	 */
	read(p: Project, lines: readonly PlacedLine[], way: Way, level: number): Project {
		if (!this.on) return p;
		this.way = way;
		const starts = sectionStarts(p);
		const startOf = new Map(p.sections.map((s, i) => [s.id, starts[i]]));
		const unsung = unsungSections(p);
		this.want(
			lines.flatMap((l): Wanted[] => {
				const voice = voiceFor(l.lang);
				const start = startOf.get(l.sectionId);
				if (!voice || start === undefined || !unsung.has(l.sectionId)) return [];
				const from = start + l.start;
				return [{ ...l, voice, from, to: from + l.length }];
			})
		);
		return this.withLines(p, level);
	}

	private want(lines: Wanted[]) {
		const edited = this.wantedKeys.size > 0 && lines.some((l) => !this.wantedKeys.has(l.key));
		if (edited) this.settled = performance.now() + (this.parts.settle ?? SETTLE);
		this.wanted = lines;
		this.wantedKeys = new Set(lines.map((l) => l.key));
		// not now: the player is being told of the project, and is told again of what is made
		queueMicrotask(() => {
			this.wake();
			void this.work();
		});
	}

	private made(l: Wanted) {
		const found = this.parts.shelf.get(l.key);
		return found?.sound ? { id: found.id, sound: found.sound } : null;
	}

	private withLines(p: Project, level: number): Project {
		const beat = secondsPerBeat(p.tempo);
		const there = this.wanted.flatMap((l) => {
			const made = this.made(l);
			const late = this.late.get(placeOf(l));
			return made && late?.after !== null ? [{ l, after: late?.after ?? 0, ...made }] : [];
		});
		if (!there.length) return p;
		const own: readonly string[] = GUIDE_TRACKS;
		const band = { ...p, tracks: p.tracks.filter((t) => !own.includes(t.id)) };
		const without = guidedSections(band, 'auto');
		const clips = there.map(({ l, after, id, sound }) => ({
			id: `${VOICE_TRACK} ${placeOf(l)}`,
			sectionId: l.sectionId,
			start: l.start + (sound.at + after) / beat,
			length: Math.max(0, sound.audio.length / RATE - after) / beat,
			takes: [
				{
					id,
					createdAt: 0,
					origin: { type: 'midi' as const, name: '', instrument: '' },
					assetId: id,
					from: after,
					fit: null,
					notes: [],
					madeFor: null,
					kept: false
				}
			],
			active: id,
			gain: without.has(l.sectionId) ? LEVEL : OVER_A_BAND,
			fadeIn: 0,
			fadeOut: 0
		}));
		const sounds = new Map(there.map((t) => [t.id, t.sound.audio]));
		const assets = [...sounds].map(([id, audio]): Asset => ({
			id,
			sampleRate: RATE,
			channels: 1,
			frames: audio.length,
			scale: 1,
			bytes: audio.byteLength
		}));
		const tracks = p.tracks.map((t) => {
			if (t.id !== 'guide-tune') return t;
			const clips = t.clips.map((c) => ({
				...c,
				takes: c.takes.map((take) => ({
					...take,
					notes: this.withoutSung(c.sectionId, take.notes)
				}))
			}));
			return { ...t, clips };
		});
		tracks.push({
			id: VOICE_TRACK,
			name: '',
			kind: 'other',
			style: '',
			clips,
			level,
			pan: 0,
			mute: false,
			solo: false
		});
		return { ...p, assets: [...p.assets, ...assets], tracks };
	}

	/** A section's tune without what the voice sings of it: two of them at once is one too many. */
	withoutSung(sectionId: string | null, notes: readonly Note[]): Note[] {
		if (!this.on || this.way !== 'sing') return [...notes];
		const sung = this.wanted.filter((l) => l.sectionId === sectionId && this.made(l));
		return notes.filter(
			(n) => !sung.some((l) => n.start >= l.start - 1e-3 && n.start < l.start + l.length - 1e-3)
		);
	}

	/** Once a drawn frame while it plays: cheap, unless there is something to do. */
	passing(beat: number) {
		let over = false;
		for (const [place, { line }] of this.late)
			if (beat < line.from - 0.5 || beat > line.to) {
				// the next time round it is there from its first word on
				this.late.delete(place);
				over = true;
			}
		if (over) this.follow();
		// a song too long to be kept whole is made as it goes on
		if (!this.on || performance.now() - this.looked < 1000) return;
		this.looked = performance.now();
		void this.work();
	}

	private follow() {
		this.told = performance.now();
		this.untold = false;
		this.parts.follow();
	}

	// -------------------------------------------------------------------------------- making

	/** The next line to make; null: all that is wanted and has room is there. `here`: without a download. */
	private next(here = false): Wanted | null {
		const { shelf } = this.parts;
		const { beat, loop } = this.parts.playhead();
		const seen = new Set<string>();
		const order = inOrder(this.wanted, beat, loop)
			.filter((l) => !this.lost.has(l.voice))
			// several places may have one sound: it is wanted as early as the first of them
			.filter((l) => !seen.has(l.key) && seen.add(l.key))
			.map((l) => ({
				l,
				bytes: shelf.get(l.key)?.sound?.audio.byteLength ?? l.line.room * RATE * 2
			}));
		const near = withinBounds(order, shelf.most);
		this.near = new Set(near.map(({ l }) => l.key));
		const missing = near.filter(({ l }) => !shelf.get(l.key) && !this.failed.has(l.key));
		return missing.find(({ l }) => !here || this.brought.has(l.voice))?.l ?? null;
	}

	/** Makes what is wanted, one line after the other, until there is nothing more to make. */
	private async work(): Promise<void> {
		if (this.busy) return;
		this.busy = true;
		try {
			while (this.on) {
				const wait = this.settled - performance.now();
				if (wait > 0) {
					await new Promise((done) => setTimeout(done, wait));
					continue;
				}
				const line = this.next();
				if (!line) break;
				if (!this.brought.has(line.voice)) this.fetching ??= this.fetch(line.voice);
				const ready = this.next(true);
				if (ready) await this.makeOne(ready);
				// an edit may bring a line that needn't wait for it
				else await Promise.race([this.fetching, new Promise<void>((go) => (this.wake = go))]);
			}
		} finally {
			this.busy = false;
			this.load(false);
			// the line that was to go with them may have failed, or its voice
			if (this.on && this.untold) this.follow();
		}
	}

	private load(loading: boolean) {
		if (loading === this.loading) return;
		this.loading = loading;
		this.parts.tell({ loading });
	}

	private lose(voice: VoiceId, e: unknown) {
		const problem = asStudioError(e);
		// null: it was switched off meanwhile
		if (!problem) return;
		this.lost.add(voice);
		this.parts.tell({ problem, lost: [...this.lost] });
	}

	/** Gets the voice, or knows that it can't be had. */
	private async fetch(voice: VoiceId): Promise<void> {
		try {
			await this.bring(voice);
		} catch (e) {
			this.lose(voice, e);
		} finally {
			this.fetching = null;
		}
	}

	private async makeOne(line: Wanted): Promise<void> {
		const { parts } = this;
		const maker = (this.maker ??= (parts.maker ?? createVoiceMaker)());
		try {
			const sound = await maker.make(parts.mock() ? null : line.voice, line.line);
			if (maker !== this.maker) return;
			parts.shelf.put(line.key, sound, this.near);
			if (sound) this.enter(line, sound);
			this.hand(line);
		} catch (e) {
			if (e instanceof CancelledError) return;
			// a line it can't say is one line less; without the voice there is none
			if (e instanceof VoiceLostError) this.lose(line.voice, e);
			else this.failed.add(line.key);
		}
		if (!this.fetching) this.load(false);
	}

	/** Downloads the voice, if it isn't here. */
	private async bring(voice: VoiceId): Promise<void> {
		this.load(true);
		if (!this.parts.mock()) {
			this.stopDownload = new AbortController();
			try {
				await (this.parts.bring ?? download)(voiceFiles(voice), this.awaited, {
					signal: this.stopDownload.signal,
					onProgress: (progress) => this.parts.tell({ progress })
				});
			} finally {
				this.parts.tell({ progress: null });
				this.stopDownload = null;
			}
		}
		this.brought.add(voice);
	}

	/** Where the song is in the middle of a line that was just made, it comes in at the next word. */
	private enter({ key, line: { room }, length }: Wanted, { words, at }: LineSound) {
		const { beat, playing } = this.parts.playhead();
		if (!playing) return;
		for (const line of this.wanted) {
			const now = (beat - line.from) * (room / length) - at + TAKE_IN;
			if (line.key !== key || now <= 0 || line.to < beat) continue;
			const word = words.find((w) => w > now);
			this.late.set(placeOf(line), {
				after: word === undefined ? null : Math.max(0, word - 0.01),
				line
			});
		}
	}

	/** The player gets a line at once if it is about to be heard, else several of them together. */
	private hand({ key }: Wanted) {
		const { beat } = this.parts.playhead();
		const soon = this.wanted.some((l) => l.key === key && l.from < beat + SOON && l.to > beat);
		if (soon || performance.now() - this.told > TOGETHER || !this.next()) this.follow();
		else this.untold = true;
	}
}

/** Where a line stands: what it sounds like may change there. */
const placeOf = (l: PlacedLine) => `${l.sectionId} ${l.row}`;
