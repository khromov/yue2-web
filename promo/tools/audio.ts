/**
 * Cuts the song for the trailer and measures it: `out/audio.wav`, `data/spectrum.json` (what moves the
 * organ) and `data/lyrics.json` (the subtitles). The song itself is only read.
 */
import {
	type Fade,
	LENGTH,
	OUTRO_IN,
	SONG_JUMP,
	SONG_START,
	VERSE_OUT,
	fromSong
} from '../src/timeline.ts';

const root = new URL('../', import.meta.url).pathname;
const song = Bun.argv[2] ?? `${root}../blood/out/songs/port-it-to-blood.wav`;

function readWav(buffer: ArrayBuffer) {
	const v = new DataView(buffer);
	let at = 12;
	let rate = 0;
	let channels = 0;
	while (at < v.byteLength) {
		const id = String.fromCharCode(...new Uint8Array(buffer, at, 4));
		const size = v.getUint32(at + 4, true);
		if (id === 'fmt ') {
			if (v.getUint16(at + 8, true) !== 1 || v.getUint16(at + 22, true) !== 16)
				throw new Error('Expected 16-bit PCM');
			channels = v.getUint16(at + 10, true);
			rate = v.getUint32(at + 12, true);
		} else if (id === 'data') {
			const n = Math.min(size, v.byteLength - at - 8) / 2 / channels;
			const pcm = new Int16Array(buffer.slice(at + 8, at + 8 + n * 2 * channels));
			return {
				rate,
				channels: Array.from({ length: channels }, (_, c) =>
					Float64Array.from({ length: n }, (_, i) => pcm[i * channels + c] / 32768)
				)
			};
		}
		at += 8 + size + (size & 1);
	}
	throw new Error('No data in the WAV');
}

const { rate, channels } = readWav(await Bun.file(song).arrayBuffer());
const n = Math.round(LENGTH * rate);
const ramp = (x: number) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, x)));
/** 1 dB down, so that the AAC encoder's overshoot has room: the song peaks at full scale. */
const GAIN = 10 ** (-1 / 20);
const songEnd = channels[0].length / rate;

/** A low-pass that does not shift the sound: taking its output from its input leaves the rest exactly. */
function lowpass(x: Float64Array, below: number, width: number) {
	const half = Math.floor((3.3 * rate) / width / 2);
	const taps = Float64Array.from({ length: 2 * half + 1 }, (_, i) => {
		const t = i - half;
		const w = 0.54 + 0.46 * Math.cos((Math.PI * t) / half);
		return (
			w * (t ? Math.sin((2 * Math.PI * below * t) / rate) / (Math.PI * t) : (2 * below) / rate)
		);
	});
	const sum = taps.reduce((a, b) => a + b, 0);
	return x.map((_, i) => {
		let s = 0;
		for (let k = -half; k <= half; k++) s += taps[k + half] * (x[i + k] ?? 0);
		return s / sum;
	});
}

/** The song between two moments, faded in (`rising`) or out, each part of its spectrum in its own time. */
function faded(x: Float64Array, from: number, to: number, fades: Fade[], rising: boolean) {
	const room = 2000;
	const start = Math.round(from * rate) - room;
	let rest: Float64Array = x.slice(start, Math.round(to * rate) + room);
	const out = new Float64Array(rest.length);
	for (const f of fades) {
		const part = f.below ? lowpass(rest, f.below, f.width ?? f.below / 2) : rest;
		for (let i = 0; i < out.length; i++) {
			const k = ramp(((start + i) / rate - f.from) / (f.to - f.from));
			out[i] += part[i] * (rising ? k : 1 - k);
		}
		rest = rest.map((v, i) => v - part[i]);
	}
	return out.subarray(room, out.length - room);
}

const first = Math.round(SONG_START * rate);
const ahead = Math.round(SONG_JUMP * rate);
const cut = channels.map((x) => {
	const y = new Float64Array(n);
	const [a, b] = [53.9, 54.5];
	const [c, d] = [79.9, 80.4];
	const place = (part: Float64Array, song: number) =>
		part.forEach((v, i) => (y[Math.round(song * rate) - first + i] += v));
	place(x.subarray(first, Math.round(a * rate)), SONG_START);
	place(faded(x, a, b, VERSE_OUT, false), a);
	place(faded(x, c, d, OUTRO_IN, true), c - SONG_JUMP);
	place(x.subarray(Math.round(d * rate), first + ahead + n), d - SONG_JUMP);
	return y.map((v, i) => {
		const s = i / rate + SONG_START + SONG_JUMP;
		return (
			GAIN * v * ramp(i / rate / 0.006) * (s > c ? 1 - ramp((s - (songEnd - 0.75)) / 0.75) : 1)
		);
	});
});

function writeWav24(data: Float64Array[], rate: number) {
	const bytes = data[0].length * data.length * 3;
	const out = new DataView(new ArrayBuffer(44 + bytes));
	const text = (at: number, s: string) =>
		[...s].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)));
	text(0, 'RIFF');
	out.setUint32(4, 36 + bytes, true);
	text(8, 'WAVEfmt ');
	out.setUint32(16, 16, true);
	out.setUint16(20, 1, true);
	out.setUint16(22, data.length, true);
	out.setUint32(24, rate, true);
	out.setUint32(28, rate * data.length * 3, true);
	out.setUint16(32, data.length * 3, true);
	out.setUint16(34, 24, true);
	text(36, 'data');
	out.setUint32(40, bytes, true);
	let at = 44;
	for (let i = 0; i < data[0].length; i++)
		for (const c of data) {
			const q = Math.max(-8388608, Math.min(8388607, Math.round(c[i] * 8388608)));
			out.setUint8(at++, q & 255);
			out.setUint8(at++, (q >> 8) & 255);
			out.setUint8(at++, (q >> 16) & 255);
		}
	return out.buffer;
}
await Bun.write(`${root}out/audio.wav`, writeWav24(cut, rate));

// The bytes the two strands show are the song's own: from where its first chorus begins
const file = new Uint8Array(await Bun.file(song).arrayBuffer());
const from = 44 + Math.round(SONG_START * rate) * channels.length * 2;
await Bun.write(
	`${root}data/bytes.json`,
	JSON.stringify(Buffer.from(file.subarray(from, from + 128)).toString('hex')) + '\n'
);

// The spectrum, 60 times a second whatever the film's own rate: a frame is the mean of many moments

const RATE = 60;
const FRAMES = Math.round(LENGTH * RATE);
const SIZE = 4096;
const BANDS = 44;
const mono = cut[0].map((v, i) => (v + cut[1][i]) / 2);

function fft(re: Float64Array, im: Float64Array) {
	const n = re.length;
	for (let i = 1, j = 0; i < n; i++) {
		let bit = n >> 1;
		for (; j & bit; bit >>= 1) j ^= bit;
		j ^= bit;
		if (i < j) {
			[re[i], re[j]] = [re[j], re[i]];
			[im[i], im[j]] = [im[j], im[i]];
		}
	}
	for (let len = 2; len <= n; len <<= 1) {
		const a = (-2 * Math.PI) / len;
		for (let i = 0; i < n; i += len)
			for (let k = 0; k < len / 2; k++) {
				const c = Math.cos(a * k);
				const s = Math.sin(a * k);
				const p = i + k;
				const q = p + len / 2;
				const x = re[q] * c - im[q] * s;
				const y = re[q] * s + im[q] * c;
				re[q] = re[p] - x;
				im[q] = im[p] - y;
				re[p] += x;
				im[p] += y;
			}
	}
}

const edges = Array.from({ length: BANDS + 1 }, (_, i) => 55 * (9000 / 55) ** (i / BANDS));
const raw = Array.from({ length: FRAMES }, () => new Float64Array(BANDS));
const low = new Float64Array(FRAMES);
const level = new Float64Array(FRAMES);
for (let f = 0; f < FRAMES; f++) {
	const mid = Math.round((f / RATE) * rate);
	const re = new Float64Array(SIZE);
	const im = new Float64Array(SIZE);
	for (let i = 0; i < SIZE; i++)
		re[i] =
			(mono[mid + i - SIZE / 2] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (SIZE - 1)));
	fft(re, im);
	const power = (lo: number, hi: number) => {
		const a = (lo * SIZE) / rate;
		const b = (hi * SIZE) / rate;
		let s = 0;
		for (let k = Math.floor(a); k <= Math.ceil(b); k++) {
			const w = Math.max(0, Math.min(k + 0.5, b) - Math.max(k - 0.5, a));
			s += w * (re[k] ** 2 + im[k] ** 2);
		}
		return s / Math.max(1e-9, b - a);
	};
	for (let b = 0; b < BANDS; b++) raw[f][b] = 10 * Math.log10(power(edges[b], edges[b + 1]) + 1e-9);
	low[f] = Math.sqrt(power(35, 110));
	let e = 0;
	for (let i = -400; i < 400; i++) e += (mono[mid + i] ?? 0) ** 2;
	level[f] = Math.sqrt(e / 800);
}
const quantile = (v: number[], q: number) =>
	v.sort((a, b) => a - b)[Math.floor(q * (v.length - 1))];
const bands = raw.map(() => new Float64Array(BANDS));
for (let b = 0; b < BANDS; b++) {
	// Each band between its own quiet and its own loud, so that every pipe has a part to play
	const loud = quantile(
		raw.map((r) => r[b]),
		0.985
	);
	let held = 0;
	for (let f = 0; f < FRAMES; f++) {
		const v = Math.max(0, Math.min(1, (raw[f][b] - loud + 26) / 26)) ** 1.6;
		held = Math.max(v, held * 0.97);
		bands[f][b] = held;
	}
}
const pack = (rows: ArrayLike<number>[]) =>
	Buffer.from(rows.flatMap((r) => Array.from(r, (v) => Math.round(v * 255)))).toString('base64');
const scaled = (v: Float64Array) => {
	const top = quantile([...v], 0.99);
	return Array.from(v, (x) => Math.min(1, x / top));
};
await Bun.write(
	`${root}data/spectrum.json`,
	JSON.stringify(
		{
			bands: BANDS,
			rate: RATE,
			frames: FRAMES,
			spectrum: pack(bands),
			low: pack([scaled(low)]),
			level: pack([scaled(level)])
		},
		null,
		'\t'
	) + '\n'
);

// The subtitles: the request file's own lines, with the times of the aligned words

type Word = { sec: string; start: number; end: number };
const lyrics = (
	(await Bun.file(`${root}song/port-it-to-blood.request.json`).json()) as { lyrics: string }
).lyrics;
const sections = lyrics
	.trim()
	.split(/\n\n/)
	.map((s) => s.split('\n').slice(1));
const aligned = (await Bun.file(`${root}data/alignment.json`).json()) as Word[];
const lines = (
	[
		['chorus1', sections[1]],
		['verse2', sections[2]],
		['outro', sections[5]]
	] as const
).flatMap(([name, text]) => {
	const words = aligned.filter((w) => w.sec === name);
	// The aligner marks the soft "I" of the second verse where it ends; the voice comes in on the note
	if (name === 'verse2') words[8].start = 47.62;
	// and "Byte" on the hiss of the "costs" before it; the lips open here
	if (name === 'outro') words[0].start = 80.03;
	let i = 0;
	return text.map((line) => ({
		text: line,
		words: line.split(' ').map((word) => {
			const w = words[i++];
			return {
				word,
				start: +fromSong(w.start).toFixed(3),
				end: +Math.min(LENGTH, fromSong(w.end)).toFixed(3)
			};
		})
	}));
});
await Bun.write(`${root}data/lyrics.json`, JSON.stringify(lines, null, '\t') + '\n');
for (const l of lines) console.log(l.words[0].start.toFixed(2).padStart(6), l.text);
