// How loud the project's sounds are, measured one after the other as they are asked for and kept for
// as long as the page is open: a sound never changes. And the gain a clip had when it was made.

import { SvelteMap } from 'svelte/reactivity';
import { gainFor, loudness } from '../../make/levels';
import { activeTake } from '../../make/takes';
import { renderNotes } from '../../audio/instruments';
import type { SampleSource } from '../../audio/sound';
import type { Clip, Project } from '../../model';
import type { Loud, Piece } from './balance';

/** Lets the page draw between two sounds. */
const pause = () => new Promise((done) => setTimeout(done));

const madeKey = (p: Pick<Project, 'tempo'>, clip: Clip): string =>
	[clip.active, clip.length, p.tempo, clip.takes.length].join(' ');

export class Loudness {
	private readonly known = new SvelteMap<string, Loud>();
	private readonly made = new SvelteMap<string, number>();
	private wanted: Piece[] = [];
	private work: Promise<void> | null = null;
	/** Clips whose gain is found out, or on its way. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- nothing is drawn from it
	private readonly asked = new Set<string>();
	private finding: Promise<void> = Promise.resolve();
	private readonly source: SampleSource;

	constructor(source: SampleSource) {
		this.source = source;
	}

	/** Reactive. undefined: not measured yet. */
	of = (key: string): Loud | undefined => this.known.get(key);

	/** Measures these and no others that still wait: call it again whenever the project changes. */
	want(pieces: readonly Piece[]) {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- gone when this returns
		const seen = new Set<string>();
		this.wanted = pieces.filter(
			({ key }) => !this.known.has(key) && !seen.has(key) && seen.add(key)
		);
		if (this.wanted.length) this.work ??= this.go();
	}

	/** Resolves when all that is wanted is measured. */
	async ready(): Promise<void> {
		while (this.work) await this.work;
	}

	private async go() {
		await pause();
		for (let next = this.wanted.shift(); next; next = this.wanted.shift()) {
			const { key, what } = next;
			const db = await this.measure(what).catch((err: unknown) => {
				// gone from storage: it is silent in the song too
				console.warn('A sound could not be measured.', err);
				return null;
			});
			this.known.set(key, db);
			await pause();
		}
		this.work = null;
	}

	private async measure(what: Piece['what']): Promise<Loud> {
		const { from, frames } = what;
		return loudness(
			what.type === 'notes'
				? renderNotes(what.instrument, what.notes, from, frames)
				: await this.source.read(what.assetId, from, frames, 1)
		);
	}

	// ------------------------------------------------------------------------------- as it was made

	/**
	 * The gain a clip rests at: 0, or for a part made alone what makes it as loud as the one it
	 * replaced. Reactive; 0 until findMade() has measured it.
	 */
	madeGain(p: Pick<Project, 'tempo'>, clip: Clip): number {
		return isAlone(clip) ? (this.made.get(madeKey(p, clip)) ?? 0) : 0;
	}

	/** Resolves when madeGain() knows all clips of the project. */
	findMade(p: Project): Promise<void> {
		for (const clip of p.tracks.flatMap((t) => t.clips)) {
			const key = madeKey(p, clip);
			if (!isAlone(clip) || this.asked.has(key)) continue;
			this.asked.add(key);
			this.finding = this.finding.then(() => this.find(p, clip, key));
		}
		return this.finding;
	}

	private async find(p: Project, clip: Clip, key: string): Promise<void> {
		// chosen anew on a clip nobody has touched
		const before = { ...clip, active: null, gain: 0 };
		const tracks = p.tracks.map((t) => ({
			...t,
			clips: t.clips.map((c) => (c === clip ? before : c))
		}));
		const readSound = async (id: string, from: number, frames: number) =>
			this.source.read(id, from, frames, 1);
		const gain = await gainFor({ readSound }, { tracks, tempo: p.tempo }, clip.id, clip.active);
		this.made.set(key, gain);
		await pause();
	}
}

const isAlone = (clip: Clip) => activeTake(clip)?.origin.type === 'solo';
