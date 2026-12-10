import { describe, expect, it } from 'vitest';
import type { Selection } from '../yue2/pipeline';
import { defaultRequest, type GenerateRequest } from '../yue2/request';
import {
	SHARE_KEY,
	carriesMusic,
	decodeSharedSong,
	encodeSharedSong,
	originOf,
	packMusic,
	parseSharedSong,
	shareLink,
	sharedFragment,
	sharedSongOf,
	unpackMusic,
	type SharedSong
} from './share';
import type { Take } from './takes-db';

const GGUF: Selection = {
	engine: 'webgpu-gguf',
	model: 'ftw-4.6b',
	weights: 'Q6_K',
	decoder: 'rs-x3-v1'
};

/** A take as app.svelte.ts makes it: the request as run, seeds resolved. */
function takeOf(over: Partial<Take> = {}, request: Partial<GenerateRequest> = {}): Take {
	return {
		id: 'take-1',
		createdAt: 0,
		selection: GGUF,
		request: { ...defaultRequest(), lmSeed: 1234, seed: 5678, fast: true, ...request },
		score: 'X:1\nM:4/4\nK:G\n"G" B2 d2 |',
		abcIds: [55, 25, 16, 198],
		tokens: [1, 2, 3],
		lmSeed: 1234,
		seed: 5678,
		frames: 3,
		seconds: 0.12,
		truncated: false,
		timings: {},
		totalMs: 1,
		wav: new Blob(),
		...over
	};
}

/** The fragment's value of a link to `take`. */
async function linkValue(take: Take) {
	return sharedFragment(new URL(await shareLink(take, 'https://x.org/yue2-web/')).hash)!;
}

/** The JSON a link would hold, given its fields: `v` and the song. */
async function encoded(payload: unknown) {
	const deflated = new Blob([JSON.stringify(payload)])
		.stream()
		.pipeThrough(new CompressionStream('deflate-raw'));
	const bytes = new Uint8Array(await new Response(deflated).arrayBuffer());
	return btoa(String.fromCharCode(...bytes))
		.replaceAll('+', '-')
		.replaceAll('/', '_')
		.replace(/=+$/, '');
}

describe('sharedSongOf', () => {
	it('holds the request as run, with the seeds, and without music tokens', () => {
		const song = sharedSongOf(takeOf({}, { semanticTokens: [1, 2], lmSeed: 1, seed: 2 }));
		expect(song.selection).toEqual(GGUF);
		expect(song.request).toEqual({ ...defaultRequest(), lmSeed: 1234, seed: 5678, fast: true });
		expect('semanticTokens' in song.request).toBe(false);
	});

	it('leaves out the score and its ids when the run wrote the score', () => {
		const song = sharedSongOf(takeOf({}, { abc: '' }));
		expect(song.request.abc).toBe('');
		expect(song.abcIds).toBeUndefined();
		expect(sharedSongOf(takeOf({}, { abc: '  \n' })).abcIds).toBeUndefined();
	});

	it('keeps the exact ids of a score the take was given, in a mode that sings it', () => {
		const abc = 'X:1\nM:4/4\nK:G\n"G" B2 d2 |';
		expect(sharedSongOf(takeOf({}, { abc })).abcIds).toEqual([55, 25, 16, 198]);
		expect(sharedSongOf(takeOf({}, { abc, cot: 'melody' })).abcIds).toEqual([55, 25, 16, 198]);
		// "off" sings no score; an older take may have no ids at all
		expect(sharedSongOf(takeOf({}, { abc, cot: 'off' })).abcIds).toBeUndefined();
		expect(sharedSongOf(takeOf({ abcIds: undefined }, { abc })).abcIds).toBeUndefined();
	});

	it('leaves out a draft score that a take with no score didn’t sing', () => {
		const song = sharedSongOf(takeOf({}, { cot: 'off', abc: 'X:1\nK:C\nCDEF|' }));
		expect(song.request.abc).toBe('');
		expect(song.request.cot).toBe('off');
	});

	it('says when the take was made on the remote server, and only then', () => {
		expect(sharedSongOf(takeOf({ remote: true })).remote).toBe(true);
		expect(sharedSongOf(takeOf()).remote).toBeUndefined();
		expect(sharedSongOf(takeOf({ remote: false })).remote).toBeUndefined();
	});

	it('says fast or exact for the WebGPU · GGUF engine only; older takes ran the exact kernels', () => {
		expect(sharedSongOf(takeOf({}, { fast: false })).request.fast).toBe(false);
		expect(sharedSongOf(takeOf({}, { fast: undefined })).request.fast).toBe(false);
		const onnx: Selection = { ...GGUF, engine: 'onnx-webgpu', weights: 'q8' };
		expect(sharedSongOf(takeOf({ selection: onnx }, { fast: true })).request.fast).toBeUndefined();
	});
});

describe('carriesMusic', () => {
	const first = takeOf({ id: 'first' });
	const again = (over: Partial<Take> = {}, request: Partial<GenerateRequest> = {}) =>
		takeOf({ id: 'again', parent: 'first', seed: 9, ...over }, { seed: 9, ...request });

	it('is no for a take that wrote its own music', () => {
		expect(carriesMusic(first)).toBe(false);
		expect(carriesMusic(first, takeOf())).toBe(false);
	});

	it('is no for a new take whose music its own run would write again', () => {
		expect(carriesMusic(again(), first)).toBe(false);
		expect(carriesMusic(again({ music: originOf(first) }))).toBe(false);
	});

	it('is yes when the music came from other kernels, files, engine or machine', () => {
		expect(carriesMusic(again({}, { fast: false }), first)).toBe(true);
		expect(carriesMusic(again({ selection: { ...GGUF, weights: 'Q8_0' } }), first)).toBe(true);
		expect(carriesMusic(again({ remote: true }), first)).toBe(true);
		// what the new take kept wins over the first take as it is now
		expect(carriesMusic(again({ music: { ...originOf(first), fast: false } }), first)).toBe(true);
		// a new take of a new take: the music's own first run
		const third = takeOf({ parent: 'again', music: originOf(first) });
		expect(carriesMusic(third, again({}, { fast: false }))).toBe(false);
	});

	it('is yes when what wrote the music isn’t known: the first take gone, or a link’s music', () => {
		expect(carriesMusic(again())).toBe(true);
		expect(carriesMusic(takeOf({ music: null }))).toBe(true);
		expect(carriesMusic(again(), takeOf({ id: 'first', music: null }))).toBe(true);
	});

	it('is yes for a new take that sang without the score its request asks for', () => {
		expect(carriesMusic(again({ score: '' }), first)).toBe(true);
		expect(carriesMusic(again({ score: '' }, { cot: 'off' }), first)).toBe(false);
	});

	it('puts the music tokens in the link then, and only then', () => {
		expect(sharedSongOf(again({}, { fast: false }), first).music).toEqual([1, 2, 3]);
		expect(sharedSongOf(again(), first).music).toBeUndefined();
	});
});

describe('packMusic', () => {
	it('gives the codec values back, from 0 to 32767', () => {
		const tokens = [0, 1, 255, 256, 32767, 12345];
		expect(unpackMusic(packMusic(tokens))).toEqual(tokens);
	});

	it('refuses what isn’t 1 to 24576 codec values', () => {
		const big = btoa(String.fromCharCode(0xff, 0xff)).replace(/=+$/, '');
		for (const text of [
			'',
			'A',
			'AAAA',
			big,
			'a b',
			7,
			null,
			packMusic(Array<number>(24577).fill(1))
		]) {
			expect(unpackMusic(text), String(text).slice(0, 20)).toBeNull();
		}
	});
});

describe('share links', () => {
	it('give back the song they were made from', async () => {
		const abc = 'X:1\nM:4/4\nK:G\n"G" B2 d2 |';
		for (const take of [
			takeOf(),
			takeOf({}, { abc, cfgLyrics: null, fast: false, style: '', lyrics: 'Привіт, світе ✨' }),
			takeOf({ selection: { ...GGUF, engine: 'mock' } }, { fast: undefined, cot: 'off' }),
			takeOf({ remote: true }),
			takeOf({ parent: 'gone' }, { abc: 'X:1\nK:C\nCDEF|' })
		]) {
			const song = await decodeSharedSong(await linkValue(take));
			const expected = sharedSongOf(take);
			// a missing fast mode reads back as the default, and the app keeps its own switch then
			expect(song).toEqual({
				...expected,
				request: { ...expected.request, fast: expected.request.fast ?? true }
			});
		}
	});

	it('live in the fragment of the page they were made on, without its query string', async () => {
		const link = await shareLink(
			takeOf(),
			'https://x.org/yue2-web/?mock&models=http://localhost#x'
		);
		expect(link).toMatch(/^https:\/\/x\.org\/yue2-web\/#song=[A-Za-z0-9_-]+$/);
	});

	it('stay short enough to paste: about a kilobyte for the default song', async () => {
		const link = await shareLink(takeOf(), 'https://khromov.github.io/yue2-web/');
		expect(link.length).toBeLessThan(1200);
	});

	it('are found in a fragment, among other parameters too', () => {
		expect(sharedFragment(`#${SHARE_KEY}=abc_-`)).toBe('abc_-');
		expect(sharedFragment(`#x=1&${SHARE_KEY}=abc`)).toBe('abc');
		expect(sharedFragment(`${SHARE_KEY}=abc`)).toBe('abc');
		expect(sharedFragment('')).toBeNull();
		expect(sharedFragment('#top')).toBeNull();
		expect(sharedFragment('#songs=abc')).toBeNull();
	});
});

describe('decodeSharedSong', () => {
	const song = (): SharedSong => sharedSongOf(takeOf());
	const payload = (over: Record<string, unknown> = {}, request: Record<string, unknown> = {}) => {
		const s = song();
		return { v: 1, selection: s.selection, request: { ...s.request, ...request }, ...over };
	};

	it('reads what encodeSharedSong wrote', async () => {
		expect(await decodeSharedSong(await encodeSharedSong(song()))).toEqual(song());
	});

	it('refuses a link that is not one: no base64url, no deflate, no JSON, cut short', async () => {
		const good = await encodeSharedSong(song());
		for (const text of [
			'',
			'not base64!',
			'abc+/=',
			btoa('{"v":1}').replace(/=+$/, ''),
			good.slice(0, good.length / 2),
			await encoded('not an object').then((s) => s.slice(0, -1) + '0')
		]) {
			expect(await decodeSharedSong(text), text).toBeNull();
		}
		const notJson = new Blob(['{not json'])
			.stream()
			.pipeThrough(new CompressionStream('deflate-raw'));
		const bytes = new Uint8Array(await new Response(notJson).arrayBuffer());
		expect(await decodeSharedSong(btoa(String.fromCharCode(...bytes)))).toBeNull();
	});

	it('refuses a fragment longer than a megabyte of base64 without decoding it', async () => {
		expect(await decodeSharedSong('A'.repeat(1_400_000))).toBeNull();
	});

	it('refuses one that inflates past a megabyte, unread past it', async () => {
		const big = await encoded(payload({}, { lyrics: 'a'.repeat(2 << 20) }));
		expect(big.length).toBeLessThan(10_000);
		expect(await decodeSharedSong(big)).toBeNull();
	});

	it('takes today’s defaults for fields a link lacks, and drops the ones it doesn’t know', async () => {
		const request: Record<string, unknown> = { ...song().request };
		delete request.steps;
		const decoded = await decodeSharedSong(
			await encoded({
				v: 1,
				selection: { ...GGUF, extra: 1 },
				request: { ...request, semanticTokens: [1, 2], unknown: true },
				later: 'field'
			})
		);
		expect(decoded).toEqual(song());
	});
});

describe('parseSharedSong', () => {
	const base = () => {
		const s = sharedSongOf(takeOf());
		return {
			v: 1,
			selection: s.selection,
			request: s.request as unknown as Record<string, unknown>
		};
	};

	it('refuses another version, or a selection or request that isn’t one', () => {
		const b = base();
		for (const value of [
			null,
			[],
			'song',
			{ ...b, v: 2 },
			{ ...b, v: '1' },
			{ ...b, selection: null },
			{ ...b, selection: { ...b.selection, engine: 7 } },
			{ ...b, selection: { ...b.selection, weights: '' } },
			{ ...b, selection: { ...b.selection, model: 'Visit evil.example now' } },
			{ ...b, selection: { ...b.selection, decoder: 'x'.repeat(65) } },
			{ ...b, music: [1, 2] },
			{ ...b, music: 'not base64!' },
			{ ...b, request: 'x' },
			{ ...b, remote: 'yes' },
			{ ...b, remote: 1 }
		]) {
			expect(parseSharedSong(value), JSON.stringify(value)).toBeNull();
		}
	});

	it('reads the remote server’s flag: true only when it says so', () => {
		const b = base();
		expect(parseSharedSong({ ...b, remote: true })?.remote).toBe(true);
		expect(parseSharedSong({ ...b, remote: false })?.remote).toBeUndefined();
		expect(parseSharedSong(b)?.remote).toBeUndefined();
	});

	it('refuses a request it would have to change: invalid fields, seeds still to draw', () => {
		const b = base();
		for (const request of [
			{ steps: 0 },
			{ cot: 'all' },
			{ solver: 'rk9' },
			{ cfgScale: 11 },
			{ style: 7 },
			{ style: ' ', lyrics: '' },
			// the separator the tag picker leaves is dropped before a run: nothing left
			{ style: ' , ', lyrics: '' },
			{ lmSeed: -1 },
			{ seed: -1 },
			{ seed: 1.5 },
			{ fast: 'yes' },
			{ scoreGuard: 'yes' },
			{ planRetries: 9 },
			{ abcSampling: 3 },
			{ semanticSampling: { topP: 2 } }
		]) {
			const value = { ...b, request: { ...b.request, ...request } };
			expect(parseSharedSong(value), JSON.stringify(request)).toBeNull();
		}
	});

	it('takes score ids only as token ids, and only for a score sung as given', () => {
		const b = base();
		const given = { ...b.request, abc: 'X:1\nK:C\nCDEF|' };
		expect(parseSharedSong({ ...b, request: given, abcIds: [0, 184703] })?.abcIds).toEqual([
			0, 184703
		]);
		// a run that writes its own score, or sings none, has no use for them
		expect(parseSharedSong({ ...b, abcIds: [1, 2] })?.abcIds).toBeUndefined();
		const off = { ...given, cot: 'off' };
		expect(parseSharedSong({ ...b, request: off, abcIds: [1, 2] })?.abcIds).toBeUndefined();
		for (const abcIds of [[], [-1], [184704], [1.5], ['1'], 'x', Array(24577).fill(1)]) {
			expect(parseSharedSong({ ...b, request: given, abcIds }), String(abcIds)).toBeNull();
		}
	});
});
