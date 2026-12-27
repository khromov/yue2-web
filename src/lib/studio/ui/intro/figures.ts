// What the introduction's six pictures are made of. It is one picture: the same bars are the wave of a whole
// song, the tune over its words, the lanes of its stems, a line somebody hums and the finished mix. A
// pose says where each stands in one of them (motion.ts), and STEPS in which order they are taken.

import { loudness, COLUMNS, PARTS, partOf, STARTS, STEMS, together, type Stem } from './outline';
import { STRIDE, sweep, type Move, type Pose, type When } from './motion';

export const WIDTH = 960;
export const HEIGHT = 344;
const LEFT = 40;
const RIGHT = 920;
/** Where the lanes begin, past their names. */
const LANES = 160;
const GAP = 3;

/** For a radius: neighbours with it are drawn as one line through their middles, as thick as they are high. */
export const LINE = -1;

/** Red, green, blue, 0..255. */
export type Ink = readonly [number, number, number];

export interface Inks {
	wave: Record<Stem | 'strings' | 'recording', Ink>;
	fill: Record<Stem | 'strings', Ink>;
	/** Of a note that is only written down. */
	note: Ink;
	song: Ink;
	signal: Ink;
	/** Of the piano roll's rows, a fader's slot and its cap. */
	row: Ink;
	slot: Ink;
	cap: Ink;
}

// ------------------------------------------------------------------------------ the shapes

let shapes = 0;
const some = (n: number) => (shapes += n) - n;

/** In the order they are drawn. */
const ROWS = some(9);
const GROUNDS = some(STEMS.length * PARTS.length);
/** The takes of the bass in one chorus, under its lane. */
const TAKES = 3;
const TAKE_GROUNDS = some(TAKES);
const PERFORMED = some(1);
const SLOTS = some(STEMS.length);
/** A bar for each column: of each stem, then of the song. */
export const BARS = some((STEMS.length + 1) * COLUMNS);
const SONG = STEMS.length;
/** The section the takes are of. */
export const CHORUS = 2;
const TAKE_BARS = some(TAKES * PARTS[CHORUS].columns);
const CAPS = some(STEMS.length);
const CAP_LINES = some(STEMS.length);
const PLAYHEAD = some(1);
/** Drawn as a line around: what is chosen. */
export const CHOSEN = some(1);
export const SHAPES = shapes;

const FIRST = STARTS[CHORUS];
const LAST = STARTS[CHORUS + 1];
const BASS = STEMS.indexOf('bass');

const bar = (layer: number, column: number) => BARS + layer * COLUMNS + column;
const takeBar = (take: number, column: number) =>
	TAKE_BARS + take * (LAST - FIRST) + column - FIRST;
export const isBar = (shape: number) => shape >= BARS && shape < TAKE_BARS;
const isGround = (shape: number) => shape >= GROUNDS && shape < TAKE_GROUNDS;
const isTake = (shape: number) =>
	(shape >= TAKE_GROUNDS && shape < PERFORMED) || (shape >= TAKE_BARS && shape < CAPS);
/** Of the takes' shapes: whose it is, 0..2. */
const takeOf = (shape: number) =>
	shape < TAKE_BARS ? shape - TAKE_GROUNDS : Math.floor((shape - TAKE_BARS) / (LAST - FIRST));
/** The clip that is changed: its ground and its bars. */
const isClip = (shape: number) =>
	shape === GROUNDS + BASS * PARTS.length + CHORUS ||
	(shape >= bar(BASS, FIRST) && shape < bar(BASS, LAST));

function put(
	pose: Pose,
	shape: number,
	[x, y, w, h]: readonly [number, number, number, number],
	radius: number,
	ink: Ink,
	opacity = 1
) {
	pose.set([x, y, w, h, radius, ...ink, opacity], shape * STRIDE);
}

// ------------------------------------------------------------------------------ the lanes

const LANE_PITCH = (RIGHT - LANES - GAP * (PARTS.length - 1)) / COLUMNS;
const laneX = (column: number) => LANES + (column + 0.5) * LANE_PITCH + partOf(column) * GAP;
const waveX = (column: number) => LEFT + 2.5 + column * 5;
/** Where a section begins, and how wide it is. */
export const partX = (part: number) => LANES + STARTS[part] * LANE_PITCH + part * GAP;
export const partWidth = (part: number) => PARTS[part].columns * LANE_PITCH;

/** The middle of each lane, and how high it is: all six, and with the takes of one opened under it. */
export const EVEN = { y: [48, 98, 148, 198, 248, 298], height: 44 };
export const OPENED = { y: [49, 83, 117, 230, 264, 298], height: 30 };
/** The middles of the takes under it. */
export const TAKES_Y = [148, 173, 198];
const TAKE_HEIGHT = 22;
/** Where the whole song lies before it comes apart. */
export const WHOLE_Y = 172;

// ------------------------------------------------------------------------------ chords and tune

/** The four chords: from where to where. */
export const KEY_GAP = 8;
export const KEY_WIDTH = (RIGHT - LEFT - 3 * KEY_GAP) / 4;
export const keyX = (i: number) => LEFT + i * (KEY_WIDTH + KEY_GAP);

interface Note {
	/** In beats, or sixteenths where it is hummed. */
	at: number;
	length: number;
	/** In steps of the scale, from the lowest. */
	step: number;
}
/** The first line of the verse, a chord every four beats: each syllable, and the note it is sung on. */
export const SUNG = [
	{ at: 1, length: 1, step: 0, text: 'The' },
	{ at: 2, length: 1, step: 2, text: 'last' },
	{ at: 3, length: 1, step: 3, text: 'bus' },
	{ at: 4, length: 2, step: 5, text: 'hums' },
	{ at: 7, length: 1, step: 3, text: 'a-' },
	{ at: 8, length: 2.5, step: 4, text: 'long' },
	{ at: 11, length: 1, step: 2, text: 'the' },
	{ at: 12, length: 3.6, step: 3, text: 'bay' }
] as const satisfies readonly (Note & { text: string })[];
const BEAT = (KEY_WIDTH + KEY_GAP) / 4;
export const sungX = (at: number) => LEFT + at * BEAT;
/** The middle of its lowest note, and the line of the words. */
const SUNG_Y = 250;
export const WORDS_Y = 283;

// ------------------------------------------------------------------------------ the hummed line

const ROW = 20;
const ROLL_TOP = 32;
const ROLL_ROWS = 9;
/** From the lowest row, A: those of A minor. */
const IN_KEY = [true, false, true, true, false, true, false, true, true];
/** 32 sixteenths of humming. */
const HUMMED: readonly Note[] = [
	{ at: 1, length: 3, step: 3 },
	{ at: 4, length: 2, step: 5 },
	{ at: 6, length: 5.4, step: 7 },
	{ at: 12.6, length: 2, step: 5 },
	{ at: 14.6, length: 1.9, step: 3 },
	{ at: 16.5, length: 5, step: 5 },
	{ at: 23, length: 2, step: 3 },
	{ at: 25, length: 1.8, step: 2 },
	{ at: 26.8, length: 4.4, step: 0 }
];
const HUM_LENGTH = 32;
/** The middle of the lane under it. */
const PERFORMED_Y = 276;
const rowY = (step: number) => ROLL_TOP + (ROLL_ROWS - 0.5 - step) * ROW;

/** The note that is hummed at a time; null: a breath. */
const hummedAt = (at: number): Note | null =>
	HUMMED.find((n) => at >= n.at && at < n.at + n.length) ?? null;

/** What the voice really does: it slides from note to note, comes from below, and sways when it stays. */
export function humming(at: number): number | null {
	const note = hummedAt(at);
	if (!note) return null;
	const into = at - note.at;
	const before = hummedAt(note.at - 0.01);
	const from = before ? before.step : note.step - 1.3;
	const slide = Math.min(1, into / 1.1);
	const smooth = slide * slide * (3 - 2 * slide);
	const sway = into > 1.6 ? 0.3 * Math.sin((into - 1.6) * 3.1) * Math.min(1, into - 1.6) : 0;
	return from + (note.step - from) * smooth + sway;
}

// ------------------------------------------------------------------------------ the desk

/** The strips of the desk: their middles, the slot, and where each cap ends up, 0..1 of it. */
export const stripX = (i: number) => 62 + i * 62;
export const SLOT = { top: 46, height: 212 };
export const SIGN_Y = 292;
export const SET_AT = [0.78, 0.6, 0.68, 0.45, 0.55, 0.36];
/** Where all of them are before that. */
const DOWN = 0.1;

/** What leaves: the song, and its six stems. */
export const OUT = { x: 468, song: 100, stems: 214, pitch: 18 };

const outX = (column: number) => OUT.x + ((column + 0.5) * (RIGHT - OUT.x)) / COLUMNS;

// ------------------------------------------------------------------------------ the poses

/** Which note each column becomes: the last one that has begun. All of its columns together are the note. */
const noteOf = <N extends Note>(notes: readonly N[], at: number): N =>
	notes[
		Math.max(
			0,
			notes.findLastIndex((n) => n.at <= at)
		)
	];

/** The mark of the studio, as it waits while a page loads (app.html), larger: how high its four bars are. */
const MARK = [34, 62, 46, 76];
const MARK_PITCH = 27;
const MARK_ROUND = 7.5;
const IN_MARK = COLUMNS / MARK.length;
const MIDDLE = (LEFT + RIGHT) / 2;

export function posesIn(inks: Inks) {
	const { wave, fill, note, song, signal } = inks;

	/** Everything that isn't in a picture, at the place it will come from. */
	const nothing = (lanes = EVEN): Pose => {
		const pose = new Float32Array(SHAPES * STRIDE);
		for (let r = 0; r < ROLL_ROWS; r++)
			put(pose, ROWS + r, [(LANES + RIGHT) / 2, rowY(r), RIGHT - LANES, ROW - 1], 2, inks.row, 0);
		STEMS.forEach((stem, s) => {
			PARTS.forEach((_, p) => {
				const box = [partX(p) + partWidth(p) / 2, lanes.y[s], partWidth(p), lanes.height] as const;
				put(pose, GROUNDS + s * PARTS.length + p, box, 5, fill[stem], 0);
			});
			const x = stripX(s);
			const y = SLOT.top + SLOT.height * (1 - DOWN);
			put(pose, SLOTS + s, [x, SLOT.top + SLOT.height / 2, 5, SLOT.height], 2.5, inks.slot, 0);
			put(pose, CAPS + s, [x, y, 32, 21], 4, inks.cap, 0);
			put(pose, CAP_LINES + s, [x, y, 32, 3], 0, wave[stem], 0);
		});
		const clip = [partX(CHORUS) + partWidth(CHORUS) / 2, lanes.y[BASS], partWidth(CHORUS)] as const;
		for (let i = 0; i < TAKES; i++) {
			put(pose, TAKE_GROUNDS + i, [...clip, TAKE_HEIGHT], 4, fill.bass, 0);
			for (let c = FIRST; c < LAST; c++)
				put(pose, takeBar(i, c), [laneX(c), clip[1], 2.6, 0], 1.3, wave.bass, 0);
		}
		put(pose, PERFORMED, [(LANES + RIGHT) / 2, PERFORMED_Y, RIGHT - LANES, 88], 5, fill.strings, 0);
		put(pose, PLAYHEAD, [LANES, WHOLE_Y, 2, 0], 0, signal, 0);
		put(pose, CHOSEN, [...clip, lanes.height], 5, signal, 0);
		return pose;
	};

	/** All layers in one: the wave of the whole song. */
	const oneWave = (
		y: number,
		height: number,
		width: number,
		x: (c: number) => number,
		ink: (c: number) => Ink
	) => {
		const pose = nothing();
		for (let layer = 0; layer <= SONG; layer++)
			for (let c = 0; c < COLUMNS; c++) {
				const h = Math.max(3, together(c) * height);
				put(pose, bar(layer, c), [x(c), y, width, h], 1.5, ink(c));
			}
		return pose;
	};

	// ---- the song, out of the mark of the studio

	const playedTo = LEFT + FIRST * 5;
	const mark = nothing();
	for (let layer = 0; layer <= SONG; layer++)
		for (let c = 0; c < COLUMNS; c++) {
			// side by side in the round bars of the mark, so that they only have to part
			const which = Math.floor(c / IN_MARK);
			const off = (((c % IN_MARK) + 0.5) / IN_MARK - 0.5) * 2 * MARK_ROUND;
			const x = MIDDLE + (which - (MARK.length - 1) / 2) * MARK_PITCH + off;
			const h = MARK[which] - 2 * (MARK_ROUND - Math.sqrt(MARK_ROUND ** 2 - off ** 2));
			put(mark, bar(layer, c), [x, 152, 0.8, h], 0, signal);
		}
	put(mark, PLAYHEAD, [playedTo, 152, 2, 0], 0, signal, 0);
	const whole = oneWave(152, 208, 3, waveX, (c) => (c < FIRST ? signal : song));
	put(whole, PLAYHEAD, [playedTo, 152, 2, 244], 0, signal);

	// ---- its tune, and before that the bars that gather into it, still apart

	const tune = nothing();
	const gathered = nothing();
	for (let c = 0; c < COLUMNS; c++) {
		const sung = noteOf(SUNG, ((c + 0.5) / COLUMNS) * 16);
		const w = sung.length * BEAT - 4;
		const y = SUNG_Y - sung.step * 13;
		for (let layer = 0; layer <= SONG; layer++) {
			put(tune, bar(layer, c), [sungX(sung.at) + w / 2, y, w, 9], 3, wave.vocals);
			// between two colours it is white, as a song is that hasn't come apart: every colour is an instrument
			put(gathered, bar(layer, c), [waveX(c), y, 3, 6], 1.5, song);
		}
	}

	// ---- its stems

	const again = oneWave(WHOLE_Y, 200, 2.6, laneX, () => song);
	put(again, PLAYHEAD, [LANES, WHOLE_Y, 2, 272], 0, signal);
	/** The same with a ground for each clip, not opened yet. */
	const closed = (pose: Pose) => {
		for (let s = 0; s < STEMS.length; s++)
			PARTS.forEach((_, p) => {
				const i = (GROUNDS + s * PARTS.length + p) * STRIDE;
				pose.set([partX(p), EVEN.y[s], 0], i);
				pose[i + 8] = 1;
			});
		return pose;
	};
	closed(again);

	const lanes = (at: typeof EVEN): Pose => {
		const pose = nothing(at);
		STEMS.forEach((stem, s) => {
			for (let p = 0; p < PARTS.length; p++)
				pose[(GROUNDS + s * PARTS.length + p) * STRIDE + 8] = 1;
			for (let c = 0; c < COLUMNS; c++) {
				const h = Math.max(1.5, loudness(stem, c) * (at.height - 6));
				put(pose, bar(s, c), [laneX(c), at.y[s], 2.6, h], 1.3, wave[stem]);
				// the song's own bars wait behind the one in the middle
				if (s === BASS) put(pose, bar(SONG, c), [laneX(c), at.y[s], 2.6, 0], 1.3, wave[stem], 0);
			}
		});
		return pose;
	};
	const parted = lanes(EVEN);
	put(parted, PLAYHEAD, [RIGHT, WHOLE_Y, 2, 272], 0, signal, 0);
	/** Where the playhead has come through. */
	const played = parted.slice();
	played[PLAYHEAD * STRIDE + 8] = 1;

	// ---- one clip, and other takes of it

	const lay = (pose: Pose, which: number, drawn: number, opacity: number) => {
		const y = TAKES_Y[which];
		const [left, w] = [partX(CHORUS), partWidth(CHORUS) * drawn];
		put(pose, TAKE_GROUNDS + which, [left + w / 2, y, w, TAKE_HEIGHT], 4, fill.bass);
		for (let c = FIRST; c < LAST; c++) {
			const h = drawn * Math.max(1.5, loudness('bass', c, which) * (TAKE_HEIGHT - 6));
			put(pose, takeBar(which, c), [laneX(c), y, 2.6, h], 1.3, wave.bass, opacity);
		}
	};
	/** The lanes with one clip framed; the others step back while it is worked on. */
	const framed = (pose: Pose, others: number) => {
		for (let shape = GROUNDS; shape < TAKE_BARS; shape++)
			if ((isGround(shape) || isBar(shape)) && !isClip(shape)) pose[shape * STRIDE + 8] *= others;
		pose[CHOSEN * STRIDE + 8] = 1;
		return pose;
	};
	const picked = framed(lanes(EVEN), 0.35);
	const [opened, tried, swapped] = [0, 1, 2].map((stage) => {
		const pose = framed(lanes(OPENED), stage < 2 ? 0.35 : 1);
		lay(pose, 0, 1, stage < 2 ? 1 : 0.55);
		lay(pose, 1, stage ? 1 : 0, stage < 2 ? 0.55 : 1);
		lay(pose, 2, stage ? 1 : 0, 0.55);
		if (stage === 2)
			for (let c = FIRST; c < LAST; c++)
				pose[bar(BASS, c) * STRIDE + 3] = Math.max(
					1.5,
					loudness('bass', c, 1) * (OPENED.height - 6)
				);
		return pose;
	});

	// ---- the hummed line: a thread, then what the voice does, its notes, and who plays them

	const pitch = (RIGHT - LANES) / COLUMNS;
	const x = (c: number) => LANES + (c + 0.5) * pitch;
	const at = (c: number) => ((c + 0.5) / COLUMNS) * HUM_LENGTH;
	/** Everything in one thin line: on the way from one thing to quite another. */
	const thread = nothing();
	const hummed = nothing();
	for (let c = 0; c < COLUMNS; c++) {
		const y = humming(at(c));
		// in a breath it waits, unseen, where the note before it was
		const place = rowY(y ?? noteOf(HUMMED, at(c)).step);
		for (let layer = 0; layer <= SONG; layer++) {
			put(thread, bar(layer, c), [x(c), rowY(3), pitch, 1.5], 0, song, 0.8);
			const box = [x(c), place, pitch, 4] as const;
			put(hummed, bar(layer, c), box, LINE, wave.recording, y === null ? 0 : 1);
		}
	}
	const quiet = thread.slice();
	for (let r = 0; r < ROLL_ROWS; r++)
		for (const pose of [quiet, hummed]) pose[(ROWS + r) * STRIDE + 8] = IN_KEY[r] ? 1 : 0.4;
	// what becomes the notes and the wave has its colour before it comes out from behind the voice
	const under = hummed.slice();
	for (const layer of [0, 1, 2, 3, 4])
		for (let c = 0; c < COLUMNS; c++) {
			const i = bar(layer, c) * STRIDE;
			under.set(layer === 1 ? note : wave.strings, i + 5);
			// notes are boxes from the start; the wave goes down as the line it was
			if (layer < 2) under[i + 4] = 0;
		}
	const noted = under.slice();
	for (let c = 0; c < COLUMNS; c++) {
		const { at: start, length, step } = noteOf(HUMMED, at(c));
		const w = (length / HUM_LENGTH) * (RIGHT - LANES) - 3;
		const middle = LANES + (start / HUM_LENGTH) * (RIGHT - LANES) + w / 2;
		// under the voice, which is drawn after them: one is the edge of the note, one what is in it
		put(noted, bar(0, c), [middle, rowY(step), w, 15], 3.5, wave.strings);
		put(noted, bar(1, c), [middle, rowY(step), w - 2, 13], 2.5, note);
		// and one of it lies down for the wave of who plays them
		for (const layer of [2, 3, 4])
			put(noted, bar(layer, c), [x(c), PERFORMED_Y, pitch, 1.5], 0, wave.strings);
	}
	const performed = noted.slice();
	put(performed, PERFORMED, [(LANES + RIGHT) / 2, PERFORMED_Y, RIGHT - LANES, 88], 5, fill.strings);
	for (let c = 0; c < COLUMNS; c++) {
		const sung = hummedAt(at(c));
		const into = sung ? (at(c) - sung.at) / sung.length : 0;
		const bow = sung ? Math.sin(0.35 + into * 2.5) * (0.72 + 0.28 * loudness('guitar', c + 60)) : 0;
		const box = [x(c), PERFORMED_Y, 2.6, Math.max(2, bow * 72)] as const;
		for (const layer of [2, 3, 4]) put(performed, bar(layer, c), box, 1.3, wave.strings);
	}

	// ---- the desk, and what leaves it

	/** With every fader down; the finished song isn't there before all of them are set. */
	const laid = nothing();
	const mixed = nothing();
	STEMS.forEach((stem, s) => {
		const down = SLOT.top + SLOT.height * (1 - DOWN);
		const set = SLOT.top + SLOT.height * (1 - SET_AT[s]);
		for (const [pose, y] of [
			[laid, down],
			[mixed, set]
		] as const) {
			pose[(SLOTS + s) * STRIDE + 8] = 1;
			put(pose, CAPS + s, [stripX(s), y, 32, 21], 4, inks.cap);
			put(pose, CAP_LINES + s, [stripX(s), y, 32, 3], 0, wave[stem]);
		}
		for (let c = 0; c < COLUMNS; c++) {
			const y = OUT.stems + s * OUT.pitch;
			// as high as its fader lets it be
			const h = Math.max(1.2, loudness(stem, c) * 24 * SET_AT[s]);
			put(laid, bar(s, c), [outX(c), y, 1.6, 1.2], 0.6, wave[stem]);
			put(mixed, bar(s, c), [outX(c), y, 1.6, h], 0.8, wave[stem]);
		}
	});
	for (let c = 0; c < COLUMNS; c++) {
		put(laid, bar(SONG, c), [outX(c), OUT.song, 1.6, 1.2], 0.6, song, 0);
		put(mixed, bar(SONG, c), [outX(c), OUT.song, 1.6, Math.max(2, together(c) * 108)], 0.8, song);
	}

	return {
		mark,
		whole,
		gathered,
		tune,
		again,
		played,
		parted,
		picked,
		opened,
		tried,
		swapped,
		thread,
		quiet,
		hummed,
		under,
		noted,
		performed,
		laid,
		mixed
	};
}

export type Poses = ReturnType<typeof posesIn>;

// ------------------------------------------------------------------------------ the story

const only =
	(which: (shape: number) => boolean, when: When): When =>
	(shape, x) =>
		which(shape) ? when(shape, x) : null;
const not = (which: (shape: number) => boolean) => (shape: number) => !which(shape);
const isHead = (shape: number) => shape === PLAYHEAD;
const still = (shape: number) => isGround(shape) || isHead(shape);
/** Is there, all at once. */
const AT_ONCE = sweep(0);

/** When the playhead of the third step sets off, and how long it takes, ms. */
export const RUN = { at: 850, ms: 1600 };
const overLanes = (ms: number, spread: number) => sweep(ms, spread, RIGHT - LANES, LANES);
/** The ground of a clip opens under the playhead as it comes by. */
const opens: When = (shape) => {
	const part = (shape - GROUNDS) % PARTS.length;
	const share = RUN.ms / (RIGHT - LANES);
	return isGround(shape) ? [(partX(part) - LANES) * share, partWidth(part) * share] : null;
};
/** When each take is made, one after the other, and when one is chosen, ms. */
export const MADE = [450, 750, 1200];
export const CHOICE = 1950;
const draws =
	(which: number, ms: number): When =>
	(shape, x) =>
		isTake(shape) && takeOf(shape) === which
			? shape < TAKE_BARS
				? [0, ms]
				: [((x - partX(CHORUS)) / partWidth(CHORUS)) * ms, 160]
			: null;
/** When the first fader goes up, how much later each next one, and how long it goes, ms. */
export const FADERS = { at: 700, each: 130, ms: 700 };
/** When the finished song comes out. */
export const FINISHED = 1900;
/** A fader and its stem go up together. */
const faded: When = (shape) => {
	const stem =
		shape >= CAPS && shape < PLAYHEAD
			? (shape - CAPS) % STEMS.length
			: isBar(shape)
				? Math.floor((shape - BARS) / COLUMNS)
				: SONG;
	return stem < SONG ? [stem * FADERS.each, FADERS.ms] : null;
};

export interface Telling {
	/** The picture its own moves begin in, for who comes from further away. */
	from: Pose;
	/** From the picture of the step before to that. */
	arrive: readonly Move[];
	/** What happens then: the last pose is the picture that stays. */
	moves: readonly Move[];
	/** From the picture of the step after it to this one. */
	back: readonly Move[];
}

/** What happens at each step. */
export const stepsIn = (p: Poses): readonly Telling[] => [
	{
		from: p.mark,
		arrive: [],
		moves: [
			// it opens to both sides, the outermost bars ahead
			{
				to: p.whole,
				at: 420,
				when: only(not(isHead), (_, x) => [
					300 * (1 - Math.abs(x - MIDDLE) / (RIGHT - MIDDLE)),
					1000
				])
			},
			{ to: p.whole, at: 1200, when: only(isHead, sweep(600)) }
		],
		back: [
			{ to: p.gathered, at: 0, when: only(not(isHead), sweep(200)) },
			{ to: p.mark, at: 0, when: only(isHead, AT_ONCE) },
			{ to: p.whole, at: 170, when: sweep(520) }
		]
	},
	{
		from: p.gathered,
		arrive: [{ to: p.gathered, at: 0, when: sweep(600, 450) }],
		moves: [{ to: p.tune, at: 700, when: sweep(450, 500) }],
		back: [
			{ to: p.again, at: 0, when: only(not(still), sweep(260)) },
			{ to: p.gathered, at: 0, when: only(still, sweep(200)) },
			{ to: p.gathered, at: 200, when: only(not(still), sweep(260)) },
			{ to: p.tune, at: 430, when: only(not(still), sweep(380)) }
		]
	},
	{
		from: p.again,
		arrive: [
			{ to: p.gathered, at: 0, when: only(not(isGround), sweep(260)) },
			{ to: p.again, at: 190, when: only(not(still), sweep(600, 120)) },
			{ to: p.again, at: 190, when: only(isGround, AT_ONCE) },
			{ to: p.again, at: 500, when: only(isHead, sweep(350)) }
		],
		moves: [
			{ to: p.played, at: RUN.at, when: only(isHead, sweep(RUN.ms)), even: true },
			{ to: p.played, at: RUN.at, when: opens, even: true },
			{ to: p.played, at: RUN.at, when: only(isBar, overLanes(600, RUN.ms)) },
			{ to: p.parted, at: RUN.at + RUN.ms, when: only(isHead, sweep(250)) }
		],
		back: [{ to: p.parted, at: 0, when: sweep(560) }]
	},
	{
		from: p.parted,
		arrive: [],
		moves: [
			{ to: p.picked, at: 0, when: sweep(420) },
			{ to: p.opened, at: MADE[0], when: only(not(isTake), sweep(500)) },
			// the take there is comes out from under its lane; the others have their places, and are empty
			{ to: p.opened, at: MADE[0], when: only((s) => isTake(s) && !takeOf(s), sweep(500)) },
			{ to: p.opened, at: MADE[0], when: only((s) => isTake(s) && takeOf(s) > 0, AT_ONCE) },
			{ to: p.tried, at: MADE[1], when: draws(1, 420), even: true },
			{ to: p.tried, at: MADE[2], when: draws(2, 420), even: true },
			{ to: p.swapped, at: CHOICE, when: only(isTake, sweep(300)) },
			{
				to: p.swapped,
				at: CHOICE + 100,
				when: only(isClip, (_, x) => [((x - partX(CHORUS)) / partWidth(CHORUS)) * 260, 420])
			},
			{ to: p.swapped, at: CHOICE + 900, when: only(not(isClip), sweep(500)) }
		],
		back: [
			{ to: p.thread, at: 0, when: sweep(260) },
			{ to: p.swapped, at: 210, when: sweep(480) }
		]
	},
	{
		from: p.quiet,
		arrive: [{ to: p.quiet, at: 0, when: sweep(500) }],
		moves: [
			{ to: p.hummed, at: 450, when: sweep(300, 1250) },
			{ to: p.under, at: 2000, when: AT_ONCE },
			{ to: p.noted, at: 2000, when: sweep(550, 350) },
			{ to: p.performed, at: 2550, when: sweep(700, 500) }
		],
		back: [
			{ to: p.quiet, at: 0, when: sweep(260) },
			{ to: p.performed, at: 220, when: sweep(480) }
		]
	},
	{
		from: p.laid,
		arrive: [
			{ to: p.thread, at: 0, when: sweep(300) },
			{ to: p.laid, at: 230, when: sweep(480) }
		],
		moves: [
			{ to: p.mixed, at: FADERS.at, when: faded },
			{
				to: p.mixed,
				at: FINISHED,
				when: only(
					(shape) => shape >= bar(SONG, 0) && shape < TAKE_BARS,
					sweep(300, 700, RIGHT - OUT.x, OUT.x)
				)
			}
		],
		back: []
	}
];

/** The picture that stays. */
export const restOf = ({ moves }: Telling): Pose => moves[moves.length - 1].to;

/** The steps whose picture has the signs of the stems. */
export const hasSigns = (step: number): boolean => step === 2 || step === 3 || step === 5;

/** Where each stands: at its lane, then under its fader. Where they are away, where they will come. */
export function signAt(step: number, stem: number): readonly [number, number] {
	if (step > 3) return [stripX(stem), SIGN_Y];
	return [LEFT + 10, (step === 3 ? OPENED : EVEN).y[stem]];
}
