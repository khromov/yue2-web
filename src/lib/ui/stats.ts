import type { Take } from './takes-db';

export interface TakeStats {
	scoreTokS?: number;
	musicMsPerStep?: number;
	musicStreams: number;
	prefillTokS?: number;
	soundSecPerEval?: number;
	decodeSecPerMin?: number;
	totalSec: number;
	realtime: number;
}

export function statsOf(t: Take): TakeStats {
	const s = t.timings;
	const r = t.request;
	const lyrics = r.cfgLyrics ?? r.cfgScale;
	const streams = r.cfgScale === 1 && lyrics === r.cfgScale ? 1 : lyrics !== r.cfgScale ? 3 : 2;
	const decodeTok = (x?: { ms: number; units?: number; prefillMs?: number }) =>
		x && x.units ? x.units / ((x.ms - (x.prefillMs ?? 0)) / 1000) : undefined;
	const prefill = [s.score, s.music].filter((x) => x?.prefillTokens && x.prefillMs);
	const prefillTok = prefill.reduce((a, x) => a + (x!.prefillTokens ?? 0), 0);
	const prefillMs = prefill.reduce((a, x) => a + (x!.prefillMs ?? 0), 0);
	return {
		scoreTokS: decodeTok(s.score),
		musicMsPerStep: s.music?.units
			? (s.music.ms - (s.music.prefillMs ?? 0)) / s.music.units
			: undefined,
		musicStreams: streams,
		prefillTokS: prefillMs ? prefillTok / (prefillMs / 1000) : undefined,
		soundSecPerEval: s.sound?.units ? s.sound.ms / 1000 / s.sound.units : undefined,
		decodeSecPerMin: s.decode ? s.decode.ms / 1000 / (t.seconds / 60) : undefined,
		totalSec: t.totalMs / 1000,
		realtime: t.totalMs / 1000 / Math.max(t.seconds, 0.001)
	};
}
