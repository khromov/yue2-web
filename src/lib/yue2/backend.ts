// The contract every inference engine implements. The shared pipeline (src/lib/yue2/pipeline.ts)
// owns tokenization, prompts, sampling, RNG, guidance and the ODE solver; a backend only owns
// weights, the KV cache and the three networks' forward passes. Both engines therefore run the
// exact same algorithm, and a difference between them is a difference of the backend.
//
// Full semantics, with pointers into yue2.cpp: docs/ENGINE_CONTRACT.md

import type { HFFile } from './models';

export type BackendId = 'webgpu-gguf' | 'onnx-webgpu' | 'mock';

/** Logical model, independent of the engine's file format. */
export type ModelFamily = 'ftw-4.6b' | 'yue2-3b';

/** Logical decoder (VAE). */
export type DecoderId = 'map-vae' | 'rs-x3-v1' | 'rs-x3-v2';

export interface LoadProgress {
	/** What is happening, for the UI: "Downloading YuE2-RS-FTW-4.6B-Q6_K.gguf", "Uploading weights". */
	label: string;
	/** Bytes (or units) done and total for this label; total 0 = indeterminate. */
	loaded: number;
	total: number;
}
export type ProgressFn = (p: LoadProgress) => void;

/** A precision / file set an engine offers for a model, e.g. GGUF Q6_K or ONNX int8. */
export interface WeightOption {
	id: string;
	label: string;
	/** Total download in bytes for this option (AR + NAR; decoders are separate). */
	bytes: number;
	/** Short note for the picker, e.g. "official quant, recommended for 8–12 GB GPUs". */
	note?: string;
	default?: boolean;
}

export interface DecoderOption {
	id: DecoderId;
	label: string;
	bytes: number;
	note?: string;
	default?: boolean;
}

/** Static description of an engine, available before it is instantiated. */
export interface BackendDescriptor {
	id: BackendId;
	label: string;
	description: string;
	models: Partial<Record<ModelFamily, WeightOption[]>>;
	decoders: DecoderOption[];
	/** Lazily imports the implementation (keeps each engine's code out of the other's bundle). */
	create(): Promise<YuE2Backend>;
	/**
	 * The files a run with this selection downloads and caches, besides the tokenizer every engine
	 * shares: the page tells a first run, which downloads them, from the next ones.
	 */
	files(model: ModelFamily, weights: string, decoder: DecoderId): HFFile[];
}

export interface DeviceInfo {
	/** Human-readable adapter description, e.g. "apple / metal-3". */
	adapter: string;
	features: string[];
	limits: Record<string, number>;
}

/** What a GPU kernel is: exact (yue2.cpp's rounding), fast, or fast with half-precision sums. */
export type KernelKind = 'f16' | 'fast' | 'exact';

/** The kernels a run gets on this device, for the page to show (Pro mode's run panel). */
export interface KernelReport {
	/**
	 * 'fast': some fast kernel runs, and the parts below say where. Else every kernel is exact:
	 * fast mode is off, nobody has timed this kind of GPU, or the fast kernels do not run on it.
	 */
	use: 'fast' | 'off' | 'untimed' | 'unfit';
	music: KernelKind[];
	sound: KernelKind[];
	decoder: KernelKind[];
}

/**
 * A backend instance. All methods may be called from a Web Worker (the pipeline runs in one).
 * Calls are strictly sequential: the pipeline never issues a call before the previous resolved.
 * A call that rejects (an abort, a GPU error) leaves the backend usable unless `lost` is now
 * true: the pipeline frees the KV cache and the next run ("Try again") calls it again, with the
 * towers it had loaded still loaded.
 */
export interface YuE2Backend {
	readonly id: BackendId;

	/** Acquire the GPU device. Throws an Error with a user-readable message if WebGPU is unusable. */
	init(): Promise<DeviceInfo>;

	// ---------------------------------------------------------------- weights
	// The pipeline loads one tower at a time (AR for the score and the music tokens, then NAR, then
	// the VAE) and unloads it after its stage. A backend that can afford to keep several resident
	// may treat unload as a hint, but must free memory when asked to load something that won't fit.

	// `signal` (optional on every long call): abort downloads and work as soon as it fires, then
	// reject with signal.reason; a load that is aborted or fails must free what it allocated.

	/** Music tower: embeddings, AR layers, final norm, LM head. */
	loadAR(
		model: ModelFamily,
		weights: string,
		onProgress?: ProgressFn,
		signal?: AbortSignal
	): Promise<void>;
	unloadAR(): Promise<void>;
	/** Sound tower: nar_* layers, final norm, vae2llm, llm2vae, time embedder. */
	loadNAR(
		model: ModelFamily,
		weights: string,
		onProgress?: ProgressFn,
		signal?: AbortSignal
	): Promise<void>;
	unloadNAR(): Promise<void>;
	loadVAE(decoder: DecoderId, onProgress?: ProgressFn, signal?: AbortSignal): Promise<void>;
	unloadVAE(): Promise<void>;

	// ---------------------------------------------------------------- KV cache
	// The cache belongs to the backend but outlives the towers: the NAR reads what the AR wrote.
	// It is organised in "sets" (independent sequences: one per guidance stream), each with a
	// capacity in rows (tokens). Layer count comes from the loaded model.

	/**
	 * Make the cache hold `sets` sets of `rows` rows each. Sets below min(old, new) keep their
	 * contents and lengths (rows beyond the new capacity are dropped); new sets start empty.
	 * Called with sets = 1..3 before each AR stage (up to 8 for the studio's emphasis, edit.ts) and
	 * with sets = 1 before the NAR.
	 */
	kvConfigure(sets: number, rows: number): Promise<void>;
	/** Valid length (rows written) of a set. */
	kvLength(set: number): number;
	/** Drop every row at index >= len of a set. */
	kvTrim(set: number, len: number): void;
	/** Copy set src (rows and length) into set dst. */
	kvCopy(src: number, dst: number): Promise<void>;
	/** Free the cache entirely. */
	kvFree(): Promise<void>;

	// ---------------------------------------------------------------- AR (music tower)

	/**
	 * Append `tokens` to set `set` at positions kvLength(set).. and run them causally (a prefill when
	 * tokens.length > 1, one step when 1). Returns the logits of the LAST token for vocabulary rows
	 * [row0, row0 + rows) only (see PHASES in constants.ts), as float32.
	 * rows = 0 means no logits are wanted (the forward only extends the cache): the backend may
	 * skip the LM head and returns an empty array. Here and in arForwardBatch.
	 */
	arForward(set: number, tokens: Int32Array, row0: number, rows: number): Promise<Float32Array>;

	/**
	 * One decode step for several sets at once (the guidance streams): token i is appended to set
	 * sets[i] at its own position kvLength(sets[i]). Returns [N * rows] float32 logits, in the
	 * order of `sets` (empty for rows = 0, see arForward). Sets may have different lengths.
	 */
	arForwardBatch(
		tokens: Int32Array,
		sets: Int32Array,
		row0: number,
		rows: number
	): Promise<Float32Array>;

	/**
	 * Optional. Append `tokens` (1 to EACH_MOST of them, guess.ts) to ONE set at positions
	 * kvLength(set).. and run them causally in one forward, as arForward does, but return the
	 * logits of EVERY token: [tokens.length * rows] float32, token after token (empty for rows = 0,
	 * see arForward). Row i is what one step per token would give after tokens[0..i], so the
	 * caller may keep the first rows and kvTrim the rest away.
	 * Several tokens in one forward may round differently than one after another, so the pipeline
	 * calls it in fast mode only (the request's `fast`), for the score's guessed tokens
	 * (pipeline.ts writeAhead). Without it the pipeline makes one arForwardBatch per token.
	 */
	arForwardEach?(
		set: number,
		tokens: Int32Array,
		row0: number,
		rows: number
	): Promise<Float32Array>;

	/** Optional. False: do not guess score tokens on this device, though arForwardEach is there. */
	readonly guesses?: boolean;

	/** Optional. The kernels the next run gets, once setFastMode has settled. */
	kernels?(): KernelReport;

	// ---------------------------------------------------------------- NAR (sound tower)

	/**
	 * One velocity evaluation of the flow-matching sound tower.
	 *  - x: [T, 64] float32, time-major: the current latent state of the T content frames.
	 *    The backend surrounds it with one zero frame before and after (LATENT_START/END), so the
	 *    latent block is N = T + 2 frames, at RoPE positions arLen .. arLen + N - 1.
	 *  - arLen: rows [0, arLen) of cache set `set` form the AR prefix the block attends to (no mask).
	 *  - t: the flow time AFTER the timestep shift, i.e. the value the sinusoidal time features are
	 *    computed from (see docs/ENGINE_CONTRACT.md: nar_shift_t(nar_logit_clamped(t_grid))).
	 * Returns v: [T, 64] float32 (the START/END frames dropped), the caller's to change and keep.
	 */
	narVelocity(
		x: Float32Array,
		T: number,
		arLen: number,
		set: number,
		t: number
	): Promise<Float32Array>;

	// ---------------------------------------------------------------- VAE

	/**
	 * Decode latents [T, 64] (time-major float32) to 48 kHz stereo. Returns planar float32
	 * [2 * T * 1920]: left channel then right channel. Tiling is the backend's business.
	 */
	vaeDecode(
		latents: Float32Array,
		T: number,
		onProgress?: (done: number, total: number) => void,
		signal?: AbortSignal
	): Promise<Float32Array>;

	/**
	 * True once the GPU device is lost (driver reset, out of memory, crash). The session then
	 * disposes the backend and creates a fresh one for the next request.
	 */
	readonly lost?: boolean;

	/**
	 * Optional. Fast mode (on unless the request turns it off): kernels that change float rounding
	 * but not the algorithm, within the yue2.cpp tolerances (docs/ENGINE_CONTRACT.md). Off: the
	 * engine's exact kernels, bit-identical to its output before fast mode existed. Takes effect
	 * from the next call; weights stay loaded. The first time it is turned on the engine may test
	 * its fast kernels (resolve before the next call; a rejection is a run error). Engines without
	 * fast kernels omit it.
	 */
	setFastMode?(on: boolean): void | Promise<void>;

	/**
	 * Paced mode, for engines that schedule their own GPU work: true or false, or null for the
	 * engine's choice for this device (on for phones and tablets, whose display shares the GPU).
	 * The GPU gets the work a piece at a time, each waited for: slower, the same results. Returns
	 * whether it is on. `mobile`: the page knows the device is a phone or tablet the browser does not
	 * say is one (an iPad names itself a Mac).
	 */
	setPacing?(pref: boolean | null, mobile?: boolean): boolean;

	/** Release everything (device included). */
	dispose(): Promise<void>;
}
