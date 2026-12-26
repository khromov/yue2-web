import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SPLITTERS, type SplitterId, type SplitterModel } from './catalog';
import type { SplitterRequest, SplitterResponse } from './worker';

/** The networks it opens: what happened to them, whether the GPU is there, how a run fails. */
const gpu = vi.hoisted(() => ({
	log: [] as string[],
	alive: true,
	fail: (): string => 'not expected'
}));

vi.mock('./net', () => ({
	openNet: async ({ id }: SplitterModel) => {
		gpu.log.push(`open ${id}`);
		return {
			run: async () => {
				throw new Error(gpu.fail());
			},
			alive: async () => gpu.alive,
			release: async () => void gpu.log.push(`release ${id}`)
		};
	}
}));

describe('the splitter’s worker', () => {
	const scope = {
		onmessage: null as ((e: { data: SplitterRequest }) => Promise<void>) | null,
		posted: [] as SplitterResponse[],
		postMessage: (msg: SplitterResponse) => void scope.posted.push(msg)
	};
	const send = async (data: SplitterRequest) => {
		scope.posted = [];
		await scope.onmessage!({ data });
		return scope.posted[scope.posted.length - 1];
	};
	/** Silence needs no network, one click does. */
	const split = (model: SplitterId, click = 0) => {
		const audio = new Float32Array(2000);
		audio[500] = click;
		return send({ type: 'split', model, audio, modelBase: null });
	};

	beforeAll(async () => {
		vi.stubGlobal('self', scope);
		await import('./worker');
	});
	afterAll(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});
	beforeEach(async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		await send({ type: 'release' });
		Object.assign(gpu, { log: [], alive: true });
	});

	it('answers with the stems in the order the catalog lists them', async () => {
		for (const id of ['htdemucs', 'bs-roformer-sw'] as const) {
			const answer = await split(id);
			expect(answer.type === 'stems' && answer.stems.map((s) => s.kind)).toEqual(
				SPLITTERS[id].stems
			);
		}
	});

	it('keeps a network for the next split, and never two of them', async () => {
		await split('htdemucs');
		await split('htdemucs');
		await split('bs-roformer-sw');
		expect(await send({ type: 'release' })).toEqual({ type: 'released' });
		expect(gpu.log).toEqual([
			'open htdemucs',
			'release htdemucs',
			'open bs-roformer-sw',
			'release bs-roformer-sw'
		]);
	});

	it('does nothing on a GPU that went away between two splits, but says so', async () => {
		await split('htdemucs');
		gpu.alive = false;
		expect(await split('htdemucs', 0.5)).toEqual({ type: 'lost' });
		expect(await split('bs-roformer-sw')).toEqual({ type: 'lost' });
		expect(gpu.log).toEqual(['open htdemucs']);
	});

	it('says why a split failed', async () => {
		await split('htdemucs');
		gpu.fail = () => 'out of memory';
		expect(await split('htdemucs', 0.5)).toEqual({ type: 'error', message: 'out of memory' });
	});

	it('names a GPU that went away during a split, where onnxruntime does not', async () => {
		gpu.fail = () => {
			gpu.alive = false;
			return 'unreachable';
		};
		const message = 'The GPU stopped working. Try again.';
		expect(await split('htdemucs', 0.5)).toEqual({ type: 'error', message });
	});
});
