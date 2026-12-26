// Tests of the suite itself, with no model and no GPU: bun test blood/parity

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as runner from 'node:test';
import { evaluationMs, heunEvaluations, judge, median, type Sample } from './bench.ts';
import { CASES, select } from './cases.ts';
import {
	compareDecodes,
	compareFiles,
	compareNumbers,
	compareSongLoosely,
	compareWithin,
	TOLERANCE
} from './compare.ts';
import { clockOf } from './clock.ts';
import { cleanEnv, KERNEL_HEADER } from './config.ts';
import { parseArgv, toArgv } from './contract.ts';
import { chosenGpu, clientTimes } from './machine.ts';
import { problemsOf, type Disturbance, type IdleCheck } from './idle.ts';
import { latents, noise, promptIds, Random } from './inputs.ts';
import { incomplete, readWav, VOCAB } from './outputs.ts';
import type { Line } from './process.ts';
import { parseReferenceLog, timingsProblem } from './timings.ts';
import {
	align,
	decodeArgs,
	differences,
	parsePushConstants,
	parseStructs,
	parseTrace,
	pipelineKey,
	structFor,
	type Dispatch
} from './trace.ts';
import { count, difference, forwards } from './work.ts';

// Typed by @types/node, which bun:test is not. The promises only tell when each test is done.
const describe = (name: string, body: () => void) => void runner.describe(name, body);
const test = (name: string, body: () => void) => void runner.test(name, body);

const dir = mkdtempSync(join(tmpdir(), 'yue2-parity-'));
let files = 0;
function file(data: string | Float32Array | Buffer): string {
	const path = join(dir, `${files++}`);
	const bytes = data instanceof Float32Array ? new Uint8Array(data.buffer) : data;
	writeFileSync(path, bytes);
	return path;
}

function wav(samples: number[], rate = 48000): Buffer {
	const b = Buffer.alloc(44 + 2 * samples.length);
	b.write('RIFF', 0, 'latin1');
	b.writeUInt32LE(b.length - 8, 4);
	b.write('WAVEfmt ', 8, 'latin1');
	b.writeUInt32LE(16, 16);
	b.writeUInt16LE(1, 20);
	b.writeUInt16LE(2, 22);
	b.writeUInt32LE(rate, 24);
	b.writeUInt32LE(4 * rate, 28);
	b.writeUInt16LE(4, 32);
	b.writeUInt16LE(16, 34);
	b.write('data', 36, 'latin1');
	b.writeUInt32LE(2 * samples.length, 40);
	samples.forEach((s, i) => b.writeInt16LE(s, 44 + 2 * i));
	return b;
}

describe('exact comparison', () => {
	const want = noise(1, 640);

	test('the same bytes pass', () => {
		assert.equal(compareFiles('velocity', file(want), file(want)).ok, true);
	});

	test('one flipped bit fails, and says where', () => {
		const got = want.slice();
		new Uint32Array(got.buffer)[130] ^= 1;
		const v = compareFiles('velocity', file(want), file(got));
		assert.equal(v.ok, false);
		assert.match(v.says, /^1 of 640 values differ/);
		assert.match(v.more?.[0] ?? '', /\[130\] \(frame 2, channel 2\)/);
	});

	test('minus zero is not zero', () => {
		const v = compareFiles('audio', file(Float32Array.of(0, 1)), file(Float32Array.of(-0, 1)));
		assert.equal(v.ok, false);
		assert.match(v.more?.[1] ?? '', /only the sign of a zero/);
	});

	test('NaN in the candidate is counted, and does not hide in the averages', () => {
		const s = compareNumbers(Float32Array.of(1, 2, 3), Float32Array.of(1, NaN, 3));
		assert.deepEqual([s.differing, s.first, s.notFinite, s.maxError], [1, 1, 1, 0]);
	});

	test('a shorter file fails', () => {
		const v = compareFiles('latents', file(want), file(want.slice(0, 639)));
		assert.match(v.says, /639 values, should be 640/);
	});

	test('logits say whether the top token agrees', () => {
		const logits = noise(2, VOCAB);
		logits[7] = 50;
		const got = logits.slice();
		got[9] = 51;
		const v = compareFiles('logits', file(logits), file(got));
		assert.equal(v.more?.at(-1), 'the top token is 9, should be 7');
	});

	test('tokens and scores name the first difference', () => {
		const tokens = compareFiles('tokens', file('5,6,7\n'), file('5,9,7\n'));
		assert.match(tokens.says, /first 1 of 3/);
		assert.match(tokens.more?.[0] ?? '', /token \[1\] is 9, should be 6/);
		assert.match(compareFiles('tokens', file('5,6\n'), file('5,6')).says, /text around them/);
		const score = compareFiles('score', file('X:1\nK:Dm\n'), file('X:1\nK:Em\n'));
		assert.match(score.more?.[0] ?? '', /line 2, column 3/);
	});

	test('WAV: samples, then the header', () => {
		const a = wav([1, 2, 3, 4]);
		assert.equal(readWav(a).data.length, 8);
		const v = compareFiles('wav', file(a), file(wav([1, 2, 3, 5])));
		assert.match(v.more?.[0] ?? '', /right sample 1 .*: 5, should be 4/);
		assert.match(
			compareFiles('wav', file(a), file(wav([1, 2, 3, 4], 44100))).says,
			/rate is 44100/
		);
	});
});

describe('fast mode', () => {
	const scaled = (x: Float32Array, by: number) => x.map((v, i) => v * (1 + (i % 2 ? by : -by)));

	test('logits: relative RMS and the top token', () => {
		const want = noise(3, 1000);
		want[4] = 9;
		const near = compareWithin('logits', file(want), file(scaled(want, TOLERANCE.logitsRms * 0.9)));
		assert.equal(near.ok, true);
		const far = compareWithin('logits', file(want), file(scaled(want, TOLERANCE.logitsRms * 1.1)));
		assert.equal(far.ok, false);
		const tied = want.slice();
		tied[5] = 9;
		const other = tied.slice();
		other[4] = Math.fround(9 - 1e-6);
		assert.match(compareWithin('logits', file(tied), file(other)).says, /top token 5, should be 4/);
	});

	test('velocity: cosine', () => {
		const want = noise(4, 6400);
		const by = (angle: number) => {
			const other = noise(5, 6400);
			return want.map((v, i) => v + angle * other[i]);
		};
		assert.equal(compareWithin('velocity', file(want), file(by(0.013))).ok, true);
		assert.equal(compareWithin('velocity', file(want), file(by(0.016))).ok, false);
	});

	test('decoder: judged by the distance from float32, not from the reference', () => {
		const exact = noise(6, 100).map((x) => x / 10);
		const off = (by: number) => exact.map((x, i) => x + (i % 2 ? by : -by));
		const judge = (got: Float32Array) => compareDecodes(file(exact), file(off(3e-3)), file(got)).ok;
		assert.equal(judge(exact), true);
		assert.equal(judge(off(-2.9e-3)), true);
		assert.equal(judge(off(3.1e-3)), false);
		const broken = exact.slice();
		broken[50] = NaN;
		assert.equal(judge(broken), false);
	});

	test('a song that drew another token is not judged by its sound', () => {
		const out = (tokens: string, x: Float32Array) => [
			{ kind: 'tokens' as const, path: file(tokens) },
			{ kind: 'latents' as const, path: file(x) }
		];
		const want = out('1,2\n', noise(7, 640));
		assert.equal(
			compareSongLoosely(want, out('1,3\n', noise(8, 640))).every((v) => v.ok),
			true
		);
		assert.equal(
			compareSongLoosely(want, out('1,2\n', noise(8, 640))).every((v) => v.ok),
			false
		);
	});
});

describe('contract', () => {
	test('every case survives the trip through a command line', () => {
		for (const c of CASES) {
			const { invocation } = c.plan((name) => `/out/${name}`);
			for (const fastMath of [false, true]) {
				const argv = toArgv({ ...invocation, fastMath });
				assert.deepEqual(toArgv(parseArgv(argv)), argv, c.name);
			}
		}
	});

	test('mistakes are refused', () => {
		assert.throws(
			() => parseArgv(['probe', 'lm', '--model', 'm', '--ids', 'i']),
			/--out is missing/
		);
		assert.throws(() => parseArgv(['probe', 'vae', 'x']), /what is "x"/);
		assert.throws(() => parseArgv(['sing']), /unknown command/);
	});

	test('names are unique, and --only finds them', () => {
		assert.equal(new Set(CASES.map((c) => c.name)).size, CASES.length);
		assert.deepEqual(
			select({ only: 'nar-small-*,song-off-4.6b' }).map((c) => c.name),
			['nar-small-3b', 'nar-small-4.6b', 'song-off-4.6b']
		);
		assert.ok(select({ quick: true }).length < 10);
	});

	test('an incomplete output is noticed', () => {
		assert.match(incomplete([{ kind: 'audio', path: join(dir, 'no') }]) ?? '', /not written/);
		const path = file(new Float32Array(4));
		assert.match(incomplete([{ kind: 'audio', path, bytes: 20 }]) ?? '', /16 bytes, not 20/);
		assert.equal(incomplete([{ kind: 'audio', path, bytes: 16 }]), undefined);
		const song = (data: Buffer) => [
			{ kind: 'latents' as const, path: file(new Float32Array(64)) },
			{ kind: 'wav' as const, path: file(data) }
		];
		assert.equal(incomplete(song(wav(new Array<number>(2 * 1856).fill(1)))), undefined);
		assert.match(incomplete(song(wav([1, 2]))) ?? '', /1 samples for 1 latent frames, not 1856/);
		assert.match(incomplete(song(Buffer.from('nonsense'))) ?? '', /not a WAV file/);
	});
});

test('inputs do not change: they are part of what the goldens are of', () => {
	const random = new Random(1);
	assert.deepEqual([random.uint32(), random.uint32()], [1580013426, 350525680]);
	assert.deepEqual(promptIds(7, 6), [151643, 135522, 151851, 183978, 157967, 164427]);
	assert.deepEqual([...noise(1, 2)], [0.7613075971603394, 0.3284750282764435]);
	const x = latents(9, 200, 64);
	const rms = Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
	assert.ok(rms > 0.8 && rms < 1.2, `${rms}`);
});

describe('timings', () => {
	const log = `[Store] Load LM: 250 ms
[AR] Score song 0: 291 tokens prefilled, 86 ms
[AR] Score prefill: 86 ms, CFG=1.00, top_k=30, budget=4096, songs=1, batch=1
[AR] Score: 1773 tokens over 1 songs, 1774 steps, 14.5 s (8.2 ms/step)
[AR] Semantic song 0: 2066 tokens prefilled, 459 ms
[AR] Semantic prefill: 459 ms, CFG=2.40, lyrics 1.60, top_k=100, budget=1500, songs=1, batch=3
[AR] Semantic: 1500 tokens over 1 songs, 1501 steps, 12.4 s (8.2 ms/step)
[Store] Load NAR: 162 ms
[NAR] Step 1/3, 200 ms
[NAR] Step 2/3, 180 ms
[NAR] Step 3/3, 90 ms
[NAR] Solved: T_lat=1500, 1 variations, 3 steps (heun, 5 network calls), 470 ms (156.7 ms/step)
[Store] Load VAE: 233 ms
[VAE] Tiled decode done: 3 tiles -> T_audio=2879936 (60.00s @ 48kHz), 4759 ms`;
	const lines = log.split('\n').map((text, i): Line => ({ at: 1000 * i, text }));

	test("the reference's log", () => {
		const t = parseReferenceLog(lines, 20000);
		assert.equal(timingsProblem(t), undefined);
		assert.deepEqual(t.load, { ms: 645, music_ms: 250, sound_ms: 162, decoder_ms: 233 });
		assert.deepEqual(t.music, {
			ms: 1459,
			prefill_ms: 459,
			prompt: 2066,
			tokens: 1500,
			streams: 3
		});
		assert.deepEqual([t.sound.evaluations, t.sound.frames, t.decode.tiles], [5, 1500, 3]);
		assert.equal(evaluationMs(t), 90);
		assert.equal(heunEvaluations(3), 5);
	});

	test('a log cut short is an error, not a zero', () => {
		assert.throws(() => parseReferenceLog(lines.slice(0, -1), 1), /no decode/);
		const cut = lines.filter((l) => !l.text.startsWith('[AR] Semantic: '));
		assert.throws(() => parseReferenceLog(cut, 1), /never finished/);
	});

	test("a candidate's mistakes are named", () => {
		const t = parseReferenceLog(lines, 20000);
		assert.match(timingsProblem({ ...t, total_ms: undefined }) ?? '', /total_ms/);
		assert.match(timingsProblem({ ...t, sound: { ...t.sound, step_ms: [1] } }) ?? '', /step_ms/);
	});

	test('median', () => assert.deepEqual([median([3, 1, 2]), median([4, 1])], [2, 2.5]));
});

describe('a busy machine', () => {
	const quiet = {
		utilization: 0.05,
		others: 0.01,
		by: 'WindowServer 0.1 s',
		engines: [],
		loadAverage: 1,
		power: 'AC Power'
	};

	test('is told from a quiet one', () => {
		assert.deepEqual(problemsOf(quiet), []);
		const busy: [Partial<Parameters<typeof problemsOf>[0]>, RegExp][] = [
			[{ utilization: 0.8 }, /GPU is 80% busy/],
			[{ utilization: NaN }, /GPU is/],
			[{ others: 0.07 }, /other programs use 7.0%/],
			[{ engines: ['yue-synth (12)'] }, /running: yue-synth/],
			[{ loadAverage: 1000 }, /load average is 1000/],
			[{ power: 'Battery Power' }, /battery/]
		];
		for (const [change, says] of busy) {
			const problems = problemsOf({ ...quiet, ...change });
			assert.equal(problems.length, 1);
			assert.match(problems[0], says);
		}
	});

	test('makes a result invalid, whenever it was busy', () => {
		const check: IdleCheck = {
			...quiet,
			at: '',
			idle: true,
			problems: [],
			highest: 0.1,
			desktop: 0.04
		};
		const calm = { others: 0, desktop: 0.05, by: '', engines: [] };
		const sample = (meanwhile: Disturbance) => ({ meanwhile }) as Sample;
		assert.equal(judge([check, check], [sample(calm)], []).valid, true);
		assert.equal(judge([check, { ...check, idle: false }], [sample(calm)], []).valid, false);
		const crowded = sample({ ...calm, engines: ['test-nar (5)'] });
		assert.match(
			judge([check], [], [sample(calm), crowded]).problems[0],
			/candidate, run 2: test-nar/
		);
		assert.equal(judge([check], [sample({ ...calm, others: 0.2 })], []).valid, false);
		assert.equal(judge([check], [sample({ ...calm, desktop: 0.4 })], []).valid, false);
	});

	test('changes no count', () => {
		const step = (encoder: number, pipeline: string, barrier: boolean) =>
			({ encoder, pipeline, barrier }) as Dispatch;
		const trace = [
			step(0, 'kernel_get_rows_f16', false),
			step(1, 'kernel_get_rows_q6_K', false),
			step(1, 'kernel_mul_mm_q6_K_f32', true),
			step(2, 'kernel_norm', true),
			step(3, 'kernel_get_rows_q6_K', false)
		];
		assert.deepEqual(forwards(trace).map(count), [
			{ dispatches: 3, barriers: 2, encoders: 2 },
			{ dispatches: 1, barriers: 0, encoders: 1 }
		]);
		const [more, less] = [count(trace), count(trace.slice(0, 1))];
		assert.deepEqual(difference(more, less, 2), { dispatches: 2, barriers: 1, encoders: 1.5 });
	});
});

describe('traces', () => {
	const structs = parseStructs(readFileSync(KERNEL_HEADER, 'utf8'));
	const hex = (words: number[]) => Buffer.from(Int32Array.from(words).buffer).toString('hex');
	const trace = (address: string, rows: number, more = '') => `encoder
node MUL_MAT node_1
  pipeline kernel_op_sum_f32
  bytes 0 8 ${hex([rows, 0])}
  buffer 1 ${address}+64
  tgmem 0 32
  dispatch 1 2 3 / 4 1 1
barrier
node ADD node_2
  pipeline kernel_snake_f32
  bytes 0 8 ${hex([5, 6])}
  buffer 1 ${address}+128
  dispatch 1 1 1 / 1 1 1
${more}`;

	test('structs have the sizes ggml passes', () => {
		// Kernel and size from a real trace.
		for (const [kernel, size] of [
			['kernel_bin_fuse_f32_f32_f32_4_op=0', 216],
			['kernel_flash_attn_ext_tensor_f16_dk128', 192],
			['kernel_flash_attn_ext_vec_reduce_dv=128', 4],
			['kernel_im2col_f32', 72],
			['kernel_mul_mm_q8_0_f32_bci=0', 88],
			['kernel_mul_mv_mma_q6_K_f32_nt2', 112],
			['kernel_rms_norm_mul_f32_4', 152],
			['kernel_rope_neox_f32', 160],
			['kernel_swiglu_f32', 64],
			['kernel_unary_f32_f32_4_op=106', 120]
		] as const) {
			assert.ok(structFor(kernel, size, structs), kernel);
		}
	});

	test('arguments get their names; an unknown struct stays hex', () => {
		assert.deepEqual(decodeArgs('kernel_op_sum_f32', 8, hex([70, 0]), structs), [['np', '70']]);
		assert.deepEqual(decodeArgs('kernel_new', 4, 'ff000000', structs), [['+0', '0xff000000']]);
	});

	test('addresses do not count, arguments do', () => {
		const a = parseTrace(trace('0x1', 7));
		assert.deepEqual(
			[a.length, a[0].barrier, a[1].barrier, a[1].node],
			[2, false, true, 'ADD node_2']
		);
		assert.deepEqual(differences(a[0], parseTrace(trace('0x2', 7))[0], structs), []);
		assert.deepEqual(differences(a[0], parseTrace(trace('0x1', 8))[0], structs), [
			'args.np: 7 | 8'
		]);
	});

	test('push constants and bound ranges of Vulkan', () => {
		const header = `
struct vk_op_snake_push_constants {
    uint32_t ne0; // columns
    uint32_t ne1;
};
struct vk_op_binary_push_constants { uint32_t ne; uint32_t misalign_offsets; float param1; };
struct vk_op_rope_push_constants { float corr_dims[2]; uint32_t ne00; };
struct vk_op_rms_norm_mul_rope_push_constants { vk_op_binary_push_constants bin; vk_op_rope_push_constants rope; };
struct vk_op_other_push_constants { uint32_t nb[MAX_PARAMETER_COUNT][4]; };
static vk_op_snake_push_constants vk_op_snake_push_constants_init() { return {}; }`;
		const known = parsePushConstants(header);
		const text = (address: string, at: number, columns: number, misaligned: number) => `encoder
node SNAKE node_9
barrier
  pipeline snake_f32 spv=0123 spec= denoms=256,1,1 subgroup=0
  bytes 0 8 ${hex([columns, 2])}
  buffer 0 ${address}+${at}:4096
  dispatch 3 1 1
node ADD node_10
  pipeline add_f32_f32_f32 spv=4567 spec=0 denoms=512,1,1 subgroup=0
  bytes 0 12 ${hex([1, misaligned, 0])}
  buffer 0 ${address}+${at}:64
  dispatch 1 1 1
`;
		const [snake, add] = parseTrace(text('0xa', 16, 7, 1));
		assert.deepEqual(snake.buffers, [{ index: 0, buffer: 'A', offset: 16, range: 4096 }]);
		assert.deepEqual([snake.barrier, snake.size, add.barrier], [true, '3 1 1', false]);
		const [moved, movedAdd] = parseTrace(text('0xb', 32, 7, 2));
		assert.deepEqual(differences(snake, moved, known), []);
		assert.deepEqual(differences(snake, moved, known, { offsets: true }), [
			'buffer 0 offset: 16 | 32'
		]);
		// Where a tensor starts within an aligned binding is a place as well
		assert.deepEqual(differences(add, movedAdd, known), []);
		assert.deepEqual(differences(snake, parseTrace(text('0xa', 16, 8, 1))[0], known), [
			'args.ne0: 7 | 8'
		]);
		const both = decodeArgs('rms_norm_mul_rope_f32_f32_128', 24, hex([1, 2, 0, 0, 0, 5]), known);
		assert.deepEqual(both.at(-1), ['rope.ne00', '5']);
	});

	test('a Vulkan shader is the same one by the hash of its file, whatever it is called', () => {
		const ggml = 'matmul_q8_0_q8_1 spv=0123456789abcdef spec=64,32 denoms=1,1,1 subgroup=32 full';
		const port = 'matmul_q8_0_q8_1_cm1 spv=0123456789abcdef spec=64,32 subgroup=32 full';
		assert.equal(pipelineKey(ggml), pipelineKey(port));
		for (const other of [
			port.replace('spec=64,32', 'spec=64,64'),
			port.replace('subgroup=32', 'subgroup=64'),
			port.replace('cdef', 'cdee'),
			`${port} unchecked`,
			// a trace of a port that names no file
			port.replace(' spv=0123456789abcdef', '')
		]) {
			assert.notEqual(pipelineKey(ggml), pipelineKey(other), other);
		}
		// Metal's kernels have no hash: all of the name counts
		assert.equal(pipelineKey('kernel_snake_f32'), 'kernel_snake_f32');

		const trace = (pipeline: string, address: string) => `encoder
  pipeline ${pipeline}
  bytes 0 12 ${hex([1, 0, 0])}
  buffer 0 ${address}+0:64
  dispatch 1 1 1
`;
		const [want] = parseTrace(trace(ggml, '0xa'));
		const [got] = parseTrace(trace(port, '0xb'));
		assert.deepEqual(
			align([want], [got], (d) => pipelineKey(d.pipeline)),
			[[want, got]]
		);
		assert.deepEqual(differences(want, got, new Map()), []);
		const [built] = parseTrace(trace(port.replace('spec=64,32', 'spec=64,64'), '0xb'));
		assert.deepEqual(differences(want, built, new Map()), [
			`pipeline: ${ggml} | ${built.pipeline}`
		]);
		// Between two runs of the reference, what ggml divides by counts too
		const [divided] = parseTrace(trace(ggml.replace('denoms=1,1,1', 'denoms=2,1,1'), '0xb'));
		assert.deepEqual(differences(want, divided, new Map()), [
			'denoms: denoms=1,1,1 | denoms=2,1,1'
		]);
	});

	test('a missing or an added dispatch does not upset the rest', () => {
		const pairs = align([...'abcabba'], [...'cbabac'], (x) => x);
		assert.deepEqual(pairs.map(([x]) => x ?? '').join(''), 'abcabba');
		assert.deepEqual(pairs.map(([, y]) => y ?? '').join(''), 'cbabac');
		assert.ok(pairs.every(([x, y]) => x === undefined || y === undefined || x === y));
		assert.equal(pairs.filter(([x, y]) => x !== y).length, 5);
		assert.deepEqual(
			align(['a'], ['a', 'b'], (x) => x),
			[
				['a', 'a'],
				[undefined, 'b']
			]
		);
		assert.deepEqual(
			align([] as string[], ['b'], (x) => x),
			[[undefined, 'b']]
		);
	});
});

test('the clock of a run is that of the time the GPU worked', () => {
	assert.equal(clockOf(''), undefined);
	// Nearly idle seconds say nothing about how slow it gets under load
	assert.equal(clockOf('0.100 1.00\n0.000 0.00\n'), undefined);
	const clock = clockOf('0.010 1.00\n1.000 13.00\n1.000 7.00\n0.');
	assert.equal(clock?.least, 7);
	assert.ok(Math.abs((clock?.mean ?? 0) - 20.01 / 2.01) < 1e-9);
});

test("a Linux process's GPU time counts each of its clients once", () => {
	const client = (id: number, gfx: number, compute: number) => `pos:	0
drm-driver:	amdgpu
drm-pdev:	0000:65:00.0
drm-client-id:	${id}
drm-engine-gfx:	${gfx} ns
drm-engine-compute:	${compute} ns
drm-engine-capacity-compute:	4
`;
	assert.equal(clientTimes([]), 0);
	assert.equal(clientTimes([client(1, 1e6, 2e6), client(1, 1e6, 2e6), client(2, 0, 5e5)]), 3.5);
});

test('the reference runs on the GPU the candidate was sent to, without the switches of either', () => {
	const set = {
		MESA_VK_DEVICE_SELECT: '1002:7550',
		VK_DRIVER_FILES: '/x/radeon_icd.json',
		RADV_DEBUG: 'nocache',
		MESA_SHADER_CACHE_DISABLE: '1',
		VK_LOADER_DEBUG: 'all',
		GGML_VK_DISABLE_COOPMAT: '1',
		YUE2_UNTESTED_GPU: '1'
	};
	const before = { ...process.env };
	try {
		Object.assign(process.env, set);
		const env = cleanEnv({ GGML_VK_VISIBLE_DEVICES: '0' });
		assert.equal(env.MESA_VK_DEVICE_SELECT, '1002:7550');
		assert.equal(env.VK_DRIVER_FILES, '/x/radeon_icd.json');
		for (const name of Object.keys(set).slice(2)) assert.equal(env[name], undefined, name);
		assert.equal(env.GGML_VK_VISIBLE_DEVICES, '0');
		// Windows calls it Path
		const path = Object.keys(before).find((name) => name.toUpperCase() === 'PATH')!;
		assert.equal(env[path], before[path]);
	} finally {
		for (const name of Object.keys(set)) {
			if (name in before) process.env[name] = before[name];
			else delete process.env[name];
		}
	}
});

test('the reference is sent to the GPU the port counts to, software renderers left out', () => {
	const gpu = (n: number, type: string, name: string) => `GPU${n}:
	apiVersion         = 1.4.318
	vendorID           = 0x1002
	deviceType         = PHYSICAL_DEVICE_TYPE_${type}
	deviceName         = ${name}
	driverInfo         = Mesa 26.2.4
`;
	const head = 'Vulkan Instance Version: 1.4.321\n\nDevices:\n========\n';
	const two =
		head +
		gpu(0, 'INTEGRATED_GPU', 'AMD Radeon 760M (RADV PHOENIX)') +
		gpu(1, 'CPU', 'llvmpipe (LLVM 21.1.0, 256 bits)') +
		gpu(2, 'DISCRETE_GPU', 'AMD Radeon RX 7800 XT (RADV NAVI32)');
	const first = chosenGpu(two, 0);
	assert.equal(first?.index, 0);
	assert.match(first?.about ?? '', /deviceName\s+= AMD Radeon 760M/);
	assert.doesNotMatch(first?.about ?? '', /llvmpipe|7800/);
	// YUE2_GPU=1 is the second GPU, which ggml counts as its third device
	const second = chosenGpu(two, 1);
	assert.equal(second?.index, 2);
	assert.match(second?.about ?? '', /deviceName\s+= AMD Radeon RX 7800 XT/);
	assert.equal(chosenGpu(two, 2), undefined);
	const softwareFirst =
		head + gpu(0, 'CPU', 'llvmpipe') + gpu(1, 'INTEGRATED_GPU', 'AMD Radeon 760M');
	assert.equal(chosenGpu(softwareFirst, 0)?.index, 1);
	assert.equal(chosenGpu('no GPUs here', 0), undefined);
});
