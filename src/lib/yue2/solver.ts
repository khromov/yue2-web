// Flow-matching ODE solvers of the sound stage, on the uniform time grid from t = 1 (noise) to
// t = 0 (latents), x <- x - v dt. Ports of yue2.cpp src/nar.h (midpoint, m-a-p's original) and of
// Ruach Studio's engine (multistep = Adams–Bashforth 2, heun, euler; see INTEGRATION.md §5).

export type Solver = 'multistep' | 'midpoint' | 'heun' | 'euler';

export const SOLVERS: { id: Solver; label: string; evalsPerStep: number; note: string }[] = [
	{ id: 'multistep', label: 'Multistep (AB2)', evalsPerStep: 1, note: 'Ruach Studio default' },
	{ id: 'midpoint', label: 'Midpoint', evalsPerStep: 2, note: 'm-a-p reference' },
	{ id: 'heun', label: 'Heun', evalsPerStep: 2, note: 'second order' },
	{ id: 'euler', label: 'Euler', evalsPerStep: 1, note: 'first order' }
];

/** Raw timestep of the reference schedule: the logit of t, saturated at ±20. */
export function logitClamped(t: number): number {
	if (t >= 1) return 20;
	if (t <= 0) return -20;
	const v = Math.log(t / (1 - t));
	return Math.max(-20, Math.min(20, v));
}

/** The release shift curve applied to sigmoid(raw): the t the time features are computed from. */
export function shiftT(rawT: number, shift: number): number {
	const sig = 1 / (1 + Math.exp(-rawT));
	return Math.fround((shift * sig) / (1 + (shift - 1) * sig));
}

/** The time value a backend receives for grid time t. */
export function networkTime(t: number, shift = 1): number {
	return shiftT(logitClamped(Math.fround(t)), shift);
}

export type Velocity = (x: Float32Array, t: number) => Promise<Float32Array>;

export function evaluations(solver: Solver, steps: number): number {
	return steps * (solver === 'midpoint' || solver === 'heun' ? 2 : 1);
}

/**
 * Integrate x (the noise on entry, the latents on exit) in place.
 * `velocity(x, t)` receives the grid time t; map it with networkTime() before the backend.
 */
export async function solve(
	x: Float32Array,
	steps: number,
	solver: Solver,
	velocity: Velocity,
	onStep?: (step: number, steps: number) => void,
	signal?: AbortSignal
): Promise<Float32Array> {
	const n = x.length;
	const dt = Math.fround(1 / steps);
	const tmp = new Float32Array(n);
	let prev: Float32Array | null = null;
	for (let step = 0; step < steps; step++) {
		signal?.throwIfAborted();
		const t = Math.fround(1 - step * dt);
		const v1 = await velocity(x, t);
		if (solver === 'euler') {
			for (let i = 0; i < n; i++) x[i] -= v1[i] * dt;
		} else if (solver === 'multistep') {
			if (!prev) {
				for (let i = 0; i < n; i++) x[i] -= v1[i] * dt;
			} else {
				for (let i = 0; i < n; i++) x[i] -= (1.5 * v1[i] - 0.5 * prev[i]) * dt;
			}
			prev = v1;
		} else if (solver === 'midpoint') {
			const half = Math.fround(dt * 0.5);
			for (let i = 0; i < n; i++) tmp[i] = x[i] - v1[i] * half;
			signal?.throwIfAborted();
			const v2 = await velocity(tmp, Math.fround(t - half));
			for (let i = 0; i < n; i++) x[i] -= v2[i] * dt;
		} else {
			for (let i = 0; i < n; i++) tmp[i] = x[i] - v1[i] * dt;
			signal?.throwIfAborted();
			const v2 = await velocity(tmp, Math.fround(t - dt));
			for (let i = 0; i < n; i++) x[i] -= 0.5 * (v1[i] + v2[i]) * dt;
		}
		onStep?.(step + 1, steps);
	}
	return x;
}
