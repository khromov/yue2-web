// A stand-in for `yue2-app engine` in the server's tests: its JSON lines and its files, no GPU. The request's style says how a job goes:
//   hang     never ends, but stops when cancelled        deaf    drops the order, says nothing
//   stuck    never ends, not even when cancelled         crash   the process dies in the middle
//   refuse   fails with a message that names a path     slow    takes 300 ms
//   old      an engine from before it told a score's ids, and from before an emphasis
//   long     a song of twelve thousand tokens, with a score as long as they get
//   unfit    the C++ engine does the work, or with "unfit alone" is not there to
// A sound has no style: its first sample says it (SOUNDS). `tools.json` beside its orders is what it says
// it can do with sounds; empty: it is a program from before it was asked.
// STUB_LOG: a file that gets every order it reads, a line each; `starts` beside it gets the number of every process that
// takes orders. Built as a program of its own (Windows,
// blood-setup.ts), it writes to `orders` beside itself.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

const LOG =
	process.env.STUB_LOG ??
	(basename(process.execPath).startsWith('yue2-app')
		? join(dirname(process.execPath), 'orders')
		: undefined);

/** First samples no real sound has. */
const SOUNDS = { hang: 2, refuse: 3, short: 4 };
const STEMS = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other'];

const floats = (path: string) => new Float32Array(new Uint8Array(readFileSync(path)).buffer);

interface StubJob {
	model: string;
	decoder: string;
	request: string;
	folder: string;
	plan?: boolean;
	abc_ids?: number[] | null;
	keep?: number[];
	tokens?: string;
	window?: { from: number; to: number; margin: number; known: string | null } | null;
}

const say = (report: unknown) => process.stdout.write(`${JSON.stringify(report)}\n`);
const begin = (...stages: string[]) => stages.forEach((stage) => say({ Begin: { stage } }));
const SCORE = 'X:1\nM:4/4\nK:C\nCDEF|';
/** Its text in a token a character, as a model may write what the tokenizer joins. */
const SPELLED = [...SCORE].map((c) => (c === '\n' ? 198 : c.charCodeAt(0) - 33));
let hanging: 'hang' | 'stuck' | null = null;

/** A song too loud for a WAV of whole numbers, in 32-bit float. */
function wav(frames: number): Uint8Array {
	const b = Buffer.alloc(44 + frames * 8);
	b.write('RIFF', 0);
	b.writeUInt32LE(36 + frames * 8, 4);
	b.write('WAVEfmt ', 8);
	b.writeUInt32LE(16, 16);
	b.writeUInt16LE(3, 20);
	b.writeUInt16LE(2, 22);
	b.writeUInt32LE(48000, 24);
	b.writeUInt32LE(48000 * 8, 28);
	b.writeUInt16LE(8, 32);
	b.writeUInt16LE(32, 34);
	b.write('data', 36);
	b.writeUInt32LE(frames * 8, 40);
	for (let i = 0; i < 2 * frames; i++) b.writeFloatLE(Math.sin(i / 40) * 1.5, 44 + 4 * i);
	return b;
}

function run(kind: string, job: StubJob) {
	const req = JSON.parse(job.request) as { style: string; seed: number; lm_seed: number };
	const how = req.style;
	if (how === 'deaf') return;
	if (kind === 'Emphasised' && how.startsWith('old'))
		return say({ Failed: { why: 'The engine cannot read this order.' } });
	begin('Open');
	if (how === 'crash') process.exit(3);
	if (how === 'refuse') return say({ Failed: { why: `cannot read ${job.model}` } });
	if (how === 'hang' || how === 'stuck') {
		hanging = how;
		return;
	}
	if (how.startsWith('unfit')) {
		const missing = how === 'unfit' ? null : 'its library is not at C:/secret/yue2-ggml.dll';
		say({
			Fallback: { why: 'SelfTest', detail: 'the attention: ours round differently', missing }
		});
	}
	if (how === 'slow') {
		const request = JSON.stringify({ ...req, style: '' });
		setTimeout(() => run(kind, { ...job, request }), 300);
		return;
	}
	mkdirSync(job.folder, { recursive: true });
	const out = (name: string, data: string | Uint8Array) =>
		writeFileSync(join(job.folder, name), data);
	const long = how === 'long';
	const score = long ? `${SCORE}\n`.repeat(900) : SCORE;
	const spelled = long ? Array<number>(12_000).fill(100_000) : SPELLED;
	const codes = long ? Array<number>(12_000).fill(12_345) : [5, 6];
	if (kind === 'Make') {
		const old = how === 'old';
		begin('LoadMusic', 'Score');
		say({ Score: { text: 'X:1\n', fresh: true } });
		say({ Note: { text: 'The score came out broken, so it is written again: try 1.' } });
		say({ Score: { text: score.slice(0, 4), fresh: true } });
		say({ Score: { text: score.slice(4), fresh: false } });
		say({ Progress: { stage: 'Score', done: 12, total: 100 } });
		if (job.plan)
			return say({ Planned: { score, truncated: false, ...(!old && { abc_ids: spelled }) } });
		begin('Music', 'LoadSound', 'Sound', 'LoadDecoder', 'Decode');
		out('song.wav', wav(2 * 1920 - 64));
		out('song.json', JSON.stringify({ semantic_tokens: codes.join(',') }));
		return say({
			Song: {
				made: {
					seconds: 0.08,
					score,
					...(!old && { abc_ids: long ? spelled : (job.abc_ids ?? null) }),
					truncated: true,
					...req,
					peaks: []
				}
			}
		});
	}
	if (kind === 'Music' || kind === 'Emphasised') {
		const keep = job.keep ?? [];
		begin('LoadMusic', 'Music');
		say({ Progress: { stage: 'Music', done: 3, total: 50 } });
		out('tokens.json', JSON.stringify([...keep, 101, 102, 103]));
		return say({ Wrote: { kept: keep.length, lm_seed: req.lm_seed, truncated: false } });
	}
	const tokens = JSON.parse(readFileSync(job.tokens!, 'utf8')) as number[];
	const w = job.window ?? { from: 0, to: tokens.length, margin: 0, known: null };
	begin('LoadMusic', 'Music', 'LoadSound', 'Sound');
	say({ Progress: { stage: 'Sound', done: 48, total: 48 } });
	begin('LoadDecoder', 'Decode');
	const from = w.from - Math.min(w.from, w.margin, 25);
	const to = w.to + Math.min(tokens.length - w.to, w.margin, 25);
	// as the engine's decoder: 64 samples fewer than the frames have; louder than 1
	const n = (to - from) * 1920 - 64;
	const audio = new Float32Array(2 * n).fill(1.75, 0, n).fill(-1.5, n);
	const latents = new Float32Array((w.to - w.from) * 64);
	// what it was given to hold on to, so that a test sees it arrived
	if (w.known) {
		const known = new Float32Array(new Uint8Array(readFileSync(w.known)).buffer);
		latents.fill(known[0]).fill(known.at(-1)!, latents.length / 2);
	}
	out('audio.f32', new Uint8Array(audio.buffer));
	out('latents.f32', new Uint8Array(latents.buffer));
	say({ Painted: { audio_from: from, audio_frames: to - from, seed: req.seed } });
}

/** The same share of the sound in every stem. */
function split({ model, audio, folder }: { model: string; audio: string; folder: string }) {
	begin('Open');
	const sound = floats(audio);
	if (sound[0] === SOUNDS.refuse) return say({ Failed: { why: `cannot read ${model}` } });
	say({ Splitting: { done: 0, total: 2 } });
	if (sound[0] === SOUNDS.hang) {
		hanging = 'hang';
		return;
	}
	const stem = sound.map((x) => x / STEMS.length);
	const length = sound[0] === SOUNDS.short ? 8 : stem.byteLength;
	for (const name of STEMS)
		writeFileSync(join(folder, `${name}.f32`), new Uint8Array(stem.buffer, 0, length));
	say({ Splitting: { done: 2, total: 2 } });
	say('Stems');
}

/** What it is asked once, and answers with its end; true: with nothing. */
function answer(args: string[]): boolean {
	if (args[0] === 'tools') {
		const said = LOG && join(dirname(LOG), 'tools.json');
		const tools =
			said && existsSync(said)
				? readFileSync(said, 'utf8')
				: JSON.stringify({ split: true, hear: true, missing: null });
		if (tools) console.log(tools);
		process.exit(tools ? 0 : 1);
	}
	if (args[0] === 'hear') {
		const sound = floats(args[args.indexOf('--audio') + 1]);
		if (sound[0] === SOUNDS.hang) return true;
		if (sound[0] === SOUNDS.refuse) {
			console.error(`yue2: cannot hear ${args[2]}`);
			process.exit(1);
		}
		const frames = Math.max(1, Math.floor(sound.length / 256));
		const heard = new Float32Array(2 * frames).fill(440, 0, frames).fill(0.75, frames);
		writeFileSync(args[args.indexOf('--out') + 1], new Uint8Array(heard.buffer));
		process.exit(0);
	}
	return false;
}
if (answer(process.argv.slice(2))) await new Promise((r) => setTimeout(r, 60_000));

if (LOG) appendFileSync(join(dirname(LOG), 'starts'), `${process.pid}\n`);
let rest = '';
for await (const chunk of process.stdin) {
	const lines = (rest + new TextDecoder().decode(chunk as Uint8Array)).split('\n');
	rest = lines.pop()!;
	for (const line of lines) {
		if (LOG) appendFileSync(LOG, `${line}\n`);
		const order = JSON.parse(line) as string | Record<string, { job: StubJob }>;
		if (typeof order === 'string') {
			if (hanging === 'hang') say('Stopped');
			if (hanging !== 'stuck') hanging = null;
			continue;
		}
		const [kind, body] = Object.entries(order)[0];
		if (kind === 'Split') split(body.job as unknown as Parameters<typeof split>[0]);
		else run(kind, body.job);
	}
}
