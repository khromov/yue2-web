// The Blood engine's reports as the pipeline's events, with the stages, labels and timings a run on
// the WebGPU engine has.

import type {
	EngineFallback,
	PipelineEvent,
	Stage,
	StageTiming
} from '../../src/lib/yue2/pipeline';
import type { BloodReport, BloodReports, BloodStage } from './blood-protocol';
import { redact } from './redact';

export const STAGES: Record<BloodStage, { stage: Stage; label: string }> = {
	Open: { stage: 'engine', label: 'Starting the engine' },
	LoadMusic: { stage: 'load-ar', label: 'Loading the music tower' },
	Score: { stage: 'score', label: 'Writing the score' },
	Music: { stage: 'music', label: 'Writing the musical tokens' },
	LoadSound: { stage: 'load-nar', label: 'Loading the sound tower' },
	Sound: { stage: 'sound', label: 'Painting the sound' },
	LoadDecoder: { stage: 'load-vae', label: 'Loading the decoder' },
	Decode: { stage: 'decode', label: 'Decoding the audio' }
};
/** The stages a result has timings of (yue2/pipeline.ts). */
const TIMED = new Set<Stage>(['score', 'music', 'sound', 'decode']);

const PLACE = '[a server path]';

/**
 * What was found, without paths of this machine. Where one is named, the rest of its part goes too: a folder's
 * name may have spaces in it, and then nobody can tell where the path ends.
 */
const withoutPaths = (detail: string) =>
	detail
		.split('; ')
		.map((part) => {
			const said = redact(part);
			return said === part ? part : said.slice(0, said.indexOf(PLACE) + PLACE.length);
		})
		.join('; ');

/** A fallback as the page has it: without the place on this machine where the C++ engine isn't. */
export const fallbackOf = (r: BloodReports['Fallback']): EngineFallback => ({
	why: r.why === 'SelfTest' ? 'self-test' : 'gpu',
	detail: withoutPaths(r.detail),
	engine: r.missing === null ? 'cpp' : 'own'
});

export class BloodProgress {
	readonly timings: Partial<Record<Stage, StageTiming>> = {};
	/** Times the model wrote the score. */
	attempts = 0;
	private score = '';
	private now: { stage: Stage; since: number; units: number } | null = null;

	/** `reads`: the job brings its tokens, so the music stage reads them. */
	constructor(
		private emit: (e: PipelineEvent) => void,
		private reads: boolean,
		private clock: () => number = () => performance.now()
	) {}

	/** Pass a report on; those that end a job say nothing here. */
	take(r: BloodReport) {
		if (r.type === 'Begin') {
			this.end();
			const { stage, label } = STAGES[r.body.stage];
			this.now = { stage, since: this.clock(), units: 0 };
			const reading = stage === 'music' && this.reads;
			this.emit({ type: 'stage', stage, label: reading ? 'Reading the musical tokens' : label });
		} else if (r.type === 'Progress') {
			const { done, total } = r.body;
			const { stage } = STAGES[r.body.stage];
			if (this.now?.stage === stage) this.now.units = done;
			this.emit({ type: 'progress', stage, done, total });
		} else if (r.type === 'Score') {
			if (r.body.fresh) {
				this.score = '';
				if (++this.attempts > 1)
					this.emit({
						type: 'stage',
						stage: 'score',
						label: `Writing the score again (try ${this.attempts})`
					});
			}
			this.score += r.body.text;
			this.emit({ type: 'score', text: this.score });
		} else if (r.type === 'Fallback') this.emit({ type: 'fallback', fallback: fallbackOf(r.body) });
		else if (r.type === 'Splitting') this.emit({ type: 'split', stage: 'split', ...r.body });
		else if (r.type === 'Note') this.emit({ type: 'log', message: r.body.text });
	}

	/** The stage under way is over. */
	end() {
		const s = this.now;
		this.now = null;
		if (s && TIMED.has(s.stage))
			this.timings[s.stage] = { ms: this.clock() - s.since, units: s.units };
	}
}
