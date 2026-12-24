import * as THREE from 'three';
import { material } from '../stage.ts';
import { clamp, hit, mix, rand, smooth } from '../maths.ts';

const ALONG = 150;
const AROUND = 40;
/** The wires inside: four pairs. */
const WIRES = 8;
const WIRE_ALONG = 44;
/** From here to its end a wire is bare. */
const BARE = 0.8;
const WIRE_AROUND = 12;
const THORNS_PER_UNIT = 6.5;

/** A point of the cable's middle line, `s` units from the cut. */
export type Line = (s: number, out: THREE.Vector3) => THREE.Vector3;

/** Jacket like a briar's stem: twisted, ribbed, black. Light runs through its grooves while the line is alive. */
const jacket = (way: number) =>
	material({
		side: THREE.DoubleSide,
		uniforms: {
			uLive: { value: 1 },
			uRun: { value: 0 },
			uWay: { value: way },
			uHurt: { value: 0 }
		},
		head: `uniform float uLive, uRun, uWay, uHurt;`,
		fragment: `
	float s = vUv.y;
	float twist = vUv.x * 6.2831853 * 5. + s * 2.6;
	float groove = pow(.5 - .5 * cos(twist), 5.);
	vec3 I = normalize(N + (vec3(noise3(vP * 21.), noise3(vP * 21. + 5.), noise3(vP * 21. + 11.)) - .5) * .09);
	float F = fresnel(I, V, .1);
	vec2 pt = points(vP, I, V, 40.);
	heat = (env(reflect(-V, I), .13) * (.12 + 1.2 * F) + pt.x * .045 + pt.y * .26) * (.6 + .8 * fbm(vP * 5.));
	// Packets: short bright runs with a dim tail, one after another
	float p = fract(uRun + uWay * s * .34);
	float packet = exp(-p * 5.) + .9 * exp(-pow((p - .06) * 34., 2.));
	heat += groove * uLive * (.10 + 3.2 * packet) * (.45 + .55 * clamp(dot(N, V), 0., 1.));
	// Near the cut it glows from inside
	heat += uHurt * exp(-s * 5.) * (.35 + 2.2 * groove);
	if (!gl_FrontFacing) heat = uHurt * 2.6 * exp(-s * 3.);
`
	});

const thorn = () => {
	// A rose's thorn: broad where it sits, hooked towards the root
	const g = new THREE.ConeGeometry(1, 1, 10, 7).translate(0, 0.5, 0);
	const p = g.attributes.position as THREE.BufferAttribute;
	for (let i = 0; i < p.count; i++) {
		const y = p.getY(i);
		const wide = (1 - y) ** 0.7 * 0.55 + 0.45 * (1 - y);
		const k = y < 1 ? wide / Math.max(1e-3, 1 - y) : 0;
		p.setXYZ(i, p.getX(i) * k * 0.5, y, p.getZ(i) * k + 0.75 * y * y);
	}
	g.computeVertexNormals();
	return g;
};

/** One end of a thorned network cable, from the cut away. `update` lays it along a line. */
export class Cable extends THREE.Group {
	readonly skin: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
	private readonly thorns: THREE.InstancedMesh;
	private readonly wires: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
	private readonly thornCount: number;
	/** The ends of the wires, where it bleeds. */
	readonly tips = Array.from({ length: WIRES }, () => new THREE.Vector3());
	constructor(
		readonly long: number,
		readonly thick: number,
		private readonly seed: number,
		/** 1: the light runs to the cut. -1: it runs away from it. */
		way: 1 | -1
	) {
		super();
		const tube = (along: number, around: number, many = 1) => {
			const g = new THREE.BufferGeometry();
			const n = (along + 1) * (around + 1) * many;
			g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
			g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
			const uv = new Float32Array(n * 2);
			const index: number[] = [];
			for (let w = 0; w < many; w++)
				for (let i = 0; i <= along; i++)
					for (let j = 0; j <= around; j++) {
						const a = w * (along + 1) * (around + 1) + i * (around + 1) + j;
						// The whole part of `uv.x` tells the wires apart
						uv[a * 2] = w * 2 + j / around;
						uv[a * 2 + 1] = i / along;
						if (i < along && j < around)
							index.push(a, a + 1, a + around + 1, a + 1, a + around + 2, a + around + 1);
					}
			g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
			g.setIndex(index);
			return g;
		};
		const skin = tube(ALONG, AROUND);
		const uv = skin.attributes.uv as THREE.BufferAttribute;
		for (let i = 0; i < uv.count; i++) uv.setY(i, this.at(uv.getY(i)));
		this.skin = new THREE.Mesh(skin, jacket(way));
		this.thornCount = Math.round(long * THORNS_PER_UNIT);
		this.thorns = new THREE.InstancedMesh(
			thorn(),
			material({
				fragment: `
	float F = fresnel(N, V, .1);
	vec2 pt = points(vP, N, V, 60.);
	heat = env(reflect(-V, N), .1) * (.16 + 1.3 * F) + pt.x * .05 + pt.y * .34;
	heat *= .7 + .9 * vL.y;
`
			}),
			this.thornCount
		);
		this.wires = new THREE.Mesh(
			tube(WIRE_ALONG, WIRE_AROUND, WIRES),
			material({
				uniforms: { uHurt: { value: 0 } },
				head: `uniform float uHurt;`,
				fragment: `
	float F = fresnel(N, V, .08);
	vec2 pt = points(vP, N, V, 50.);
	heat = env(reflect(-V, N), .12) * (.1 + F) + pt.x * .05 + pt.y * .25;
	// As in a real one, one wire of each pair is striped; where they are bare they glow white
	float odd = step(.5, fract(vUv.x * .25));
	float band = smoothstep(.38, .5, abs(fract(vUv.x + vUv.y * 9.) - .5) * 2.);
	float skin = mix(.85, .16 + 1.25 * band, odd);
	float bare = smoothstep(${BARE.toFixed(2)}, ${BARE.toFixed(2)} + .012, vUv.y);
	float face = clamp(dot(N, V), 0., 1.);
	heat += uHurt * mix(skin * (.3 + .75 * face), (3.4 + 5. * vUv.y) * (.4 + .6 * face), bare);
`
			})
		);
		for (const m of [this.skin, this.thorns, this.wires]) {
			m.frustumCulled = false;
			this.add(m);
		}
	}
	/** Rings lie closer together near the cut. */
	private at(k: number) {
		return this.long * k ** 1.5;
	}
	/**
	 * `splay`: how far the wires have sprung out of the jacket, 0..1. `hurt`: how the open end glows.
	 * `live` and `run`: the light in the grooves and how far it has run.
	 */
	update(line: Line, o: { splay: number; hurt: number; live: number; run: number; time: number }) {
		const { thick, seed } = this;
		const p = new THREE.Vector3();
		const q = new THREE.Vector3();
		const t = new THREE.Vector3();
		const u = new THREE.Vector3();
		const v = new THREE.Vector3();
		const n = new THREE.Vector3();
		const away = new THREE.Vector3(0, 0, 1);
		/** A frame at `s`: the point, the way along it and two ways across. */
		const frame = (s: number) => {
			line(s, p);
			line(s + 0.02, q);
			t.subVectors(q, p).normalize();
			u.crossVectors(away, t).normalize();
			v.crossVectors(t, u);
		};
		const pos = this.skin.geometry.attributes.position as THREE.BufferAttribute;
		const nor = this.skin.geometry.attributes.normal as THREE.BufferAttribute;
		for (let i = 0; i <= ALONG; i++) {
			const s = this.at(i / ALONG);
			frame(s);
			const torn = Math.exp(-s * 9) * o.splay;
			for (let j = 0; j <= AROUND; j++) {
				const a = ((j % AROUND) / AROUND) * Math.PI * 2;
				const twist = a * 5 + s * 2.6;
				const rib = 0.5 - 0.5 * Math.cos(twist);
				const lump = 0.05 * Math.sin(s * 3.1 + seed) + 0.03 * Math.sin(s * 7.7 + a + seed);
				// The jacket is torn into tongues that curl away from the cut
				const tongue = 0.5 + 0.5 * Math.sin(a * 6 + seed) * Math.cos(a * 2 + seed * 2);
				const r = thick * (1 - 0.17 * rib ** 3 + lump + torn * (0.05 + 0.2 * tongue));
				const back = torn * (tongue - 0.6) * 0.3;
				n.set(0, 0, 0).addScaledVector(u, Math.cos(a)).addScaledVector(v, Math.sin(a));
				pos.setXYZ(
					i * (AROUND + 1) + j,
					p.x + n.x * r - t.x * back,
					p.y + n.y * r - t.y * back,
					p.z + n.z * r - t.z * back
				);
				// The ribs' own slope, across the stem
				const slope = -0.5 * Math.sin(twist);
				n.addScaledVector(u, -Math.sin(a) * slope).addScaledVector(v, Math.cos(a) * slope);
				n.normalize();
				nor.setXYZ(i * (AROUND + 1) + j, n.x, n.y, n.z);
			}
		}
		pos.needsUpdate = nor.needsUpdate = true;
		// Thorns
		const m = new THREE.Matrix4();
		const x = new THREE.Vector3();
		const z = new THREE.Vector3();
		for (let i = 0; i < this.thornCount; i++) {
			const s = 0.22 + ((i + 0.7 * rand(i, seed)) / this.thornCount) * (this.long - 0.3);
			frame(s);
			const a = i * 2.4 + rand(i, seed + 1) * 0.7;
			n.set(0, 0, 0).addScaledVector(u, Math.cos(a)).addScaledVector(v, Math.sin(a));
			z.copy(t).multiplyScalar(seed % 2 ? -1 : 1);
			x.crossVectors(n, z);
			const size = thick * (0.62 + 0.5 * rand(i, seed + 2));
			m.makeBasis(
				x.multiplyScalar(size * 0.42),
				n.clone().multiplyScalar(size),
				z.multiplyScalar(size * 0.42)
			);
			m.setPosition(p.addScaledVector(n, thick * 0.86));
			this.thorns.setMatrixAt(i, m);
		}
		this.thorns.instanceMatrix.needsUpdate = true;
		// Wires: four pairs, each wound round itself, that spring apart
		const wp = this.wires.geometry.attributes.position as THREE.BufferAttribute;
		const wn = this.wires.geometry.attributes.normal as THREE.BufferAttribute;
		frame(0);
		const p0 = p.clone();
		const [t0, u0, v0] = [t.clone(), u.clone(), v.clone()];
		const wire = (w: number, k: number, out: THREE.Vector3) => {
			const pair = w >> 1;
			const side = w & 1 ? 1 : -1;
			const a = (pair / 4) * Math.PI * 2 + 0.6 + seed;
			const long = thick * (3.1 + 1.3 * rand(pair, seed + 5) + 0.4 * rand(w, seed + 5)) * o.splay;
			// Each pair stays twisted for most of its length
			const apart = smooth(k, 0.5, 1);
			const wide = thick * (0.42 + o.splay * k ** 1.6 * (0.75 + 0.8 * rand(pair, seed + 6)));
			const b = a + side * 0.34 * apart + 0.1 * k * Math.sin(o.time * 5 + pair * 2);
			const wind = k * 15 + (side * Math.PI) / 2;
			const r = thick * 0.15 * (1 - 0.6 * apart);
			// They hang a little, whatever way the end points
			return out
				.copy(p0)
				.addScaledVector(t0, 0.25 * thick - long * k * (1 - 0.18 * k))
				.addScaledVector(u0, Math.cos(b) * wide + Math.cos(wind) * r)
				.addScaledVector(v0, Math.sin(b) * wide + Math.sin(wind) * r)
				.setY(out.y - 0.12 * k * k * o.splay);
		};
		for (let w = 0; w < WIRES; w++) {
			const base = w * (WIRE_ALONG + 1) * (WIRE_AROUND + 1);
			for (let i = 0; i <= WIRE_ALONG; i++) {
				wire(w, i / WIRE_ALONG, p);
				wire(w, i / WIRE_ALONG + 0.01, q);
				t.subVectors(q, p).normalize();
				u.crossVectors(away, t).normalize();
				v.crossVectors(t, u);
				const r = thick * (i / WIRE_ALONG > BARE ? 0.07 : 0.135) * (i === WIRE_ALONG ? 0.3 : 1);
				for (let j = 0; j <= WIRE_AROUND; j++) {
					const a = (j / WIRE_AROUND) * Math.PI * 2;
					n.set(0, 0, 0).addScaledVector(u, Math.cos(a)).addScaledVector(v, Math.sin(a));
					const at = base + i * (WIRE_AROUND + 1) + j;
					wp.setXYZ(at, p.x + n.x * r, p.y + n.y * r, p.z + n.z * r);
					wn.setXYZ(at, n.x, n.y, n.z);
				}
			}
			wire(w, 1, this.tips[w]);
		}
		wp.needsUpdate = wn.needsUpdate = true;
		this.wires.visible = o.splay > 0;
		const s = this.skin.material.uniforms;
		s.uLive.value = o.live;
		s.uRun.value = o.run;
		s.uHurt.value = this.wires.material.uniforms.uHurt.value = o.hurt;
	}
}

/** How an end moves after the cut: it jumps back, and then swings with a wave running up it. */
export function whip(s: number, age: number, long: number, strength: number) {
	if (age <= 0) return { across: 0, along: 0 };
	const free = clamp(1 - s / long);
	const swing = Math.sin(age * 3.1) * Math.exp(-age * 0.75);
	const wave =
		Math.sin(age * 15 - s * 1.5) * Math.exp(-age * 3.4) * smooth(age * 6 - s * 0.5, 0, 1);
	return {
		across: strength * (swing * free ** 1.6 + 0.42 * wave * free ** 0.6),
		along: strength * (0.9 * (1 - Math.exp(-age * 16)) * (0.62 + 0.6 * hit(age, 0, 0.35))) * free
	};
}

export type Flying = { born: number; from: THREE.Vector3; speed?: THREE.Vector3; size: number };

/** Drops of light that fall, or are thrown, and are gone in the pool at y = 0. */
export class Drops extends THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
	private readonly d = new THREE.Object3D();
	private readonly above = new THREE.Vector3(0, 1, 0);
	constructor(
		geometry: THREE.BufferGeometry,
		private readonly many: number
	) {
		super(
			geometry,
			material({
				fragment: `
	float face = clamp(dot(N, V), 0., 1.);
	heat = 1.2 + 3.2 * face * face + env(reflect(-V, N), .05) * .6;
`
			}),
			many
		);
		this.frustumCulled = false;
	}
	update(t: number, drop: (i: number) => Flying) {
		const v = new THREE.Vector3();
		for (let i = 0; i < this.many; i++) {
			const { born, from, speed, size } = drop(i);
			// One that is not thrown hangs and swells first
			const swell = speed ? 0.01 : 0.16;
			const age = t - born;
			const fall = Math.max(0, age - swell);
			v.set(0, 0, 0);
			if (speed) v.copy(speed);
			this.d.position.copy(from).addScaledVector(v, fall);
			this.d.position.y -= 4.9 * fall * fall;
			v.y -= 9.8 * fall;
			const fast = v.length();
			// The drop's point is behind it
			if (fast > 0.01)
				this.d.quaternion.setFromUnitVectors(this.above, v.multiplyScalar(-1 / fast));
			else this.d.quaternion.identity();
			const k = age > 0 && this.d.position.y > -0.1 ? size * smooth(age, 0, swell) : 0;
			this.d.scale.set(k, k * mix(1, 1.9, clamp(fast / 6)), k);
			this.d.updateMatrix();
			this.setMatrixAt(i, this.d.matrix);
		}
		this.instanceMatrix.needsUpdate = true;
	}
}
