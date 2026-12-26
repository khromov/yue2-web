// The outlines of the project's sounds, for drawing them: read once from storage, in the order
// asked, and kept (some 100 KB a sound; the samples themselves are let go at once).

import { SvelteMap } from 'svelte/reactivity';
import { secondsPerBeat, type Clip, type Project, type Take } from '../model';
import { readPeaks, type Peaks } from '../audio/peaks';
import { RATE, type SampleSource } from '../audio/sound';

export type { Peaks };

/** Outlines kept; those not asked for longest go first. */
const KEPT = 200;

export class Waves {
	private readonly known = new SvelteMap<string, Peaks | null>();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- nothing is drawn from it
	private readonly order = new Map<string, number>();
	private last: Promise<unknown> = Promise.resolve();
	private asked = 0;
	private readonly source: SampleSource;
	private readonly project: () => Project;

	constructor(source: SampleSource, project: () => Project) {
		this.source = source;
		this.project = project;
	}

	/**
	 * A sound's outline; null until it is read, or when it can't be. Reactive: whoever asks in a
	 * template or an effect is told when it is there. Draw it with peakColumns() (audio/peaks.ts) over
	 * the frames waveOf() says.
	 */
	of(assetId: string | null): Peaks | null {
		if (assetId === null) return null;
		this.order.set(assetId, ++this.asked);
		const known = this.known.get(assetId);
		if (known === undefined && !this.reading.has(assetId)) this.read(assetId);
		return known ?? null;
	}
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- nothing is drawn from it
	private readonly reading = new Set<string>();

	private read(assetId: string) {
		const asset = this.project().assets.find((a) => a.id === assetId);
		if (!asset) return;
		this.reading.add(assetId);
		this.last = this.last
			.then(() => readPeaks(this.source, assetId, asset.frames))
			.catch(() => null)
			.then((peaks) => {
				this.reading.delete(assetId);
				this.known.set(assetId, peaks);
				this.thin();
			});
	}

	private thin() {
		if (this.known.size <= KEPT) return;
		const oldest = [...this.known.keys()].sort(
			(a, b) => (this.order.get(a) ?? 0) - (this.order.get(b) ?? 0)
		);
		for (const id of oldest.slice(0, this.known.size - KEPT)) {
			this.known.delete(id);
			this.order.delete(id);
		}
	}

	/** Another project's sounds. */
	clear() {
		this.known.clear();
		this.order.clear();
	}
}

/**
 * Which frames of its sound a take plays in its clip: for peakColumns(). They may begin before the
 * sound does and end after it, where there is silence. null: it has notes and no sound.
 */
export function waveOf(
	p: Pick<Project, 'tempo'>,
	clip: Pick<Clip, 'length'>,
	take: Pick<Take, 'assetId' | 'from' | 'fit'>
): { assetId: string; from: number; to: number } | null {
	if (take.assetId === null) return null;
	const { offset, rate } = take.fit ?? { offset: 0, rate: 1 };
	const from = offset + take.from * rate;
	const to = from + clip.length * secondsPerBeat(p.tempo) * rate;
	return { assetId: take.assetId, from: Math.round(from * RATE), to: Math.round(to * RATE) };
}
