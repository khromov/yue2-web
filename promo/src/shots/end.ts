import * as THREE from 'three';
import bytes from '../../data/bytes.json';
import { Shot, material, setAreas, setPoints, shared } from '../stage.ts';
import { LENGTH, SCENES, at } from '../timeline.ts';
import {
	clamp,
	drift,
	hit,
	inCubic,
	inOut,
	mix,
	outCubic,
	outExpo,
	smooth,
	span
} from '../maths.ts';
import { Pool } from '../pool.ts';
import { Caption, Word, pin } from '../type.ts';
import { Digits } from '../models/bytes.ts';
import { crypt, mist, roseWindow } from '../models/crypt.ts';
import { Splash, blood, dropGeometry } from '../models/splash.ts';

const PAIRS = 64;
const STEP = 0.3;

/** Two strands of the song's own bytes, C++'s and Blood's, wind into one; it lets go of a drop. */
export class HelixShot extends Shot {
	private readonly digits = new Digits(PAIRS * 4);
	private readonly rungs: THREE.InstancedMesh;
	private readonly drop = new THREE.Mesh(dropGeometry(), blood({ glow: 1.6 }));
	private readonly mist = mist(16, 9);
	private readonly names = [
		new Caption('C++', 0.36, { track: 0.1, weight: 800 }),
		new Caption('BLOOD', 0.36, { track: 0.1, weight: 800 })
	];
	private readonly pool = new Pool(60);
	constructor() {
		super(SCENES.strands, SCENES.end);
		const g = new THREE.CylinderGeometry(0.008, 0.008, 1, 8, 1, true);
		g.setAttribute('aI', new THREE.InstancedBufferAttribute(new Float32Array(PAIRS * 4), 4));
		this.rungs = new THREE.InstancedMesh(
			g,
			material({
				instanced: true,
				add: true,
				fragment: `heat = vI.x * (.4 + 2.2 * pow(abs(vUv.y - .5) * 2., 3.));`
			}),
			PAIRS
		);
		this.rungs.frustumCulled = false;
		this.mist.position.set(0, 3.6, -4);
		this.root.add(this.digits, this.rungs, this.drop, this.mist, ...this.names);
		this.scene.add(this.pool.mesh);
		this.pool.uniforms.uSwell.value = 0.02;
		this.pool.uniforms.uSky.value = 0;
		this.samples = 40;
		this.bursts = [{ from: at(16), to: at(16, 1.5), samples: 72 }];
		this.bloom = 1.25;
	}
	update(t: number) {
		const b = (beat: number) => at(16, beat);
		// Wide apart at first; wound into one by "vein for vein"; drawn together into a drop
		const near = inOut(span(t, b(2.4), b(5.4)));
		const gather = inCubic(span(t, b(5.2), b(6.7)));
		const radius = mix(1.0, 0.0, near);
		const turn = 0.55 + (t - at(16)) * 0.75 + near * 2.4;
		const a = new THREE.Vector3();
		const c = new THREE.Vector3();
		const q = new THREE.Object3D();
		const up = new THREE.Vector3(0, 1, 0);
		const rungs = this.rungs.geometry.attributes.aI as THREE.InstancedBufferAttribute;
		const matched = span(t, b(0.6), b(3.6)) * (PAIRS + 14);
		const high = 3.7;
		for (let i = 0; i < PAIRS; i++) {
			const s = (i - (PAIRS - 1) / 2) * STEP - (t - at(16)) * 0.35;
			const x = s * (1 - gather) ** 1.2;
			const w = turn + s * 0.5;
			const r = radius * (1 - gather);
			const v = parseInt(bytes.slice(i * 2, i * 2 + 2), 16);
			const met = clamp(matched - i);
			const fresh = met * Math.exp(-Math.max(0, matched - i) * 0.35);
			a.set(x, high + Math.sin(w) * r, Math.cos(w) * r);
			c.set(x, high - Math.sin(w) * r, -Math.cos(w) * r);
			const fade = 1 - smooth(gather, 0.75, 1);
			const size = mix(0.17, 0.178, near) * (1 - 0.6 * gather);
			// C++'s bytes are dull until Blood's have met them
			const cpp = (mix(0.42, 1.7, met) + 3 * fresh) * fade;
			const mine = (2.4 + 5 * fresh) * fade;
			const half = size * 0.42;
			for (const [k, p, heat] of [
				[0, a, cpp],
				[1, c, mine]
			] as const) {
				this.digits.put(
					i * 4 + k * 2,
					v >> 4,
					p.clone().add(new THREE.Vector3(-half, 0, 0)),
					size,
					heat
				);
				this.digits.put(
					i * 4 + k * 2 + 1,
					v & 15,
					p.clone().add(new THREE.Vector3(half, 0, 0)),
					size,
					heat
				);
			}
			const d = c.clone().sub(a);
			const long = d.length();
			q.position.copy(a).addScaledVector(d, 0.5);
			q.quaternion.setFromUnitVectors(up, long > 1e-4 ? d.divideScalar(long) : up);
			q.scale.set(1, Math.max(0.0001, long - 0.34), 1);
			if (long < 0.36) q.scale.setScalar(0);
			q.updateMatrix();
			this.rungs.setMatrixAt(i, q.matrix);
			rungs.setXYZW(i, (0.9 * met + 4 * fresh) * fade, 0, 0, 0);
		}
		this.digits.done();
		this.rungs.instanceMatrix.needsUpdate = true;
		rungs.needsUpdate = true;
		// The drop swells, hangs, and falls to be at the surface on the bar
		const made = smooth(t, b(6.1), b(6.9));
		const free = b(7) + 0.02;
		const fall = Math.max(0, t - free);
		const g = (2 * high) / (at(18) - free) ** 2;
		this.drop.visible = made > 0;
		const size = 0.3 * made;
		this.drop.scale.set(size, size * (1 + 0.5 * clamp(fall * 6)), size);
		this.drop.position.set(0, high - (g / 2) * fall * fall, 0);
		this.drop.material.uniforms.uGlow.value = 1.5 + 5 * hit(t, b(6.7), 0.15);
		const name = smooth(t, b(0.3), b(0.7)) * (1 - smooth(t, b(2.7), b(3.3)));
		this.names[0].heat = 1.5 * name;
		this.names[1].heat = 2.8 * name;
		// Each name rides on its strand
		const at0 = turn - 0.62;
		this.names[0].position.set(-1.25, high + Math.sin(at0) * radius + 0.46, Math.cos(at0) * radius);
		this.names[1].position.set(-1.25, high - Math.sin(at0) * radius - 0.5, -Math.cos(at0) * radius);
		this.mist.material.uniforms.uHeat.value = 0.09 * (1 - 0.5 * gather);
		shared.uFog.value = 0.05;
		shared.uFogHeat.value = 0;
		setAreas([
			{ from: [-1, 0.4, 0.4], heat: 4, size: [0.2, 1.2] },
			{ from: [1, 0.4, 0.2], heat: 3.4, size: [0.14, 1.2] },
			{ from: [0, 1, 0.2], heat: 2, size: [1, 0.3] }
		]);
		setPoints([{ at: this.drop.position, heat: 1.6 * made, fall: 0.3 }]);
		const land = 1 - outExpo(span(t, at(16) - 0.02, at(16) + 0.7));
		const k = inOut(span(t, b(1), b(6)));
		const y = mix(high, 1.9, inCubic(span(t, free, at(18))));
		this.aim(
			[
				mix(-2.6, 0, k),
				y + mix(0.5, 0, k) + 0.02 * drift(t, 3),
				mix(6.1, 4.4, k) + 1.6 * smooth(t, b(5.4), b(7)) - 4.6 * land
			],
			// A little low, which lifts the strands clear of the subtitles
			[mix(-0.6, 0, k), y - mix(0.42, 0.15, smooth(t, b(3.3), b(5.4))), 0],
			38,
			mix(-0.16, 0, k)
		);
		this.aperture = mix(0.1, 0.05, k);
		this.focus = mix(6.2, 4.4, k) + 1.6 * smooth(t, b(5.4), b(7));
	}
	before(r: THREE.WebGLRenderer) {
		this.pool.reflect(r, this.scene, this.root, this.camera);
	}
}

type P = [number, number, number];
const REST = { from: [0, 1.0, 12.2] as P, to: [0, 0.72, 0] as P, fov: 33 };

/** The drop lands, and the title stands in the pool. */
export class EndShot extends Shot {
	private readonly pool = new Pool();
	private readonly title = new Word('YuE2 IN BLOOD', 1.78, { track: 0.008 });
	private readonly splash = new Splash(at(18), 1.05, 3);
	private readonly crypt = crypt();
	private readonly window = roseWindow(3.6);
	private readonly mist = mist(30, 15);
	private readonly link = new Caption('github.com/khromov/yue2-web', 0.34, {
		track: 0.03,
		weight: 700
	});
	private readonly last = new THREE.Mesh(dropGeometry(), blood({ glow: 1.2 }));
	private readonly based = new Caption('Based on Ruach Studio by Viktor Zhuromskyy', 0.285, {
		track: 0.02,
		weight: 600
	});
	constructor() {
		super(SCENES.end, LENGTH + 1);
		this.splash.position.set(0, 0, 2.4);
		this.window.position.set(0, 5.4, -30);
		this.mist.position.set(0, 3.2, -10);
		this.title.position.set(0, -0.03, 0);
		pin(this.link, REST, 0, 0.5, 10);
		pin(this.based, REST, 0, 0.355, 10);
		this.root.add(this.crypt.group, this.window, this.mist, this.title, this.splash);
		this.root.add(this.link, this.based, this.last);
		this.scene.add(this.pool.mesh);
		this.samples = 32;
		this.bloom = 1.15;
	}
	update(t: number) {
		const t0 = at(18);
		const age = t - t0;
		this.splash.update(t);
		// Lit from the middle outwards as the wave reaches the letters
		const mid = (this.title.letters.length - 1) / 2;
		const when = (i: number) => t0 + 0.12 + Math.abs(i - mid) * 0.035;
		this.title.set('uFill', (i) =>
			t >= when(i) + 0.42 ? 2 : -0.06 + 0.86 * outCubic(span(t, when(i), when(i) + 0.42))
		);
		this.title.set('uSlosh', 0.014);
		this.title.set('uHeat', 2.5);
		this.title.set('uFlash', (i) => 8 * hit(t, when(i) + 0.42, 0.14));
		const lit = smooth(t, t0 + 0.3, t0 + 1);
		const calm = Math.exp(-Math.max(0, age - 0.6) * 0.5);
		this.link.heat = 3.4 * smooth(t, t0 + 1.5, t0 + 2.1);
		this.based.heat = 3 * smooth(t, t0 + 1.9, t0 + 2.5);
		this.window.material.uniforms.uHeat.value = 0.4 * (0.4 + 0.6 * lit);
		this.mist.material.uniforms.uHeat.value = 0.3 - 0.16 * lit;
		shared.uFog.value = 0.05;
		shared.uFogHeat.value = 0.008;
		const u = this.pool.uniforms;
		for (let i = 0; i < 4; i++)
			this.pool.ring(i, 0, 2.4, age - [0, 0.5, 0.85, 1.4][i], [0.17, 0.1, 0.06, 0.04][i]);
		(u.uWave.value as THREE.Vector4).set(
			0,
			2.4,
			Math.max(0, age) * 6.2,
			2.4 * Math.exp(-age * 2.2)
		);
		// One more drop, in the quiet
		const s = at(20) - t;
		this.last.visible = s > 0 && s < 1;
		this.last.position.set(-1.5, 0.1 + 4.9 * ((1.1 - s) ** 2 < 0 ? 0 : 1.21 - (1.1 - s) ** 2), 3.4);
		this.last.scale.setScalar(0.085);
		this.pool.ring(4, -1.5, 3.4, -s, 0.075);
		this.pool.ring(5, -1.5, 3.4, -s - 0.35, 0.04);
		u.uSwell.value = 0.02 + 0.02 * calm;
		u.uLines.value = 0.12 * lit;
		u.uGlint.value = 0.3 * (1 - lit) + 0.02;
		setAreas([
			{ from: [-1, 0.35, 0.5], heat: 5, size: [0.22, 1.2] },
			{ from: [1, 0.3, 0.25], heat: 4, size: [0.16, 1.4] },
			{ from: [0.05, 1, -0.1], heat: 3, size: [1.6, 0.3] },
			{ from: [0.42, 0.2, 1], heat: 0.5, size: [0.05, 1.2], roll: 0.5 }
		]);
		setPoints([
			{ at: [0, 0.4, 2.4], heat: 6 * hit(t, t0, 0.16) + 0.1, fall: 0.35 },
			{ at: [-3.4, 1.6, 1], heat: 2.2 * lit, fall: 0.08 },
			{ at: [3.4, 1.6, 1], heat: 2.2 * lit, fall: 0.08 },
			{ at: [0, 5.6, -26], heat: 3 + 3 * lit, fall: 0.03 }
		]);
		const k = outExpo(span(t, t0, t0 + 2.4));
		const slow = age * 0.09;
		const shake = 0.05 * hit(t, t0, 0.2);
		this.aim(
			[
				shake * drift(t * 24, 1),
				mix(1.9, REST.from[1], k) + shake * drift(t * 24, 2),
				mix(8.2, REST.from[2] + 0.5, k) - slow
			],
			[0, mix(0.6, REST.to[1], k), 0],
			REST.fov
		);
		this.aperture = 0.02;
		this.focus = 12;
	}
	before(r: THREE.WebGLRenderer) {
		this.pool.reflect(r, this.scene, this.root, this.camera);
	}
}
