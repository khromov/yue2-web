import * as THREE from 'three';
import { material } from '../stage.ts';
import { mix, rand, smooth } from '../maths.ts';

const VARIANTS = 6;

/** A candle one unit high with a burnt hollow at its top and blood run down its side. `uv.x` marks the blood. */
function wax(v: number) {
	const AROUND = 72;
	const UP = 56;
	const pos: number[] = [];
	const uv: number[] = [];
	const index: number[] = [];
	const runs = Array.from({ length: 6 }, (_, i) => ({
		a: ((i + rand(v, i) * 0.8) / 6) * Math.PI * 2,
		long: 0.12 + 0.62 * rand(v, i + 10) ** 1.5,
		wide: 0.16 + 0.14 * rand(v, i + 20)
	}));
	const lip = (a: number) =>
		0.035 * Math.sin(a * 2 + v) + 0.02 * Math.sin(a * 5 + v * 2) - 0.03 * rand(v, 40);
	for (let i = 0; i <= UP; i++)
		for (let j = 0; j <= AROUND; j++) {
			const a = ((j % AROUND) / AROUND) * Math.PI * 2;
			// The last rings turn over the rim and down into the hollow
			const k = Math.min(1, i / (UP - 12));
			const inside = Math.max(0, (i - (UP - 12)) / 12);
			let y = mix(-0.4, 1 + lip(a), k);
			let r = 0.1 * (1 + 0.05 * Math.sin(a * 3 + y * 5 + v) + 0.06 * (1 - k));
			let mark = 0;
			for (const d of runs) {
				let da = Math.abs(a - d.a);
				da = Math.min(da, Math.PI * 2 - da);
				const across = Math.exp(-((da / d.wide) ** 2) * 2.2);
				const down = smooth(y, 1 - d.long - 0.05, 1 - d.long + 0.05);
				const bead = Math.exp(-(((y - (1 - d.long)) / 0.045) ** 2));
				r += 0.026 * across * (down * 0.75 + bead * 0.9);
				mark = Math.max(mark, across * Math.min(1, down + bead));
			}
			if (inside) {
				r *= Math.cos((inside * Math.PI) / 2) ** 0.8;
				y += 0.012 * Math.sin(inside * Math.PI) - 0.035 * inside;
				mark = Math.max(mark, smooth(inside, 0.1, 0.4));
			}
			pos.push(Math.cos(a) * r, y, Math.sin(a) * r);
			uv.push(mark, y);
			if (i < UP && j < AROUND) {
				const p = i * (AROUND + 1) + j;
				index.push(p, p + AROUND + 1, p + 1, p + 1, p + AROUND + 1, p + AROUND + 2);
			}
		}
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
	g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
	g.setIndex(index);
	g.computeVertexNormals();
	return g;
}

export type Candle = { x: number; z: number; high: number; thick: number };

/** Candles by the dozen. For each, how far it has risen (0..1) and how brightly it burns. */
export class Candles extends THREE.Group {
	private readonly bodies: THREE.InstancedMesh[] = [];
	private readonly flames: THREE.InstancedMesh;
	private readonly d = new THREE.Object3D();
	constructor(readonly list: Candle[]) {
		super();
		const body = material({
			instanced: true,
			fragment: `
	float lit = vI.y, high = vI.z;
	float below = (1. - vUv.y) * high;
	float F = fresnel(N, V, .05);
	vec2 pt = points(vP, N, V, 30.);
	heat = env(reflect(-V, N), .28) * (.05 + .8 * F) + pt.x * .02 + pt.y * .05;
	// The flame shines down through the wax
	heat += lit * exp(-max(below, 0.) * 5.5) * (1.1 + .6 * (1. - F));
	float b = smoothstep(.35, .8, vUv.x);
	heat += b * (.10 + lit * (.22 + 2.6 * exp(-max(below, 0.) * 3.2)) + env(reflect(-V, N), .06) * (.15 + F));
`
		});
		for (let v = 0; v < VARIANTS; v++) {
			const n = list.filter((_, i) => i % VARIANTS === v).length;
			const g = wax(v);
			g.setAttribute('aI', new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4));
			const m = new THREE.InstancedMesh(g, body, n);
			m.frustumCulled = false;
			this.bodies.push(m);
			this.add(m);
		}
		const g = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
		g.setAttribute('aI', new THREE.InstancedBufferAttribute(new Float32Array(list.length * 4), 4));
		this.flames = new THREE.InstancedMesh(
			g,
			material({
				instanced: true,
				add: true,
				vertexPars: `uniform vec3 uEye;`,
				vertex: `
	vec3 c = (modelMatrix * instanceMatrix * vec4(0., 0., 0., 1.)).xyz;
	vec3 to = uEye - c;
	vec3 side = normalize(vec3(to.z, 0., -to.x));
	p = side * position.x + vec3(0., position.y, 0.);
`,
				fragment: `
	float lit = vI.y;
	if (lit <= .001) discard;
	vec2 q = vec2((vUv.x - .5) * 2., vUv.y * 1.25 - .06);
	float sway = noise3(vec3(vI.x * 31., uTime * 2.3 - q.y * .9, 3.)) - .5;
	float fast = noise3(vec3(vI.x * 17., uTime * 8. - q.y * 2.6, 8.)) - .5;
	q.x += (sway * .55 + fast * .20) * q.y * q.y;
	float y = clamp(q.y, 0., 1.);
	float w = .40 * pow(y + .02, .42) * pow(max(0., 1. - y), .85) * 1.45;
	float d = abs(q.x) / max(w, .001);
	float body = smoothstep(1.15, .55, d) * step(0., q.y) * step(q.y, 1.);
	float core = smoothstep(.95, .05, d) * smoothstep(1., .25, y) * smoothstep(.02, .2, y);
	heat = lit * (body * (1.3 + 1.6 * y) + 13. * core * core);
	heat *= .92 + .16 * fast;
	// Its halo
	heat += lit * .22 * exp(-dot(vec2(q.x, (q.y - .38) * .8), vec2(q.x, (q.y - .38) * .8)) * 7.) * smoothstep(1., .5, max(abs(vUv.x - .5), abs(vUv.y - .5)) * 2.);
`
			}),
			list.length
		);
		this.flames.frustumCulled = false;
		this.add(this.flames);
	}
	update(f: (i: number) => { up: number; lit: number }) {
		const flameI = this.flames.geometry.attributes.aI as THREE.InstancedBufferAttribute;
		const d = this.d;
		this.list.forEach((c, i) => {
			const { up, lit } = f(i);
			const m = this.bodies[i % VARIANTS];
			const k = Math.floor(i / VARIANTS);
			const y = (up - 1) * (c.high + 0.6);
			d.position.set(c.x, y, c.z);
			d.rotation.set(0, rand(i, 8) * 6.3, 0);
			// The blood on it keeps its size on tall and short ones alike
			d.scale.set(c.thick * 10, c.high, c.thick * 10);
			d.updateMatrix();
			m.setMatrixAt(k, d.matrix);
			(m.geometry.attributes.aI as THREE.InstancedBufferAttribute).setXYZW(
				k,
				rand(i, 9),
				lit,
				c.high,
				0
			);
			d.rotation.set(0, 0, 0);
			d.position.set(c.x, y + c.high * 0.985, c.z);
			const s = 0.62 * (0.85 + 0.3 * rand(i, 11));
			d.scale.set(s * 0.62, s * (0.25 + 0.75 * Math.min(1, lit)), s * 0.62);
			d.updateMatrix();
			this.flames.setMatrixAt(i, d.matrix);
			flameI.setXYZW(i, rand(i, 9), up > 0.02 ? lit : 0, 0, 0);
		});
		for (const m of [...this.bodies, this.flames]) {
			m.instanceMatrix.needsUpdate = true;
			m.geometry.attributes.aI.needsUpdate = true;
		}
	}
}
