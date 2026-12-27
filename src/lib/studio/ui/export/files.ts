// The files that need no making first, and what every file is called: after the song.

import { exportMidi, type AudioFormat } from '../../audio/export';
import { exportTexts } from '../../i18n/export';
import { wholeSong, type Run } from '../../make/jobs';
import type { Project } from '../../model';
import { PROJECT_FILE_EXTENSION } from '../../store/file';
import { voiceChords } from '../../theory/voicing';
import type { SoundKind } from './kinds';
import { lyricsText, type LyricsStyle } from './lyrics-text';
import { sectionNames, songName } from '../shared/names';
import { fileName, onlyRun, partName, withNames } from './parts';

const ENDINGS: Record<AudioFormat, string> = { wav16: '.wav', wav24: '.wav', mp3: '.mp3' };

export function soundName(p: Project, run: Run, kind: SoundKind, format: AudioFormat): string {
	const { t } = exportTexts;
	return kind === 'mix'
		? fileName(songName(p), [partName(p, run)], ENDINGS[format])
		: fileName(songName(p), [partName(p, run), t('file.stems')], '.zip');
}
export const midiName = (p: Project, run: Run): string =>
	fileName(songName(p), [partName(p, run)], '.mid');
export const lyricsName = (p: Project, run: Run): string =>
	fileName(songName(p), [partName(p, run), exportTexts.t('file.lyrics')], '.txt');
export const projectName = (p: Project): string =>
	fileName(songName(p), [], PROJECT_FILE_EXTENSION);

export function midiFile(p: Project, run: Run): Promise<Blob> {
	const part = onlyRun(withNames(p), run);
	const chords = part.sections.flatMap((s) => s.chords.map((c) => c.chord)).filter(Boolean);
	// one hand's way through the whole song; a chord that comes again is played as it was before
	const voicings = voiceChords(chords);
	const played = new Map<string, readonly number[]>();
	chords.forEach((chord, i) => {
		const v = voicings[i];
		if (v && !played.has(chord)) played.set(chord, [v.bass, ...v.notes]);
	});
	const all = sectionNames(p.sections);
	const names = all.slice(Math.max(0, run.first), run.last + 1);
	return exportMidi(
		{ ...part, name: songName(p) },
		{ voice: (chord) => played.get(chord) ?? [], sectionName: (_, i) => names[i] }
	);
}

/** As the file has it, for showing it first. */
export function lyricsOf(p: Project, run: Run, style: LyricsStyle): string {
	const { first, last } = p.sections.length ? run : wholeSong(p);
	const sections = p.sections.slice(first, last + 1);
	const names = sectionNames(p.sections).slice(first, last + 1);
	const about = `${p.key} · ${p.tempo} BPM · ${p.meter.beats}/${p.meter.unit}`;
	return lyricsText(
		{ sections, meter: p.meter },
		style,
		names,
		style === 'chords' ? [songName(p), about] : [songName(p)]
	);
}
