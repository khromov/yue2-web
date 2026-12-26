// Levels and places in the stereo picture as words, in the language shown.

import { fixed } from '../../../i18n/i18n.svelte';
import { kitTexts } from '../../i18n/kit';
import { SILENCE } from './taper';

const { t } = kitTexts;

/** "−6.0", "+2.0", "0.0", "−∞" */
export function dbShort(db: number): string {
	if (!(db > SILENCE)) return '−∞';
	const text = fixed(Math.abs(db), 1);
	return Math.abs(db) < 0.05 ? text : `${db < 0 ? '−' : '+'}${text}`;
}

/** The same said aloud: "−6.0 dB", "silent". */
export function dbSpoken(db: number): string {
	return db > SILENCE ? t('level.value', { db: dbShort(db) }) : t('level.silent');
}

const share = (pan: number) => Math.round(Math.abs(pan) * 100);

/** "C", "L30", "R100" */
export function panShort(pan: number): string {
	const amount = String(share(pan));
	if (amount === '0') return t('pan.shortCentre');
	return pan < 0 ? t('pan.shortLeft', { amount }) : t('pan.shortRight', { amount });
}

/** "centre", "30 % left" */
export function panSpoken(pan: number): string {
	const amount = String(share(pan));
	if (amount === '0') return t('pan.centre');
	return pan < 0 ? t('pan.left', { amount }) : t('pan.right', { amount });
}
