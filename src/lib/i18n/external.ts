// Text the UI shows but other modules write, in English: model descriptions (yue2/models.ts),
// presets (yue2/request.ts), solvers (yue2/solver.ts), the engines' descriptions and notes
// (engines/*/descriptor.ts), the WebGPU check (yue2/client.ts), request validation and the
// pipeline's stage lines. Those modules stay in English; each other language translates their
// text here, keyed by the English itself. Text not in the catalog (an engine's own error, a log
// line, a sentence its module has since reworded) is shown as written: external.spec.ts checks
// that everything the modules write today is covered.

export const EXTERNAL_TEXTS = [
	// models
	'Ruach Studio’s depth-upscaled YuE2 (38 layers), trained further on 6,648 h of music.',
	'The original lyrics-to-song model by m-a-p (28 layers).',

	// presets and solvers
	'Ruach Studio · Music up to 8:00',
	'Fast draft',
	'm-a-p reference',
	'Multistep (AB2)',
	'Midpoint',
	'Heun',
	'Euler',
	'Ruach Studio default',
	'second order',
	'first order',

	// engines
	'Hand-written WebGPU kernels running the official GGUF quantizations, streamed straight from Hugging Face.',
	'onnxruntime-web on the WebGPU execution provider, running ONNX exports of the models.',
	'A stand-in engine for testing the interface: no GPU, no download, sine tones.',
	'official quant, up to 2.2 GB of weights on the GPU per tower; validated against yue2.cpp',
	'recommended by the authors, up to 3.0 GB per tower; Q8_0 path validated on synthetic tensors only',
	'Serveurperso GGUF, up to 1.8 GB of weights on the GPU per tower; validated against yue2.cpp',
	'Serveurperso GGUF, up to 2.4 GB per tower; Q8_0 path validated on synthetic tensors only',
	'float32, ~0.25 GB of weights + ~0.55 GB of tile buffers',
	'float32, ~0.77 GB of weights + ~0.62 GB of tile buffers',
	'Ruach Studio’s pick of the x3 decoders; float32, ~0.77 GB of weights + ~0.62 GB of tile buffers',
	'Ruach Studio’s 256 chain: slightly lighter treble than RS x3; float32, about as much GPU memory',
	'8-bit weights in blocks of 32 (as GGUF Q8_0); recommended',
	'4-bit weights: smaller and lower quality, not recommended for the 4.6B',

	// the WebGPU check
	'This browser has no WebGPU. Use a recent Chrome or Edge, Safari 26+, or Firefox 141+ on Windows.',
	'WebGPU is present but no GPU adapter is available.',

	// request validation
	'The style, lyrics and score must be text.',
	'Write a style line, lyrics, or both.',
	'Unknown score mode.',
	'Unknown solver.',
	'The length must be at least one second.',
	'Steps must be an integer from 1 to 200.',
	'Guidance must be in (0, 10], or −1 for the protocol default.',
	'Lyrics guidance must be in [0, 10].',
	'Seeds must be whole numbers (−1 draws a new one).',
	'Fast mode must be on or off.',
	'Score retries must be a whole number from 0 to 8.',
	'The music tokens to replay are not valid codec values (0–32767).',
	'Score sampling is outside the protocol bounds',
	'Music token sampling is outside the protocol bounds',

	// the engine worker and its client (yue2/worker.ts, yue2/client.ts)
	'The engine worker crashed.',
	'The engine worker sent a broken message.',
	'The engine worker has stopped.',
	'The engine was stopped.',
	'Unknown error.',

	// the pipeline's stage lines (those with a number are messages: pipeline.*)
	'Starting the engine',
	'Loading the tokenizer',
	'Loading the music tower',
	'Loading the sound tower',
	'Loading the decoder',
	'Writing the score',
	'Writing the musical tokens',
	'Reading the musical tokens',
	'Painting the sound',
	'Decoding the audio'
] as const;

export type ExternalText = (typeof EXTERNAL_TEXTS)[number];

/** A language's translations of every external text: a missing one is a type error. */
export type ExternalCatalog = Record<ExternalText, string>;
