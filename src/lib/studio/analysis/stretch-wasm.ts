// Signalsmith Stretch (MIT) without its AudioWorklet: the package hides its WebAssembly behind an
// audio node, which can't run in a worker and stretches only while a sound plays. Loaded where
// AudioWorkletProcessor exists, the package registers its processor instead; so it is given one
// for the moment of loading, and the processor hands over the WebAssembly functions.

/** The functions compiled from the library, as its web/emscripten/main.cpp has them. */
export interface StretchWasm {
	HEAP8: Int8Array;
	_presetDefault(channels: number, sampleRate: number): void;
	_reset(): void;
	_inputLatency(): number;
	_outputLatency(): number;
	/** Room for `length` samples of each channel in, then as much out; returns where it is. */
	_setBuffers(channels: number, length: number): number;
	/** Fills the past with the `length` samples in the buffers. */
	_seek(length: number, rate: number): void;
	_process(inputs: number, outputs: number): void;
}

interface Processor {
	port: { onmessage: unknown; postMessage(message: unknown): void };
	wasmModule: StretchWasm | null;
}

type ProcessorClass = new (options: {
	numberOfOutputs: number;
	outputChannelCount: number[];
}) => Processor;

let loading: Promise<StretchWasm> | null = null;

export function loadStretch(): Promise<StretchWasm> {
	loading ??= load();
	// a failed load must not stick: the next call tries again
	loading.catch(() => (loading = null));
	return loading;
}

/** Sets a global for a while; the function it returns puts back what was there. */
function lend(name: string, value: unknown): () => void {
	const before = Object.getOwnPropertyDescriptor(globalThis, name);
	Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
	return () => {
		if (before) Object.defineProperty(globalThis, name, before);
		else delete (globalThis as unknown as Record<string, unknown>)[name];
	};
}

async function load(): Promise<StretchWasm> {
	const found: ProcessorClass[] = [];
	const giveBack = [
		lend(
			'AudioWorkletProcessor',
			class {
				port = { onmessage: null, postMessage: () => {} };
			}
		),
		lend('registerProcessor', (_: string, processor: ProcessorClass) => found.push(processor)),
		// Read when the WebAssembly is ready, for messages nobody listens to
		lend('sampleRate', 48000)
	];
	try {
		await import('signalsmith-stretch');
		if (!found.length) throw new Error('The time stretcher was loaded by something else before.');
		return await start(found[0]);
	} finally {
		for (const back of giveBack) back();
	}
}

function start(Registered: ProcessorClass): Promise<StretchWasm> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error('The time stretcher did not start.')), 30_000);
		const processor = new Registered({ numberOfOutputs: 1, outputChannelCount: [2] });
		// It says so through its port once the WebAssembly is ready
		processor.port.postMessage = () => {
			clearTimeout(timer);
			if (processor.wasmModule) resolve(processor.wasmModule);
			else reject(new Error('The time stretcher has another shape than expected.'));
		};
	});
}
