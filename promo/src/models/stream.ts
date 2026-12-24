import * as THREE from 'three';
import { material } from '../stage.ts';
import { clamp } from '../maths.ts';
import { loudness } from '../spectrum.ts';

/** A line of text that runs along a curve and fades into its end. */
export class TextStream extends THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
	constructor(text: string, points: THREE.Vector3[], high: number, seed: number) {
		const px = 88;
		const c = document.createElement('canvas');
		const x = c.getContext('2d')!;
		const font = `${px}px Subtitle`;
		x.font = font;
		c.width = Math.min(8192, Math.ceil(x.measureText(text).width));
		c.height = px * 1.4;
		x.font = font;
		x.textBaseline = 'middle';
		x.fillStyle = '#fff';
		x.fillText(text, 0, c.height / 2);
		const map = new THREE.CanvasTexture(c);
		map.wrapS = THREE.RepeatWrapping;
		map.minFilter = THREE.LinearMipmapLinearFilter;
		map.anisotropy = 8;
		const curve = new THREE.CatmullRomCurve3(points);
		const n = 220;
		const long = curve.getLength();
		const pos: number[] = [];
		const uv: number[] = [];
		const nor: number[] = [];
		const index: number[] = [];
		for (let i = 0; i <= n; i++) {
			const p = curve.getPointAt(i / n);
			const t = curve.getTangentAt(i / n);
			// The strip stands across its own direction, facing the eye
			const up = new THREE.Vector3(-t.y, t.x, 0).normalize();
			const shrink = 1 - 0.55 * clamp((i / n - 0.6) / 0.4);
			for (const s of [-1, 1]) {
				pos.push(p.x + (up.x * s * high * shrink) / 2, p.y + (up.y * s * high * shrink) / 2, p.z);
				nor.push(0, 0, 1);
				uv.push((i / n) * long, s * 0.5 + 0.5);
			}
			if (i < n) index.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
		}
		const g = new THREE.BufferGeometry();
		g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
		g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
		g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
		g.setIndex(index);
		super(
			g,
			material({
				add: true,
				side: THREE.DoubleSide,
				uniforms: {
					map: { value: map },
					uLong: { value: long },
					uWide: { value: (c.width / c.height) * high },
					uHead: { value: 0 },
					uTail: { value: -100 },
					uHeat: { value: 2 },
					uSeed: { value: seed }
				},
				head: `uniform sampler2D map; uniform float uLong, uWide, uHead, uTail, uHeat, uSeed;`,
				fragment: `
	float s = vUv.x - uHead;
	float a = texture2D(map, vec2(s / uWide + uSeed, vUv.y)).r;
	float k = vUv.x / uLong;
	heat = a * uHeat * step(s, 0.) * step(uTail, vUv.x) * smoothstep(0., .1, k) * (1. + 5. * smoothstep(.72, .97, k)) * smoothstep(1., .985, k);
`
			})
		);
		this.frustumCulled = false;
	}
}

const BARS = 92;

/** The song's own loudness as bars that leave along a curve, newest first. */
export class WaveStream extends THREE.InstancedMesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
	private readonly curve: THREE.CatmullRomCurve3;
	constructor(
		points: THREE.Vector3[],
		private readonly high: number
	) {
		const g = new THREE.CapsuleGeometry(0.5, 1, 6, 12);
		g.setAttribute('aI', new THREE.InstancedBufferAttribute(new Float32Array(BARS * 4), 4));
		super(
			g,
			material({
				instanced: true,
				fragment: `
	float face = clamp(dot(N, V), 0., 1.);
	heat = vI.x * (.4 + .8 * face) + env(reflect(-V, N), .1) * .2;
`
			}),
			BARS
		);
		this.curve = new THREE.CatmullRomCurve3(points);
		this.frustumCulled = false;
	}
	update(t: number, born: number, speed: number) {
		const d = new THREE.Object3D();
		const long = this.curve.getLength();
		const gap = long / BARS;
		const a = this.geometry.attributes.aI as THREE.InstancedBufferAttribute;
		// Bars move with the wave, so each keeps the loudness it was born with
		const shift = (t * speed) % gap;
		for (let i = 0; i < BARS; i++) {
			const s = i * gap + shift;
			const k = clamp(s / long);
			const when = t - s / speed;
			const v = when < born ? 0 : loudness(when) ** 3;
			d.position.copy(this.curve.getPointAt(k));
			const grow = clamp(s / 0.5);
			const wide = 0.034;
			d.scale.setScalar(0);
			if (v > 0) d.scale.set(wide, Math.max(0.02, (v * this.high * grow) / 2), wide);
			d.updateMatrix();
			this.setMatrixAt(i, d.matrix);
			a.setXYZW(i, 1.8 + 4.5 * Math.exp(-s * 1.4), 0, 0, 0);
		}
		a.needsUpdate = true;
		this.instanceMatrix.needsUpdate = true;
	}
}
