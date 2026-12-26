// The splitters' networks on the GPU: onnxruntime-web, in the build and the setup the ONNX engine
// uses. Runs in the splitter's worker.

import { loadOrt, type OrtSession } from '../../engines/onnx/ort';
import { readPinnedFile } from '../pinned-file';
import { splitterFile, type SplitterModel } from './catalog';
import type { NetInput, NetOutput, StemNet } from './separate';

export interface OpenNet extends StemNet {
	/** Asks the GPU. False once its device is lost (a crash, a driver reset), which is for good. */
	alive(): Promise<boolean>;
	/** Gives the GPU's memory back. */
	release(): Promise<void>;
}

export interface SplitProgress {
	/** Fetching the model's file (once; kept for the next time), readying it, splitting. */
	stage: 'download' | 'load' | 'split';
	/** Bytes for the download, windows for the split. */
	done: number;
	total: number;
}

export async function openNet(
	model: SplitterModel,
	onProgress: (p: SplitProgress) => void
): Promise<OpenNet> {
	const gpu = (navigator as Navigator & { gpu?: GPU }).gpu;
	const adapter = await gpu?.requestAdapter({ powerPreference: 'high-performance' });
	if (!adapter) throw new Error('Splitting into stems needs WebGPU, which is not available here.');
	const f16 = adapter.features.has('shader-f16');
	// here already, but where the browser keeps no files or somebody has deleted it since
	const bytes = await readPinnedFile(splitterFile(model, f16), {
		onProgress: (done, total) => onProgress({ stage: 'download', done, total })
	});

	onProgress({ stage: 'load', done: 0, total: 1 });
	const ort = await loadOrt();
	const session: OrtSession = await ort.InferenceSession.create(bytes, {
		// what one window took is given back before the next, which keeps the peak lower
		executionProviders: [{ name: 'webgpu', storageBufferCacheMode: 'lazyRelease' }],
		graphOptimizationLevel: 'all',
		freeDimensionOverrides: { batch: 1 }
	});
	const device = await ort.env.webgpu.device;
	let lost = false;
	const gone = device.lost.then(() => {
		lost = true;
	});
	onProgress({ stage: 'load', done: 1, total: 1 });

	const { segment, stft, waveform } = model.net;
	const spectra = [1, 2, stft.bins, stft.frames];
	return {
		async run(input: NetInput): Promise<NetOutput> {
			const out = await session.run({
				spec_real: new ort.Tensor('float32', input.re, spectra),
				spec_imag: new ort.Tensor('float32', input.im, spectra),
				...(waveform ? { audio: new ort.Tensor('float32', input.audio, [1, 2, segment]) } : {})
			});
			return {
				re: out.out_spec_real.data as Float32Array,
				im: out.out_spec_imag.data as Float32Array,
				wave: waveform ? (out.out_wave.data as Float32Array) : null
			};
		},
		async alive() {
			// a loss that this thread has not heard of yet comes out in a round trip
			await Promise.race([gone, device.queue.onSubmittedWorkDone().catch(() => {})]);
			return !lost;
		},
		release: () => session.release()
	};
}
