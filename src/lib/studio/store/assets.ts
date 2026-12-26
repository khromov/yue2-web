// The project's sounds and latents (docs/STUDIO.md, "Storage"): written once under an id, read by
// the stretch. Samples go in and come out as they were made, passing 1 where they do: what
// Asset.scale says is done here, and nobody else has to multiply by it.

import { LATENT_DIM } from '../../yue2/constants';
import { roomFor, type SampleSource } from '../audio/sound';
import { newId, type Asset } from '../model';
import { errorName, SoundMissingError, StorageFullError } from './errors';
import { listFiles, openFile, removeFile, writeFile, type Pieces, type StoredFile } from './files';
import {
	decodeFrames,
	encodeFrames,
	HEADER_BYTES,
	parseWavHeader,
	scaleFor,
	WAV_RATE,
	wavBytes,
	wavHeader,
	type WavInfo
} from './wav';

// ------------------------------------------------------------------------------------ names

const SOUND = '.wav';
const LATENTS = '.f32';
const FRAME_BYTES = LATENT_DIM * 4;

/** Ids as newId() makes them, and what is safe as a file's name. */
const ID = /^[\w-]{1,64}$/;
/** A stretched version's: the sound's id, then the bits of the rate. */
const FITTED_ID = /^([\w-]{1,64})~[0-9a-f]{16}$/;

export const isId = (v: unknown): v is string => typeof v === 'string' && ID.test(v);

const soundFile = (id: string) => (ID.test(id) || FITTED_ID.test(id) ? id + SOUND : null);
const latentsFile = (id: string) => (ID.test(id) ? id + LATENTS : null);

/**
 * Under which id the version of a sound stretched by a fit's rate is stored. The fit's offset only
 * says where to begin in it.
 */
export function fittedId(assetId: string, rate: number): string {
	const v = new DataView(new ArrayBuffer(8));
	v.setFloat64(0, rate);
	return `${assetId}~${v.getBigUint64(0).toString(16).padStart(16, '0')}`;
}

/** What a stored file is, or was to become, from its name; null: not the studio's. */
export type FileUse =
	| { kind: 'sound'; id: string }
	| { kind: 'latents'; id: string }
	/** `id` as fittedId() has it, `of` the sound's own. */
	| { kind: 'fitted'; id: string; of: string };

export function fileUse({ name, partOf }: Pick<StoredFile, 'name' | 'partOf'>): FileUse | null {
	name = partOf ?? name;
	const id = name.slice(0, -4);
	if (name.endsWith(LATENTS)) return ID.test(id) ? { kind: 'latents', id } : null;
	if (!name.endsWith(SOUND)) return null;
	const fitted = FITTED_ID.exec(id);
	if (fitted) return { kind: 'fitted', id, of: fitted[1] };
	return ID.test(id) ? { kind: 'sound', id } : null;
}

// ------------------------------------------------------------------------------------ writing

/** Frames encoded at a time (5 s): the page can breathe in between. */
const WRITE_FRAMES = 1 << 18;

const asAsset = (id: string, info: WavInfo): Asset => ({
	id,
	sampleRate: WAV_RATE,
	channels: info.channels,
	frames: info.frames,
	scale: info.scale,
	bytes: wavBytes(info)
});

/**
 * Store a sound: planar samples ([left..., right...]) at 48 kHz. What it resolves to belongs in
 * the project's `assets`. Until a stored project uses it, only its age keeps it from the sweep.
 */
export async function writeSound(
	planar: Float32Array,
	channels: 1 | 2,
	id: string = newId()
): Promise<Asset> {
	const name = soundFile(id);
	if (!name) throw new Error('A sound needs an id made by newId().');
	const frames = planar.length / channels;
	if (!Number.isInteger(frames)) throw new Error('Both channels of a sound must be equally long.');
	const info: WavInfo = { channels, frames, scale: scaleFor(planar) };
	const header = wavHeader(info);
	const pieces = async function* () {
		yield header;
		for (let at = 0; at < frames; at += WRITE_FRAMES)
			yield encodeFrames(planar, info, at, Math.min(WRITE_FRAMES, frames - at));
	};
	await withRoom(() => writeFile(name, pieces));
	forget(id);
	return asAsset(id, info);
}

class NotOurs extends Error {}

/**
 * Store a sound that is a file of the store's own already (out of a project file). null: it is no
 * such file, and nothing was stored.
 */
export async function writeSoundFile(
	id: string,
	size: number,
	pieces: Pieces
): Promise<Asset | null> {
	const name = soundFile(id);
	if (!name) return null;
	let info: WavInfo | null = null;
	const checked = async function* () {
		// Hold back what comes first until the whole header is there to be checked
		let head = new Uint8Array(0);
		info = null;
		for await (const piece of pieces()) {
			if (info) {
				yield piece;
				continue;
			}
			const more = new Uint8Array(head.length + piece.length);
			more.set(head);
			more.set(piece, head.length);
			head = more;
			if (head.length < HEADER_BYTES) continue;
			info = parseWavHeader(head, size);
			if (!info) throw new NotOurs();
			yield head;
		}
		if (!info) throw new NotOurs();
	};
	try {
		await withRoom(() => writeFile(name, checked));
	} catch (e) {
		if (e instanceof NotOurs) return null;
		throw e;
	}
	forget(id);
	return info && asAsset(id, info);
}

/** Store a song's latents, [frames, 64], under the song's id. */
export async function writeLatents(songId: string, latents: Float32Array): Promise<void> {
	const name = latentsFile(songId);
	if (!name) throw new Error('Latents need the id of their song.');
	if (!latents.length || latents.length % LATENT_DIM)
		throw new Error(`Latents come in whole frames of ${LATENT_DIM}.`);
	// Little-endian, as every machine a browser runs on
	const bytes = new Uint8Array(latents.buffer, latents.byteOffset, latents.byteLength);
	const pieces = async function* () {
		yield bytes as Uint8Array<ArrayBuffer>;
	};
	await withRoom(() => writeFile(name, pieces));
}

export async function writeLatentsFile(songId: string, pieces: Pieces): Promise<void> {
	const name = latentsFile(songId);
	if (!name) throw new Error('Latents need the id of their song.');
	await withRoom(() => writeFile(name, pieces));
}

// ------------------------------------------------------------------------------------ reading

/** Samples of a decoded chunk (1.4 s), and how much of them is kept. */
const CHUNK = 1 << 16;
const CACHE_BYTES = 64 << 20;
/** Longer reads than this (a whole song, for the splitter or a mixdown) pass the cache by. */
const CACHED_READ = 32 * CHUNK;
const MAX_OPEN = 256;

interface OpenSound {
	info: WavInfo;
	file: Blob;
}

const open = new Map<string, Promise<OpenSound>>();
/** By `<sound> <chunk's number>`, the one used longest ago first. */
const chunks = new Map<string, { data: Promise<Float32Array<ArrayBuffer>[]>; bytes: number }>();
let cached = 0;

function drop(key: string) {
	const chunk = chunks.get(key);
	if (chunk && chunks.delete(key)) cached -= chunk.bytes;
}

/** Forget what is in memory of a sound: it was written anew or deleted. */
function forget(id: string) {
	open.delete(id);
	for (const key of [...chunks.keys()]) if (key.startsWith(`${id} `)) drop(key);
}

function openSound(id: string): Promise<OpenSound> {
	let sound = open.get(id);
	if (!sound) {
		sound = (async () => {
			const name = soundFile(id);
			const file = name && (await openFile(name));
			if (!file) throw new SoundMissingError(id);
			const head = new Uint8Array(await file.slice(0, HEADER_BYTES).arrayBuffer());
			const info = parseWavHeader(head, file.size);
			if (!info) throw new SoundMissingError(id);
			return { info, file };
		})();
		open.set(id, sound);
		if (open.size > MAX_OPEN) open.delete(open.keys().next().value!);
		sound.catch(() => open.delete(id));
	}
	return sound;
}

async function readBytes(file: Blob, from: number, to: number): Promise<Uint8Array<ArrayBuffer>> {
	const bytes = new Uint8Array(await file.slice(from, to).arrayBuffer());
	if (bytes.length !== to - from) throw new DOMException('Short read', 'NotReadableError');
	return bytes;
}

/** What a file that was replaced or removed since it was opened throws; the last in Firefox. */
const GONE = ['NotFoundError', 'NotReadableError', 'AbortError'];

/** Frames [from, to) of a sound, off the disk. */
async function decode(id: string, from: number, to: number) {
	for (let again = false; ; again = true) {
		try {
			const { info, file } = await openSound(id);
			const block = info.channels * 3;
			const at = HEADER_BYTES + from * block;
			return decodeFrames(await readBytes(file, at, at + (to - from) * block), info);
		} catch (e) {
			if (!GONE.includes(errorName(e))) throw e;
			// The file behind it was replaced or removed: look for it once more
			open.delete(id);
			if (again) throw new SoundMissingError(id);
		}
	}
}

/** Chunks [first, last] of a sound, from memory or in as few reads as there are gaps. */
function decodedChunks(id: string, info: WavInfo, first: number, last: number) {
	const wanted: Promise<Float32Array<ArrayBuffer>[]>[] = [];
	for (let n = first; n <= last; n++) {
		const key = `${id} ${n}`;
		const have = chunks.get(key);
		if (have) {
			chunks.delete(key);
			chunks.set(key, have);
			wanted.push(have.data);
			continue;
		}
		let end = n;
		while (end < last && !chunks.has(`${id} ${end + 1}`)) end++;
		const start = n * CHUNK;
		const run = decode(id, start, Math.min(info.frames, (end + 1) * CHUNK));
		for (; ; n++) {
			const at = n * CHUNK - start;
			const size = Math.min(CHUNK, info.frames - n * CHUNK);
			// A copy, or the chunk would hold on to the whole run
			const data = run.then((all) => all.map((c) => c.slice(at, at + size)));
			const key = `${id} ${n}`;
			const bytes = size * info.channels * 4;
			const entry = { data, bytes };
			chunks.set(key, entry);
			cached += bytes;
			data.catch(() => chunks.get(key) === entry && drop(key));
			wanted.push(data);
			if (n === end) break;
		}
	}
	for (const key of chunks.keys()) {
		if (cached <= CACHE_BYTES) break;
		drop(key);
	}
	return Promise.all(wanted);
}

/**
 * Samples [from, from + frames) of a sound, one new array a channel, as they were made: with the
 * scale undone. Silence before its start and after its end, so that there are always as many as
 * asked for. Throws SoundMissingError.
 */
export async function readSound(
	id: string,
	from: number,
	frames: number
): Promise<Float32Array<ArrayBuffer>[]> {
	const { info } = await openSound(id);
	// Between two samples would be between two bytes: noise
	from = Math.round(from);
	frames = roomFor(Math.round(frames));
	const start = Math.max(0, Math.min(info.frames, from));
	const end = Math.max(start, Math.min(info.frames, from + frames));
	if (start === from && end - start === frames && frames > CACHED_READ)
		return decode(id, start, end);
	const out = Array.from({ length: info.channels }, () => new Float32Array(frames));
	if (start === end) return out;
	const put = (part: Float32Array[], at: number) => {
		for (const [c, samples] of part.entries()) {
			const skip = Math.max(0, start - at);
			out[c].set(samples.subarray(skip, end - at), at + skip - from);
		}
	};
	if (end - start > CACHED_READ) put(await decode(id, start, end), start);
	else {
		const first = Math.floor(start / CHUNK);
		const parts = await decodedChunks(id, info, first, Math.floor((end - 1) / CHUNK));
		parts.forEach((part, i) => put(part, (first + i) * CHUNK));
	}
	return out;
}

/** A whole sound as planar samples ([left..., right...]), as writeSound took them. */
export async function readWholeSound(id: string): Promise<{ planar: Float32Array; info: Asset }> {
	const { info } = await openSound(id);
	const planar = new Float32Array(info.frames * info.channels);
	for (let at = 0; at < info.frames; at += CACHED_READ) {
		const part = await decode(id, at, Math.min(info.frames, at + CACHED_READ));
		part.forEach((samples, c) => planar.set(samples, c * info.frames + at));
	}
	return { planar, info: asAsset(id, info) };
}

/** What a stored sound is, from its own file; null: not there. */
export async function soundInfo(id: string): Promise<Asset | null> {
	try {
		return asAsset(id, (await openSound(id)).info);
	} catch (e) {
		if (e instanceof SoundMissingError) return null;
		throw e;
	}
}

/** The WAV file itself (its samples divided by Asset.scale); null: not there. */
export async function soundBlob(id: string): Promise<Blob | null> {
	const name = soundFile(id);
	return name ? openFile(name) : null;
}

export async function latentsBlob(songId: string): Promise<Blob | null> {
	const name = latentsFile(songId);
	return name ? openFile(name) : null;
}

/**
 * Latents of a song's frames [from, to), [to - from, 64]; to the end when `to` is absent. null
 * unless all of them are there.
 */
export async function readLatents(
	songId: string,
	from = 0,
	to?: number
): Promise<Float32Array<ArrayBuffer> | null> {
	const file = await latentsBlob(songId);
	if (!file || file.size % FRAME_BYTES) return null;
	const end = to ?? file.size / FRAME_BYTES;
	if (from < 0 || end < from || end * FRAME_BYTES > file.size) return null;
	return new Float32Array((await readBytes(file, from * FRAME_BYTES, end * FRAME_BYTES)).buffer);
}

// ------------------------------------------------------------------------------------ fitted

/**
 * Plays a sound `rate` times as fast at the same pitch, as a whole: planar samples in and out, the
 * first staying the first, round(frames / rate) a channel.
 */
export type Stretch = (
	planar: Float32Array,
	channels: 1 | 2,
	rate: number
) => Promise<Float32Array>;

/**
 * Versions kept of one sound: as many as a song has sections, should each have been given a rate of
 * its own. More are tries, each as large as the sound itself.
 */
const MAX_RATES = 12;
/** The version of a sound asked for last is being played, if that was so long ago at the most. */
const PLAYING = 2 * 60_000;

/** When a version was last asked for in this tab, by its id. */
const asked = new Map<string, number>();
/** The version of a sound asked for last in this tab, stored by now or not. */
const newest = new Map<string, string>();
const fitting = new Map<string, Promise<Asset>>();
/** Settles when everything asked for so far is stretched. */
let line: Promise<unknown> = Promise.resolve();

/**
 * One at a time. The whole sound is in memory for it, 184 MB for 8 minutes: pressing play asks for
 * every stem at once.
 */
function inLine<T>(work: () => Promise<T>): Promise<T> {
	const job = line.then(work);
	line = job.catch(() => {});
	return job;
}

/**
 * The version of a sound stretched by a fit's rate, made the first time and then kept. It is read
 * like any sound, by the id of what this resolves to. It isn't part of the project, as it can be
 * made again: it goes when nothing stored plays its sound at that rate (sweep.ts), when there are
 * too many of one sound, and when something else needs its room.
 */
export function fittedSound(assetId: string, rate: number, stretch: Stretch): Promise<Asset> {
	const id = fittedId(assetId, rate);
	asked.set(id, Date.now());
	newest.set(assetId, id);
	let job = fitting.get(id);
	if (!job) {
		const make = async () => {
			const { planar, info } = await readWholeSound(assetId);
			const fitted = await stretch(planar, info.channels, rate);
			const others = (await fittedVersions()).get(assetId) ?? [];
			for (const { name } of others.slice(MAX_RATES - 1)) await deleteFile(name);
			return writeSound(fitted, info.channels, id);
		};
		job = (async () => (await soundInfo(id)) ?? inLine(make))().finally(() => fitting.delete(id));
		fitting.set(id, job);
	}
	return job;
}

/**
 * What is stretched as a whole, before and after: 40 minutes, the longest file that is taken in
 * (state/decode.ts) at half its tempo. A project from a file can ask for ten times two hours.
 */
const MOST_STRETCHED = 40 * 60 * WAV_RATE;

/**
 * A sound that is too long for it as it would come off a tape: `rate` times as fast, its pitch moving
 * along. It keeps its time in the song, and only what is asked for is in memory.
 */
async function offTape(assetId: string, from: number, frames: number, rate: number) {
	const { varispeed } = await import('../analysis/varispeed');
	// its filter hears 32 samples to each side
	const beside = 40;
	const first = Math.floor(from * rate) - beside;
	const sound = await readSound(assetId, first, Math.ceil(frames * rate) + 2 * beside);
	const out = sound.map(() => new Float32Array(frames));
	varispeed(sound, from * rate - first, rate, out, 0, frames);
	return out;
}

/** The stored sounds as the player and the mixdown read them. */
export function storedSounds(stretch: Stretch): SampleSource {
	return {
		async read(assetId, from, frames, rate) {
			if (rate === 1) return readSound(assetId, from, frames);
			const length = (await soundInfo(assetId))?.frames ?? 0;
			if (Math.max(length, length / rate) > MOST_STRETCHED)
				return offTape(assetId, from, frames, rate);
			for (let again = false; ; again = true) {
				const { id } = await fittedSound(assetId, rate, stretch);
				try {
					return await readSound(id, from, frames);
				} catch (e) {
					// Another tab may have needed its room meanwhile: make it anew
					if (again || !(e instanceof SoundMissingError)) throw e;
				}
			}
		}
	};
}

interface Version extends StoredFile {
	id: string;
	/** When it was last asked for here, or was written, here or in another tab. */
	used: number;
}

/** The stretched versions in storage, what a crash left of some too, by the id of their sound, the one used last first. */
async function fittedVersions(): Promise<Map<string, Version[]>> {
	const versions = new Map<string, Version[]>();
	const now = Date.now();
	for (const file of await listFiles()) {
		const use = fileUse(file);
		if (use?.kind !== 'fitted') continue;
		// A clock that was set back since would keep it the last one used for as long
		const written = file.modified <= now ? file.modified : 0;
		const used = Math.max(asked.get(use.id) ?? 0, written);
		versions.set(use.of, [...(versions.get(use.of) ?? []), { ...file, id: use.id, used }]);
	}
	for (const of of versions.values()) of.sort((a, b) => b.used - a.used);
	return versions;
}

/**
 * Delete the stretched versions of sounds, all but those being played: they are made again when
 * they are next played. Resolves to the bytes that are free now.
 */
export async function freeFitted(): Promise<number> {
	let bytes = 0;
	for (const [of, versions] of await fittedVersions()) {
		// What another tab wrote a moment ago is likely playing there
		const playing = newest.get(of) ?? versions[0].id;
		for (const { id, name, size, used } of versions) {
			if (id === playing && Date.now() - used < PLAYING) continue;
			if (await deleteFile(name)) bytes += size;
		}
	}
	return bytes;
}

/**
 * Do something that stores, all of it or nothing. When there is no room for it, what can be made
 * again gives way, and it is done once more.
 */
export async function withRoom<T>(store: () => Promise<T>): Promise<T> {
	try {
		return await store();
	} catch (e) {
		if (!(e instanceof StorageFullError)) throw e;
	}
	// Even if that finds nothing: another call may have made room meanwhile
	await freeFitted();
	return store();
}

// ------------------------------------------------------------------------------------ deleting

/** Delete a sound and its fitted versions. Who uses it is the caller's business (sweep.ts asks). */
export async function deleteSound(id: string): Promise<void> {
	const versions = (await fittedVersions()).get(id) ?? [];
	for (const name of [...versions.map((v) => v.name), soundFile(id)])
		if (name) await deleteFile(name);
}

export async function deleteLatents(songId: string): Promise<void> {
	const name = latentsFile(songId);
	if (name) await deleteFile(name);
}

/**
 * Delete one stored file by its name, and forget what is in memory of it. false: it is being
 * written, and stays.
 */
export async function deleteFile(name: string): Promise<boolean> {
	const use = fileUse({ name });
	if (use && use.kind !== 'latents') forget(use.id);
	const gone = await removeFile(name);
	if (use && use.kind !== 'latents') forget(use.id);
	return gone;
}

/**
 * What these sounds are, null for those that can't be played: the browser cleared them, they never
 * came along, or their file is damaged. `assets` is what the project says of them: only what
 * differs from that is opened.
 */
export async function lookUpSounds(
	ids: Iterable<string>,
	assets: readonly Asset[] = []
): Promise<Map<string, Asset | null>> {
	const sizes = new Map((await listFiles()).map((f) => [f.name, f.size]));
	const said = new Map(assets.map((a) => [a.id, a]));
	const sounds = new Map<string, Asset | null>();
	for (const id of new Set(ids)) {
		const size = sizes.get(id + SOUND);
		const asset = said.get(id);
		if (size === undefined) sounds.set(id, null);
		else if (asset?.bytes === size && size === wavBytes(asset)) sounds.set(id, asset);
		else {
			open.delete(id);
			// One that can't be read can't be played either, whatever the reason
			sounds.set(id, await soundInfo(id).catch(() => null));
		}
	}
	return sounds;
}

/** Which of these sounds can't be played (lookUpSounds). */
export async function missingSounds(
	ids: Iterable<string>,
	assets?: readonly Asset[]
): Promise<string[]> {
	return [...(await lookUpSounds(ids, assets))].flatMap(([id, asset]) => (asset ? [] : [id]));
}

export interface StoreSizes {
	sounds: number;
	latents: number;
	/** Stretched versions, which can be made again. */
	fitted: number;
}

/** Bytes in storage, with what a crash left of files half written. */
export async function storeSizes(): Promise<StoreSizes> {
	const sizes: StoreSizes = { sounds: 0, latents: 0, fitted: 0 };
	for (const file of await listFiles()) {
		const use = fileUse(file);
		if (use) sizes[use.kind === 'sound' ? 'sounds' : use.kind] += file.size;
	}
	return sizes;
}
