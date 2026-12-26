// The studio's settings: where songs are made and with what, how finely, how many takes a press
// makes, and what the transport and the recorder start with. Stored in localStorage as what differs from the
// defaults (ui/settings.ts), so that whoever left one alone gets a later version's better one.
// Everything read back is checked: it may be old, or anything.

import { DEFAULT_ENGINE, ENGINES } from '../../engines';
import { defaultSelection, mergeSettings, settingsDiff, validSelection } from '../../ui/settings';
import type { BackendId, ModelFamily } from '../../yue2/backend';
import type { Selection } from '../../yue2/pipeline';
import { PRESETS } from '../../yue2/request';
import { validateSampling, type SamplingParams } from '../../yue2/sampling';
import { SOLVERS, type Solver } from '../../yue2/solver';
import type { InstrumentId } from '../audio/instruments';
import { PATTERNS, type Pattern } from '../audio/patterns';
import type { PlaceId } from '../engine/types';
import type { Strength } from '../model';
import type { Seeds } from '../make/jobs';
import type { BaseRequest } from '../make/request';
import { SPLITTER_IDS, type SplitterId } from '../separation/catalog';
import type { Way } from '../voice/types';

export const SETTINGS_KEY = 'yue2.studio.settings';
/** The project that was open last. */
export const LAST_PROJECT_KEY = 'yue2.studio.project';

/** Chords, bass and drums of the app: where no band plays yet, everywhere, or nowhere. */
export const GUIDE_MODES = ['auto', 'on', 'off'] as const;
export type GuideMode = (typeof GUIDE_MODES)[number];

/** How the words are read aloud: on the beat and near the chord, or on the tune (voice/types.ts). */
export const WAYS = ['read', 'sing'] as const satisfies readonly Way[];
/** Until the person has chosen. */
export const USUAL_WAY: Way = 'read';
/** dB, against how loud it is meant to be. */
export const VOICE_LEVELS = [-24, 9] as const;

/** Words read aloud where nobody sings them yet (reader.svelte.ts). */
export interface VoiceSettings {
	on: boolean;
	way: Way;
	level: number;
}

/** What chords can be played on: the instruments that hold several notes. */
export const CHORD_SOUNDS = [
	'electric-piano',
	'piano',
	'guitar',
	'pad',
	'strings'
] as const satisfies readonly InstrumentId[];
export type ChordSound = (typeof CHORD_SOUNDS)[number];

/** How the music is drawn. Its length isn't here: the studio works that out from the bars. */
export type Sampling = Pick<
	SamplingParams,
	'temperature' | 'topP' | 'topK' | 'repetitionPenalty' | 'penaltyWindow'
>;

export interface StudioSettings {
	/** auto: the server on this machine that serves the page, else this browser. */
	place: PlaceId | 'auto';
	selection: Selection;
	/** What splits a song into stems. */
	splitter: SplitterId;
	/** Steps the sound is painted in. */
	steps: number;
	fast: boolean;
	solver: Solver;
	sampling: Sampling;
	/** The seed of a press's first take, the next ones counting on; null: each draws its own. */
	seed: number | null;
	/** What a new project starts with. */
	strength: Strength;
	/** Takes one press makes. */
	takes: { song: number; sections: number; stem: number };
	/** A stem made alone keeps only what the splitter takes for its instrument. */
	clean: boolean;
	/** The instruments of the app under what is there. */
	guide: GuideMode;
	/** What chords are played on, wherever they are heard, and how. */
	chords: { sound: ChordSound; pattern: Pattern };
	metronome: { on: boolean; level: number };
	voice: VoiceSettings;
	/** Bars clicked before a recording, and bars of the song heard before it. */
	countIn: number;
	preRoll: number;
	/** The input used last, and whether it is heard through the app. */
	input: { deviceId: string; monitor: boolean };
	/** Seconds measured for each input. A list, as its keys are nobody's defaults. */
	latencies: { deviceId: string; seconds: number }[];
}

type Range = readonly [least: number, most: number];

export const TAKES_RANGE = [1, 8] as const;
export const STEPS_RANGE = [8, 100] as const;
/**
 * The dials. Measured (docs/STUDIO.md): words understood go from 10 % at 0 to 81 % at 1.6, and at 4
 * the band begins to vanish; a style pulled at 1.6 loses the song's form.
 */
export const STRENGTH_RANGE = { style: [1, 4], lyrics: [0, 3] } as const;

/** What the page's controls can give: narrower than what the engine takes, which is any mess. */
export const SAMPLING_RANGE = {
	temperature: [0.1, 2],
	topP: [0.1, 1],
	topK: [1, 1000],
	repetitionPenalty: [1, 2],
	penaltyWindow: [1, 100]
} as const satisfies Record<keyof Sampling, Range>;

const USUAL = PRESETS[0].values;

/** The strengths a song is made with unless told: the authors' own (yue2/request.ts). */
export const USUAL_STRENGTH: Strength = {
	style: USUAL.cfgScale,
	lyrics: USUAL.cfgLyrics ?? USUAL.cfgScale
};

export function defaultStudioSettings(): StudioSettings {
	const { temperature, topP, topK, repetitionPenalty, penaltyWindow } = USUAL.semanticSampling;
	return {
		place: 'auto',
		selection: defaultSelection(),
		splitter: 'bs-roformer-sw',
		steps: USUAL.steps,
		fast: true,
		solver: USUAL.solver,
		sampling: { temperature, topP, topK, repetitionPenalty, penaltyWindow },
		seed: null,
		strength: { ...USUAL_STRENGTH },
		takes: { song: 1, sections: 2, stem: 4 },
		clean: false,
		guide: 'auto',
		chords: { sound: 'electric-piano', pattern: 'block' },
		metronome: { on: false, level: 0.7 },
		voice: { on: false, way: USUAL_WAY, level: 0 },
		countIn: 1,
		preRoll: 0,
		input: { deviceId: '', monitor: false },
		latencies: []
	};
}

/** Whether a number is one a dial can have. */
const within = (v: unknown, [least, most]: Range): v is number =>
	typeof v === 'number' && v >= least && v <= most;
const whole = (v: unknown, range: Range): v is number => within(v, range) && Number.isInteger(v);
const oneOf = <T extends string>(v: unknown, all: readonly T[]): v is T =>
	all.some((known) => known === v);

export function clampTo(value: number, [least, most]: Range): number {
	return Number.isFinite(value) ? Math.min(most, Math.max(least, value)) : least;
}

export const isSeed = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

function checkedSampling(s: Sampling, d: Sampling): Sampling {
	const sampling = { ...d };
	for (const key of Object.keys(sampling) as (keyof Sampling)[]) {
		const alone = { ...USUAL.semanticSampling, [key]: s[key] };
		if (within(s[key], SAMPLING_RANGE[key]) && !validateSampling(alone, '')) sampling[key] = s[key];
	}
	return sampling;
}

/** Any settings with each field that can't be replaced by its default. */
export function checkedSettings(s: StudioSettings, d = defaultStudioSettings()): StudioSettings {
	const takes = (kind: keyof StudioSettings['takes']) =>
		whole(s.takes[kind], TAKES_RANGE) ? s.takes[kind] : d.takes[kind];
	return {
		place: oneOf(s.place, ['auto', 'browser', 'server']) ? s.place : d.place,
		selection: fittingSelection(validSelection(s.selection, d.selection)),
		splitter: oneOf(s.splitter, SPLITTER_IDS) ? s.splitter : d.splitter,
		steps: whole(s.steps, STEPS_RANGE) ? s.steps : d.steps,
		fast: typeof s.fast === 'boolean' ? s.fast : d.fast,
		solver: SOLVERS.some((known) => known.id === s.solver) ? s.solver : d.solver,
		sampling: checkedSampling(s.sampling, d.sampling),
		seed: isSeed(s.seed) ? s.seed : null,
		strength: {
			style: within(s.strength.style, STRENGTH_RANGE.style) ? s.strength.style : d.strength.style,
			lyrics: within(s.strength.lyrics, STRENGTH_RANGE.lyrics)
				? s.strength.lyrics
				: d.strength.lyrics
		},
		takes: { song: takes('song'), sections: takes('sections'), stem: takes('stem') },
		clean: typeof s.clean === 'boolean' ? s.clean : d.clean,
		guide: oneOf(s.guide, GUIDE_MODES) ? s.guide : d.guide,
		chords: {
			sound: oneOf(s.chords.sound, CHORD_SOUNDS) ? s.chords.sound : d.chords.sound,
			pattern: oneOf(s.chords.pattern, PATTERNS) ? s.chords.pattern : d.chords.pattern
		},
		metronome: {
			on: typeof s.metronome.on === 'boolean' ? s.metronome.on : d.metronome.on,
			level: within(s.metronome.level, [0, 1]) ? s.metronome.level : d.metronome.level
		},
		voice: {
			on: typeof s.voice.on === 'boolean' ? s.voice.on : d.voice.on,
			way: oneOf(s.voice.way, WAYS) ? s.voice.way : d.voice.way,
			level: within(s.voice.level, VOICE_LEVELS) ? s.voice.level : d.voice.level
		},
		countIn: whole(s.countIn, [0, 4]) ? s.countIn : d.countIn,
		preRoll: whole(s.preRoll, [0, 8]) ? s.preRoll : d.preRoll,
		input: {
			deviceId: typeof s.input.deviceId === 'string' ? s.input.deviceId : d.input.deviceId,
			monitor: typeof s.input.monitor === 'boolean' ? s.input.monitor : d.input.monitor
		},
		latencies: (Array.isArray(s.latencies) ? s.latencies : []).filter(
			(l: unknown): l is StudioSettings['latencies'][number] =>
				typeof l === 'object' &&
				l !== null &&
				'deviceId' in l &&
				typeof l.deviceId === 'string' &&
				'seconds' in l &&
				within(l.seconds, [0, 1])
		)
	};
}

/** Settings from storage; null or rubbish: the defaults. */
export function readSettings(stored: string | null): StudioSettings {
	const d = defaultStudioSettings();
	try {
		return stored ? checkedSettings(mergeSettings(d, JSON.parse(stored)), d) : d;
	} catch {
		return d;
	}
}

/** What to store; null: nothing differs from the defaults. */
export function writeSettings(s: StudioSettings): string | null {
	const diff = settingsDiff(s, defaultStudioSettings());
	return diff === undefined ? null : JSON.stringify(diff);
}

// ------------------------------------------------------------------------------------ models

const pick = <T extends { id: string; default?: boolean }>(list: readonly T[], id: string) =>
	list.find((o) => o.id === id) ?? list.find((o) => o.default) ?? list[0];

/** The weights and the decoder an engine has for a model: those asked for, else its own choice. */
export function fittingSelection(s: Selection): Selection {
	const engine: BackendId = ENGINES[s.engine]?.decoders.length ? s.engine : DEFAULT_ENGINE;
	const { models, decoders } = ENGINES[engine];
	const model = models[s.model]?.length
		? s.model
		: (Object.keys(models) as ModelFamily[]).find((m) => models[m]?.length)!;
	return {
		engine,
		model,
		weights: pick(models[model]!, s.weights).id,
		decoder: pick(decoders, s.decoder).id
	};
}

/** The stand-in engine for ?mock, whatever the settings say, on the same model. */
export const mockSelection = (s: Selection): Selection =>
	fittingSelection({ ...s, engine: 'mock' });

/** What of the settings every request carries (make/request.ts puts the length in). */
export const baseRequest = ({ steps, fast, solver, sampling }: StudioSettings) =>
	({
		steps,
		fast,
		solver,
		semanticSampling: { ...USUAL.semanticSampling, ...sampling }
	}) satisfies BaseRequest;

/**
 * Seeds for the takes of one press: with one kept, the same press on the same song gives the same
 * takes again. undefined: they are drawn (make/jobs.ts).
 */
export function seedsFor({ seed }: Pick<StudioSettings, 'seed'>, takes: number): Seeds['seeds'] {
	if (seed === null) return undefined;
	return Array.from({ length: takes }, (_, i) => {
		const own = (seed + i) % Number.MAX_SAFE_INTEGER;
		return { lmSeed: own, seed: own };
	});
}

/**
 * Where the next song is made. A server that the page didn't come from is offered and never chosen
 * by itself: what is written in the studio stays here until the person says otherwise.
 */
export function placeOf(
	wish: StudioSettings['place'],
	server: { offered: boolean; own: boolean }
): PlaceId {
	if (!server.offered) return 'browser';
	return wish === 'auto' ? (server.own ? 'server' : 'browser') : wish;
}

/** The delay measured for an input; null: none was. */
export const latencyOf = (s: StudioSettings, deviceId: string): number | null =>
	s.latencies.find((l) => l.deviceId === deviceId)?.seconds ?? null;

export function withLatency(
	s: StudioSettings,
	deviceId: string,
	seconds: number | null
): StudioSettings {
	const others = s.latencies.filter((l) => l.deviceId !== deviceId);
	return {
		...s,
		latencies: seconds === null ? others : [...others, { deviceId, seconds }].slice(-20)
	};
}
