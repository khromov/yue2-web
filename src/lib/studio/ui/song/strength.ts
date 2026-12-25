// The strength dials in words: what the figures mean is measured in the model's own scale, which
// tells nobody anything.

export type HowStrong = 'loose' | 'lighter' | 'usual' | 'stronger' | 'strongest';

/** Where a value lies between the ends of its dial, seen from the usual one. */
export function howStrong(
	value: number,
	[least, most]: readonly [number, number],
	usual: number
): HowStrong {
	const off = value < usual ? (value - usual) / (usual - least) : (value - usual) / (most - usual);
	if (Math.abs(off) < 0.08) return 'usual';
	if (off < 0) return off < -0.6 ? 'loose' : 'lighter';
	return off > 0.6 ? 'strongest' : 'stronger';
}
