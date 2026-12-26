import { describe, expect, it } from 'vitest';
import { CancelledError } from '../../yue2/cancelled';
import { WorkerAnalysis, type WorkerLike } from './client';
import { runJob } from './jobs';
import { plainFinder } from './stand-in';
import { band, sing, sound } from './test-sounds';
import type { AnalysisRequest, AnalysisResponse } from './worker';

/** A worker that does the real work, when told to answer, and notes what happens to it. */
class HereWorker implements WorkerLike {
	onmessage: ((e: MessageEvent<AnalysisResponse>) => void) | null = null;
	onerror: ((e: ErrorEvent) => void) | null = null;
	ended = false;
	readonly asked: AnalysisRequest[] = [];

	constructor(private readonly gate: Promise<void> = Promise.resolve()) {}

	postMessage(msg: AnalysisRequest) {
		this.asked.push(structuredClone(msg));
		void this.answer(msg);
	}

	private async answer({ job }: AnalysisRequest) {
		await this.gate;
		const say = (data: AnalysisResponse) => {
			if (!this.ended) this.onmessage?.({ data } as MessageEvent<AnalysisResponse>);
		};
		try {
			const finder = async () => plainFinder;
			const result = await runJob(job, finder, (fraction) => say({ type: 'progress', fraction }));
			say({ type: 'result', result });
		} catch (e) {
			say({ type: 'error', message: (e as Error).message });
		}
	}

	terminate() {
		this.ended = true;
	}
}

function setUp(gate?: Promise<void>) {
	const workers: HereWorker[] = [];
	const analysis = new WorkerAnalysis(
		() => {
			workers.push(new HereWorker(workers.length ? undefined : gate));
			return workers[workers.length - 1];
		},
		() => null
	);
	return { analysis, workers };
}

const chords = 'Am Dm E Am'.split(' ').map((chord) => ({ chord, beats: 4 }));
const score = { tempo: 100, meter: { beats: 4, unit: 4 } as const, chords };

describe('WorkerAnalysis', () => {
	it('fits, stretches, hears, and names tempo and key in one worker', async () => {
		const { analysis, workers } = setUp();
		const played = sound(band({ ...score, offset: 0.08, rate: 1.01 }));
		const fit = await analysis.fit(played, score);
		expect(Math.abs(fit.offset - 0.08)).toBeLessThan(0.008);
		expect(fit.rate).toBeCloseTo(1.01, 3);

		const progress: number[] = [];
		const onProgress = (f: number) => progress.push(f);
		const [fitted] = await analysis.applyFit(played, fit, { frames: 48000 * 9 }, { onProgress });
		expect(fitted.length).toBe(48000 * 9);
		expect(progress.at(-1)).toBe(1);
		const again = await analysis.fit(sound(fitted), score);
		expect(Math.abs(again.offset)).toBeLessThan(0.008);
		expect(again.rate).toBeCloseTo(1, 3);

		expect((await analysis.tempo(played)).tempo).toBeCloseTo(100 / 1.01, 0);
		expect((await analysis.key(played)).key).toBe('Am');
		const sung = sing([{ start: 0.2, end: 0.8, pitch: 60 }], 1);
		expect((await analysis.hear(sound(sung))).notes).toMatchObject([{ pitch: 60 }]);
		expect(workers).toHaveLength(1);
	});

	it('stretches a planar sound as a whole, for the store', async () => {
		const { analysis } = setUp();
		const x = band(score).slice(0, 96000);
		const planar = new Float32Array(2 * x.length);
		planar.set(x);
		planar.set(x, x.length);
		const y = await analysis.stretch(planar, 2, 1.02);
		expect(y.length).toBe(2 * Math.round(x.length / 1.02));
		const half = y.length / 2;
		let [apart, loud] = [0, 0];
		for (let i = 0; i < half; i++) {
			apart = Math.max(apart, Math.abs(y[i] - y[half + i]));
			loud = Math.max(loud, Math.abs(y[i]));
		}
		expect(loud).toBeGreaterThan(0.2);
		expect(apart).toBeLessThan(0.01 * loud);
	});

	it('sends only the channel, not the memory it is a view of, and leaves it usable', async () => {
		const { analysis, workers } = setUp();
		const memory = new Float32Array(48000 * 4);
		await analysis.key({ channels: [memory.subarray(0, 48000)], sampleRate: 48000 });
		const [sent] = workers[0].asked[0].job.sound.channels;
		expect(sent.buffer.byteLength).toBe(4 * 48000);
		expect(memory.length).toBe(48000 * 4);
	});

	it('stops a running job at once and goes on with the next in a new worker', async () => {
		const { analysis, workers } = setUp(new Promise(() => {}));
		const stop = new AbortController();
		const stuck = analysis.tempo(sound(band(score)), { signal: stop.signal });
		const next = analysis.key(sound(band(score)));
		await new Promise((r) => setTimeout(r, 5));
		stop.abort();
		await expect(stuck).rejects.toBeInstanceOf(CancelledError);
		expect(workers[0].ended).toBe(true);
		expect((await next).key).toBe('Am');
		expect(workers).toHaveLength(2);
	});

	it('drops a job cancelled while it waits, without touching the one that runs', async () => {
		let open = () => {};
		const { analysis, workers } = setUp(new Promise((r) => (open = r)));
		const stop = new AbortController();
		const running = analysis.key(sound(band(score)));
		const waiting = analysis.tempo(sound(band(score)), { signal: stop.signal });
		stop.abort();
		await expect(waiting).rejects.toBeInstanceOf(CancelledError);
		open();
		expect((await running).key).toBe('Am');
		await analysis.release();
		expect(workers).toHaveLength(1);
		expect(workers[0].asked).toHaveLength(1);
		expect(workers[0].ended).toBe(true);
	});

	it('passes on what went wrong and works again afterwards', async () => {
		const { analysis, workers } = setUp();
		const broken = { ...score, chords: null as unknown as typeof chords };
		await expect(analysis.fit(sound(band(score)), broken)).rejects.toThrow();
		expect((await analysis.key(sound(band(score)))).key).toBe('Am');
		expect(workers).toHaveLength(2);
	});
});
