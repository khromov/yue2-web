// What a job is called and how far it is, in the reader's language: for the queue and its pill, for
// the places it is made for, and for the news when one is over.

import { formatBytes, formatDuration } from '../../../ui/format';
import { commonTexts } from '../../i18n/common';
import { shellTexts } from '../../i18n/shell';
import { runsAway } from '../../make/run';
import type { Project, Section, Song, Take } from '../../model';
import type { WayOut } from '../../state/errors';
import type { Refusal } from '../../state/orders';
import { currentStep, fractionOf, type JobProgress, type Step } from '../../state/progress';
import type { Queue, StudioJob } from '../../state/queue.svelte';
import { errorText, jobText, refusalText, stepText } from '../../state/texts';
import { placeName, songName } from './names';

type Sections = readonly Pick<Section, 'id' | 'kind'>[];

const { t } = shellTexts;

type Named = Pick<StudioJob, 'kind' | 'sectionIds' | 'stem' | 'projectId'>;
type Open = {
	id: string;
	sections: Sections;
	songs?: readonly Pick<Song, 'id' | 'outcome'>[];
	tracks?: Project['tracks'];
};

/**
 * What it makes: "Chorus 2, again", "Bass, Verse 1". Of a project that isn't open only the kind is
 * known.
 */
export function jobTitle(job: Named, open: Open): string {
	const here = job.projectId === open.id;
	const where = here ? placeName(open.sections, job.sectionIds) : '';
	const whole = here && open.sections.every((s) => job.sectionIds.includes(s.id));
	if (job.kind === 'stem' && job.stem) {
		const stem = commonTexts.t(`stem.${job.stem}`);
		if (whole) return t('job.stemWhole', { stem });
		return where ? t('job.stem', { stem, where }) : stem;
	}
	if (job.kind === 'sections' && where) return t('job.again', { where });
	if ((job.kind === 'notes' || job.kind === 'measure') && where)
		return t('job.of', { what: jobText(job.kind), where });
	return jobText(job.kind);
}

/** What it made, for the news: the place alone, as "again" is no news then. */
export function madeText(job: Named, open: Open): string {
	const here = job.projectId === open.id;
	const where = here && job.kind === 'sections' ? placeName(open.sections, job.sectionIds) : '';
	return where || jobTitle(job, open);
}

/** A download that is tried again. */
const isHeld = (step: Step | null) => step?.doing === 'reconnect' || step?.doing === 'busy';
const isDownload = (step: Step) => step.doing === 'download' || isHeld(step);

const bytesText = ({ done, total }: Step): string =>
	total > 0 ? t('job.amount', { done: formatBytes(done), total: formatBytes(total) }) : '';

/** "6 min left": no finer than it can be known, and not another figure every second. */
export function leftText(seconds: number): string {
	const minutes = seconds / 60;
	if (minutes >= 100) return commonTexts.t('left.hours', { count: Math.round(minutes / 60) });
	const count = minutes < 10 ? Math.max(1, Math.ceil(minutes)) : 5 * Math.round(minutes / 5);
	return commonTexts.t('left.minutes', { count });
}

/**
 * How much of what a step does now is done: "1.2 GB of 4.3 GB, 6 min left", "0:12 of 1:32",
 * "40 %"; '': unknown.
 */
export function amountText(step: Step): string {
	const part = fractionOf(step);
	if (part === null) return '';
	if (isDownload(step))
		return [bytesText(step), step.left != null && leftText(step.left)].filter(Boolean).join(', ');
	if (step.doing === 'work' && step.unit === 'seconds')
		return t('job.amount', {
			done: formatDuration(Math.min(step.done, step.total)),
			total: formatDuration(step.total)
		});
	return t('job.percent', { percent: Math.floor(part * 100) });
}

/** "Writing the music", "Downloading", or how many are before it on the server. */
export function doingText(p: Pick<JobProgress, 'ahead'>, step: Step | null): string {
	if (p.ahead) return t('queue.ahead', { count: p.ahead });
	return step ? stepText(step) : '';
}

type Line = Pick<Queue, 'heldByQuickSong' | 'running' | 'placeOf'>;

/** What a job does now, or what it waits for. */
export function jobLine(job: StudioJob, queue: Line): string {
	if (job.status === 'running') return doingText(job.progress, job.step) || t('queue.starts');
	if (queue.heldByQuickSong && !queue.running) return t('queue.waitsQuick');
	const before = queue.placeOf(job);
	return before ? t('queue.before', { count: before }) : t('queue.next');
}

/** What it does now is a download, which counts by itself: the work it is for hasn't begun. */
export const downloadOf = (job: StudioJob | null): Step | null =>
	job?.status === 'running' && job.step && isDownload(job.step) ? job.step : null;

/** 0..1 of the download, or of the whole job. */
export function shareOf(job: StudioJob): number {
	const download = downloadOf(job);
	return download ? (fractionOf(download) ?? 0) : job.progress.overall;
}

/**
 * The same in figures: "1.2 GB of 4.3 GB", "40 %"; '' while it waits, for its turn or for a
 * download to go on: the words that say so need the room.
 */
export function partText(job: StudioJob): string {
	if (job.status !== 'running' || isHeld(job.step)) return '';
	const download = downloadOf(job);
	return download
		? bytesText(download)
		: t('job.percent', { percent: Math.floor(job.progress.overall * 100) });
}

/** "Take 2 of 4"; '' for a job that makes one, and while what all of them need is downloaded. */
export const takeText = ({ progress }: Pick<StudioJob, 'progress'>): string => {
	const { take, takes } = progress;
	return takes > 1 && currentStep(progress)?.id !== 'fetch'
		? commonTexts.t('takeOf', { n: take, count: takes })
		: '';
};

/** One that is over and didn't work: why. */
export function whyText(job: Pick<StudioJob, 'error' | 'refusal'>): string {
	if (job.refusal) return refusalText(job.refusal);
	return errorText(job.error ?? { code: 'unknown' });
}

/** What helps where a job was refused when its turn came; nothing, when what it was about is gone. */
const REFUSED: Partial<Record<Refusal, readonly WayOut[]>> = {
	'no-storage': ['retry'],
	'no-webgpu': ['settings'],
	'server-down': ['retry', 'settings'],
	'server-old': ['settings'],
	'server-no-model': ['settings'],
	'too-long': ['retry'],
	'nothing-to-sing': ['retry'],
	'nothing-to-play': ['retry']
};

/** What can be done about one that didn't work. */
export function waysOf(job: Pick<StudioJob, 'status' | 'error' | 'refusal'>): readonly WayOut[] {
	if (job.status !== 'failed') return [];
	return job.refusal ? (REFUSED[job.refusal] ?? []) : (job.error?.ways ?? ['retry']);
}

type Over = Named &
	Pick<StudioJob, 'status' | 'projectName' | 'songIds' | 'notesFound' | 'error' | 'refusal'>;

/** What there is to say of a job that is over; null: nothing, or the person stopped it. */
export function newsText(job: Over, open: Open): string | null {
	const news = newsOf(job, open);
	return news && job.projectId !== open.id
		? t('news.inSong', { name: songName({ name: job.projectName }), news })
		: news;
}

function newsOf(job: Over, open: Open): string | null {
	if (job.status === 'failed')
		return t('news.failed', { what: jobTitle(job, open), why: whyText(job) });
	if (job.status !== 'done') return null;
	const made = { what: madeText(job, open), count: Math.max(1, job.songIds.length) };
	const unused = job.projectId === open.id && isUnused(job, open) ? t('news.unused') : '';
	switch (job.kind) {
		case 'song':
			return job.songIds.length > 1 || unused
				? [t('news.made', made), unused].filter(Boolean).join(' ')
				: t('news.song');
		case 'sections':
		case 'stem':
			return [t('news.made', made), unused, slipText(job, open)].filter(Boolean).join(' ');
		case 'split':
			return t('news.split');
		case 'notes':
			return t('news.notes', { count: job.notesFound ?? 0 });
		case 'measure':
			// shown where it was asked for, with what to do with it
			return null;
	}
}

const isOf = (songIds: readonly string[]) => (t: Take) =>
	(t.origin.type === 'solo' || t.origin.type === 'split') && songIds.includes(t.origin.songId);

/** Nothing of what it made is heard yet: what played before still does. */
function isUnused({ songIds }: Pick<Over, 'songIds'>, { tracks = [] }: Open): boolean {
	const on = tracks.flatMap((x) => x.clips).filter((c) => c.takes.some(isOf(songIds)));
	const plays = on.flatMap((c) => c.takes.find((x) => x.id === c.active) ?? []);
	return plays.length > 0 && !plays.some(isOf(songIds));
}

/**
 * Whether what a job made has no place in the song: what it was for was deleted meanwhile. A clip that
 * was moved to another section first has taken it along.
 */
export function hasNoPlace(job: Over, { id, sections, tracks = [] }: Open): boolean {
	return (
		job.status === 'done' &&
		job.projectId === id &&
		job.songIds.length > 0 &&
		job.sectionIds.length > 0 &&
		!sections.some((s) => job.sectionIds.includes(s.id)) &&
		!tracks.some((x) => x.clips.some((c) => c.takes.some(isOf(job.songIds))))
	);
}

/** What to say of that; `was`: the song as it still had the sections, if anything remembers it. */
export function noPlaceText(job: Named, was: { sections: Sections } | null): string {
	const gone = was?.sections.filter((s) => job.sectionIds.includes(s.id)) ?? [];
	if (!was || !gone.length) return t('news.goneUnnamed');
	return t('news.gone', { where: placeName(was.sections, job.sectionIds), count: gone.length });
}

/** Sections that were made again and get out of time by their end: '' when they hold the beat. */
function slipText({ songIds }: Pick<Over, 'songIds'>, { songs = [] }: Open): string {
	const count = songs.filter((s) => songIds.includes(s.id) && runsAway(s.outcome)).length;
	if (!count) return '';
	return songIds.length === 1 ? t('news.slips') : t('news.slipsSome', { count });
}
