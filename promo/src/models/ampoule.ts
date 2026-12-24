import * as THREE from 'three';
import { material } from '../stage.ts';
import { rand } from '../maths.ts';
import { iron, lathe } from './metal.ts';

const BUBBLES = 46;

/** A glass tube in iron fittings, as tall as `high`, that fills with blood from above. */
export class Ampoule extends THREE.Group {
	private readonly liquid: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
	private readonly top: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
	private readonly stream: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
	private readonly bubbles: THREE.InstancedMesh;
	constructor(
		readonly high: number,
		readonly radius: number,
		readonly seed: number,
		readonly bright: number
	) {
		super();
		const inner = radius * 0.86;
		const uniforms = { uLevel: { value: 0 }, uHeat: { value: bright }, uStir: { value: 1 } };
		this.liquid = new THREE.Mesh(
			new THREE.CylinderGeometry(inner, inner, high, 96, 1, true).translate(0, high / 2, 0),
			material({
				uniforms,
				head: `uniform float uLevel, uHeat, uStir;`,
				fragment: `
	float a = atan(vL.z, vL.x);
	float wave = (sin(a * 2. + uTime * 9.) + .6 * sin(a * 3. - uTime * 13.)) * .035 * uStir;
	float d = uLevel + wave - vL.y;
	if (d < 0.) discard;
	float face = clamp(dot(N, V), 0., 1.);
	float cloud = fbm(vec3(vL.x * 2.4, vL.y * 1.6 + uTime * 1.6 * uStir, vL.z * 2.4 + uTime * .3));
	heat = uHeat * (.16 + 1.05 * pow(face, 1.7)) * (.45 + 1.15 * cloud);
	heat += uHeat * 1.7 * exp(-d * 7.) + uHeat * 1.2 * exp(-d * 60.);
`
			})
		);
		this.top = new THREE.Mesh(
			new THREE.CircleGeometry(inner, 64).rotateX(-Math.PI / 2),
			material({
				uniforms,
				side: THREE.DoubleSide,
				head: `uniform float uLevel, uHeat, uStir;`,
				vertexPars: `uniform float uStir;`,
				vertex: `
	float a = atan(p.z, p.x);
	p.y += (sin(a * 2. + uTime * 9.) + .6 * sin(a * 3. - uTime * 13.)) * .035 * uStir * length(p.xz) / ${inner.toFixed(3)};
`,
				fragment: `
	float r = length(vL.xz) / ${inner.toFixed(3)};
	heat = uHeat * (1.1 + 1.6 * exp(-r * 4.) * uStir + .7 * sin(r * 24. - uTime * 22.) * exp(-r * 2.) * uStir + .9 * smoothstep(.86, 1., r));
`
			})
		);
		this.stream = new THREE.Mesh(
			new THREE.CylinderGeometry(1, 1, 1, 24, 40, true).translate(0, 0.5, 0),
			material({
				uniforms: { uHeat: { value: bright } },
				head: `uniform float uHeat;`,
				vertex: `
	p.xz *= .6 + .7 * noise3(vec3(position.y * 9. + uTime * 16., uTime * 2., 1.));
`,
				vertexPars: `
float hash3(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float noise3(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y), mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z); }`,
				fragment: `
	float face = clamp(dot(N, V), 0., 1.);
	heat = uHeat * (.7 + 1.3 * pow(1. - face, 2.) + 1.2 * smoothstep(.9, 1., face));
`
			})
		);
		const glass = (side: THREE.Side) => {
			const m = new THREE.Mesh(
				new THREE.CylinderGeometry(radius, radius, high, 96, 1, true).translate(0, high / 2, 0),
				material({
					add: true,
					side,
					fragment: `
	${side === THREE.BackSide ? 'N = -N;' : ''}
	float F = fresnel(N, V, .05);
	heat = env(reflect(-V, N), .03) * (.09 + .9 * F) + .35 * pow(1. - abs(dot(N, V)), 4.);
	vec2 pt = points(vP, N, V, 120.);
	heat += pt.y * .15;
`
				})
			);
			m.renderOrder = side === THREE.BackSide ? 1 : 3;
			this.add(m);
		};
		glass(THREE.BackSide);
		glass(THREE.FrontSide);
		const ball = new THREE.SphereGeometry(1, 12, 8);
		ball.setAttribute('aI', new THREE.InstancedBufferAttribute(new Float32Array(BUBBLES * 4), 4));
		this.bubbles = new THREE.InstancedMesh(
			ball,
			material({
				instanced: true,
				add: true,
				fragment: `heat = 2.6 * pow(1. - clamp(dot(N, V), 0., 1.), 2.2) + .2;`
			}),
			BUBBLES
		);
		this.bubbles.renderOrder = 2;
		const r = radius;
		const metal = iron();
		const foot = lathe([
			[0, -0.02],
			[r * 1.75, -0.02],
			[r * 1.75, 0.1],
			[r * 1.6, 0.16],
			[r * 1.5, 0.17],
			[r * 1.32, 0.3],
			[r * 1.28, 0.42],
			[r * 1.42, 0.48],
			[r * 1.42, 0.58],
			[r * 1.16, 0.64],
			[r * 1.12, 0.86],
			[r * 1.01, 0.88]
		]);
		const cap = lathe([
			[r * 1.01, -0.2],
			[r * 1.14, -0.18],
			[r * 1.16, 0],
			[r * 1.42, 0.06],
			[r * 1.42, 0.16],
			[r * 1.24, 0.22],
			[r * 1.1, 0.34],
			[r * 0.7, 0.62],
			[r * 0.42, 0.86],
			[r * 0.3, 1.02],
			[r * 0.42, 1.1],
			[r * 0.36, 1.2],
			[r * 0.12, 1.46],
			[0, 1.9]
		]);
		const a = new THREE.Mesh(foot, metal);
		a.position.y = -0.62;
		const b = new THREE.Mesh(cap, metal);
		b.position.y = high;
		this.add(a, b);
		// Four thin rods hold the fittings together
		const rod = new THREE.CylinderGeometry(0.035, 0.035, high, 12, 1, true).translate(
			0,
			high / 2,
			0
		);
		for (let i = 0; i < 4; i++) {
			const m = new THREE.Mesh(rod, metal);
			const t = (i * Math.PI) / 2 + Math.PI / 4;
			m.position.set(Math.cos(t) * r * 1.3, 0, Math.sin(t) * r * 1.3);
			this.add(m);
		}
		this.add(this.liquid, this.top, this.stream, this.bubbles);
		this.traverse((o) => (o.frustumCulled = false));
	}
	/** `fill` from 0 to 1, `flow` how hard it pours, at time `t`. */
	update(t: number, fill: number, flow: number, heat = 1) {
		const level = Math.max(0.0001, fill * this.high);
		for (const m of [this.liquid, this.top]) {
			m.material.uniforms.uLevel.value = level;
			m.material.uniforms.uHeat.value = this.bright * heat;
			m.material.uniforms.uStir.value = 0.15 + 0.85 * flow;
		}
		this.top.position.y = level;
		this.stream.visible = flow > 0.01 && fill < 0.995;
		this.stream.position.y = level;
		this.stream.scale.set(0.085 * flow, this.high - level + 0.02, 0.085 * flow);
		this.stream.material.uniforms.uHeat.value = this.bright * heat;
		const d = new THREE.Object3D();
		for (let i = 0; i < BUBBLES; i++) {
			const r = (n: number) => rand(i + this.seed * 100, n);
			const y = ((r(0) + t * (0.35 + 0.5 * r(1))) % 1) * this.high;
			const a = r(2) * 6.283 + Math.sin(t * 3 + i) * 0.2;
			const far = this.radius * 0.84 * (0.86 + 0.14 * r(3));
			d.position.set(Math.cos(a) * far, y, Math.sin(a) * far);
			d.scale.setScalar(y < level - 0.05 ? 0.012 + 0.028 * r(4) ** 2 : 0);
			d.updateMatrix();
			this.bubbles.setMatrixAt(i, d.matrix);
		}
		this.bubbles.instanceMatrix.needsUpdate = true;
	}
}
