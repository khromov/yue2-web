// The stem colours as studio.css has them: told apart by every eye, words readable on every ground.
// Distances are Euclidean in OKLab x 100, colour blindness as Machado, Oliveira and Fernandes (2009)
// simulate it at full severity.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { STEM_KINDS, type StemKind } from '../../model';

const css = readFileSync(new URL('./studio.css', import.meta.url), 'utf8');
const app = readFileSync(new URL('../../../../app.css', import.meta.url), 'utf8');

function token(name: string, from = css): string {
	const hex = new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(from)?.[1];
	if (!hex) throw new Error(`no --${name}`);
	return hex;
}

type Three = [number, number, number];
const linear = (hex: string): Three =>
	[1, 3, 5].map((i) => {
		const c = parseInt(hex.slice(i, i + 2), 16) / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	}) as Three;

const luminance = ([r, g, b]: Three) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
function contrast(a: string, b: string): number {
	const [lo, hi] = [luminance(linear(a)), luminance(linear(b))].sort((x, y) => x - y);
	return (hi + 0.05) / (lo + 0.05);
}

const EYES = {
	full: [1, 0, 0, 0, 1, 0, 0, 0, 1],
	protan: [
		0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998
	],
	deutan: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881]
};

function seen(hex: string, eye: keyof typeof EYES): Three {
	const c = linear(hex);
	const m = EYES[eye];
	const [r, g, b] = [0, 3, 6].map((i) =>
		Math.max(0, Math.min(1, m[i] * c[0] + m[i + 1] * c[1] + m[i + 2] * c[2]))
	);
	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
	const n = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
	return [
		0.2104542553 * l + 0.793617785 * n - 0.0040720468 * s,
		1.9779984951 * l - 2.428592205 * n + 0.4505937099 * s,
		0.0259040371 * l + 0.7827717662 * n - 0.808675766 * s
	];
}

function apart(a: string, b: string, eye: keyof typeof EYES): number {
	const [x, y] = [seen(a, eye), seen(b, eye)];
	return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

const stem = (kind: StemKind) => token(`stem-${kind}`);
const pairs = STEM_KINDS.flatMap((a, i) => STEM_KINDS.slice(i + 1).map((b) => [a, b] as const));
/** What the splitters make, side by side in nearly every song. */
const SPLIT: StemKind[] = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other'];

describe('the stem colours', () => {
	it('differ for every eye, any two of them', () => {
		for (const [a, b] of pairs) {
			const close = SPLIT.includes(a) && SPLIT.includes(b);
			const blind = Math.min(apart(stem(a), stem(b), 'protan'), apart(stem(a), stem(b), 'deutan'));
			expect(blind, `${a} and ${b}, colour blind`).toBeGreaterThan(close ? 9 : 7);
			expect(apart(stem(a), stem(b), 'full'), `${a} and ${b}`).toBeGreaterThan(close ? 16 : 14.5);
		}
	});

	it('are none of the colours that mean something else', () => {
		for (const kind of STEM_KINDS) {
			for (const [name, least] of [
				['signal', 20],
				['warn', 12],
				['err', 12]
			] as const) {
				// recordings and errors are both red: errors have a sign and words
				if (kind === 'recording' && name === 'err') continue;
				const other = token(name, app);
				expect(apart(stem(kind), other, 'full'), `${kind}, --${name}`).toBeGreaterThan(least);
				const blind = Math.min(
					apart(stem(kind), other, 'protan'),
					apart(stem(kind), other, 'deutan')
				);
				expect(blind, `${kind}, --${name}, colour blind`).toBeGreaterThan(7);
			}
		}
	});

	it('can be seen: 3:1 for the waveform and the edge, 4.5:1 for words', () => {
		const surfaces = ['bg', 'bg-2', 'panel', 'panel-2', 'panel-3'].map((s) => token(s, app));
		for (const kind of STEM_KINDS) {
			const [fill, fill2] = [token(`stem-${kind}-fill`), token(`stem-${kind}-fill-2`)];
			expect(contrast(stem(kind), fill), `${kind} on its fill`).toBeGreaterThanOrEqual(3);
			for (const s of surfaces.slice(0, 4))
				expect(contrast(stem(kind), s), `${kind} on ${s}`).toBeGreaterThanOrEqual(3);
			for (const ground of [fill, fill2, ...surfaces]) {
				const words = contrast(token(`stem-${kind}-text`), ground);
				expect(words, `${kind} words on ${ground}`).toBeGreaterThanOrEqual(4.5);
			}
			// ordinary words lie on the clips too
			for (const ink of ['text', 'muted'])
				expect(contrast(token(ink, app), fill2), `--${ink} on ${kind}`).toBeGreaterThanOrEqual(4.5);
		}
	});

	it('reach what is marked data-stem', () => {
		for (const kind of STEM_KINDS) {
			const rule = new RegExp(`\\[data-stem='${kind}'\\] \\{([^}]*)\\}`).exec(css)?.[1] ?? '';
			for (const part of ['', '-fill', '-fill-2', '-text'])
				expect(rule).toContain(`--stem${part}: var(--stem-${kind}${part});`);
		}
	});
});
