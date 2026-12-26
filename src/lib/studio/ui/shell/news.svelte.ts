// What happened, told once: a job that is over, and what went wrong with playing, opening or a file.
// Where it can be seen anyway (the list of jobs is open, the dialog of songs) nothing is said.

import { tick, untrack } from 'svelte';
import { commonTexts } from '../../i18n/common';
import { shellTexts } from '../../i18n/shell';
import { soloTakes, songToHear } from '../../make/takes';
import type { StudioError } from '../../state/errors';
import { covers, type StudioJob } from '../../state/queue.svelte';
import { studio } from '../../state/studio.svelte';
import { errorText, wayText } from '../../state/texts';
import { toasts, type ToastOptions } from '../kit/toast-list.svelte';
import { frame, openQueue, takeWay } from './frame.svelte';
import { hasNoPlace, newsText, noPlaceText } from '../shared/jobs';

const { t } = shellTexts;
const { intake, library, queue, transport, view } = studio;

/** Hears what a job made, in its place in the song and without choosing it. */
function hear(job: StudioJob) {
	const p = studio.project;
	const songId = songToHear(p, job.songIds);
	if (!songId) return;
	const on = soloTakes(p, songId);
	// its clip was moved out of the section it was made for: heard where it stands
	const away = on.length && !soloTakes(p, songId, job.sectionIds).length;
	if (away) void transport.listen({ type: 'take', takeId: on[0].take.id, alone: false });
	else void transport.listen({ type: 'song', songId, sectionIds: job.sectionIds });
}

// eslint-disable-next-line svelte/prefer-svelte-reactivity -- looked through when the song changes
const placeless = new Set<StudioJob>();

/** Made for sections that were deleted meanwhile: said with the way to have both back. */
function tellNoPlace(job: StudioJob) {
	placeless.add(job);
	const was = studio.lastWith(job.sectionIds);
	const count = was?.sections.filter((s) => job.sectionIds.includes(s.id)).length ?? 0;
	toasts.show({
		text: () => noPlaceText(job, was),
		tone: 'warning',
		seconds: null,
		action: was
			? {
					label: () => t('news.bringBack', { count }),
					run: () => {
						if (job.projectId === studio.project.id) studio.edits.bringBack(was, job.sectionIds);
					}
				}
			: undefined,
		key: job.id
	});
}

/** Worked out when it is shown and when it is pressed: another song may have been opened since. */
function actionOf(job: StudioJob): ToastOptions['action'] {
	if (job.status === 'failed') return { label: () => t('queue.open'), run: openQueue };
	const isHere = () => job.projectId === studio.project.id;
	const split = job.kind === 'split';
	if (!job.songIds.length && !split && isHere()) return undefined;
	return {
		label: () => t(!isHere() ? 'news.openSong' : split ? 'queue.open' : 'news.listen'),
		run: () => {
			if (!isHere()) void library.open(job.projectId);
			else if (split) view.setTab('stems');
			else hear(job);
		}
	};
}

/** Jobs whose failing was told. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- looked through when the queue changes
const told = new Set<StudioJob>();

function tellOver(job: StudioJob) {
	// the list of jobs has no word of it
	if (hasNoPlace(job, studio.project)) return tellNoPlace(job);
	if (frame.queue) return;
	const said = newsText(job, studio.project);
	if (said === null) return;
	if (job.status === 'failed') told.add(job);
	toasts.show({
		text: () => newsText(job, studio.project) ?? said,
		tone: job.status === 'failed' ? 'error' : 'news',
		// time enough to come back to the page and press it
		seconds: job.status === 'failed' ? null : 12,
		action: actionOf(job),
		key: job.id
	});
}

function tellProblem(error: StudioError, key: string, again?: () => unknown) {
	const way = error.ways.find((w) => w !== 'retry' || again);
	toasts.show({
		text: () => errorText(error),
		tone: 'error',
		action: way && {
			label: () => wayText(way),
			run: () => takeWay(way, again ?? (() => {}), error.code)
		},
		key
	});
}

/** Steps that only took something out of what is heard: it stays in its lists, and that is worth saying. */
const TAKEN_OUT: Partial<Record<string, 'undone.record' | 'undone.made'>> = {
	record: 'undone.record',
	'made.song': 'undone.made',
	'made.sections': 'undone.made',
	'made.stem': 'undone.made'
};

/** What the message about it offers to redo. */
let takenOut = $state<string | null>(null);

/** Undo, by its key or the keyboard. */
export function undoStep() {
	const label = studio.undoLabel;
	const said = label === null ? undefined : TAKEN_OUT[label];
	if (!studio.undo() || !said) return;
	takenOut = label;
	toasts.show({
		text: () => t(said),
		action: { label: () => t(`${said}Back`), run: () => studio.redo() },
		seconds: 14,
		key: 'undone'
	});
}

/** Call it while the frame's component is being made. */
export function tellNews() {
	// another step since: its key would bring back something else
	$effect(() => {
		if (takenOut !== null && studio.redoLabel !== takenOut) toasts.drop('undone');
	});

	// what went wrong is no news once the same is tried again, or has worked
	$effect(() => {
		if (transport.playing) toasts.drop('transport');
	});
	$effect(() => {
		if (library.opening) toasts.drop('library');
	});
	$effect(() => {
		if (intake.reading || intake.recording === 'recording') toasts.drop('intake *');
	});
	$effect(() => {
		for (const job of told) {
			const isThere = queue.failed.includes(job);
			if (isThere && !queue.jobs.some((j) => j.active && covers(j, job))) continue;
			toasts.drop(job.id);
			told.delete(job);
		}
	});

	// the section is back, by this message's key or by undo, or another song is open
	$effect(() => {
		for (const job of placeless) {
			if (hasNoPlace(job, studio.project)) continue;
			toasts.drop(job.id);
			placeless.delete(job);
		}
	});

	let toldAt = queue.ended?.endedAt ?? 0;
	$effect(() => {
		const job = queue.ended;
		// the same job may end twice: tried again
		const at = job?.endedAt ?? 0;
		if (!job || at === toldAt) return;
		toldAt = at;
		// who asked for it may take it up themselves, and then it has left the list
		void tick().then(() => {
			if (job.status !== 'failed' || queue.jobs.includes(job)) tellOver(job);
		});
	});

	$effect(() => {
		const { problem } = transport;
		if (problem) untrack(() => tellProblem(problem, 'transport', () => transport.play()));
	});

	$effect(() => {
		const { problem } = library;
		// the dialog shows it itself, and would cover a message
		if (!problem || frame.songs) return;
		untrack(() => {
			tellProblem(problem, 'library');
			library.problem = null;
		});
	});

	// a file, or a recording; the microphone's own trouble is told beside its key, where there is one
	$effect(() => {
		const { problem } = intake;
		const beside = view.tab === 'record' || view.tab === 'settings';
		if (!problem || (beside && problem.code.startsWith('mic-'))) return;
		untrack(() => {
			// a recording that could not be stored has a line of its own (Unstored.svelte)
			if (problem !== intake.unstored?.problem)
				tellProblem(problem, `intake ${problem.about ?? ''}`);
			intake.problem = null;
		});
	});

	$effect(() => {
		if (!studio.askedForGone) return;
		untrack(() => {
			studio.askedForGone = false;
			frame.linkGone = true;
			toasts.show({ text: () => t('notice.gone'), tone: 'warning', key: 'library' });
		});
	});
}

/** What was deleted, or moved away by mistake, with the way back. */
export const undoAction = (): ToastOptions['action'] => ({
	label: () => commonTexts.t('undo'),
	run: () => void studio.undo()
});
