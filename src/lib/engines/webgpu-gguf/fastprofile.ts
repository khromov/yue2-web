// Which of fast mode's kernels a GPU runs. A fast kernel rounds differently from the exact one, so
// it has to earn its place: it runs only where it was timed against the exact kernel on that kind
// of GPU and won clearly. A table, not a timing on each visitor's device: a device then never
// changes its arithmetic, and with it a seed's song, because one timing came out noisy.

/** The fast kernels in use, and the tile rule of both modes. */
export interface FastProfile {
	/** Subgroup flash attention (sound tower, prefill). */
	flash: boolean;
	/** Sound tower: subgroup flash attention with its P V products summed in f16. */
	flash2: boolean;
	/** Subgroup decode attention. */
	decode: boolean;
	/** Decode GEMV: from this many rows (guidance streams) on; Infinity: never. */
	gemvFrom: number;
	/** FMA arithmetic in the GEMM and the decoder's convolutions. */
	gemm: boolean;
	/** Sound tower: the GEMM with f16 tiles and f16 sums of a K step. */
	gemmHalf: boolean;
	/** Guessed score tokens (backend.ts `guesses`): several rows a forward, seen to give the bits of one. */
	guess: boolean;
	/**
	 * Both modes: GEMM grids of fewer workgroups take the 64 x 64 tile. A tile never changes a
	 * bit (validate.ts tileParity), so this is speed alone.
	 */
	smallGrid: number;
}

/** Workgroups below which a GEMM uses the 64 x 64 tile, unless a GPU's own row says otherwise. */
const SMALL_GRID = 320;

/** Every fast kernel: what the measurements compare with the exact ones. */
export const ALL_FAST: FastProfile = {
	flash: true,
	flash2: true,
	decode: true,
	gemvFrom: 1,
	gemm: true,
	gemmHalf: true,
	guess: true,
	smallGrid: SMALL_GRID
};

/** GPUs nobody has timed: fast mode computes what exact mode does, so songs match yue2.cpp's. */
export const NOT_TIMED: FastProfile = {
	flash: false,
	flash2: false,
	decode: false,
	gemvFrom: Infinity,
	gemm: false,
	gemmHalf: false,
	guess: false,
	smallGrid: SMALL_GRID
};

/**
 * By adapter vendor and architecture, as WebGPU names them. Measured with YuE2-3B Q6_K in Chrome
 * 159 on an M5 Pro and on a Pixel 6a (Mali-G78): docs/PERFORMANCE.md has the timings.
 */
const MEASURED: Record<string, FastProfile> = {
	'apple metal-3': {
		flash: true,
		flash2: true,
		decode: true,
		gemvFrom: 3,
		gemm: true,
		gemmHalf: true,
		guess: true,
		smallGrid: SMALL_GRID
	},
	'arm valhall': {
		flash: true,
		flash2: true,
		decode: false,
		gemvFrom: 3,
		gemm: false,
		gemmHalf: false,
		guess: true,
		smallGrid: 0
	}
};

export function fastProfile(vendor: string, architecture: string): FastProfile {
	const v = vendor.toLowerCase();
	// Chrome names Apple's GPUs by their Metal generation: a later name is no other kind of GPU.
	// Another name is another browser, which compiles the kernels in its own way: not timed.
	const a = v === 'apple' && /^metal-/i.test(architecture) ? 'metal-3' : architecture.toLowerCase();
	return MEASURED[`${v} ${a}`] ?? NOT_TIMED;
}
