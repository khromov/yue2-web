import * as THREE from 'three';
import { material } from '../stage.ts';
import { clamp, hit, rand, smooth, span } from '../maths.ts';

/** Wet blood: dark inside, lit at its edges, with the lights sharp on it. */
export const blood = (o: { instanced?: boolean; glow?: number; side?: THREE.Side } = {}) =>
	material({
		instanced: o.instanced,
		side: o.side,
		uniforms: { uGlow: { value: o.glow ?? 0.5 } },
		head: `uniform float uGlow;`,
		fragment: `
	float F = fresnel(N, V, .06);
	float thin = pow(1. - abs(dot(N, V)), 1.6);
	vec2 pt = points(vP, N, V, 90.);
	vec3 B = normalize(N + (vec3(noise3(vP * 7.), noise3(vP * 7. + 5.), noise3(vP * 7. + 11.)) - .5) * .35);
	heat = uGlow * (.10 + 1.7 * thin * thin) + env(reflect(-V, B), .05) * (.55 + 1.6 * F) + pt.x * .10 + pt.y * .8;
`
	});

export function dropGeometry() {
	const pts: THREE.Vector2[] = [];
	for (let i = 0; i <= 48; i++) {
		// A ball drawn out to a point above
		const a = (i / 48) * Math.PI;
		const y = -Math.cos(a);
		const pull = Math.max(0, y) ** 2;
		pts.push(new THREE.Vector2(Math.sin(a) * (1 - 0.42 * pull), y + pull * 1.15));
	}
	const g = new THREE.LatheGeometry(pts, 48);
	g.computeVertexNormals();
	return g;
}

const COUNT = 150;
const AROUND = 128;
const UP = 20;
const GRAVITY = 9.8;

/** A drop falls into the pool: its crown, the jet after it and the droplets thrown out. */
export class Splash extends THREE.Group {
	private readonly crown: THREE.Mesh<THREE.BufferGeometry>;
	private readonly jet: THREE.Mesh;
	private readonly drops: THREE.InstancedMesh;
	private readonly dummy = new THREE.Object3D();
	private readonly above = new THREE.Vector3(0, 1, 0);
	constructor(
		readonly t0: number,
		readonly strength = 1,
		readonly seed = 0,
		/** Thrown up along a line this wide, with no crown and no jet. */
		readonly line = 0
	) {
		super();
		const g = new THREE.PlaneGeometry(1, 1, AROUND, UP);
		this.crown = new THREE.Mesh(g, blood({ glow: 0.85, side: THREE.DoubleSide }));
		this.crown.frustumCulled = false;
		const pts = Array.from({ length: 30 }, (_, i) => {
			const y = i / 29;
			const neck =
				0.05 +
				0.3 * (1 - y) ** 5 +
				0.075 * smooth(y, 0.72, 0.86) * Math.sqrt(1 - smooth(y, 0.86, 1));
			return new THREE.Vector2(i === 29 ? 0 : neck, y);
		});
		this.jet = new THREE.Mesh(new THREE.LatheGeometry(pts, 32), blood({ glow: 0.7 }));
		this.jet.frustumCulled = false;
		const ball = new THREE.SphereGeometry(1, 20, 14);
		ball.setAttribute('aI', new THREE.InstancedBufferAttribute(new Float32Array(COUNT * 4), 4));
		this.drops = new THREE.InstancedMesh(ball, blood({ glow: 0.9, instanced: true }), COUNT);
		this.drops.frustumCulled = false;
		this.add(this.crown, this.jet, this.drops);
	}

	update(t: number) {
		const age = t - this.t0;
		const k = this.strength;
		this.visible = age > 0 && age < 2.2;
		if (!this.visible) return;
		// Crown
		const life = 0.62;
		this.crown.visible = age < life && !this.line;
		if (this.crown.visible) {
			const pos = this.crown.geometry.attributes.position as THREE.BufferAttribute;
			const x = age / life;
			const radius = k * (0.16 + 0.95 * Math.sqrt(x));
			const high = k * 1.15 * Math.sin(Math.PI * Math.min(1, x ** 0.62)) * (1 - 0.2 * x);
			for (let i = 0; i <= UP; i++)
				for (let j = 0; j <= AROUND; j++) {
					const a = ((j % AROUND) / AROUND) * Math.PI * 2;
					const s = 1 - i / UP;
					const jag =
						Math.max(0, Math.sin(a * 13 + this.seed + 1.3 * Math.sin(a * 3))) ** 3 * 0.7 +
						0.18 * Math.sin(a * 5 + 1) +
						0.1 * Math.sin(a * 29 + this.seed);
					const r =
						radius * (1 + 0.42 * s ** 1.7 + 0.12 * jag * s ** 3) + 0.03 * Math.sin(a * 4 + 2);
					const y = high * s * (1 + jag * 0.62 * s * s) - 0.02;
					pos.setXYZ(i * (AROUND + 1) + j, Math.cos(a) * r, y, Math.sin(a) * r);
				}
			pos.needsUpdate = true;
			this.crown.geometry.computeVertexNormals();
			// The seam where the ring closes gets one normal
			const n = this.crown.geometry.attributes.normal as THREE.BufferAttribute;
			for (let i = 0; i <= UP; i++) {
				const a = i * (AROUND + 1);
				const b = a + AROUND;
				const v = new THREE.Vector3(
					n.getX(a) + n.getX(b),
					n.getY(a) + n.getY(b),
					n.getZ(a) + n.getZ(b)
				).normalize();
				n.setXYZ(a, v.x, v.y, v.z);
				n.setXYZ(b, v.x, v.y, v.z);
			}
		}
		// Jet
		const j = span(age, 0.42, 1.25);
		this.jet.visible = j > 0 && j < 1 && !this.line;
		const tall = 1.5 * k * 4 * j * (1 - j);
		this.jet.scale.set(k * (0.9 - 0.35 * j), Math.max(0.001, tall), k * (0.9 - 0.35 * j));
		this.jet.position.y = -0.03;
		// Droplets
		const v = new THREE.Vector3();
		for (let i = 0; i < COUNT; i++) {
			const r = (n: number) => rand(i + this.seed * 1000, n);
			const born = 0.02 + r(0) * 0.2;
			const a = r(1) * Math.PI * 2;
			const speed = k * (1.1 + 2.6 * r(2) ** 2);
			const rise = Math.sqrt(k) * (2.2 + 4.2 * r(3) ** 1.4);
			const s = age - born;
			const y = 0.15 * k + rise * s - (GRAVITY / 2) * s * s;
			const size = s > 0 && y > -0.05 ? k * (0.012 + 0.05 * r(4) ** 3) * clamp(s * 30) : 0;
			const d = this.dummy;
			d.position.set(
				Math.cos(a) * (0.35 * k + speed * s) + (r(5) - 0.5) * this.line,
				y,
				Math.sin(a) * (0.35 * k + speed * s)
			);
			v.set(Math.cos(a) * speed, rise - GRAVITY * s, Math.sin(a) * speed);
			const fast = v.length();
			d.quaternion.setFromUnitVectors(this.above, v.normalize());
			d.scale.set(size, size * (1 + fast * 0.06), size);
			d.updateMatrix();
			this.drops.setMatrixAt(i, d.matrix);
		}
		this.drops.instanceMatrix.needsUpdate = true;
	}
	/** How bright the impact is right now. */
	flash(t: number) {
		return hit(t, this.t0, 0.14);
	}
}
