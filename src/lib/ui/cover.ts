// Generative cover art for a take: colours from the music (style + music seed), light and angle
// from the sound seed, so new takes of the same music share a palette but never a cover.

function fnv(text: string): number {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
}

export interface CoverVars {
	'--c1': string;
	'--c2': string;
	'--c3': string;
	'--x': string;
	'--y': string;
	'--a': string;
}

export function coverVars(style: string, lmSeed: number, seed: number): CoverVars {
	const m = fnv(`${style.trim().toLowerCase()}|${lmSeed}`);
	const s = fnv(`sound|${seed}`);
	const h1 = m % 360;
	const h2 = (h1 + 40 + ((m >>> 9) % 90)) % 360;
	const h3 = (h1 + 170 + ((m >>> 17) % 60)) % 360;
	return {
		'--c1': `hsl(${h1} 88% 62%)`,
		'--c2': `hsl(${h2} 92% 54%)`,
		'--c3': `hsl(${h3} 60% 22%)`,
		'--x': `${18 + (s % 64)}%`,
		'--y': `${14 + ((s >>> 7) % 60)}%`,
		'--a': `${(s >>> 13) % 360}deg`
	};
}

/** The vars as an inline style string. */
export function coverStyle(style: string, lmSeed: number, seed: number): string {
	return Object.entries(coverVars(style, lmSeed, seed))
		.map(([k, v]) => `${k}: ${v}`)
		.join('; ');
}
