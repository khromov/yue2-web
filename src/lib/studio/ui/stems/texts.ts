// The words for what the timeline's own files know as codes and numbers.

import { formatDate, locale } from '../../../i18n/i18n.svelte';
import type { StaleReason } from '../../make/stale';
import type { Clip, Project, Take } from '../../model';
import { staleText } from '../../state/texts';
import { instrumentId } from '../../audio/instruments';
import { commonTexts } from '../../i18n/common';
import { stemsTexts } from '../../i18n/stems';
import { sectionName } from '../shared/names';
import { barsOf, type PlacedClip } from './placed';

const { t } = stemsTexts;

/** Its place among a clip's takes, from 1; 0: silence. */
export const takeNumber = (clip: Pick<Clip, 'takes'>, id: string | null): number =>
	clip.takes.findIndex((x) => x.id === id) + 1;

/** "Bass, Chorus 2"; one that belongs to no section by its bars: "Bass, bars 6 to 13". */
export function clipPlace(
	track: string,
	placed: Pick<PlacedClip, 'clip' | 'from' | 'to'>,
	{ sections, meter }: Pick<Project, 'sections' | 'meter'>
): string {
	const at = sections.findIndex((s) => s.id === placed.clip.sectionId);
	const bars = barsOf(meter, placed);
	const where =
		at >= 0
			? sectionName(sections, at)
			: bars.from === bars.to
				? t('at.bar', { bar: bars.from })
				: t('clip.bars', bars);
	return `${track}, ${where}`;
}

/** "chords, tune and lyrics" */
export const reasonsText = (reasons: readonly StaleReason[]): string =>
	new Intl.ListFormat(locale(), { type: 'conjunction' }).format(reasons.map(staleText));

/** "14:32" or "2:32 PM" today, "23 Dec" before. */
export function whenText(time: number, now = Date.now()): string {
	const day = (ms: number) => new Date(ms).toDateString();
	return day(time) === day(now)
		? formatDate(time, { hour: 'numeric', minute: '2-digit' })
		: formatDate(time, { day: 'numeric', month: 'short' });
}

/** Where a take is from. */
export function originText({ origin: o }: Pick<Take, 'origin'>): string {
	switch (o.type) {
		case 'split':
			return t('origin.split');
		case 'solo':
			return t('origin.solo');
		case 'recording':
			return t('origin.recording');
		case 'import':
			return o.name || t('origin.import');
		case 'midi':
			return t('origin.midi', {
				instrument: commonTexts.t(`instrument.${instrumentId(o.instrument)}`)
			});
	}
}
