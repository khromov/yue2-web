import { describe, expect, it } from 'vitest';
import { defaultSelection } from '../../ui/settings';
import { defaultRequest, validateRequest } from '../../yue2/request';
import { bandJobs } from '../make/band';
import { starterProject } from './starter';
import {
	baseRequest,
	checkedSettings,
	defaultStudioSettings,
	latencyOf,
	mockSelection,
	placeOf,
	readSettings,
	SAMPLING_RANGE,
	seedsFor,
	withLatency,
	writeSettings
} from './settings';

const d = defaultStudioSettings();

describe('the settings in storage', () => {
	it('are what differs from the defaults, and nothing when nothing does', () => {
		expect(writeSettings(d)).toBe(null);
		const changed = { ...d, steps: 24, takes: { ...d.takes, stem: 2 } };
		expect(JSON.parse(writeSettings(changed)!)).toEqual({ steps: 24, takes: { stem: 2 } });
		expect(readSettings(writeSettings(changed))).toEqual(changed);
	});

	it.each([null, '', 'nonsense', '[]', '7', '{"takes":3}', '{"selection":null}'])(
		'are the defaults for %j',
		(stored) => expect(readSettings(stored)).toEqual(d)
	);

	it('keep each field that can be, and the default for the others', () => {
		const stored = {
			place: 'moon',
			selection: { engine: 'webgpu-gguf', model: 'yue2-3b', weights: 'Q9', decoder: 'map-vae' },
			splitter: 'bs-roformer-sw',
			steps: 1000,
			strength: { style: 3, lyrics: 9 },
			takes: { song: 2.5, sections: 3 },
			metronome: { on: 'yes', level: 0.5 },
			latencies: [{ deviceId: 'a', seconds: 0.02 }, { deviceId: 'b', seconds: 9 }, null, 'x']
		};
		const s = readSettings(JSON.stringify(stored));
		expect(s.place).toBe('auto');
		expect(s.selection).toEqual({
			engine: 'webgpu-gguf',
			model: 'yue2-3b',
			weights: 'Q6_K',
			decoder: 'map-vae'
		});
		expect(s.splitter).toBe('bs-roformer-sw');
		expect(s.steps).toBe(d.steps);
		expect(s.strength).toEqual({ style: 3, lyrics: d.strength.lyrics });
		expect(s.takes).toEqual({ song: 1, sections: 3, stem: 4 });
		expect(s.metronome).toEqual({ on: false, level: 0.5 });
		expect(s.latencies).toEqual([{ deviceId: 'a', seconds: 0.02 }]);
	});

	it('refuse a change that can’t be, and leave what was', () => {
		const now = { ...d, steps: 30 };
		expect(checkedSettings({ ...now, steps: Number.NaN }, now).steps).toBe(30);
	});
});

describe('where songs are made', () => {
	const own = { offered: true, own: true };
	const offered = { offered: true, own: false };
	const none = { offered: false, own: false };
	it('is the server the page came from, and no other one unless it is chosen', () => {
		expect(placeOf('auto', own)).toBe('server');
		expect(placeOf('auto', offered)).toBe('browser');
		expect(placeOf('server', offered)).toBe('server');
		expect(placeOf('browser', own)).toBe('browser');
		expect(placeOf('server', none)).toBe('browser');
	});
	it('is the stand-in under ?mock, on the same model', () => {
		expect(mockSelection({ ...d.selection, model: 'yue2-3b' })).toEqual({
			engine: 'mock',
			model: 'yue2-3b',
			weights: 'mock',
			decoder: 'rs-x3-v2'
		});
	});
});

it('remembers the delay of each input', () => {
	const s = withLatency(withLatency(d, 'a', 0.02), 'b', 0.03);
	expect([latencyOf(s, 'a'), latencyOf(s, 'b'), latencyOf(s, 'c')]).toEqual([0.02, 0.03, null]);
	expect(latencyOf(withLatency(s, 'a', 0.04), 'a')).toBe(0.04);
	expect(latencyOf(withLatency(s, 'a', null), 'a')).toBe(null);
	expect(readSettings(writeSettings(s)).latencies).toEqual(s.latencies);
});

describe('what every request carries', () => {
	it('is what the engine would do anyway, untouched', () => {
		const { steps, solver, semanticSampling } = defaultRequest();
		expect(baseRequest(d)).toEqual({ steps, solver, semanticSampling, fast: true });
	});

	it('is something the engine takes at both ends of every range', () => {
		for (const end of [0, 1]) {
			const sampling = Object.fromEntries(
				Object.entries(SAMPLING_RANGE).map(([key, range]) => [key, range[end]])
			) as typeof d.sampling;
			const s = checkedSettings({ ...d, sampling });
			expect(s.sampling).toEqual(sampling);
			expect(validateRequest({ ...defaultRequest(), ...baseRequest(s) })).toBeNull();
		}
	});

	it('has the default for each dial that can’t be', () => {
		const stored = {
			solver: 'magic',
			seed: -4,
			sampling: { temperature: 9, topP: 0.5, topK: 2.5, penaltyWindow: null }
		};
		const s = readSettings(JSON.stringify(stored));
		expect([s.solver, s.seed]).toEqual([d.solver, null]);
		expect(s.sampling).toEqual({ ...d.sampling, topP: 0.5 });
	});

	it('keeps a seed for a press: the same takes again, each another', () => {
		expect(seedsFor(d, 3)).toBeUndefined();
		const seeds = seedsFor({ seed: 7 }, 3);
		const make = () => bandJobs(starterProject(), defaultSelection(), { takes: 3, seeds });
		expect(make().map((j) => j.music.request.lmSeed)).toEqual([7, 8, 9]);
		expect(make().map((j) => j.music.request.abc)).toEqual(make().map((j) => j.music.request.abc));
	});
});
