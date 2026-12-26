// What of the studio's frame is open, and what it says to screen readers.

import { tick } from 'svelte';
import type { ErrorCode, WayOut } from '../../state/errors';
import type { Refusal } from '../../state/orders';
import { studio } from '../../state/studio.svelte';
import { shellTexts } from '../../i18n/shell';
import { toasts } from '../kit/toast-list.svelte';
import { groupFor, openSettings } from '../settings/go.svelte';

export const frame = $state({
	/** The dialog with all songs, for opening and deleting them. */
	songs: false,
	/** The list of what is being made. */
	queue: false,
	/** The keyboard shortcuts. */
	keys: false,
	/** The introduction (Introduce.svelte). */
	intro: false,
	/** The page was opened by a link to a song that isn't here; it was told of (news.svelte.ts). */
	linkGone: false,
	/** Last thing said to screen readers alone. */
	said: ''
});

export const openSongs = () => (frame.songs = true);
export const openQueue = () => (frame.queue = true);
export const openKeys = () => (frame.keys = true);

/** The introduction again. From the list of keys: that one goes first, so that the focus finds its way back. */
export async function openIntro() {
	frame.keys = false;
	await tick();
	frame.intro = true;
}

/** For what the eye sees by itself: a loop switched by a key, a section moved. */
export function say(text: string) {
	// the same words again are news only when they change
	frame.said = frame.said === text ? `${text}\u00a0` : text;
}

/**
 * What the ways out of an error do. `again` is what "Try again" means there, `code` what went wrong:
 * Settings open where that can be helped.
 */
export function takeWay(way: WayOut, again: () => unknown, code?: ErrorCode | Refusal | null) {
	switch (way) {
		case 'retry':
			return void again();
		case 'settings':
			frame.queue = false;
			return openSettings(groupFor(code));
		case 'free-space':
			frame.queue = false;
			return openSettings('storage');
		case 'copy':
			return void saveCopy();
	}
}

/** The song as it is here, as one of its own: for when another tab has the song. */
export async function saveCopy() {
	if (await studio.library.saveCopy())
		toasts.show({ text: () => shellTexts.t('copied'), key: 'library' });
}

export const isRecording = () => studio.intake.recording === 'recording';

/** The space bar and the play key. A recording has an end of its own, which places it. */
export function playOrStop() {
	void (isRecording() ? studio.intake.stop() : studio.transport.toggle());
}

/** To a beat of the song; not under a recording, whose place is where it began. */
export function goTo(beat: number) {
	if (!isRecording()) studio.transport.seek(beat);
}

export function playFrom(sectionId: string) {
	if (!isRecording()) void studio.transport.playSection(sectionId);
}

const LOOPS = ['off', 'section', 'song'] as const;

/** off, the section, the whole song, off … */
export function nextLoop() {
	const { transport } = studio;
	if (isRecording()) return;
	const next = LOOPS[(LOOPS.indexOf(transport.loop) + 1) % LOOPS.length];
	transport.setLoop(next);
	say(shellTexts.t(`loop.${transport.loop}`));
}

/** To the start of the loop or the song, playing or not. */
export function toStart() {
	goTo(studio.transport.loopRange?.from ?? 0);
}
