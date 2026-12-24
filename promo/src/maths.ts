export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const mix = (a: number, b: number, k: number) => a + (b - a) * k;
/** 0 before `a`, 1 after `b`, a straight line between. */
export const span = (x: number, a: number, b: number) => clamp((x - a) / (b - a));
export const smooth = (x: number, a = 0, b = 1) => {
	const k = span(x, a, b);
	return k * k * (3 - 2 * k);
};
export const outCubic = (k: number) => 1 - (1 - clamp(k)) ** 3;
export const outExpo = (k: number) => (k >= 1 ? 1 : 1 - 2 ** (-10 * clamp(k)));
export const inExpo = (k: number) => (k <= 0 ? 0 : 2 ** (10 * clamp(k) - 10));
export const inCubic = (k: number) => clamp(k) ** 3;
export const inOut = (k: number) => {
	const x = clamp(k);
	return x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2;
};
/** Overshoots a little and settles. */
export const outBack = (k: number, s = 1.4) => {
	const x = clamp(k) - 1;
	return 1 + (s + 1) * x ** 3 + s * x ** 2;
};
/** 1 at the moment `t0`, dying away after it. */
export const hit = (t: number, t0: number, decay = 0.12) =>
	t < t0 ? 0 : Math.exp(-(t - t0) / decay);

/** A repeatable random number in 0..1 for any pair of numbers. */
export function rand(i: number, j = 0) {
	let h = Math.imul(i | 0, 0x9e3779b1) ^ Math.imul((j | 0) + 0x7f4a7c15, 0x85ebca6b);
	h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
	h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
	return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}
/** Smooth noise over time in -1..1. */
export function drift(t: number, seed = 0) {
	const i = Math.floor(t);
	const f = t - i;
	const k = f * f * f * (f * (f * 6 - 15) + 10);
	return mix(rand(i, seed), rand(i + 1, seed), k) * 2 - 1;
}
