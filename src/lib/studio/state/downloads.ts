// What a job has to download before it can begin, and the downloading: all that is missing for all of
// the job comes first, as one download. Several GB the first time: nobody should find out by waiting,
// or lose a connection when half of the work is done.

import { runFiles } from '../../ui/first-run';
import { CancelledError } from '../../yue2/cancelled';
import { hfUrl, isOverridden } from '../../yue2/models';
import type { Selection } from '../../yue2/pipeline';
import { bytesHere, type DownloadState } from '../../yue2/storage';
import type { PlaceId } from '../engine/types';
import { SPLITTERS, splitterFile, type SplitterId } from '../separation/catalog';
import type { DownloadRequest, DownloadResponse, WantedFile } from './downloads-worker';
import { CodedError } from './errors';

export interface Downloads {
	/** Bytes still to come: of the model that makes the music, and of the one that splits it. */
	music: number;
	splitter: number;
	total: number;
}

/** How much of a file is here already, one that was stopped halfway too. */
type Here = (url: string, size: number) => Promise<number>;

/** What is made on this computer's part of a job: songs, and stems of them. */
export interface Making {
	selections: readonly Selection[];
	/** null: nothing is split. */
	splitter: SplitterId | null;
}

/**
 * The files this browser needs for it, once each. On a server the music's model is the server's; the
 * splitter always runs here, from the file this GPU takes.
 */
export function filesFor(
	place: PlaceId,
	{ selections, splitter }: Making,
	halfFloats = true
): WantedFile[] {
	const files: WantedFile[] = place === 'server' ? [] : selections.flatMap(runFiles);
	if (splitter) files.push(splitterFile(SPLITTERS[splitter], halfFloats));
	return [...new Map(files.map((f) => [hfUrl(f), f])).values()];
}

interface Kept {
	file: WantedFile;
	url: string;
	/** Bytes of it that are here. */
	here: number;
}

/** null: the browser can't tell what it has. */
async function lookFor(files: readonly WantedFile[], here: Here): Promise<Kept[] | null> {
	try {
		return await Promise.all(
			files.map(async (file) => {
				const url = hfUrl(file);
				// a mirror's files are read from it every time and never kept
				return { file, url, here: isOverridden(url) ? file.size : await here(url, file.size) };
			})
		);
	} catch {
		return null;
	}
}

const toCome = (kept: readonly Kept[]) => kept.reduce((sum, k) => sum + k.file.size - k.here, 0);

/** Bytes of these that aren't here yet; null: the browser can't tell. */
export async function missingBytes(
	files: readonly WantedFile[],
	here: Here = bytesHere
): Promise<number | null> {
	const kept = await lookFor(files, here);
	return kept && toCome(kept);
}

export async function missingFiles(
	place: PlaceId,
	selection: Selection,
	splitter: SplitterId | null,
	halfFloats = true,
	here: Here = bytesHere
): Promise<Downloads | null> {
	const bytesOf = async (making: Making) => {
		const kept = await lookFor(filesFor(place, making, halfFloats), here);
		return kept && toCome(kept);
	};
	const music = await bytesOf({ selections: [selection], splitter: null });
	const split = await bytesOf({ selections: [], splitter });
	return music === null || split === null ? null : { music, splitter: split, total: music + split };
}

// ---------------------------------------------------------------------------------- downloading

export interface DownloadProgress {
	/** Bytes, of all its files together. */
	done: number;
	total: number;
	/** Whether it comes, or is tried again. */
	state: DownloadState;
	/** Seconds, as it goes now; null: not known yet. */
	left: number | null;
}

/** What it uses of a Worker. */
interface WorkerLike {
	onmessage: ((e: MessageEvent<DownloadResponse>) => void) | null;
	onerror: ((e: ErrorEvent) => void) | null;
	postMessage(msg: DownloadRequest): void;
}

export interface DownloadHandlers {
	onProgress: (p: DownloadProgress) => void;
	signal: AbortSignal;
	/** For the specs. */
	here?: Here;
	spawn?: () => WorkerLike;
}

/**
 * Downloads what is missing of these files. Nothing happens if nothing is, or if the browser keeps no
 * files: the engines then get them as they can. `awaited` has the addresses of those that were
 * missing when this was first tried, and gets them: they go on counting, so that a second try goes on
 * from the figures of the first. Rejects with CancelledError as soon as the signal fires.
 */
export async function download(
	files: readonly WantedFile[],
	awaited: Set<string>,
	{ onProgress, signal, here = bytesHere, spawn = spawnWorker }: DownloadHandlers
): Promise<void> {
	const kept = await lookFor(files, here);
	if (signal.aborted) throw new CancelledError();
	if (!kept || !toCome(kept)) return;
	for (const k of kept) if (k.here < k.file.size) awaited.add(k.url);
	const all = kept
		.filter((k) => awaited.has(k.url))
		// the smallest first: a file that can't be had is known of before the hours the large one takes
		.sort((a, b) => a.file.size - b.file.size);
	await checkRoom(toCome(all));

	const total = all.reduce((sum, k) => sum + k.file.size, 0);
	const pace = new Pace();
	let state: DownloadState = 'coming';
	const tell = () => {
		const done = total - toCome(all);
		onProgress({ done, total, state, left: state === 'coming' ? pace.left(done, total) : null });
	};
	tell();
	const missing = all.filter((k) => k.here < k.file.size);
	await inWorker(spawn, missing, signal, (e) => {
		if (e.type === 'progress') missing[e.file].here = e.done;
		else {
			if (e.state === state) return;
			state = e.state;
			// what was gained before the break says nothing of what comes after it
			pace.restart();
		}
		tell();
	});
}

type Told = Extract<DownloadResponse, { type: 'progress' | 'state' }>;

function inWorker(
	spawn: () => WorkerLike,
	files: readonly Kept[],
	signal: AbortSignal,
	onTold: (e: Told) => void
): Promise<void> {
	if (signal.aborted) return Promise.reject(new CancelledError());
	return new Promise<void>((resolve, reject) => {
		const worker = spawn();
		const end = () => {
			signal.removeEventListener('abort', cancel);
			worker.onmessage = null;
			worker.onerror = null;
		};
		// the page goes on at once; the worker closes its file and ends, and only then can the file's
		// next download begin (it has a lock)
		const cancel = () => {
			end();
			worker.postMessage({ type: 'stop' });
			reject(new CancelledError());
		};
		signal.addEventListener('abort', cancel, { once: true });
		worker.onmessage = ({ data }) => {
			if (data.type === 'progress' || data.type === 'state') return onTold(data);
			end();
			if (data.type === 'done') resolve();
			else reject(new Error(data.message));
		};
		worker.onerror = (e) => {
			end();
			reject(new Error(e.message || 'The download crashed.'));
		};
		worker.postMessage({ type: 'download', files: files.map((k) => k.file) });
	});
}

const spawnWorker = (): WorkerLike =>
	new Worker(new URL('./downloads-worker.ts', import.meta.url), { type: 'module' });

/**
 * Better said now than when the storage is full of files that are of no use without the last one.
 * This is only what the browser says of itself; the worker finds out if it is so.
 */
async function checkRoom(bytes: number): Promise<void> {
	const room = await navigator.storage?.estimate?.().catch(() => null);
	if (!room?.quota || room.usage === undefined) return;
	const left = Math.max(0, room.quota - room.usage);
	if (left < bytes)
		throw new CodedError('storage-full', `${bytes} bytes to download, room for ${left}.`);
}

/** How long it takes, ms: by what came in the last while, once that is long enough to go by. */
const PACE_OF = 30_000;
const PACE_FROM = 5_000;

/** How long a download still takes. */
export class Pace {
	private seen: { at: number; done: number }[] = [];
	private said: { at: number; left: number } | null = null;

	constructor(private readonly now: () => number = () => performance.now()) {}

	/** Seconds; null: too early to say. Looked at anew every few seconds only, or it would flicker. */
	left(done: number, total: number): number | null {
		const at = this.now();
		this.seen.push({ at, done });
		while (this.seen[0].at < at - PACE_OF) this.seen.shift();
		if (this.said && at - this.said.at < PACE_FROM) return this.said.left;
		const [first] = this.seen;
		if (at - first.at < PACE_FROM || done <= first.done) return null;
		const left = ((total - done) * (at - first.at)) / (done - first.done) / 1000;
		this.said = { at, left };
		return left;
	}

	restart() {
		this.seen = [];
		this.said = null;
	}
}
