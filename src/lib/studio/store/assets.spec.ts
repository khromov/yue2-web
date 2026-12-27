import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newId } from '../model';
import { noise } from './test-project';
import { TestStorage } from './test-storage';
import { tab, type Tab } from './test-tab';

const CHUNK = 65536;
const STEP = 1 / 8388607;

let storage: TestStorage;
let t: Tab;
beforeEach(async () => {
	storage = new TestStorage();
	t = await tab(storage);
});
afterEach(() => vi.unstubAllGlobals());

const worst = (a: ArrayLike<number>, b: ArrayLike<number>) => {
	let n = a.length === b.length ? 0 : Infinity;
	for (let i = 0; i < a.length; i++) n = Math.max(n, Math.abs(a[i] - b[i]));
	return n;
};

/** The same promises, whichever place the files are in. */
const places = {
	'the private file system': () => {},
	'IndexedDB, for a private window': () => (storage.disk.available = false),
	'IndexedDB, for a page that can’t write files': () => (storage.disk.writable = false),
	'IndexedDB, for a disk that refuses': () => (storage.disk.failWrite = 'InvalidStateError'),
	'IndexedDB without Blobs': () => {
		storage.disk.available = false;
		storage.database.noBlobs = true;
	}
};

for (const [place, setUp] of Object.entries(places)) {
	describe(`sounds in ${place}`, () => {
		beforeEach(() => void setUp());

		it('come back within a 24-bit step of how they were made, louder than 1 and all', async () => {
			const frames = 3 * CHUNK + 17;
			const planar = noise(2 * frames, 1, 1.9);
			const asset = await t.assets.writeSound(planar, 2);
			expect(asset).toEqual({
				id: asset.id,
				sampleRate: 48000,
				channels: 2,
				frames,
				scale: planar.reduce((n, x) => Math.max(n, Math.abs(x)), 0),
				bytes: 60 + frames * 6
			});
			const later = await tab(storage);
			expect(await later.assets.soundInfo(asset.id)).toEqual(asset);
			const whole = await later.assets.readWholeSound(asset.id);
			expect(worst(whole.planar, planar)).toBeLessThan(STEP * asset.scale);
			const [left, right] = await later.assets.readSound(asset.id, CHUNK - 5, 10);
			const at = CHUNK - 5;
			expect(worst(left, planar.subarray(at, at + 10))).toBeLessThan(1e-6);
			expect(worst(right, planar.subarray(frames + at, frames + at + 10))).toBeLessThan(1e-6);
		});

		it('are listed with their sizes, and gone once deleted', async () => {
			const kept = await t.assets.writeSound(noise(100), 1);
			const { id } = await t.assets.writeSound(noise(1000), 1);
			await t.assets.writeLatents(id, noise(128));
			expect(await t.assets.storeSizes()).toEqual({
				sounds: kept.bytes + 60 + 3000,
				latents: 512,
				fitted: 0
			});
			await t.assets.readSound(id, 0, 10);
			await t.assets.deleteSound(id);
			await t.assets.deleteLatents(id);
			await expect(t.assets.readSound(id, 0, 10)).rejects.toThrow(id);
			expect(await t.assets.readLatents(id)).toBeNull();
			expect(await t.assets.missingSounds([id, kept.id])).toEqual([id]);
		});
	});
}

describe('reading a sound', () => {
	it('gives silence around it', async () => {
		const planar = Float32Array.of(0.5, -0.5, 0.25);
		const { id } = await t.assets.writeSound(planar, 1);
		const read = async (from: number, frames: number) => {
			const [samples] = await t.assets.readSound(id, from, frames);
			return [...samples].map((x) => Math.round(x * 100) / 100);
		};
		expect(await read(-2, 4)).toEqual([0, 0, 0.5, -0.5]);
		expect(await read(2, 3)).toEqual([0.25, 0, 0]);
		expect(await read(-1, 5)).toEqual([0, 0.5, -0.5, 0.25, 0]);
		expect(await read(50, 2)).toEqual([0, 0]);
		expect(await read(-9, 2)).toEqual([0, 0]);
	});

	it('reads what is asked for and its surroundings, not the file, and each of it once', async () => {
		const frames = 40 * CHUNK;
		const planar = noise(frames);
		const { id } = await t.assets.writeSound(planar, 1);
		const { assets } = await tab(storage);
		storage.reads = [];
		const [a] = await assets.readSound(id, 5 * CHUNK + 10, 100);
		expect(storage.reads.map((r) => r.bytes)).toEqual([60, 3 * CHUNK]);
		const [b] = await assets.readSound(id, 5 * CHUNK + 10, 100);
		expect(storage.reads).toHaveLength(2);
		expect(b).toEqual(a);
		// 3 to 7 with 5 in memory: two gaps
		const [c] = await assets.readSound(id, 3 * CHUNK, 5 * CHUNK);
		expect(storage.reads.slice(2).map((r) => r.bytes)).toEqual([6 * CHUNK, 6 * CHUNK]);
		expect(worst(c, planar.subarray(3 * CHUNK, 8 * CHUNK))).toBeLessThan(1e-6);
	});

	it('keeps the stretches used last in memory, and only so many', async () => {
		const { id } = await t.assets.writeSound(new Float32Array(300 * CHUNK), 1);
		const read = (chunk: number, count = 1) => t.assets.readSound(id, chunk * CHUNK, count * CHUNK);
		for (let chunk = 0; chunk < 240; chunk += 30) await read(chunk, 30);
		await read(0);
		await read(240, 30);
		storage.reads = [];
		await read(0);
		await read(269);
		expect(storage.reads).toEqual([]);
		await read(1);
		expect(storage.reads).toHaveLength(1);
	});

	it('hands out arrays the caller may change', async () => {
		const { id } = await t.assets.writeSound(Float32Array.of(0.5, 0.5), 1);
		(await t.assets.readSound(id, 0, 2))[0].fill(9);
		expect((await t.assets.readSound(id, 0, 2))[0][0]).toBeCloseTo(0.5, 6);
	});

	for (const goneError of ['NotReadableError', 'NotFoundError', 'AbortError']) {
		it(`looks again when another tab changed the file, on ${goneError}`, async () => {
			storage.disk.goneError = goneError;
			const { id } = await t.assets.writeSound(noise(100, 1), 1);
			await t.assets.soundInfo(id);
			const other = await tab(storage);
			const planar = noise(100, 2);
			await other.assets.writeSound(planar, 1, id);
			expect(worst((await t.assets.readSound(id, 0, 100))[0], planar)).toBeLessThan(1e-6);
		});
	}

	it('says a sound is missing that another tab removed since it was opened', async () => {
		const { id } = await t.assets.writeSound(noise(100), 1);
		await t.assets.soundInfo(id);
		await (await tab(storage)).assets.deleteSound(id);
		await expect(t.assets.readSound(id, 0, 1)).rejects.toMatchObject({
			name: 'SoundMissingError'
		});
	});

	it('takes a file that was cut short for missing', async () => {
		const { id } = await t.assets.writeSound(noise(100), 1);
		const file = storage.files.get(`/studio/${id}.wav`)!;
		storage.files.set(`/studio/${id}.wav`, { ...file, data: file.data.slice(0, 200) });
		const { assets } = await tab(storage);
		expect(await assets.soundInfo(id)).toBeNull();
		await expect(assets.readSound(id, 0, 1)).rejects.toMatchObject({ name: 'SoundMissingError' });
	});
});

describe('missingSounds', () => {
	it('names the sounds that are damaged too, whatever the project says of them', async () => {
		const sounds = [];
		for (let i = 0; i < 4; i++) sounds.push(await t.assets.writeSound(noise(100, i), 1));
		const [whole, cut, empty, unreadable] = sounds;
		const put = (id: string, data: Blob) =>
			storage.files.set(`/studio/${id}.wav`, { data, modified: 0 });
		put(cut.id, storage.files.get(`/studio/${cut.id}.wav`)!.data.slice(0, 200));
		put(empty.id, new Blob([]));
		put(unreadable.id, new Blob(['x'.repeat(unreadable.bytes)]));
		const ids = sounds.map((s) => s.id);
		expect(await t.assets.missingSounds(ids)).toEqual([cut.id, empty.id, unreadable.id]);
		vi.spyOn(t.files, 'openFile').mockRejectedValueOnce(new DOMException('', 'UnknownError'));
		expect(await t.assets.missingSounds([whole.id])).toEqual([whole.id]);
		// The last is as long as it should be: nobody looks into it until it is played
		expect(await t.assets.missingSounds(ids, sounds)).toEqual([cut.id, empty.id]);
		expect([...(await t.assets.lookUpSounds(ids, [{ ...whole, frames: 7 }])).values()]).toEqual([
			whole,
			null,
			null,
			null
		]);
	});

	it('looks at a file anew that this tab has opened before', async () => {
		const { id } = await t.assets.writeSound(noise(100), 1);
		await t.assets.soundInfo(id);
		storage.files.set(`/studio/${id}.wav`, { data: new Blob(['x']), modified: 0 });
		expect(await t.assets.missingSounds([id])).toEqual([id]);
	});

	it('opens no file that is as the project says', async () => {
		const sounds = [
			await t.assets.writeSound(noise(100), 1),
			await t.assets.writeSound(noise(9), 1)
		];
		const ids = sounds.map((s) => s.id);
		storage.reads = [];
		expect(await t.assets.missingSounds(ids, sounds)).toEqual([]);
		expect(storage.reads).toEqual([]);
	});
});

describe('writing a sound', () => {
	it('leaves nothing behind when the browser is out of room, and says so', async () => {
		storage.disk.limit = 1000;
		await expect(t.assets.writeSound(noise(1000), 1)).rejects.toMatchObject({
			name: 'StorageFullError'
		});
		expect(await t.files.listFiles()).toEqual([]);
		storage.disk.available = false;
		storage.database.limit = 1000;
		await expect(t.assets.writeSound(noise(1000), 1)).rejects.toMatchObject({
			name: 'StorageFullError'
		});
		expect(await t.files.listFiles()).toEqual([]);
	});

	it('goes on after the site’s files were deleted under it', async () => {
		const { id } = await t.assets.writeSound(noise(100), 1);
		storage.clearFiles();
		expect(await t.files.listFiles()).toEqual([]);
		await expect(t.assets.readSound(id, 0, 10)).rejects.toMatchObject({
			name: 'SoundMissingError'
		});
		const planar = noise(100, 2);
		for (const place of ['the database', 'a new folder']) {
			const next = await t.assets.writeSound(planar, 1);
			const [samples] = await t.assets.readSound(next.id, 0, 100);
			expect(worst(samples, planar), place).toBeLessThan(1e-6);
		}
		expect(storage.files.size).toBe(1);
		expect(await t.files.listFiles()).toHaveLength(2);
	});

	it('finds a sound where an earlier visit had to put it', async () => {
		storage.disk.available = false;
		const { id } = await t.assets.writeSound(noise(10), 1);
		storage.disk.available = true;
		const { assets } = await tab(storage);
		expect((await assets.soundInfo(id))?.frames).toBe(10);
		await assets.deleteSound(id);
		expect(await assets.soundInfo(id)).toBeNull();
	});

	it('takes no name that could be a path', async () => {
		await expect(t.assets.writeSound(noise(10), 1, '../x')).rejects.toThrow('newId');
		expect(await t.assets.soundInfo('../x')).toBeNull();
		expect(await t.assets.soundBlob('a/b')).toBeNull();
	});

	it('refuses channels of different lengths', async () => {
		await expect(t.assets.writeSound(noise(11), 2)).rejects.toThrow('equally long');
	});
});

describe('what a crash left', () => {
	it('of a sound being written counts as storage, and is no sound', async () => {
		const { id, bytes } = await t.assets.writeSound(noise(100), 1);
		await storage.halfWritten(`${id}.wav`, 5000);
		const half = newId();
		await storage.halfWritten(`${half}.wav`, 700);
		await storage.halfWritten(`${half}.f32`, 30);
		const later = await tab(storage);
		expect(await later.assets.storeSizes()).toEqual({
			sounds: bytes + 5700,
			latents: 30,
			fitted: 0
		});
		expect(await later.assets.missingSounds([id, half])).toEqual([half]);
	});
});

describe('latents', () => {
	it('are read by the frame, without the rest', async () => {
		const id = newId();
		const latents = noise(64 * 100);
		await t.assets.writeLatents(id, latents);
		expect(await t.assets.readLatents(id)).toEqual(latents);
		storage.reads = [];
		expect(await t.assets.readLatents(id, 10, 13)).toEqual(latents.slice(640, 832));
		expect(storage.reads.map((r) => r.bytes)).toEqual([3 * 256]);
	});

	it('are all there or not at all', async () => {
		const id = newId();
		await t.assets.writeLatents(id, noise(64 * 4));
		expect(await t.assets.readLatents(id, 2, 5)).toBeNull();
		expect(await t.assets.readLatents(newId())).toBeNull();
		await expect(t.assets.writeLatents(id, noise(65))).rejects.toThrow('whole frames');
	});

	it('of a part of a larger array are that part', async () => {
		const id = newId();
		const all = noise(64 * 4);
		await t.assets.writeLatents(id, all.subarray(64, 192));
		expect(await t.assets.readLatents(id)).toEqual(all.slice(64, 192));
	});
});

describe('stretched versions', () => {
	const halve = vi.fn(async (planar: Float32Array) => planar.filter((_, i) => i % 2 === 0));
	beforeEach(() => {
		halve.mockClear();
	});

	it('are made once per sound and rate, whoever asks and whenever', async () => {
		const planar = noise(1000);
		const { id } = await t.assets.writeSound(planar, 1);
		const [a, b] = await Promise.all([
			t.assets.storedSounds(halve).read(id, 1, 3, 2),
			t.assets.fittedSound(id, 2, halve)
		]);
		expect(b.frames).toBe(500);
		expect(worst(a[0], [planar[2], planar[4], planar[6]])).toBeLessThan(1e-6);
		const later = await tab(storage);
		await later.assets.storedSounds(halve).read(id, 0, 3, 2);
		expect(halve).toHaveBeenCalledTimes(1);
		await later.assets.fittedSound(id, 1.99, halve);
		expect(halve).toHaveBeenCalledTimes(2);
	});

	it('are not asked for at rate 1', async () => {
		const planar = noise(10);
		const { id } = await t.assets.writeSound(planar, 1);
		const [samples] = await t.assets.storedSounds(halve).read(id, 0, 10, 1);
		expect(worst(samples, planar)).toBeLessThan(1e-6);
		expect(halve).not.toHaveBeenCalled();
	});

	it('are not made of a sound that would be longer than any song: it is read as off a tape', async () => {
		// what a file from somebody else may say: three quarters of an hour out of these samples
		const [frames, rate] = [2000, 1e-5];
		const planar = Float32Array.from({ length: frames }, (_, i) => Math.sin(i / 20) / 2);
		const { id } = await t.assets.writeSound(planar, 1);
		const source = t.assets.storedSounds(halve);
		const [samples] = await source.read(id, 1000 / rate, 3, rate);
		expect(halve).not.toHaveBeenCalled();
		expect(worst(samples, Array(3).fill(planar[1000]))).toBeLessThan(1e-3);
		// past its end there is silence, as in every sound
		expect((await source.read(id, (frames + 100) / rate, 2, rate))[0]).toEqual(new Float32Array(2));
		expect((await names()).filter((n) => n.includes('~'))).toEqual([]);
	});

	const names = async () => (await t.files.listFiles()).map((f) => f.name);
	const copy = (planar: Float32Array) => Promise.resolve(planar.slice());
	const full = () => (storage.disk.limit = storage.used() + 100);
	const HOUR = 3_600_000;

	it('are made one at a time, and no sound is read before its turn', async () => {
		const ids: string[] = [];
		for (let i = 0; i < 4; i++) ids.push((await t.assets.writeSound(noise(1000, i), 1)).id);
		storage.reads = [];
		const turns: (() => void)[] = [];
		const stretch = (planar: Float32Array) =>
			new Promise<Float32Array>((done) => turns.push(() => done(planar.slice())));
		const source = t.assets.storedSounds(stretch);
		const all = Promise.all(ids.map(async (id) => source.read(id, 0, 10, 1.01)));
		for (let i = 0; i < ids.length; i++) {
			await vi.waitFor(() => expect(turns).toHaveLength(i + 1));
			await new Promise((done) => setTimeout(done, 20));
			expect(turns).toHaveLength(i + 1);
			const read = storage.reads.filter((r) => r.bytes === 3000 && !r.path.includes('~'));
			expect(read).toHaveLength(i + 1);
			turns[i]();
		}
		expect(await all).toHaveLength(4);
	});

	it('are made after one that failed', async () => {
		const { id } = await t.assets.writeSound(noise(100), 1);
		const failing = t.assets.fittedSound(id, 1.01, () => Promise.reject(new Error('broken')));
		const next = t.assets.fittedSound(id, 1.02, copy);
		await expect(failing).rejects.toThrow('broken');
		expect((await next).frames).toBe(100);
	});

	it('are kept at a dozen rates of a sound, those used last', async () => {
		storage.ahead = -HOUR;
		const { id } = await t.assets.writeSound(noise(1000), 1);
		const other = await t.assets.writeSound(noise(1000), 1);
		const source = t.assets.storedSounds(copy);
		const rates = Array.from({ length: 30 }, (_, i) => 1.01 + i / 1000);
		await source.read(other.id, 0, 10, rates[0]);
		vi.useFakeTimers({ toFake: ['Date'] });
		try {
			for (const rate of rates) {
				vi.setSystemTime(Date.now() + 1000);
				await source.read(id, 0, 10, rate);
				vi.setSystemTime(Date.now() + 1000);
				await source.read(id, 0, 10, rates[0]);
			}
		} finally {
			vi.useRealTimers();
		}
		const kept = [rates[0], ...rates.slice(-11)].map((rate) => t.assets.fittedId(id, rate));
		expect((await names()).sort()).toEqual(
			[id, other.id, t.assets.fittedId(other.id, rates[0]), ...kept].map((x) => `${x}.wav`).sort()
		);
	});

	it('make room for another rate, a recording and latents when there is none', async () => {
		storage.ahead = -HOUR;
		const { id } = await t.assets.writeSound(noise(1000), 1);
		const songId = newId();
		const source = t.assets.storedSounds(copy);
		const fill = async () => {
			for (const rate of [1.01, 1.02, 1.03]) await source.read(id, 0, 10, rate);
			full();
		};
		const version = (rate: number) => `${t.assets.fittedId(id, rate)}.wav`;
		await fill();
		await source.read(id, 0, 10, 1.04);
		// The one before is not being played any more, however short ago it was
		expect((await names()).sort()).toEqual([`${id}.wav`, version(1.04)].sort());
		storage.disk.limit = Infinity;
		await fill();
		const recording = await t.assets.writeSound(noise(1000), 1);
		// 1.03 is the one being played
		expect((await names()).sort()).toEqual(
			[`${id}.wav`, version(1.03), `${recording.id}.wav`].sort()
		);
		storage.disk.limit = Infinity;
		await fill();
		await t.assets.writeLatents(songId, noise(640));
		expect(await t.assets.readLatents(songId)).toEqual(noise(640));
		await t.assets.deleteSound(recording.id);
		// Sounds themselves never give way
		full();
		await expect(t.assets.writeSound(noise(9000), 1)).rejects.toMatchObject({
			name: 'StorageFullError'
		});
		expect(await names()).toContain(`${id}.wav`);
	});

	it('from before the clock was set back are not taken for the last ones used', async () => {
		const { id } = await t.assets.writeSound(noise(100), 1);
		storage.ahead = HOUR;
		for (let i = 0; i < 12; i++) await t.assets.fittedSound(id, 1.1 + i / 100, copy);
		storage.ahead = 0;
		const later = await tab(storage);
		await later.assets.fittedSound(id, 1.01, copy);
		await later.assets.fittedSound(id, 1.02, copy);
		for (const rate of [1.01, 1.02])
			expect(await names()).toContain(`${later.assets.fittedId(id, rate)}.wav`);
		expect(await names()).toHaveLength(13);
	});

	it('that a crash left half written make room too', async () => {
		storage.ahead = -HOUR;
		const { id } = await t.assets.writeSound(noise(100), 1);
		await storage.halfWritten(`${t.assets.fittedId(id, 1.01)}.wav`, 900);
		expect(await t.assets.freeFitted()).toBe(900);
		expect(await names()).toEqual([`${id}.wav`]);
	});

	it('can be cleared by hand, all but what plays', async () => {
		storage.ahead = -HOUR;
		const [a, b] = [
			await t.assets.writeSound(noise(100), 1),
			await t.assets.writeSound(noise(9), 1)
		];
		await t.assets.fittedSound(a.id, 1.01, copy);
		await t.assets.fittedSound(b.id, 1.01, copy);
		const later = await tab(storage);
		await later.assets.storedSounds(copy).read(b.id, 0, 1, 1.01);
		expect(await later.assets.freeFitted()).toBe(a.bytes);
		expect((await later.assets.storeSizes()).fitted).toBe(b.bytes);
	});

	it('are made again when another tab cleared one that is being played', async () => {
		const planar = noise(3 * CHUNK);
		const { id } = await t.assets.writeSound(planar, 1);
		const source = t.assets.storedSounds(copy);
		await source.read(id, 0, 10, 1.01);
		const other = await tab(storage);
		await other.assets.deleteFile(`${other.assets.fittedId(id, 1.01)}.wav`);
		const [samples] = await source.read(id, 2 * CHUNK, 10, 1.01);
		expect(worst(samples, planar.subarray(2 * CHUNK, 2 * CHUNK + 10))).toBeLessThan(1e-6);
	});

	it('are given up when they are gone as soon as they are made', async () => {
		const { id } = await t.assets.writeSound(noise(100), 1);
		const { openFile } = t.files;
		vi.spyOn(t.files, 'openFile').mockImplementation(async (name) =>
			name.includes('~') ? null : openFile(name)
		);
		const stretch = vi.fn(copy);
		await expect(t.assets.storedSounds(stretch).read(id, 0, 1, 1.01)).rejects.toMatchObject({
			name: 'SoundMissingError'
		});
		expect(stretch).toHaveBeenCalledTimes(2);
	});

	it('of a sound that is gone say which is missing', async () => {
		const id = newId();
		await expect(t.assets.storedSounds(copy).read(id, 0, 1, 1.01)).rejects.toMatchObject({
			name: 'SoundMissingError',
			id
		});
	});

	it('can be tried again when the stretching failed, and go with their sound', async () => {
		const { id } = await t.assets.writeSound(noise(100), 1);
		const failing = () => Promise.reject(new Error('no stretcher'));
		await expect(t.assets.fittedSound(id, 1.01, failing)).rejects.toThrow('no stretcher');
		await t.assets.fittedSound(id, 1.01, halve);
		expect(await t.files.listFiles()).toHaveLength(2);
		await t.assets.deleteSound(id);
		expect(await t.files.listFiles()).toEqual([]);
	});
});
