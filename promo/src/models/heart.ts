import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { material } from '../stage.ts';
import { clamp, mix, rand, smooth } from '../maths.ts';
import { iron, lathe } from './metal.ts';

// The shape, as a signed distance

type V = [number, number, number];
const smin = (a: number, b: number, k: number) => {
	const h = Math.max(k - Math.abs(a - b), 0) / k;
	return Math.min(a, b) - (h * h * h * k) / 6;
};
function ellipsoid(x: number, y: number, z: number, c: V, r: V, turn: number) {
	const dx = x - c[0];
	const dy = y - c[1];
	const cs = Math.cos(turn);
	const sn = Math.sin(turn);
	const px = (cs * dx + sn * dy) / r[0];
	const py = (-sn * dx + cs * dy) / r[1];
	const pz = (z - c[2]) / r[2];
	const k = Math.hypot(px, py, pz);
	const g = Math.hypot(px / r[0], py / r[1], pz / r[2]);
	return g < 1e-6 ? -Math.min(...r) : (k * (k - 1)) / g;
}
function capsule(x: number, y: number, z: number, a: V, b: V, ra: number, rb: number) {
	const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
	const ap = [x - a[0], y - a[1], z - a[2]];
	const k = clamp(
		(ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2)
	);
	return Math.hypot(ap[0] - ab[0] * k, ap[1] - ab[1] * k, ap[2] - ab[2] * k) - mix(ra, rb, k);
}
const chain = (x: number, y: number, z: number, pts: V[], r: number[], k: number) => {
	let d = 9;
	for (let i = 0; i < pts.length - 1; i++)
		d = smin(d, capsule(x, y, z, pts[i], pts[i + 1], r[i], r[i + 1]), k);
	return d;
};

const AORTA: V[] = [
	[-0.02, 0.4, 0.05],
	[-0.12, 0.95, 0.06],
	[-0.05, 1.3, 0.0],
	[0.18, 1.48, -0.08],
	[0.46, 1.4, -0.18],
	[0.6, 1.12, -0.26],
	[0.62, 0.7, -0.34]
];
const TRUNK: V[] = [
	[-0.2, 0.3, 0.38],
	[-0.02, 0.72, 0.36],
	[0.26, 0.98, 0.2],
	[0.62, 1.02, 0.02],
	[1.02, 1.0, -0.08]
];
export const CAVA: V[] = [
	[-0.66, 0.4, 0.02],
	[-0.6, 0.95, 0.0],
	[-0.56, 1.62, -0.02]
];

function vessels(x: number, y: number, z: number) {
	let d = chain(x, y, z, AORTA, [0.24, 0.23, 0.225, 0.22, 0.2, 0.18, 0.17], 0.06);
	d = smin(d, chain(x, y, z, TRUNK, [0.27, 0.22, 0.2, 0.17, 0.13], 0.06), 0.05);
	d = smin(d, chain(x, y, z, CAVA, [0.2, 0.16, 0.16], 0.05), 0.05);
	d = smin(d, capsule(x, y, z, [-0.06, 1.35, 0], [-0.17, 1.85, 0.0], 0.1, 0.085), 0.06);
	d = smin(d, capsule(x, y, z, [0.12, 1.46, -0.05], [0.09, 1.9, -0.06], 0.085, 0.075), 0.06);
	d = smin(d, capsule(x, y, z, [0.33, 1.46, -0.13], [0.36, 1.88, -0.14], 0.085, 0.075), 0.06);
	d = smin(d, capsule(x, y, z, [0.5, 0.5, -0.2], [1.08, 0.64, -0.24], 0.13, 0.095), 0.09);
	d = smin(d, capsule(x, y, z, [0.5, 0.35, -0.22], [1.1, 0.32, -0.3], 0.13, 0.09), 0.09);
	d = smin(d, capsule(x, y, z, [-0.58, 0, -0.25], [-0.6, -0.95, -0.34], 0.17, 0.15), 0.09);
	return d;
}

/** Where the scar runs, seen from the front. */
const scar = (k: number): [number, number] => [
	mix(-0.5, 0.36, k) + 0.05 * Math.sin(k * 7),
	mix(0.26, -0.72, k) + 0.04 * Math.sin(k * 9 + 1)
];

function flesh(x: number, y: number, z: number) {
	// The left ventricle ends in the point; the right one lies in front of it
	let d = ellipsoid(x, y, z, [0.2, -0.36, -0.04], [0.68, 1.06, 0.66], 0.46);
	d = smin(d, ellipsoid(x, y, z, [-0.24, -0.16, 0.2], [0.64, 0.82, 0.52], 0.34), 0.13);
	d = smin(d, ellipsoid(x, y, z, [-0.68, 0.36, 0.02], [0.36, 0.44, 0.38], 0.15), 0.1);
	d = smin(d, ellipsoid(x, y, z, [0.5, 0.5, 0.0], [0.34, 0.24, 0.32], -0.4), 0.09);
	// The groove between the ventricles
	const line = 0.32 + 0.5 * (-y - 0.1) + 0.14 * Math.sin(y * 2.4);
	d += 0.05 * Math.exp(-(((x - line) / 0.07) ** 2)) * smooth(z, 0, 0.3) * smooth(y, 0.55, 0.2);
	// Fibre and fat
	d += 0.013 * Math.sin(x * 9 + y * 13 + 2 * Math.sin(z * 5)) * Math.sin(y * 6 - x * 4 + z * 7);
	d += 0.006 * Math.sin(x * 24 - y * 19) * Math.sin(z * 21 + y * 11);
	return d;
}
function heart(x: number, y: number, z: number) {
	return smin(flesh(x, y, z), vessels(x, y, z), 0.11);
}

const MIN: V = [-1.4, -1.65, -1.05];
const MAX: V = [1.3, 2.05, 1.05];

/** Naive surface nets: one vertex per cell the surface crosses, joined over every crossed edge. */
function mesh(f: (x: number, y: number, z: number) => number, step: number) {
	const n = MAX.map((m, i) => Math.ceil((m - MIN[i]) / step) + 1) as V;
	const [nx, ny, nz] = n;
	const at = (i: number, j: number, k: number) => i + nx * (j + ny * k);
	const v = new Float32Array(nx * ny * nz);
	for (let k = 0; k < nz; k++)
		for (let j = 0; j < ny; j++)
			for (let i = 0; i < nx; i++)
				v[at(i, j, k)] = f(MIN[0] + i * step, MIN[1] + j * step, MIN[2] + k * step);
	const id = new Int32Array(nx * ny * nz).fill(-1);
	const pos: number[] = [];
	const corners = Array.from({ length: 8 }, (_, c) => [c & 1, (c >> 1) & 1, (c >> 2) & 1]);
	const edges: [number, number][] = [];
	for (let a = 0; a < 8; a++) for (const b of [1, 2, 4]) if (!(a & b)) edges.push([a, a | b]);
	for (let k = 0; k < nz - 1; k++)
		for (let j = 0; j < ny - 1; j++)
			for (let i = 0; i < nx - 1; i++) {
				const s = corners.map(([a, b, c]) => v[at(i + a, j + b, k + c)]);
				let count = 0;
				const p = [0, 0, 0];
				for (const [a, b] of edges) {
					if (s[a] < 0 === s[b] < 0) continue;
					const t = s[a] / (s[a] - s[b]);
					for (let q = 0; q < 3; q++) p[q] += mix(corners[a][q], corners[b][q], t);
					count++;
				}
				if (!count) continue;
				id[at(i, j, k)] = pos.length / 3;
				pos.push(
					MIN[0] + (i + p[0] / count) * step,
					MIN[1] + (j + p[1] / count) * step,
					MIN[2] + (k + p[2] / count) * step
				);
			}
	const index: number[] = [];
	const face = (a: number, b: number, c: number, d: number, flip: boolean) => {
		if (a < 0 || b < 0 || c < 0 || d < 0) return;
		if (flip) index.push(a, c, b, a, d, c);
		else index.push(a, b, c, a, c, d);
	};
	for (let k = 1; k < nz - 1; k++)
		for (let j = 1; j < ny - 1; j++)
			for (let i = 1; i < nx - 1; i++) {
				const o = v[at(i, j, k)] < 0;
				if (o !== v[at(i + 1, j, k)] < 0)
					face(
						id[at(i, j - 1, k - 1)],
						id[at(i, j, k - 1)],
						id[at(i, j, k)],
						id[at(i, j - 1, k)],
						!o
					);
				if (o !== v[at(i, j + 1, k)] < 0)
					face(
						id[at(i - 1, j, k - 1)],
						id[at(i - 1, j, k)],
						id[at(i, j, k)],
						id[at(i, j, k - 1)],
						!o
					);
				if (o !== v[at(i, j, k + 1)] < 0)
					face(
						id[at(i - 1, j - 1, k)],
						id[at(i, j - 1, k)],
						id[at(i, j, k)],
						id[at(i - 1, j, k)],
						!o
					);
			}
	return { pos, index };
}

const normal = (x: number, y: number, z: number): V => {
	const e = 0.004;
	const g: V = [
		heart(x + e, y, z) - heart(x - e, y, z),
		heart(x, y + e, z) - heart(x, y - e, z),
		heart(x, y, z + e) - heart(x, y, z - e)
	];
	const l = Math.hypot(...g) || 1;
	return [g[0] / l, g[1] / l, g[2] / l];
};
/** The front of the heart at (x, y). */
function front(x: number, y: number) {
	let z = 1.1;
	for (let i = 0; i < 60; i++) {
		const d = heart(x, y, z);
		if (d < 0.001) break;
		z -= Math.max(0.002, d * 0.7);
		if (z < -0.9) return undefined;
	}
	return new THREE.Vector3(x, y, z);
}

/** How the heart moves when it beats: the ventricles draw in and turn, the vessels swell. */
const beating = /* glsl */ `
uniform float uSqueeze, uSwell;
vec3 beat(vec3 q) {
	float low = smoothstep(.75, -.5, q.y);
	float s = uSqueeze * low;
	float a = .16 * s;
	q.xz = mat2(cos(a), sin(a), -sin(a), cos(a)) * q.xz;
	q.xz *= 1. - .095 * s + .05 * uSwell * (1. - low);
	q.y += (.10 * s) * smoothstep(-.2, -1.5, q.y) + .03 * uSwell * (1. - low);
	return q;
}`;

/** A round cord through points, thinner towards its end; `uv.x` runs along it. */
function cord(pts: THREE.Vector3[], r0: number, r1: number, around = 8, flat = 1) {
	const curve = new THREE.CatmullRomCurve3(pts);
	const n = Math.max(6, pts.length * 4);
	const frames = curve.computeFrenetFrames(n);
	const pos: number[] = [];
	const nor: number[] = [];
	const uv: number[] = [];
	const index: number[] = [];
	for (let i = 0; i <= n; i++) {
		const c = curve.getPointAt(i / n);
		const r = mix(r0, r1, i / n) * (i === n ? 0.05 : 1);
		for (let j = 0; j <= around; j++) {
			const a = (j / around) * Math.PI * 2;
			const d = frames.normals[i]
				.clone()
				.multiplyScalar(Math.cos(a))
				.addScaledVector(frames.binormals[i], Math.sin(a) * flat);
			pos.push(c.x + d.x * r, c.y + d.y * r, c.z + d.z * r);
			nor.push(d.x, d.y, d.z);
			uv.push(i / n, j / around);
			if (i < n && j < around) {
				const p = i * (around + 1) + j;
				index.push(p, p + 1, p + around + 1, p + 1, p + around + 2, p + around + 1);
			}
		}
	}
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
	g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
	g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
	g.setIndex(index);
	return g;
}

/** The arteries on its front: they start at the top and branch towards the point. */
function arteries() {
	const all: THREE.BufferGeometry[] = [];
	let seed = 0;
	const grow = (
		x: number,
		y: number,
		a: number,
		r: number,
		long: number,
		depth: number,
		from: number
	) => {
		const pts: THREE.Vector3[] = [];
		const id = seed++;
		const step = 0.07;
		const n = Math.round(long / step);
		const kids: [number, number, number, number, number][] = [];
		for (let i = 0; i <= n; i++) {
			const p = front(x, y);
			if (!p) break;
			const [nx, ny, nz] = normal(p.x, p.y, p.z);
			if (nz < 0.05) break;
			pts.push(p.add(new THREE.Vector3(nx, ny, nz).multiplyScalar(r * 0.35)));
			a += (rand(id, i) - 0.5) * 0.55;
			// Everything tends towards the point of the heart
			const to = Math.atan2(-1.35 - y, 0.62 - x);
			a += Math.sin(to - a) * 0.12;
			x += Math.cos(a) * step;
			y += Math.sin(a) * step;
			if (depth < 3 && i > 1 && i % 3 === (id & 1)) {
				const side = (i + id) % 2 ? 1 : -1;
				kids.push([x, y, a + side * (0.55 + 0.4 * rand(id, i + 50)), i / n, 0]);
			}
		}
		if (pts.length < 3) return;
		const g = cord(pts, r, r * 0.35);
		const uv = g.attributes.uv as THREE.BufferAttribute;
		for (let i = 0; i < uv.count; i++) uv.setX(i, from + uv.getX(i) * long);
		all.push(g);
		for (const [kx, ky, ka, k] of kids)
			grow(
				kx,
				ky,
				ka,
				r * mix(0.62, 0.45, k),
				long * mix(0.55, 0.3, k),
				depth + 1,
				from + k * long
			);
	};
	grow(0.3, 0.32, -1.5, 0.042, 1.75, 0, 0);
	grow(-0.42, 0.36, -2.3, 0.038, 1.3, 0, 0);
	grow(0.42, 0.3, -0.7, 0.032, 1.1, 1, 0);
	grow(-0.15, 0.3, -1.9, 0.026, 1.1, 1, 0);
	return mergeGeometries(all);
}

export const STITCHES = 11;

export class Heart extends THREE.Group {
	private readonly uniforms = {
		uSqueeze: { value: 0 },
		uSwell: { value: 0 },
		/** 0 dead, 1 alive. */
		uAlive: { value: 0 },
		uBeat: { value: 0 },
		/** Time since the last beat, for the light that runs down the arteries. */
		uSince: { value: 9 },
		uGape: { value: 1 },
		uSewn: { value: 0 }
	};
	constructor() {
		super();
		const { pos, index } = mesh(heart, 0.026);
		const n = pos.length / 3;
		const nor = new Float32Array(n * 3);
		const uv = new Float32Array(n * 2);
		for (let i = 0; i < n; i++) {
			const p: V = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
			const m = normal(...p);
			nor.set(m, i * 3);
			// How open the place is: how fast one gets away from the surface along its normal
			let open = 0;
			for (const d of [0.05, 0.12, 0.25])
				open += clamp(heart(p[0] + m[0] * d, p[1] + m[1] * d, p[2] + m[2] * d) / d);
			uv[i * 2] = (open / 3) ** 1.6;
			uv[i * 2 + 1] = smooth(flesh(...p) - vessels(...p), -0.05, 0.12);
		}
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
		g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
		g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
		g.setIndex(index);
		const moved = `p = beat(p);`;
		const head = `uniform float uAlive, uBeat, uSince, uGape, uSewn;`;
		const body = new THREE.Mesh(
			g,
			material({
				uniforms: this.uniforms,
				vertexPars: beating,
				vertex: moved,
				head,
				fragment: `
	float open = vUv.x, vessel = vUv.y;
	// Fibres run down and around; the vessels are smooth
	vec3 f = vec3(vL.x * 7. + vL.y * 5., vL.y * 2.2 - vL.x * 1.6, vL.z * 6.);
	vec3 bump = vec3(noise3(f * 2.6), noise3(f * 2.6 + 9.), noise3(f * 2.6 + 17.)) - .5;
	bump += .6 * (vec3(noise3(vL * 23.), noise3(vL * 23. + 9.), noise3(vL * 23. + 17.)) - .5);
	vec3 I = normalize(N + bump * mix(.42, .16, vessel));
	float F = fresnel(I, V, .05);
	float edge = pow(1. - clamp(dot(N, V), 0., 1.), 2.2);
	vec2 pt = points(vP, I, V, 70.);
	float meat = fbm(f * 1.5);
	heat = env(reflect(-V, I), .09) * (.10 + 1.3 * F) * open;
	heat += pt.x * mix(.10, .16, vessel) * open * (.4 + 1.1 * meat) + pt.y * .38 * open;
	heat += soft(I) * .035 * open;
	// Alive, it glows from within, and more at each beat
	float inner = (.035 + .62 * edge + .34 * smoothstep(.5, .8, meat)) * (1. - .35 * vessel) * mix(.35, 1., open);
	heat += uAlive * inner * (.95 + .24 * uBeat);
`
			})
		);
		const web = new THREE.Mesh(
			arteries(),
			material({
				uniforms: this.uniforms,
				vertexPars: beating,
				vertex: moved,
				head,
				fragment: `
	float F = fresnel(N, V, .06);
	vec2 pt = points(vP, N, V, 60.);
	heat = env(reflect(-V, N), .1) * (.12 + F) + pt.x * .10 + pt.y * .3;
	float wave = uSince * 4.2 - vUv.x;
	float run = exp(-max(wave, 0.) * 1.3) * smoothstep(-.12, .02, wave);
	heat += uAlive * (1.35 + 2.7 * run);
`
			})
		);
		// The scar: an open cut with light in it, and the thread that closes it
		const path = Array.from({ length: 26 }, (_, i) => {
			const [x, y] = scar(i / 25);
			const p = front(x, y)!;
			const m = normal(p.x, p.y, p.z);
			return { p, m: new THREE.Vector3(...m) };
		});
		const cut = new THREE.Mesh(
			cord(
				path.map(({ p, m }) => p.clone().addScaledVector(m, 0.004)),
				0.05,
				0.02,
				14
			),
			material({
				uniforms: this.uniforms,
				vertexPars: `${beating} uniform float uGape, uSewn;`,
				vertex: `
	float closed = smoothstep(uv.x - .02, uv.x + .10, uSewn);
	float w = (sin(uv.x * 3.1416) * .75 + .25) * mix(1., .16, closed) * uGape;
	p -= normal * .05 * mix(1., .4, uv.x) * (1. - w);
	p = beat(p);
`,
				head,
				fragment: `
	float closed = smoothstep(vUv.x - .02, vUv.x + .10, uSewn);
	float cloud = noise3(vec3(vL.xy * 16., uTime * 2.));
	heat = mix(1.6 + 3.2 * cloud, .7, closed) + (1. + 1.5 * uBeat) * uAlive;
	heat *= .5 + .8 * clamp(dot(N, V), 0., 1.);
`
			})
		);
		const thread: THREE.BufferGeometry[] = [];
		for (let i = 0; i < STITCHES; i++) {
			const k = (i + 0.7) / (STITCHES + 0.4);
			const [x, y] = scar(k);
			const [x2, y2] = scar(k + 0.02);
			const along = new THREE.Vector2(x2 - x, y2 - y).normalize();
			const half = 0.115 + 0.02 * rand(i, 4);
			const skew = 0.35 * (i % 2 ? 1 : -1) * (0.5 + rand(i, 5));
			const pts: THREE.Vector3[] = [];
			for (let j = 0; j <= 8; j++) {
				const u = (j / 8) * 2 - 1;
				const px = x + (-along.y * u + along.x * u * skew) * half;
				const py = y + (along.x * u + along.y * u * skew) * half;
				const p = front(px, py)!;
				const m = new THREE.Vector3(...normal(p.x, p.y, p.z));
				pts.push(p.addScaledVector(m, 0.034 * Math.sqrt(Math.max(0, 1 - u * u)) - 0.012));
			}
			const c = cord(pts, 0.017, 0.017, 8);
			const uvs = c.attributes.uv as THREE.BufferAttribute;
			for (let q = 0; q < uvs.count; q++) uvs.setX(q, uvs.getX(q) * 0.98 + i);
			thread.push(c);
		}
		const sewn = new THREE.Mesh(
			mergeGeometries(thread),
			material({
				uniforms: this.uniforms,
				vertexPars: beating,
				vertex: moved,
				head,
				fragment: `
	float i = floor(vUv.x), k = fract(vUv.x);
	float mine = uSewn * ${STITCHES}. - i;
	if (k > mine * 1.6) discard;
	float twist = .5 + .5 * sin(vUv.x * 260. + vUv.y * 6.2832);
	float F = fresnel(N, V, .1);
	float fresh = exp(-max(mine - .6, 0.) * 1.5);
	heat = (env(reflect(-V, N), .2) * (.2 + F) + points(vP, N, V, 30.).y * .4 + .9) * (.45 + .9 * twist);
	heat += fresh * 4.6 * smoothstep(1.4, .3, mine * 1.6 - k) + uAlive * (.85 + .3 * uBeat);
`
			})
		);
		this.add(body, web, cut, sewn, this.fittings());
		this.traverse((o) => (o.frustumCulled = false));
	}

	/** Iron collars where the vessels meet the pipes of the machine. */
	private fittings() {
		const g = new THREE.Group();
		const m = iron({ rough: 0.12 });
		const collar = (r: number) =>
			lathe(
				[
					[r * 0.6, -0.1],
					[r * 1.25, -0.1],
					[r * 1.3, -0.07],
					[r * 1.3, 0.0],
					[r * 1.14, 0.02],
					[r * 1.14, 0.1],
					[r * 1.42, 0.12],
					[r * 1.42, 0.21],
					[r * 1.1, 0.24],
					[r, 0.3],
					[r, 6]
				],
				32
			);
		const put = (r: number, a: V, b: V) => {
			const mesh = new THREE.Mesh(collar(r), m);
			mesh.position.set(...b);
			mesh.quaternion.setFromUnitVectors(
				new THREE.Vector3(0, 1, 0),
				new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize()
			);
			g.add(mesh);
		};
		put(0.105, [-0.06, 1.35, 0], [-0.17, 1.82, 0]);
		put(0.095, [0.12, 1.46, -0.05], [0.09, 1.87, -0.06]);
		put(0.095, [0.33, 1.46, -0.13], [0.36, 1.85, -0.14]);
		put(0.17, [-0.58, 0, -0.25], [-0.6, -0.9, -0.34]);
		// Open ferrules on the vessels that are cut: the lyrics go in at one, the song comes out at another
		const ferrule = (r: number) =>
			lathe(
				[
					[r * 1.02, -0.13],
					[r * 1.2, -0.12],
					[r * 1.22, -0.04],
					[r * 1.5, -0.02],
					[r * 1.5, 0.05],
					[r * 1.24, 0.07],
					[r * 1.2, 0.16],
					[r * 1.34, 0.18],
					[r * 1.34, 0.23],
					[r * 1.02, 0.235],
					[r * 0.92, 0.2],
					[r * 0.8, 0.04],
					[0, 0.03]
				],
				40
			);
		const fit = (r: number, a: V, b: V) => {
			const mesh = new THREE.Mesh(ferrule(r), m);
			mesh.position.set(...b);
			mesh.quaternion.setFromUnitVectors(
				new THREE.Vector3(0, 1, 0),
				new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize()
			);
			g.add(mesh);
		};
		fit(0.14, TRUNK[3], TRUNK[4]);
		fit(0.17, CAVA[1], CAVA[2]);
		fit(0.105, [0.5, 0.5, -0.2], [1.06, 0.638, -0.24]);
		fit(0.1, [0.5, 0.35, -0.22], [1.08, 0.321, -0.297]);
		return g;
	}

	/** `sewn` 0..1 closes the scar; `alive` 0..1; `since` is the time after the last beat, in seconds. */
	update(o: { sewn: number; alive: number; since: number; gape: number }) {
		const u = this.uniforms;
		// Two sounds: the ventricles draw in on the beat, and the vessels swell a moment later
		const bump = (s: number, w: number) => (s < 0 ? 0 : (s / w) * Math.exp(1 - s / w));
		u.uSqueeze.value = o.alive * bump(o.since, 0.055);
		u.uSwell.value = o.alive * bump(o.since - 0.06, 0.07);
		u.uBeat.value = o.alive * (o.since < 0 ? 0 : Math.exp(-o.since / 0.13));
		u.uSince.value = o.since < 0 ? 9 : o.since;
		u.uAlive.value = o.alive;
		u.uSewn.value = o.sewn;
		u.uGape.value = o.gape;
	}
}
