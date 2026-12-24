import * as THREE from 'three';
import { material } from '../stage.ts';

/** Stone that only shows where something glows. */
const stone = () =>
	material({
		uniforms: { uStone: { value: 1 } },
		head: `uniform float uStone;`,
		fragment: `
	float rough = fbm(vP * 2.4);
	vec3 I = normalize(N + (vec3(noise3(vP * 9.), noise3(vP * 9. + 5.), noise3(vP * 9. + 11.)) - .5) * .5);
	vec2 pt = points(vP, I, V, 14.);
	float wet = smoothstep(2.4, 0., vP.y);
	heat = (pt.x * .20 + pt.y * .07 * (1. + 3. * wet) + soft(I) * .012) * (.2 + 1.5 * rough * rough * 2.) * uStone;
`
	});

export function sweep(points: THREE.Vector3[], side: THREE.Vector3, half: number, thick: number) {
	// A bar with cut corners along a curve; `side` lies across it
	const ring = [
		[-1, -0.4],
		[-0.4, -1],
		[0.4, -1],
		[1, -0.4],
		[1, 1],
		[-1, 1]
	];
	const pos: number[] = [];
	const index: number[] = [];
	points.forEach((p, i) => {
		const a = points[Math.max(0, i - 1)];
		const b = points[Math.min(points.length - 1, i + 1)];
		const t = b.clone().sub(a).normalize();
		const out = new THREE.Vector3().crossVectors(t, side).normalize();
		for (const [u, v] of ring) {
			const q = p
				.clone()
				.addScaledVector(side, u * half)
				.addScaledVector(out, v * thick);
			pos.push(q.x, q.y, q.z);
		}
	});
	const n = ring.length;
	for (let i = 0; i < points.length - 1; i++)
		for (let j = 0; j < n; j++) {
			const a = i * n + j;
			const b = i * n + ((j + 1) % n);
			index.push(a, b, a + n, b, b + n, a + n);
		}
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
	g.setIndex(index);
	const flat = g.toNonIndexed();
	flat.computeVertexNormals();
	return flat;
}

/** The two arcs of a pointed arch from (-1, 0) over (0, high) to (1, 0). */
export function lancet(high: number, n = 28) {
	// Circles with their centres on the springing line
	const r = (1 + high * high) / 2;
	const out: [number, number][] = [];
	const end = Math.atan2(high, r - 1);
	for (let i = 0; i <= n; i++) {
		const a = (end * i) / n;
		out.push([r - 1 - r * Math.cos(a), r * Math.sin(a)]);
	}
	return [
		...out,
		...out
			.slice(0, -1)
			.map(([x, y]) => [-x, y] as [number, number])
			.reverse()
	];
}

/** A flooded crypt: two rows of piers and a ribbed vault that run away from the eye along -z. */
export function crypt(
	o: { half?: number; bay?: number; bays?: number; spring?: number; from?: number } = {}
) {
	const { half = 6.4, bay = 5.2, bays = 7, spring = 4.6, from = 3 } = o;
	const g = new THREE.Group();
	const mat = stone();
	const add = (geometry: THREE.BufferGeometry) => {
		const m = new THREE.Mesh(geometry, mat);
		m.frustumCulled = false;
		g.add(m);
		return m;
	};
	const shaft = new THREE.CylinderGeometry(0.42, 0.42, spring + 1, 20, 1, true);
	const thin = new THREE.CylinderGeometry(0.13, 0.13, spring + 1, 12, 1, true);
	const capital = new THREE.LatheGeometry(
		[
			[0.5, 0],
			[0.62, 0.05],
			[0.6, 0.14],
			[0.56, 0.2],
			[0.78, 0.48],
			[0.86, 0.52],
			[0.86, 0.66],
			[0, 0.66]
		].map(([x, y]) => new THREE.Vector2(x, y)),
		24
	);
	const foot = new THREE.LatheGeometry(
		[
			[0.95, -0.2],
			[0.95, 0.22],
			[0.82, 0.3],
			[0.8, 0.42],
			[0.62, 0.55],
			[0.55, 0.7]
		].map(([x, y]) => new THREE.Vector2(x, y)),
		24
	);
	const across = lancet(1.25).map(([x, y]) => new THREE.Vector2(x, y));
	for (let i = 0; i <= bays; i++) {
		const z = from - i * bay;
		for (const s of [-1, 1]) {
			const x = s * half;
			add(shaft).position.set(x, spring / 2 - 0.5, z);
			for (let k = 0; k < 4; k++) {
				const a = (k * Math.PI) / 2 + Math.PI / 4;
				add(thin).position.set(x + Math.cos(a) * 0.5, spring / 2 - 0.5, z + Math.sin(a) * 0.5);
			}
			add(capital).position.set(x, spring - 0.1, z);
			add(foot).position.set(x, 0, z);
			if (i < bays) {
				const pts = lancet(1.35).map(
					([u, v]) =>
						new THREE.Vector3(x, spring + 0.5 + (v * bay) / 2, z - bay / 2 - (u * bay) / 2)
				);
				add(sweep(pts, new THREE.Vector3(1, 0, 0), 0.26, 0.22));
			}
		}
		add(
			sweep(
				across.map((p) => new THREE.Vector3(p.x * half, spring + 0.5 + p.y * half * 0.8, z)),
				new THREE.Vector3(0, 0, 1),
				0.24,
				0.26
			)
		);
		if (i < bays)
			for (const s of [-1, 1]) {
				const side = new THREE.Vector3(bay, 0, 2 * half * s).normalize();
				add(
					sweep(
						across.map(
							(p) =>
								new THREE.Vector3(
									p.x * half,
									spring + 0.5 + p.y * half * 0.8,
									z - bay / 2 - (p.x * bay * s) / 2
								)
						),
						side,
						0.12,
						0.16
					)
				);
			}
	}
	return { group: g, stone: mat };
}

/** A rose window: rings of cusped lights in stone, lit from behind. */
export function roseWindow(radius: number) {
	const m = new THREE.Mesh(
		new THREE.PlaneGeometry(radius * 2.2, radius * 2.2),
		material({
			add: true,
			uniforms: { uHeat: { value: 1 } },
			head: `uniform float uHeat;
float petals(vec2 p, float n, float turn, float from, float to, float w) {
	float a = atan(p.y, p.x) + turn, r = length(p), s = 6.2831853 / n;
	a = mod(a + s * .5, s) - s * .5;
	vec2 q = vec2(cos(a), sin(a)) * r;
	float mid = (from + to) * .5, half_ = (to - from) * .5;
	float round_ = length(vec2((q.x - mid) / half_, q.y / (w * (.65 + .5 * (q.x - from) / (to - from)))));
	return smoothstep(1., .82, round_);
}`,
			fragment: `
	vec2 p = (vUv - .5) * 2.2;
	float r = length(p);
	float g = petals(p, 8., 0., .13, .40, .10);
	g += petals(p, 16., .19635, .43, .72, .105);
	g += petals(p, 16., 0., .74, .92, .11);
	g += petals(p, 32., .098, .90, .985, .055) * .7;
	g += smoothstep(.095, .075, r);
	float glass = .45 + .9 * hash2(floor(vec2(atan(p.y, p.x) * 10.2, r * 9.))) ;
	heat = g * glass * uHeat * (1.15 - .5 * r) * (.8 + .4 * noise3(vec3(p * 14., 1.)));
`
		})
	);
	m.frustumCulled = false;
	return m;
}

/** Lit mist: a soft cloud that dark things stand out against. */
export function mist(wide: number, high: number) {
	const m = new THREE.Mesh(
		new THREE.PlaneGeometry(wide, high),
		material({
			add: true,
			uniforms: { uHeat: { value: 0.4 } },
			head: `uniform float uHeat;`,
			fragment: `
	vec2 p = (vUv - .5) * 2.;
	float r = length(p);
	float cloud = fbm(vec3(vP.xy * .32 + vec2(uTime * .22, 0.), uTime * .12));
	heat = uHeat * pow(max(0., 1. - r), 1.7) * (.25 + 1.5 * cloud);
`
		})
	);
	m.frustumCulled = false;
	return m;
}
