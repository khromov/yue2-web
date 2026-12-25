// A project as one file, `<name>.yue2`: a ZIP with
//   project.json          the project (model.ts), without the assets nothing in it plays
//   sounds/<asset>.wav    the sounds its takes and songs play, as the store has them (wav.ts)
//   latents/<song>.f32    float32, little-endian, [frames, 64]
// Stretched versions of sounds are left out: they are made again.
//
// Such a file may come from anybody, so reading one trusts nothing in it: zip.ts bounds and checks
// the ZIP, parse.ts the project, and the ids are only used to match its parts with each other.
// Everything is stored under new ids, next to whatever is there already.

import { LATENT_DIM } from '../../yue2/constants';
import { newId, type Asset, type Project, type Take } from '../model';
import {
	deleteLatents,
	deleteSound,
	latentsBlob,
	missingSounds,
	soundBlob,
	writeLatentsFile,
	writeSoundFile
} from './assets';
import { ProjectFileError } from './errors';
import { holdLock, IMPORT_LOCK } from './locks';
import { LATEST, parseProject, TooManyItems, type ParsedProject } from './parse';
import { createProject } from './projects';
import { usedSounds, withoutUnusedAssets } from './uses';
import { entryBytes, openZip, type ZipEntry } from './zip';

export const PROJECT_FILE_EXTENSION = '.yue2';

const PROJECT = 'project.json';
const soundName = (id: string) => `sounds/${id}.wav`;
const latentsName = (id: string) => `latents/${id}.f32`;

/**
 * A hundred long songs with their music tokens are about 10 MB. This much and as many items at the
 * most make a project that browsers still store: Chromium takes no value of 128 MB.
 */
const MAX_JSON = 32 << 20;
/** 10,000 songs, or 50,000 takes, or notes (parse.ts). */
const MAX_ITEMS = 500_000;
/**
 * Sound hardly shrinks when a ZIP program packs it: what unpacks to more than so many times the
 * file is a bomb. Silence does shrink, though, so up to so many bytes it may: 15 stems of 8 minutes.
 */
const MAX_RATIO = 100;
const NOT_MUCH = 2 ** 31;

// ------------------------------------------------------------------------------------ out

export interface PackedProject {
	/** Bytes the file will have. */
	size: number;
	/** Ids of sounds that are not in storage, or damaged there, and so not in the file. */
	missing: string[];
	/** The file, read from storage as it is asked for. Can be called again. */
	stream(): ReadableStream<Uint8Array>;
	/** The file as a Blob, for a download link. */
	blob(): Promise<Blob>;
}

/** Make a project's file. The project is taken as given, saved or not. */
export async function packProject(p: Project): Promise<PackedProject> {
	const { makeZip, predictLength } = await import('client-zip');
	const files: { name: string; input: Blob }[] = [];
	const used = usedSounds(p);
	const missing = new Set(await missingSounds(used, p.assets));
	for (const id of used) {
		const blob = missing.has(id) ? null : await soundBlob(id);
		if (blob) files.push({ name: soundName(id), input: blob });
		else missing.add(id);
	}
	const songs = [];
	for (const song of p.songs) {
		const blob = song.latents ? await latentsBlob(song.id) : null;
		if (blob) files.push({ name: latentsName(song.id), input: blob });
		songs.push(blob ? song : { ...song, latents: false });
	}
	const slim = withoutUnusedAssets({ ...p, songs });
	const assets = slim.assets.filter((a) => !missing.has(a.id));
	const json = new Blob([JSON.stringify({ ...slim, assets })]);
	// ZIP's dates begin in 1980
	const lastModified = new Date(Math.min(LATEST, Math.max(p.modifiedAt, Date.UTC(1981, 0))));
	const entries = [{ name: PROJECT, input: json }, ...files].map((f) => ({ ...f, lastModified }));
	const stream = () => makeZip(entries);
	return {
		size: Number(predictLength(entries.map(({ name, input }) => ({ name, size: input.size })))),
		missing: [...missing],
		stream,
		// the type is put on by hand: not every runtime takes a response's over (Bun before 1.5)
		blob: async () => {
			const zip = await new Response(stream()).blob();
			return zip.slice(0, zip.size, 'application/zip');
		}
	};
}

// ------------------------------------------------------------------------------------ in

export interface UnpackedProject {
	/** Stored already, under an id of its own: open it with openProject. */
	project: Project;
	/**
	 * Where something of it could not be read, a song's latents too ("latents/<song>.f32"). Without
	 * them the song plays all the same, but a stretch of it made anew can't join onto what it was.
	 */
	problems: string[];
	/** Ids of sounds it uses that the file didn't have, or had damaged. */
	missing: string[];
}

export interface UnpackOptions {
	signal?: AbortSignal;
	/** Bytes stored so far, of how many. */
	onProgress?: (done: number, total: number) => void;
}

/**
 * Store the project in a file. Throws ProjectFileError when there is none in it that can be read,
 * StorageFullError when its sounds don't fit; nothing of it stays behind then, nor when the signal
 * fires. A sound that is damaged is left out, and the rest comes in.
 */
export async function unpackProject(
	file: Blob,
	{ signal, onProgress }: UnpackOptions = {}
): Promise<UnpackedProject> {
	signal?.throwIfAborted();
	const zip = await openZip(file);
	const { project: given, problems } = await readProject(zip);

	const sounds = [...usedSounds(given)].flatMap((id) => {
		const entry = zip.get(soundName(id));
		return entry ? [{ id, entry }] : [];
	});
	const latents = given.songs.flatMap(({ id, latents, tokens }) => {
		if (!latents) return [];
		const entry = zip.get(latentsName(id));
		// One frame a token, or they are of other music
		if (entry?.size && entry.size === tokens.length * LATENT_DIM * 4) return [{ id, entry }];
		problems.push(latentsName(id));
		return [];
	});
	const total = [...sounds, ...latents].reduce((n, { entry }) => n + entry.size, 0);
	if (total > Math.max(NOT_MUCH, file.size * MAX_RATIO))
		throw new ProjectFileError('too-big', 'The file unpacks to far more than it is.');

	// New ids for everything that has a file in the store, or may have had one
	const ids = new Map<string, string>();
	const fresh = (id: string) => {
		if (!ids.has(id)) ids.set(id, newId());
		return ids.get(id)!;
	};
	let done = 0;
	onProgress?.(done, total);
	const watched = (entry: ZipEntry) => {
		const before = done;
		return async function* () {
			done = before;
			for await (const piece of entry.pieces()) {
				signal?.throwIfAborted();
				yield piece;
				done += piece.length;
				onProgress?.(done, total);
			}
		};
	};

	// The sweep of another tab would take the first sounds of a large file for leftovers
	const lock = await holdLock(IMPORT_LOCK, { mode: 'shared' });
	try {
		const assets: Asset[] = [];
		for (const { id, entry } of sounds) {
			const asset = await unlessDamaged(() =>
				writeSoundFile(fresh(id), entry.size, watched(entry))
			);
			if (asset) assets.push(asset);
			else problems.push(entry.name);
		}
		const withLatents = new Set<string>();
		for (const { id, entry } of latents) {
			const written = await unlessDamaged(async () => {
				await writeLatentsFile(fresh(id), watched(entry));
				return true;
			});
			if (written) withLatents.add(id);
			else problems.push(entry.name);
		}
		signal?.throwIfAborted();
		const project = renamed(given, fresh, withLatents, assets);
		await createProject(project);
		return { project, problems, missing: await missingSounds(usedSounds(project), assets) };
	} catch (e) {
		for (const { id } of sounds) await deleteSound(fresh(id)).catch(() => {});
		for (const { id } of latents) await deleteLatents(fresh(id)).catch(() => {});
		throw e;
	} finally {
		await lock?.release();
	}
}

async function readProject(zip: Map<string, ZipEntry>): Promise<ParsedProject> {
	const entry = zip.get(PROJECT);
	if (!entry) throw new ProjectFileError('not-a-project', 'There is no project in this file.');
	const bytes = await entryBytes(entry, MAX_JSON);
	let parsed: ParsedProject | null;
	try {
		const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
		parsed = parseProject(JSON.parse(text), MAX_ITEMS);
	} catch (e) {
		if (e instanceof TooManyItems) throw new ProjectFileError('too-big', e.message, { cause: e });
		throw new ProjectFileError('damaged', 'The project in this file is no JSON.', { cause: e });
	}
	if (!parsed) throw new ProjectFileError('not-a-project', 'There is no project in this file.');
	if (parsed.newer)
		throw new ProjectFileError('newer', 'A later version of the app made this file.');
	return parsed;
}

/** null when the file is at fault; what storage or the signal throws goes on. */
async function unlessDamaged<T>(write: () => Promise<T>): Promise<T | null> {
	try {
		return await write();
	} catch (e) {
		if (e instanceof ProjectFileError) return null;
		throw e;
	}
}

/** The project under new ids: its own, its songs' and its sounds'. */
function renamed(
	p: Project,
	fresh: (id: string) => string,
	withLatents: Set<string>,
	assets: Asset[]
): Project {
	const take = (t: Take): Take => ({
		...t,
		assetId: t.assetId === null ? null : fresh(t.assetId),
		origin: 'songId' in t.origin ? { ...t.origin, songId: fresh(t.origin.songId) } : t.origin
	});
	return {
		...p,
		id: newId(),
		assets,
		songs: p.songs.map((s) => ({
			...s,
			id: fresh(s.id),
			assetId: fresh(s.assetId),
			parentId: s.parentId === null ? null : fresh(s.parentId),
			latents: withLatents.has(s.id)
		})),
		tracks: p.tracks.map((t) => ({
			...t,
			clips: t.clips.map((c) => ({ ...c, takes: c.takes.map(take) }))
		}))
	};
}
