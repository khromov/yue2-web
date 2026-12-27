// The inputs of cpu.ts: awkward ones written out, and random ones from a seeded generator. A case with a
// name is one that cpu.ts has something to say about (ACCEPTED in parts.ts).

import { closeSync, existsSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { REFERENCE_SOURCE, ROOT, UserError } from '../lib/config.ts';
import { Random } from '../lib/inputs.ts';

export interface Input {
	name?: string;
	data: Buffer;
}

const pick = <T>(r: Random, from: readonly T[]): T => from[r.below(from.length)];
const chance = (r: Random, p: number) => r.uint32() / 2 ** 32 < p;
const times = <T>(n: number, make: (i: number) => T): T[] =>
	Array.from({ length: n }, (_, i) => make(i));
const input = (text: string, name?: string): Input => ({ name, data: Buffer.from(text) });

/** Each input and a NUL. No input holds one. */
export function writeInputs(path: string, inputs: Input[]) {
	writeFileSync(path, Buffer.concat(inputs.flatMap(({ data }) => [data, Buffer.of(0)])));
}

// ---------------------------------------------------------------- tokenizer

const STYLE =
	'English, indie folk, warm male vocal, acoustic guitar, cello, soft frame drum, 84 BPM';
const LYRICS = `[Verse]
I left the lamp burning by the open door
The wind came in and read the letters on the floor

[Chorus]
Breathe on me, breathe on me
Like the morning on the sea
`;

const AWKWARD_TEXTS = [
	...[
		'',
		'a',
		' ',
		'  ',
		'\n',
		'\r\n',
		'\r\n\r\n',
		'a\r\nb\r\n',
		'\t\tx',
		'x  \n  y',
		'x   ',
		'   x'
	],
	...["I'm don't WE'LL they'd", "'s't'RE'Ve'M'LL'D'x", "''s", "'", STYLE, LYRICS],
	// Composition: marks in the wrong order, blocked, leading, and Hangul from its parts
	...[
		'é',
		'e\u0301',
		'E\u0301\u0327',
		'\u0327\u0301e',
		'\u0301',
		'\u0301a',
		'a\u0315\u0300\u05aeb'
	],
	...['각힣', '\u1100\u1161\u11a8', '\u1100\u1161', '\uac00\u11a8', '\uac01\u11a8', 'か\u3099'],
	...['\u212b\u2126\u212a', '\ufb01 \u1e9b\u0323', '\u{1d15e}\u{1d1bc}', '\u0344 \u0958 \u2adc'],
	...['\u0390\u03b0\u1fd3', 'q\u0307\u0323', '\u1e0b\u0323', 'a\u030d\u0301', 'e\u0329\u0327'],
	...['한국어 가사', '日本語の歌詞。がぎぐ', '中文，歌词！', 'नमस्ते दुनिया', 'שָׁלוֹם', 'العربية ١٢٣'],
	...['Привіт, світе! ї й і\u0308', 'ａｂｃ１２３', '①②③ ½ ²', '12345 3.14 1,000'],
	...['🎵🎶 emoji 👩‍👩‍👧‍👦 🇸🇪', '\u00a0\u00a0x\u3000y\u2028z\u0085w', '\ufeffbom', 'a\u200bb'],
	...['foo_bar-baz/qux', '!!!\n\n\n???', '<|endoftext|><abc></abc>', '\x01\x02\x7f', '\x0b\x0c a'],
	...['x'.repeat(1500), 'ab'.repeat(500), `${' '.repeat(500)}x`, '\n'.repeat(300), 'é'.repeat(400)],
	'🎵'.repeat(200)
];

/** Files of this repo and of the reference: prose, code, Ukrainian, Swedish. */
const TEXT_FILES = [
	join(ROOT, 'AGENTS.md'),
	join(ROOT, 'src/lib/i18n/uk.ts'),
	join(ROOT, 'src/lib/i18n/sv.ts'),
	join(REFERENCE_SOURCE, 'tests/bpe-text.txt'),
	join(REFERENCE_SOURCE, 'src/request.cpp')
];

/** Blocks random text is drawn from, as first and last code point. */
const BLOCKS = [
	[0x20, 0x7e], // ASCII
	[0xa0, 0x24f], // Latin
	[0x300, 0x36f], // combining marks
	[0x400, 0x52f], // Cyrillic
	[0x590, 0x6ff], // Hebrew, Arabic
	[0x900, 0xdff], // Indic
	[0x1100, 0x11ff], // Hangul parts
	[0x1e00, 0x20ff], // Latin with marks, Greek, punctuation
	[0x3040, 0x30ff], // kana
	[0x4e00, 0x4fff], // Han
	[0xac00, 0xacff], // Hangul
	[0xf900, 0xfb4f], // compatibility forms
	[0x1d100, 0x1d1ff], // musical symbols
	[0x1f300, 0x1f5ff] // emoji
] as const;

export function texts(random: number): Input[] {
	const files = TEXT_FILES.filter((f) => existsSync(f)).map((f) => readFileSync(f, 'utf8'));
	const words = files.flatMap((text) => text.split(/\s+/)).filter(Boolean);
	const r = new Random(1);
	const made = times(random, (i) => {
		const length = 1 + r.below(40);
		if (i % 3 === 0) {
			return times(length, () => pick(r, [' ', '\n', '', "'"]) + pick(r, words)).join('');
		}
		const blocks = times(1 + r.below(4), () => pick(r, BLOCKS));
		return times(length, () => {
			if (chance(r, 0.2)) return pick(r, [..." \n\r\t'  "]);
			const [first, last] = pick(r, blocks);
			return String.fromCodePoint(first + r.below(last - first + 1));
		}).join('');
	});
	// Every assigned plane once, 2000 characters to a text
	const everything: string[] = [];
	for (const [first, last] of [
		[1, 0xd7ff],
		[0xe000, 0x31fff],
		[0xe0000, 0xe0fff]
	]) {
		for (let at = first; at <= last; at += 2000) {
			const n = Math.min(2000, last + 1 - at);
			everything.push(String.fromCodePoint(...times(n, (i) => at + i)));
		}
	}
	// The quick tier has the awkward ones and leaves the long ones out
	const long = random > 1000 ? [...files, ...everything] : [];
	return [...AWKWARD_TEXTS, ...made, ...long].map((t) => input(t.replaceAll('\0', '')));
}

// ---------------------------------------------------------------- requests

/** JSON values as text: some of them no JavaScript number can hold. */
type Fields = [name: string, value: string][];
const json = (value: unknown) => JSON.stringify(value);
const object = (fields: Fields, gap = '') =>
	`{${fields.map(([k, v]) => `${json(k)}:${gap}${v}`).join(',')}}`;

const TEXT_VALUES = [
	'',
	'x',
	'Привіт 🎵 "q" \\ / \u0001\u001f\u007f\n\r\t\b\f',
	'a\0b',
	'é e\u0301',
	STYLE,
	'[Verse]\nla la\n\n[Chorus]\r\nna'
];
const REALS = [
	...[
		'0',
		'1',
		'-1',
		'2.5',
		'0.1',
		'1e-7',
		'1e21',
		'1e20',
		'1.005',
		'0.95',
		'3',
		'123456789',
		'-0.0'
	],
	...['5', '4.999999999', '16777217', '0.30000001192092896']
];
const INTEGERS = [
	...['0', '1', '-1', '5', '42', '48', '-5', '2147483648', '4294967303', '9223372036854775807'],
	...[
		'9223372036854775808',
		'18446744073709551615',
		'18446744073709551616',
		'-9223372036854775808'
	],
	...['-9223372036854775809', '1.0', '"7"', 'null', 'true']
];

const SAMPLING_KEYS = [
	...[
		'temperature',
		'top_p',
		'top_k',
		'repetition_penalty',
		'penalty_window',
		'min_tokens',
		'max_tokens'
	]
];
const sampling = (r: Random) =>
	chance(r, 0.1)
		? pick(r, ['null', '[]', '"x"', '3'])
		: object(
				SAMPLING_KEYS.filter(() => chance(r, 0.5)).map((k) => [k, pick(r, [...REALS, ...INTEGERS])])
			);

const text = (r: Random) => json(pick(r, TEXT_VALUES));
const real = (r: Random) => pick(r, REALS);
const integer = (r: Random) => pick(r, INTEGERS);
const oneOf =
	(...values: unknown[]) =>
	(r: Random) =>
		json(pick(r, values));

/** Every field the engine has, with values of the right type and of others. */
const REQUEST_FIELDS: Record<string, (r: Random) => string> = {
	style: text,
	lyrics: text,
	abc: text,
	cot: oneOf('full', 'melody', 'off', 3),
	duration: real,
	lm_seed: integer,
	seed: integer,
	abc_seed: integer,
	solver: oneOf('heun', 'multistep', 'midpoint', 'euler', 1),
	steps: integer,
	lm_batch_size: oneOf(1, 'x'),
	synth_batch_size: oneOf(1),
	abc_sampling: sampling,
	semantic_sampling: sampling,
	semantic_tokens: oneOf('', '1', '1,2,3', '0,32767,5'),
	semantic_keep: oneOf('', '7', '32767,0', 5),
	backbone: text,
	end_at: real,
	fade_out: real,
	fade_in: real,
	cfg_scale: real,
	cfg_lyrics: real,
	score_planned: oneOf(true, false, 1),
	instrumental: oneOf(true, false, null),
	output_format: oneOf('wav16', 'wav24', 'wav32', 5),
	peak_clip: integer,
	mp3_bitrate: integer,
	title: text,
	preset: oneOf('', 'p'.repeat(512), 'p'.repeat(513), 'é'.repeat(256), 'é'.repeat(257)),
	preset_changed: oneOf(true, false),
	vae: text,
	plan_only: oneOf(true, false),
	score_fill: oneOf(true, false, 'y'),
	score_guard: oneOf(true, false),
	plan_retries: integer,
	plan_retried: oneOf(
		[],
		[{ seed: 5, why: 'x' }],
		[{ seed: '12', why: 3 }, { seed: -4 }, 7, null, { seed: 'x' }],
		[{ seed: '123456789012345678' }, { seed: '1234567890123456789' }],
		'no'
	),
	plan_seed: (r) => pick(r, [...INTEGERS, '"77"', '"-1"', '""']),
	parent: text,
	unknown: text,
	sliders: oneOf([]),
	loras: oneOf(null),
	nar_ladder: oneOf(false),
	free_tempo: oneOf(false),
	vocal_octave: oneOf(0, 0.9, -0.5),
	source_start: oneOf(0)
};

const AWKWARD_REQUESTS = [
	...['', '{', '[]', 'null', '{}', ' {} ', '{} x', '{"a":1,}', '// c\n{}', '{"style":"a\tb"}'],
	...[
		'{"style":"\\ud83c\\udfb5"}',
		'{"style":"\\ud83c"}',
		'{"style":"\\udfb5"}',
		'{"style":"\\u0041\\/"}'
	],
	...[
		'{"duration":1E2}',
		'{"duration":1.}',
		'{"duration":.5}',
		'{"duration":01}',
		'{"duration":0.1e1}'
	],
	...[
		'{"duration":-5}',
		'{"duration":3.4028236e38}',
		'{"cfg_scale":1.17549435e-38}',
		'{"cfg_scale":1e-45}'
	],
	...['{"steps":-0}', '{"seed":-0}', '{"seed":1e3}', '{"steps":1,"steps":2}'],
	'{"a":{"b":[1,2,{"c":null}]},"style":"z"}',
	// Numbers no double holds, in fields the engine knows and in others
	...['{"duration":1e309}', '{"x":-1e309}', '{"x":[1,{"y":1e400}],"style":"z"}', '{"seed":1e999}'],
	...[
		`{"x":1${'0'.repeat(308)}}`,
		`{"x":1${'0'.repeat(309)}}`,
		'{"x":1e308}',
		'{"cfg_scale":1e-400}'
	],
	// The integer -0 and the real one
	...['{"duration":-0}', '{"duration":-0.0}', '{"cfg_scale":-0}', '{"cfg_lyrics":-0e0}'],
	...[
		'{"abc_sampling":{"temperature":-0}}',
		'{"abc_sampling":{"temperature":-0.0}}',
		'{"plan_seed":-0}'
	]
];

/** What the engine does and this port refuses, by the name of its case. */
export const UNSUPPORTED: Record<string, string> = {
	lm_batch_size: '2',
	synth_batch_size: '3',
	sliders: '[{"id":"x"}]',
	loras: '[{"id":"x"}]',
	adapters: '[{"name":"x"}]',
	harmony: '{"strength":1}',
	abc_continue: 'true',
	source_tokens: '"1,2"',
	decode_from: '"x"',
	free_tempo: 'true',
	nar_ladder: 'true',
	nar_pieces: 'true',
	vocal_octave: '-1'
};

export function requests(random: number): Input[] {
	const r = new Random(2);
	const names = Object.keys(REQUEST_FIELDS);
	const made = times(random, () => {
		const fields: Fields = names
			.filter(() => chance(r, 0.25))
			.map((name) => [name, REQUEST_FIELDS[name](r)]);
		// In any order, and sometimes one of them twice
		for (let i = fields.length - 1; i > 0; i--) {
			const j = r.below(i + 1);
			[fields[i], fields[j]] = [fields[j], fields[i]];
		}
		if (fields.length && chance(r, 0.2)) {
			const [name] = pick(r, fields);
			fields.push([name, REQUEST_FIELDS[name](r)]);
		}
		return input(object(fields, pick(r, ['', ' '])));
	});
	return [
		...Object.entries(UNSUPPORTED).map(([k, v]) => input(object([[k, v]]), k)),
		input('{"output_format":"mp3"}', 'mp3'),
		input('{"solver":"rk4"}', 'unknown solver'),
		input('{"cot":"half"}', 'unknown score mode'),
		...AWKWARD_REQUESTS.map((t) => input(t)),
		...made
	];
}

// ---------------------------------------------------------------- score guard

const FRAGMENTS = [
	...[
		'M:',
		'M:C',
		'M:C|',
		'M:3/4',
		'M:12/8 ',
		'M:123/4',
		'M:4/0',
		'M: 4/4',
		'M:\t4/4',
		'M:4/4\r',
		'M:4/4x'
	],
	...[
		'L:1/8',
		'L:1/0',
		'L:1/1234',
		'L:2/8',
		'L:1/',
		'Q:1/4=72',
		'Q:72',
		'Q:7',
		'Q:3/8=100',
		'Q:1/0=60'
	],
	...['Q:1/4=1000', 'Q:=60', 'Q:1/4 = 60', 'K:C', 'K:c', 'K:Bb', 'K:bB', 'K:F#m', 'K:Abmin', 'K:H'],
	...[
		'K:Cmajor',
		'K:CMAJ',
		'K:Bm',
		'K:Bbb',
		'K:B#dor',
		'K:',
		'K: Dm ',
		'K:D m',
		`K:${'x'.repeat(30)}`
	],
	...['V:Vocal x', 'V: VOCALIST', 'V: ins', 'V:Instr', 'V: 2 name="a|b"', 'V:', 'V:\t', '% c|c'],
	...[
		'w: la|la',
		'"Am"c4d4|Z|Z4|z8|',
		'|:c4:|',
		'|]:[|',
		'||',
		'Z12345|Z99999999999|Z9999|Z0|Z1a|'
	],
	...['!f!c4|+fer+d|[K:Dm]e2|[ceg]2|{g}a|', '"unclosed c4d4|e8|', '"Ea4g2f2e8-|"Am"c4d4e8|'],
	...[
		'"C7(b9)"c4"Am7b5"d4',
		"c,,'4/2d//e/3f/0g3/4|",
		'c///////////////////|',
		'A123456789|c/123456789|'
	],
	...[
		'::::',
		':::',
		'x4X4y4z4|',
		'   c8 | d8 |  ',
		'X:1',
		'T:x',
		'',
		' ',
		'\r',
		'\t|',
		'\x0bc|\x0c'
	],
	...['éc4|', `"${'é'.repeat(13)}|"`]
].map((s) => Buffer.from(s));

const LINE_FEED = Buffer.from('\n');

/** `real` are whole scores to change here and there. */
export function scores(real: Input[], random: number): Input[] {
	const r = new Random(3);
	const lines = real
		.flatMap(({ data }) => data.toString('latin1').split('\n'))
		.map((l) => Buffer.from(l, 'latin1'));
	// One fragment is not UTF-8, as a score cut off inside a character is not
	const fragments = [...FRAGMENTS, Buffer.from('\xc3\xa9c4|\xff|', 'latin1')];
	const join = (parts: Buffer[], between: Buffer) =>
		Buffer.concat(parts.flatMap((p, i) => (i ? [between, p] : [p])));
	const changed = () => {
		let score = pick(r, real).data;
		for (let n = 1 + r.below(6); n > 0 && score.length; n--) {
			const at = r.below(Math.min(score.length, pick(r, [80, 400, 100000])));
			const [before, after] = [score.subarray(0, at), score.subarray(at)];
			const kind = r.below(5);
			if (kind < 2) score = Buffer.concat([before, after.subarray(1 + r.below(12))]);
			else if (kind < 4) {
				const more = pick(r, [...fragments, ...['\n', '"', '|', ':'].map((s) => Buffer.from(s))]);
				score = Buffer.concat([before, more, after]);
			} else {
				const byte = Buffer.from(pick(r, [...'"|:!+[]\n Zz1/9%ACKMLQV']));
				score = Buffer.concat([before, byte, after.subarray(1)]);
			}
		}
		return score;
	};
	const built = () => {
		const score = join(
			times(r.below(15), () => pick(r, chance(r, 0.7) ? fragments : lines)),
			LINE_FEED
		);
		return chance(r, 0.5) ? Buffer.concat([score, LINE_FEED]) : score;
	};
	const noise = () =>
		Buffer.from(
			times(r.below(61), () => pick(r, [...'"|:!+[]\n Zz1/29%ACKMLQVceg,\'x\r\t'])).join('')
		);
	const made = times(random, () => {
		const kind = r.below(20);
		return { data: kind < 7 ? changed() : kind < 16 ? built() : noise() };
	});
	return [...real, ...made];
}

// ---------------------------------------------------------------- WAV

export function audio(): Float32Array[] {
	const r = new Random(4);
	const at = (level: number) => (r.uint32() / 2 ** 31 - 1) * level;
	const odd = [Infinity, -Infinity, NaN, 1, -1, 0, -0, 1e-40, 3, -7.5];
	return [
		[],
		[0.5, -0.25],
		// The peak is one step past full scale
		[1, -1, 1.0000001, -1, 0.99999994, 0.3],
		times(20002, () => at(1)),
		times(20006, () => at(1.7)),
		times(20010, (i) => (i % 97 ? 0.4 * r.normal() : pick(r, odd))),
		times(20000, () => (chance(r, 0.5) ? 1 : -1) * 2 ** (-30 * (r.uint32() / 2 ** 32))),
		times(2000000, () => 0.5 * r.normal())
	].map((x) => Float32Array.from(x));
}

// ---------------------------------------------------------------- pipeline

const VOICES =
	'V: Vocal clef=treble name="Vocal Melody" snm="Vocal"\nV: Ins clef=treble name="Ins Melody" snm="Inst."\n';
const BARS = 'V: Vocal\n"Dm"D8z2A4G2-|"C"G2z6G3F3A2-|\nV: Ins\nZ|z6D2F3E3D2|\n';

/** Scores the stand-in model can write: whole, odd and broken ones, told apart by their first token. */
export const SCRIPTS = [
	`X:1\nT:\nM:4/4\nL:1/16\nQ:1/4=84\n${VOICES}K:Dm\n${BARS.repeat(3)}`,
	`M:4/4\nL:1/16\nK:C\nQ:1/4=60\n${BARS.repeat(12)}`,
	`L:1/8\nM:3/4\n${BARS}`, // no key line: a warning
	`T:x\nM:4/4\nL:1/16\nK:Dm\n${BARS}::::\n`, // a run of colons
	`Q:fast\n${BARS}`,
	`K:Hm\nM:9\nL:1\n${BARS}`,
	'V: Vocal\nM:4/4\nL:1/16\nK:C\nV: Vocal\nz16|z16|\n', // no note
	'% nothing\n',
	'éà M:4/4\nK:C\n"Ea4g2f2e8-|"Am"c4d4e8|\n',
	// Ones that repeat themselves, for fast mode, which guesses how a score goes on: bars all alike;
	// two that take turns, up to a stop inside one; bars that begin alike and then differ; broken ones
	`N:x\nM:4/4\nL:1/16\nK:C\nV: Vocal\n${'c4d4e4f4|'.repeat(40)}\n`,
	`Z:y\nM:4/4\nL:1/16\nK:Am\nV: Vocal\n${'"Am"A2c2e2a2 g4e4|"F"f4a4 c8|'.repeat(14)}"Am"A2c2e2a2 g4`,
	`W:w\nM:4/4\nL:1/16\nK:G\nV: Vocal\n${[...'abcdefgABCDEFGab'].map((n, i) => `"G"G4B4${n}4${i % 3 ? 'd4' : 'z4'}|"D"D4F4${n}8|\n`).join('')}`,
	`C:c\nK:H\n${'z16|'.repeat(60)}`,
	// The last is no score but the tokens of one that the stand-in model leaves to chance
	`S:s\nM:4/4\nL:1/16\nK:C\nV: Vocal\nc4d4|z8|"Am"A2e2\n`
];

/** Music codes as C's strtol reads them, or refuses to: signs, white space, digits that end anywhere. */
const CODE_TEXTS = [
	...[
		'+1,-0,-00,+0007',
		'1\v2\f+3, \v\f4',
		'1+2-0',
		'1\0,x',
		' 5\r\n6\t',
		'000000000000000000000012'
	],
	...['-5', '+', '+-1', '+ 1', '- 1', '1\v', '\v,1', '0x10', '+32768', '1\u00a02', '1;2', '1.5'],
	...['99999999999999999999', '-99999999999999999999', '1,2,x', '32768']
];

const codes = (r: Random, n: number) => times(n, () => r.below(32768)).join(',');

export function songRequests(random: number): Input[] {
	const r = new Random(5);
	const filler = times(9000, () =>
		pick(r, ['river', 'burning', 'голос', 'sea', '猫', 'gold', 'letters'])
	).join(' ');
	const seeds = (i: number) =>
		pick(r, ['42', String(i), String(2 ** 40 + i), `92233720368547757${10 + (i % 80)}`]);
	const song = (i: number): Record<string, string> => {
		const limits = (min: number[], max: number[]) => {
			const most = pick(r, max);
			return { min_tokens: Math.min(pick(r, min), most), max_tokens: most };
		};
		const replay = chance(r, 0.2);
		const plain: Record<string, unknown> = {
			// The prompt decides which of the scripts the stand-in model begins
			style: `${STYLE}, take ${i}`,
			lyrics: chance(r, 0.1)
				? ''
				: chance(r, 0.03)
					? filler.slice(0, pick(r, [20000, 40000, 90000]))
					: LYRICS,
			cot: pick(r, ['full', 'full', 'melody', 'off']),
			duration: pick(r, [0.5, 1, 2.3, 4, 8, 11.99, 0, -3]),
			steps: pick(r, [1, 2, 3, 5]),
			solver: pick(r, ['heun', 'multistep', 'midpoint', 'euler']),
			// Every seventh keeps the default floor of 200 tokens, past the end of the scripts
			abc_sampling:
				i % 7
					? {
							...limits([0, 0, 5, 32], [40, 300, 800]),
							temperature: pick(r, [0.7, 1, 0, 0.98]),
							top_k: pick(r, [5, 30, 50])
						}
					: { max_tokens: 600 },
			semantic_sampling: {
				...limits([0, 3, 100, 750], [1, 40, 900]),
				temperature: pick(r, [0.92, 1, 0]),
				repetition_penalty: pick(r, [1, 1.2, 1.3]),
				penalty_window: pick(r, [1, 50, 100])
			},
			cfg_scale: pick(r, [-1, 1, 2.4, 2, 1.01, 0]),
			...(chance(r, 0.5) && { cfg_lyrics: pick(r, [-1, 1.6, 1, 2.4, 0]) }),
			...(chance(r, 0.3) && { abc_seed: pick(r, [7, i * 3, -5]) }),
			...(chance(r, 0.25) && { abc: pick(r, [...SCRIPTS, ' ', '\n', 'é']) }),
			...(replay && { semantic_tokens: codes(r, pick(r, [1, 2, 30, 170])) }),
			plan_retries: pick(r, [0, 1, 2, 4, 9, -1]),
			score_guard: chance(r, 0.75),
			score_fill: chance(r, 0.3),
			plan_only: !replay && chance(r, 0.12),
			output_format: pick(r, ['wav16', 'wav24', 'wav32']),
			...(chance(r, 0.03) && { title: 't', instrumental: false })
		};
		const fields = Object.fromEntries(Object.entries(plain).map(([k, v]) => [k, json(v)]));
		return { ...fields, lm_seed: seeds(i), seed: seeds(i) };
	};
	const write = (fields: Record<string, string>, name?: string) =>
		input(object(Object.entries(fields)), name);
	const quick = {
		...song(1),
		...{ lyrics: '""', cot: '"off"', plan_only: 'false', steps: '1', solver: '"euler"', abc: '""' },
		...{ semantic_tokens: '""', cfg_scale: '1', cfg_lyrics: '-1', duration: '100' },
		...{ semantic_sampling: json({ min_tokens: 0, max_tokens: 900 }) }
	};
	// Prompts that leave the context a little room, one row, or none
	const edges = [24380, 24450, 24480, 24500, 24520, 24555].map((n, i) =>
		write({ ...quick, lyrics: json('a '.repeat(n)), cfg_scale: i % 2 ? '2' : '1' })
	);
	// Planned scores whose header is mended before they are sung: the cache then holds another score. Most
	// begin a score that needs no mending
	const mended = times(90, (i) =>
		write({
			...quick,
			style: json(`take ${i}`),
			...{
				cot: '"full"',
				score_fill: 'true',
				score_guard: 'false',
				duration: '1',
				abc_seed: String(i)
			},
			abc_sampling: json({ min_tokens: 0, max_tokens: 300, temperature: 1 })
		})
	);
	// Scores alone, most of them long, with budgets that run out anywhere in them
	const plans = times(random, (i) =>
		write({
			...quick,
			style: json(`verse ${i}`),
			...{ cot: i % 3 ? '"full"' : '"melody"', plan_only: 'true' },
			...{ plan_retries: String(i % 4), score_guard: i % 5 ? 'true' : 'false' },
			...{ score_fill: i % 4 ? 'false' : 'true', lm_seed: String(1000 + i) },
			abc_sampling: json({
				min_tokens: pick(r, [0, 0, 20, 200]),
				max_tokens: pick(r, [201 + (i % 90), 300 + i, 1200]),
				temperature: pick(r, [0.7, 1, 0]),
				top_k: pick(r, [1, 5, 50]),
				penalty_window: pick(r, [1, 40, 100])
			})
		})
	);
	// Music that goes on from kept codes: with the floor below, among and past them, and with a budget
	// that has room for two more, or for none
	const kept = times(Math.ceil(random / 2), (i) => {
		const n = pick(r, [1, 2, 25, 38, 39, 98, 100, 160]);
		const limits = pick(r, [
			{ min_tokens: 0, max_tokens: 200 },
			{ min_tokens: n, max_tokens: 200 },
			{ min_tokens: n + 5, max_tokens: 200 },
			{ min_tokens: 200, max_tokens: 200 },
			{ min_tokens: 5, max_tokens: n + 2 }
		]);
		return write({
			...song(i),
			...{ semantic_tokens: '""', semantic_keep: json(codes(r, n)), plan_only: 'false' },
			duration: pick(r, ['100', '4', '1.56']),
			semantic_sampling: json({ ...limits, repetition_penalty: 1.2, penalty_window: 50 })
		});
	});
	return [
		write({ ...quick, steps: '0' }, 'no steps'),
		write(
			{ ...quick, cot: '"full"', plan_only: 'true', semantic_tokens: '"5,6"' },
			'a plan of a replay'
		),
		write({ ...quick, semantic_tokens: json(codes(r, 12400)) }, 'a replay longer than a window'),
		write({ ...quick, semantic_sampling: json({ top_k: 0 }) }),
		write({ ...quick, semantic_tokens: '" ,\\n"' }, 'a replay of no codes'),
		write({ ...quick, semantic_tokens: '"\\u00001"' }, 'a replay that a NUL begins'),
		...CODE_TEXTS.map((text) => write({ ...quick, semantic_tokens: json(text) })),
		...edges,
		...mended,
		...times(random, (i) => write(song(i))),
		...plans,
		...kept,
		write(
			{ ...quick, semantic_keep: json(codes(r, 30)), semantic_tokens: '"5,6"' },
			'kept codes in a replay'
		),
		write(
			{
				...quick,
				...{ semantic_keep: json(codes(r, 12400)), duration: '500' },
				semantic_sampling: json({ min_tokens: 0, max_tokens: 12450 })
			},
			'kept codes past a window'
		)
	];
}

// ---------------------------------------------------------------- vocabulary

/** Cuts the two string arrays of the tokenizer out of a GGUF, each after its count, as they lie in it. */
export function extractVocabulary(gguf: string, stem: string) {
	const file = openSync(gguf, 'r');
	const head = Buffer.alloc(16 << 20);
	readSync(file, head, 0, head.length, 0);
	closeSync(file);
	let at = 24;
	const u32 = () => head.readUInt32LE((at += 4) - 4);
	const u64 = () => Number(head.readBigUInt64LE((at += 8) - 8));
	const string = () => {
		const n = u64();
		return head.toString('utf8', at, (at += n));
	};
	const sizes = [1, 1, 2, 2, 4, 4, 4, 1, 0, 0, 8, 8, 8];
	const [STRING, ARRAY] = [8, 9];
	const wanted = new Map([
		['tokenizer.ggml.tokens', 'tokens'],
		['tokenizer.ggml.merges', 'merges']
	]);
	if (head.toString('latin1', 0, 4) !== 'GGUF') throw new UserError(`${gguf} is no GGUF`);
	for (let left = Number(head.readBigUInt64LE(16)); left > 0 && wanted.size; left--) {
		const key = string();
		const type = u32();
		if (type === STRING) string();
		else if (type === ARRAY) {
			const of = u32();
			const from = at;
			const n = u64();
			if (of === STRING) for (let i = 0; i < n; i++) string();
			else at += n * sizes[of];
			const name = wanted.get(key);
			if (name) writeFileSync(`${stem}.${name}`, head.subarray(from, at));
			wanted.delete(key);
		} else at += sizes[type];
	}
	if (wanted.size) throw new UserError(`${gguf} has no ${[...wanted.keys()].join(' and no ')}`);
}
