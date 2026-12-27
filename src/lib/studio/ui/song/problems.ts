// What of the song is worth a look before it is made, in words and in the order of the song: chords
// and tunes that can't be written as they are, and words there is no time for.

import type { LyricsReport } from '../../lyrics/meter';
import { songTexts } from '../../i18n/song';
import type { Project } from '../../model';
import { levelOf, type Problem, type ProblemCode } from '../../theory/check';
import { prettyChord } from '../../theory/chords';
import { sectionName } from '../shared/names';
import { verdictOf } from './gutter';

export interface Matter {
	/** Which section; null: the song as a whole, and `field` says where. */
	section: number | null;
	field?: 'style' | 'tempo';
	/** Where in it, in beats; null: all of it. */
	beat: number | null;
	text: string;
	/** Something will be left out or taken for another; else it is a hint. */
	serious: boolean;
}

/** Those a section can have; the others are of the whole song or of scores as text. */
const SAID = [
	'section-bars',
	'chords-short',
	'chords-long',
	'note-outside',
	'notes-overlap'
] as const satisfies readonly ProblemCode[];

export function mattersOf(
	{ sections, style }: Pick<Project, 'sections' | 'style'>,
	problems: readonly Problem[],
	lyrics: LyricsReport
): Matter[] {
	const { t } = songTexts;
	const out: Matter[] = [];
	if (!style.trim())
		out.push({
			section: null,
			field: 'style',
			beat: null,
			text: t('problem.style'),
			serious: false
		});
	const said = new Set<string>();
	for (const p of problems) {
		const section = p.section ?? null;
		// a tune with twenty notes too close together is one thing to look at
		const once = `${p.code} ${section} ${p.params.chord ?? ''}`;
		if (said.has(once)) continue;
		const name = section === null ? '' : sectionName(sections, section);
		let text: string | null = null;
		if (p.code === 'chord-unknown') {
			const chord = String(p.params.chord);
			text = p.params.nearest
				? t('problem.chord-near', { name, chord, nearest: prettyChord(String(p.params.nearest)) })
				: t('problem.chord-lost', { name, chord });
		} else {
			const code = SAID.find((c) => c === p.code);
			if (p.code === 'tempo') text = t('problem.tempo');
			else if (code) text = t(`problem.${code}`, { name });
		}
		// no sections: the key itself says so
		if (text === null) continue;
		said.add(once);
		out.push({
			section,
			...(p.code === 'tempo' && { field: 'tempo' as const }),
			beat: p.beat ?? null,
			text,
			serious: levelOf(p) === 'error'
		});
	}
	lyrics.sections.forEach(({ fit }, section) => {
		if (!fit || verdictOf(fit).code !== 'too-much') return;
		const name = sectionName(sections, section);
		out.push({ section, beat: null, text: t('problem.words', { name }), serious: false });
	});
	return out.sort((a, b) => (a.section ?? -1) - (b.section ?? -1));
}
