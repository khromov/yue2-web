// The splitters' networks on the GPU: onnxruntime-web, in the build and the setup the ONNX engine
// uses. Runs in the splitter's worker.

import { loadOrt, type OrtSession } from '../../engines/onnx/ort';
import { hfUrl, isOverridden } from '../../yue2/models';
import { cacheKey, deleteCached, openSource } from '../../yue2/storage';
import { splitterFile, type SplitterFile, type SplitterModel } from './catalog';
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

/** Bytes read at once: what comes from a mirror is not cached, and shows its progress by these. */
const READ_STEP = 32 << 20;

async function readFile(
	file: SplitterFile,
	onProgress: (p: SplitProgress) => void
): Promise<Uint8Array<ArrayBuffer>> {
	const url = hfUrl(file);
	const report = (done: number) => onProgress({ stage: 'download', done, total: file.size });
	const source = await openSource(url, { size: file.size, onProgress: report });
	const mirrored = isOverridden(url);
	const bytes = new Uint8Array(file.size);
	for (let at = 0; at < file.size; at += READ_STEP) {
		const part = await source.read(at, Math.min(READ_STEP, file.size - at));
		bytes.set(part, at);
		if (mirrored) report(at + part.length);
	}
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
	const hex = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
	if (hex !== file.sha256) {
		// the next try fetches it anew
		if (!mirrored) await deleteCached(await cacheKey(url)).catch(() => {});
		throw new Error(`${file.path} is damaged: it is not the file that was asked for.`);
	}
	return bytes;
}

export async function openNet(
	model: SplitterModel,
	onProgress: (p: SplitProgress) => void
): Promise<OpenNet> {
	const gpu = (navigator as Navigator & { gpu?: GPU }).gpu;
	const adapter = await gpu?.requestAdapter({ powerPreference: 'high-performance' });
	if (!adapter) throw new Error('Splitting into stems needs WebGPU, which is not available here.');
	const f16 = adapter.features.has('shader-f16');
	const bytes = await readFile(splitterFile(model, f16), onProgress);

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
