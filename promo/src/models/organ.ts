import * as THREE from 'three';
import { material } from '../stage.ts';
import { BANDS } from '../spectrum.ts';
import { mix, rand } from '../maths.ts';
import { iron, lathe } from './metal.ts';
import { lancet, sweep } from './crypt.ts';

type Pipe = { x: number; z: number; body: number; r: number; band: number };

/** Where the pipes start. */
export const SILL = 2.1;
const FOOT = 1.15;

/** The pipes of the front: three towers with two rows between them, the lowest notes in the tallest. */
function plan() {
	const pipes: Pipe[] = [];
	const group = (
		middle: number,
		n: number,
		step: number,
		bulge: number,
		body: (u: number) => number
	) => {
		for (let i = 0; i < n; i++) {
			const u = n > 1 ? (i / (n - 1)) * 2 - 1 : 0;
			pipes.push({
				x: middle + ((u * (n - 1)) / 2) * step,
				z: bulge * Math.sqrt(1 - 0.92 * u * u),
				body: body(u),
				r: step * 0.46,
				band: 0
			});
		}
	};
	group(0, 10, 0.44, 0.9, (u) => 7.4 - 2.3 * Math.abs(u) ** 1.3);
	for (const s of [-1, 1]) {
		group(s * 3.95, 9, 0.34, 0.05, (u) => 4.3 - 1.25 * u * s);
		group(s * 7.0, 8, 0.4, 0.75, (u) => 5.9 - 1.9 * Math.abs(u) ** 1.3);
	}
	[...pipes]
		.sort((a, b) => b.body + 0.01 * b.r - (a.body + 0.01 * a.r))
		.forEach((p, i) => (p.band = i));
	if (pipes.length !== BANDS) throw new Error(`${pipes.length} pipes for ${BANDS} bands`);
	return pipes;
}

/** A pipe organ whose pipes fill with blood as high as their notes are loud, and spill it. */
export class Organ extends THREE.Group {
	readonly pipes = plan();
	private readonly bodies: THREE.InstancedMesh;
	private readonly spills: THREE.InstancedMesh;
	/** Turns the light of the blood down behind type. */
	readonly light = { value: 1 };
	constructor() {
		super();
		const n = this.pipes.length;
		const g = lathe(
			[
				[0.26, 0],
				[0.26, 0.05],
				[1, FOOT - 0.12],
				[1.03, FOOT - 0.06],
				[1, FOOT],
				[1, 1.9],
				[1, 1.98],
				[1.07, 1.985],
				[1.07, 2],
				[0.9, 2],
				[0.88, 1.96],
				[0.86, 1.7]
			],
			40
		);
		g.setAttribute('aI', new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4));
		this.bodies = new THREE.InstancedMesh(
			g,
			material({
				instanced: true,
				side: THREE.DoubleSide,
				uniforms: { uLight: this.light },
				head: `uniform float uLight;`,
				vertex: `
	// Only the body stretches; the foot keeps its shape
	float up = p.y;
	p.y = up <= ${FOOT.toFixed(2)} ? up : ${FOOT.toFixed(2)} + (up - ${FOOT.toFixed(2)}) / ${(2 - FOOT).toFixed(2)} * aI.x;
	p.xz *= aI.y;
	n.y *= up <= ${FOOT.toFixed(2)} ? aI.y : 1.;
	vL = vec3(p.x / aI.y, p.y, p.z / aI.y);
`,
				fragment: `
	float body = vI.x, level = vI.z, seed = vI.w;
	float y = vL.y - ${FOOT.toFixed(2)};
	vec3 I = normalize(N + vec3(noise3(vec3(vL.x * 5., vL.y * 2.4, seed * 9.)) - .5, 0., noise3(vec3(vL.z * 5., vL.y * 2.4, seed * 5.)) - .5) * .12);
	float F = fresnel(I, V, .14);
	vec2 pt = points(vP, I, V, 40.);
	heat = env(reflect(-V, I), .12) * (.07 + 1. * F) + pt.x * .035 + pt.y * .20;
	// The mouth: a slot in front, under a pointed lip
	float s = vL.x;
	float open = smoothstep(.62, .56, abs(s)) * smoothstep(.02, .05, y) * smoothstep(.40, .37, y) * step(0., vL.z);
	float lip = smoothstep(.07, .0, abs(y - (.40 + .75 * (1. - pow(abs(s) / .62, 1.4))))) * step(abs(s), .62) * step(0., vL.z);
	heat += lip * (.25 + .5 * F + 1.2 * level);
	// Blood stands in the pipe
	float reach = level * (body - .15) + .02;
	float wave = .05 * sin(atan(vL.x, vL.z) * 2. + uTime * 11. + seed * 20.);
	float d = reach + wave - y;
	float face = clamp(dot(N, V), 0., 1.);
	float cloud = fbm(vec3(vL.xz * 1.6, vL.y * 1.4 - uTime * 1.8 + seed * 30.));
	float in_ = smoothstep(-.01, .01, d) * step(0., y);
	float glow = 2.5 * (.14 + .95 * pow(face, 1.5)) * (.5 + 1.0 * cloud) * (.55 + .45 * smoothstep(body, 0., y));
	glow += 5. * exp(-max(d, 0.) * 9.) * level + 1.6 * exp(-max(d, 0.) * 1.6);
	heat = mix(heat + exp(min(d, 0.) * 3.) * .5 * level * uLight, glow * uLight, in_);
	heat = mix(heat, .05 + level * (6. + 3. * cloud) * uLight, open);
`
			}),
			n
		);
		const drip = new THREE.CylinderGeometry(1, 1, 1, 16, 30, true).translate(0, -0.5, 0);
		drip.setAttribute('aI', new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4));
		this.spills = new THREE.InstancedMesh(
			drip,
			material({
				instanced: true,
				uniforms: { uLight: this.light },
				head: `uniform float uLight;`,
				fragment: `
	float run = vI.x, level = vI.y, seed = vI.z;
	float y = vUv.y;
	float face = clamp(dot(N, V), 0., 1.);
	float n = noise3(vec3(seed * 40., (1. - y) * 9. - uTime * 7., 2.));
	if (1. - y > run) discard;
	heat = (.5 + 2.4 * n * n + 2.5 * level) * (.35 + .9 * face) + 3. * smoothstep(.06, .0, run - (1. - y));
	heat *= uLight;
`
			}),
			n
		);
		this.bodies.frustumCulled = this.spills.frustumCulled = false;
		this.add(this.bodies, this.spills, this.house());
	}

	/** The case: a sill with panels, posts with spires, and a gable over each group. */
	private house() {
		const g = new THREE.Group();
		const m = iron({ rough: 0.2, grain: 14 });
		const add = (geometry: THREE.BufferGeometry, x = 0, y = 0, z = 0) => {
			const mesh = new THREE.Mesh(geometry, m);
			mesh.position.set(x, y, z);
			mesh.frustumCulled = false;
			g.add(mesh);
		};
		const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
		add(box(18, SILL - 0.25, 1.4), 0, (SILL - 0.25) / 2 - 0.1, -0.35);
		add(box(18.3, 0.16, 1.75), 0, SILL - 0.2, -0.35);
		add(box(18.2, 0.08, 1.65), 0, SILL - 0.06, -0.35);
		for (const [x, w] of [
			[0, 2.45],
			[-7, 1.8],
			[7, 1.8]
		]) {
			const plate = new THREE.CylinderGeometry(
				w,
				w * 0.92,
				0.16,
				48,
				1,
				false,
				-Math.PI / 2,
				Math.PI
			);
			plate.scale(1, 1, 0.75);
			add(plate, x, SILL - 0.1, 0);
			const under = new THREE.CylinderGeometry(
				w * 0.9,
				w * 0.3,
				0.9,
				48,
				1,
				false,
				-Math.PI / 2,
				Math.PI
			);
			under.scale(1, 1, 0.75);
			add(under, x, SILL - 0.6, 0);
		}
		for (let i = 0; i < 22; i++) {
			// Blind arches along the sill
			const x = -8.6 + (i / 21) * 17.2;
			const p = lancet(1.6, 10).map(
				([u, v]) => new THREE.Vector3(x + u * 0.33, 0.75 + v * 0.42, 0.37)
			);
			add(sweep(p, new THREE.Vector3(0, 0, 1), 0.04, 0.035));
		}
		const spire = (high: number, r: number) =>
			lathe(
				[
					[r, 0],
					[r, high],
					[r * 1.7, high + 0.08],
					[r * 1.7, high + 0.2],
					[r * 1.1, high + 0.3],
					[r * 0.75, high + 1.1],
					[r * 1.3, high + 1.16],
					[r * 0.6, high + 1.3],
					[0.005, high + 2.3]
				],
				20
			);
		for (const s of [-1, 1]) {
			add(spire(6.9, 0.13), s * 2.3, SILL, 0.1);
			add(spire(5.6, 0.13), s * 5.45, SILL, 0.1);
			add(spire(5.4, 0.15), s * 8.75, SILL, 0.1);
		}
		const gable = (x: number, half: number, y: number, high: number) => {
			const p = lancet(high, 24).map(
				([u, v]) => new THREE.Vector3(x + u * half, y + v * half, 0.1)
			);
			add(sweep(p, new THREE.Vector3(0, 0, 1), 0.12, 0.1));
		};
		gable(0, 2.3, SILL + 6.9, 1.5);
		for (const s of [-1, 1]) {
			gable(s * 3.87, 1.55, SILL + 5.6, 1.35);
			gable(s * 7.1, 1.65, SILL + 5.5, 1.45);
		}
		return g;
	}

	/** `level` gives the loudness of a band; `spill` how far the blood has run down (0..1). */
	update(level: (band: number) => number, spill: (x: number) => number) {
		const d = new THREE.Object3D();
		const a = this.bodies.geometry.attributes.aI as THREE.InstancedBufferAttribute;
		const b = this.spills.geometry.attributes.aI as THREE.InstancedBufferAttribute;
		this.pipes.forEach((p, i) => {
			const v = level(p.band);
			d.position.set(p.x, SILL, p.z);
			d.scale.set(1, 1, 1);
			d.updateMatrix();
			this.bodies.setMatrixAt(i, d.matrix);
			a.setXYZW(i, p.body, p.r, v, rand(i, 3));
			const front = Math.max(p.z + p.r * 0.95, 0.52);
			d.position.set(p.x, SILL + (p.z > 0.4 ? FOOT + 0.05 : FOOT + 0.05), p.z + p.r * 0.9);
			d.scale.set(mix(0.02, 0.045, rand(i, 5)), SILL + FOOT + 0.1, 0.03);
			// Down past the sill it hangs in front of it
			d.position.z = front;
			d.updateMatrix();
			this.spills.setMatrixAt(i, d.matrix);
			b.setXYZW(i, spill(p.x) * (rand(i, 6) < 0.75 ? 1 : 0), v, rand(i, 7), 0);
		});
		a.needsUpdate = b.needsUpdate = true;
		this.bodies.instanceMatrix.needsUpdate = this.spills.instanceMatrix.needsUpdate = true;
	}
}
