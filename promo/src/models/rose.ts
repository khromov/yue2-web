import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { material } from '../stage.ts';
import { mix, rand } from '../maths.ts';
import { blood } from './splash.ts';

const FROM = -2 * Math.PI;
const TO = 15 * Math.PI;

/**
 * A rose as one spiral sheet (Paul Nylander's formula): `x` runs from its heart to its edge and
 * `theta` round and round, from the outermost petal in to the bud.
 */
const petal = /* glsl */ `
uniform float uOpen, uCurl;
vec3 rose(float x, float theta) {
	float inner = (theta + 6.2831853) / 53.407;
	float open = clamp(uOpen * 1.7 - inner * .7, 0., 1.);
	float phi = 1.5707963 * exp(-theta / 25.13274) * mix(.16 + .2 * inner, 1., open);
	float m = 1. - mod(3.6 * theta, 6.2831853) / 3.14159265;
	float k = 1.25 * m * m - .25;
	float X = 1. - .5 * k * k;
	float q = 1.27689 * x - 1.;
	float y = 1.95653 * x * x * q * q * sin(phi) * (1. + uCurl * .4 * sin(theta * 3.1));
	float r = X * (x * sin(phi) + y * cos(phi));
	float h = X * (x * cos(phi) - y * sin(phi));
	// Edges are never quite even
	h += .012 * sin(theta * 23. + 3. * sin(theta * 5.)) * x * x * x;
	return vec3(r * sin(theta), h, r * cos(theta));
}`;

/** The same in TypeScript, for what sits on the petals. */
function rose(x: number, theta: number, uOpen: number) {
	const inner = (theta + 2 * Math.PI) / 53.407;
	const open = Math.min(1, Math.max(0, uOpen * 1.7 - inner * 0.7));
	const phi = (Math.PI / 2) * Math.exp(-theta / (8 * Math.PI)) * mix(0.16 + 0.2 * inner, 1, open);
	const turn = 2 * Math.PI;
	const m = 1 - ((((3.6 * theta) % turn) + turn) % turn) / Math.PI;
	const X = 1 - 0.5 * (1.25 * m * m - 0.25) ** 2;
	const y = 1.95653 * x * x * (1.27689 * x - 1) ** 2 * Math.sin(phi);
	const r = X * (x * Math.sin(phi) + y * Math.cos(phi));
	const h = X * (x * Math.cos(phi) - y * Math.sin(phi));
	return new THREE.Vector3(r * Math.sin(theta), h, r * Math.cos(theta));
}

const DEW = 70;

export class Rose extends THREE.Group {
	private readonly petals: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
	private readonly dew: THREE.InstancedMesh;
	constructor() {
		super();
		const g = new THREE.PlaneGeometry(1, 1, 36, 2200);
		this.petals = new THREE.Mesh(
			g,
			material({
				side: THREE.DoubleSide,
				uniforms: {
					uOpen: { value: 1 },
					uCurl: { value: 0 },
					uCore: { value: 1 },
					uPulse: { value: 0 }
				},
				vertexPars: petal,
				vertex: `
	float x = uv.x, th = mix(${FROM.toFixed(6)}, ${TO.toFixed(6)}, uv.y);
	p = rose(x, th);
	float e = .004;
	vec3 du = rose(min(x + e, 1.), th) - rose(max(x - e, 0.), th);
	vec3 dv = rose(x, th + e) - rose(x, th - e);
	n = cross(dv, du);
	n = dot(n, n) > 1e-16 ? normalize(n) : vec3(0., 1., 0.);
	vL = p;
	vLN = n;
`,
				head: `uniform float uCore, uPulse;`,
				fragment: `
	float x = vUv.x, inner = vUv.y, th = mix(${FROM.toFixed(6)}, ${TO.toFixed(6)}, inner);
	vec3 I = normalize(N + (vec3(noise3(vL * 34.), noise3(vL * 34. + 7.), noise3(vL * 34. + 13.)) - .5) * .16);
	float F = fresnel(I, V, .14);
	float deep = smoothstep(.05, .95, x);
	vec2 pt = points(vP, I, V, 60.);
	heat = env(reflect(-V, I), .10) * (.035 + 1.25 * F) * mix(.1, 1., deep * deep);
	heat += (pt.x * .035 + pt.y * .30) * deep;
	// Light from the heart comes up between the innermost petals
	float glow = smoothstep(.45, 1., inner) * (1. - .75 * deep) + .25 * smoothstep(.75, 1., inner);
	heat += uCore * glow * glow * (3.4 + 2.2 * uPulse) + uCore * 9. * smoothstep(.86, 1., inner) * (1. - .8 * deep);
	// Veins fan out from the foot of each petal, and light runs along them
	float fan = 3.6 * th / 6.2831853;
	float a = fract(fan) - .5;
	float line = 0.;
	for (float i = -3.; i <= 3.; i++) {
		float d = a - i * .115 * (.25 + .9 * x) - .012 * sin(x * 21. + i * 3.);
		line += smoothstep(.011, .002, abs(d)) * (1. - .22 * abs(i) * .5);
	}
	float run = pow(.5 + .5 * sin((x * 1.1 - uTime * 1.25) * 6.2831853 + floor(fan) * 2.4), 6.);
	heat += line * smoothstep(1., .5, x) * smoothstep(.12, .3, x) * (.07 + 2.2 * run) * uCore;
	// The cut edge
	heat += smoothstep(.975, .995, x) * (.35 + 1.1 * env(N, .8) + pt.x * .5);
`
			})
		);
		this.petals.frustumCulled = false;
		const ball = new THREE.SphereGeometry(1, 20, 14);
		ball.setAttribute('aI', new THREE.InstancedBufferAttribute(new Float32Array(DEW * 4), 4));
		this.dew = new THREE.InstancedMesh(ball, blood({ glow: 1.1, instanced: true }), DEW);
		this.dew.frustumCulled = false;
		this.add(this.petals, this.dew);
	}
	update(open: number, core: number, pulse: number) {
		const u = this.petals.material.uniforms;
		u.uOpen.value = open;
		u.uCore.value = core;
		u.uPulse.value = pulse;
		const d = new THREE.Object3D();
		const up = new THREE.Vector3(0, 1, 0);
		for (let i = 0; i < DEW; i++) {
			const x = 0.55 + 0.38 * rand(i, 1);
			const th = mix(-1.6 * Math.PI, 8 * Math.PI, rand(i, 2) ** 1.4);
			const p = rose(x, th, open);
			const a = rose(x + 0.01, th, open).sub(p);
			const b = rose(x, th + 0.01, open).sub(p);
			const n = b.cross(a).normalize();
			if (n.y < 0) n.negate();
			const s = 0.008 + 0.02 * rand(i, 3) ** 2;
			d.position.copy(p).addScaledVector(n, s * 0.35);
			d.quaternion.setFromUnitVectors(up, n);
			d.scale.set(s, s * 0.7, s);
			d.updateMatrix();
			this.dew.setMatrixAt(i, d.matrix);
		}
		this.dew.instanceMatrix.needsUpdate = true;
	}
}

/** The conductors of a circuit board: from the pins of a square chip outwards, with 45 degree bends. */
export function traces(half: number, pins: number) {
	const pos: number[] = [];
	const uv: number[] = [];
	const index: number[] = [];
	const ribbon = (pts: [number, number][], w: number, id: number) => {
		let dist = 0;
		pts.forEach(([x, z], i) => {
			const a = pts[Math.max(0, i - 1)];
			const b = pts[Math.min(pts.length - 1, i + 1)];
			const inn = [x - a[0], z - a[1]];
			const out = [b[0] - x, b[1] - z];
			const unit = ([p, q]: number[]) => {
				const l = Math.hypot(p, q);
				return l ? [p / l, q / l] : [0, 0];
			};
			const u = unit(inn);
			const v = unit(out);
			const t = unit([u[0] + v[0], u[1] + v[1]]);
			const wide = i && i < pts.length - 1 ? w / Math.max(0.5, t[0] * u[0] + t[1] * u[1]) : w;
			if (i) dist += Math.hypot(inn[0], inn[1]);
			for (const s of [-1, 1]) {
				pos.push(x - t[1] * wide * s, 0, z + t[0] * wide * s);
				uv.push(dist + id * 100, s * 0.5 + 0.5);
			}
			if (i) {
				const k = pos.length / 3 - 4;
				index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
			}
		});
	};
	const pads: THREE.BufferGeometry[] = [];
	let id = 0;
	for (let side = 0; side < 4; side++)
		for (let i = 0; i < pins; i++) {
			const u = ((i + 0.5) / pins) * 2 - 1;
			const r = (n: number) => rand(id * 7 + 3, n);
			const c = Math.cos((side * Math.PI) / 2);
			const s = Math.sin((side * Math.PI) / 2);
			const put = (along: number, out: number): [number, number] => [
				along * c - out * s,
				along * s + out * c
			];
			// The outer ones turn off first, so that none cross
			const start = half + 0.12;
			const turn = start + 0.25 + (1 - Math.abs(u)) * 1.5;
			const shift = Math.sign(u) * (0.5 + 2.6 * Math.abs(u));
			const along = u * half * 0.92;
			const pts: [number, number][] = [
				put(along, start),
				put(along, turn),
				put(along + shift, turn + Math.abs(shift))
			];
			const far = turn + Math.abs(shift) + 1.5 + 9 * r(1);
			pts.push(put(along + shift, far));
			ribbon(pts, 0.022 + 0.012 * r(2), id);
			const pad = new THREE.RingGeometry(0.035, 0.075, 24).rotateX(-Math.PI / 2);
			const [px, pz] = pts[3];
			pad.translate(px, 0, pz);
			const pu = pad.attributes.uv as THREE.BufferAttribute;
			let long = 0;
			for (let k = 1; k < pts.length; k++)
				long += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
			for (let k = 0; k < pu.count; k++) pu.setXY(k, long + id * 100, 0.5);
			pads.push(pad);
			id++;
		}
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
	g.setAttribute(
		'normal',
		new THREE.Float32BufferAttribute(
			pos.map((_, i) => +(i % 3 === 1)),
			3
		)
	);
	g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
	g.setIndex(index);
	const m = new THREE.Mesh(
		mergeGeometries([g, ...pads]),
		material({
			side: THREE.DoubleSide,
			uniforms: { uRun: { value: 1 }, uReach: { value: 100 } },
			head: `uniform float uRun, uReach;`,
			fragment: `
	float id = floor(vUv.x / 100.), d = vUv.x - id * 100.;
	float across = abs(vUv.y - .5) * 2.;
	float r = hash1(id + 1.);
	float len = 2.6 + 2. * r;
	float k = fract((d - uTime * (4.5 + 2. * r)) / len + r * 7.);
	float pulse = pow(k, 7.) * smoothstep(1., .985, k);
	heat = .05 + .10 * env(reflect(-V, N), .3) + points(vP, N, V, 30.).x * .06;
	heat += (.16 + 5. * pulse * smoothstep(1.2, .2, across)) * uRun * exp(-d * .10) * smoothstep(uReach, uReach - 1., d);
`
		})
	);
	m.frustumCulled = false;
	return m;
}

/** A chip: its package, its lid and a die with its blocks etched in. */
export function chip(half: number) {
	const g = new THREE.Group();
	const dark = material({
		uniforms: { uLit: { value: 1 } },
		head: `uniform float uLit;`,
		fragment: `
	float brushed = noise3(vec3(vP.x * 90., vP.y * 90., vP.z * 4.));
	vec3 I = normalize(N + vec3(brushed - .5, 0., 0.) * .12);
	vec2 pt = points(vP, I, V, 50.);
	heat = env(reflect(-V, I), .15) * (.16 + .8 * fresnel(I, V, .1)) + pt.x * .03 + pt.y * .12;
`
	});
	const slab = (w: number, h: number, y: number, bevel: number) => {
		const s = new THREE.Shape();
		const r = 0.08;
		s.moveTo(-w + r, -w);
		s.lineTo(w - r, -w);
		s.quadraticCurveTo(w, -w, w, -w + r);
		s.lineTo(w, w - r);
		s.quadraticCurveTo(w, w, w - r, w);
		s.lineTo(-w + r, w);
		s.quadraticCurveTo(-w, w, -w, w - r);
		s.lineTo(-w, -w + r);
		s.quadraticCurveTo(-w, -w, -w + r, -w);
		const e = new THREE.ExtrudeGeometry(s, {
			depth: h - bevel,
			bevelEnabled: true,
			bevelSize: bevel,
			bevelThickness: bevel,
			bevelOffset: -bevel,
			bevelSegments: 2
		});
		e.rotateX(-Math.PI / 2);
		const m = new THREE.Mesh(e, dark);
		m.position.y = y;
		g.add(m);
	};
	slab(half, 0.1, 0, 0.02);
	slab(half * 0.72, 0.1, 0.1, 0.025);
	const die = new THREE.Mesh(
		new THREE.PlaneGeometry(half * 1.1, half * 1.1).rotateX(-Math.PI / 2),
		material({
			uniforms: { uRun: { value: 1 } },
			head: `uniform float uRun;`,
			fragment: `
	vec2 p = vUv * 7.;
	vec2 c = floor(p);
	float r = hash2(c + 3.);
	vec2 f = fract(p);
	if (r > .55) { p = vUv * 21.; c = floor(p); f = fract(p); r = hash2(c + 9.); }
	float line = smoothstep(.06, .0, min(min(f.x, f.y), min(1. - f.x, 1. - f.y)));
	float cells = step(.5, noise3(vec3(vUv * 150., r * 9.)));
	heat = env(reflect(-V, N), .1) * .5 + line * .5 + cells * .22 * r;
	heat += uRun * (.25 + .9 * pow(max(0., sin(uTime * 7.85 + r * 40.)), 8.)) * r * (.4 + .6 * cells);
`
		})
	);
	die.position.y = 0.226;
	g.add(die);
	return { group: g, die };
}
