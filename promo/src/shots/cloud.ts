import * as THREE from 'three';
import { Shot, material, setAreas, setPoints, shared } from '../stage.ts';
import { BEAT, SCENES, at } from '../timeline.ts';
import {
	clamp,
	drift,
	hit,
	inCubic,
	inOut,
	mix,
	outBack,
	outCubic,
	outExpo,
	rand,
	smooth,
	span
} from '../maths.ts';
import { Pool } from '../pool.ts';
import { Caption, Shade, Word, pin } from '../type.ts';
import { Candles, type Candle } from '../models/candle.ts';
import { Cable, Drops, type Flying, whip } from '../models/cable.ts';
import { crypt, mist } from '../models/crypt.ts';
import { dropGeometry } from '../models/splash.ts';

type P = [number, number, number];
/** Where the camera comes to rest. */
const REST = { from: [0, 3.0, 12.4] as P, to: [0, 4.62, -4] as P, fov: 44 };
/** The first flame, which the camera comes out of. */
const FIRST = { x: 0.4, z: -2, high: 1.25 };
/** Where the cable hangs and where it is cut. */
const CUT = new THREE.Vector3(-4.25, 4.95, 1.2);
const LONG = 7;
const STUMP = 5.1;
const LIGHTS = 60;
const SPRAY = 46;
const DRIPS = 26;

/**
 * Sixty candles rise and burn around the one cable that runs up into the dark. It is cut: it bleeds light, and
 * every candle burns on. No cloud.
 */
export class CloudShot extends Shot {
	private readonly pool = new Pool();
	private readonly candles: Candles;
	/** When each one is lit. */
	private readonly when: number[];
	private readonly crypt = crypt({ half: 10.5, bay: 6, bays: 5, spring: 6.4, from: -3 });
	private readonly upper = new Cable(LONG, 0.46, 1, 1);
	private readonly lower = new Cable(STUMP, 0.46, 2, -1);
	private readonly drops = new Drops(dropGeometry(), SPRAY + DRIPS);
	private readonly slash: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
	private readonly cut = this.start + 2 * BEAT;
	private readonly no = new Word('NO', 2.36, { left: true, track: 0.02 });
	/** What there is none of, one after another. All are cut to one width. */
	private readonly things = [
		{ word: new Word('CLOUD', 2.36, { left: true }), on: this.cut + BEAT / 2 },
		{ word: new Word('ACCOUNT', 1.71, { left: true }), on: at(6) },
		{ word: new Word('CREDITS', 1.93, { left: true }), on: at(6, 2) }
	];
	private readonly works = new Caption('WORKS OFFLINE', 0.5, {
		left: true,
		track: 0.02,
		weight: 800
	});
	private readonly once = new Caption('ONCE THE MODEL IS DOWNLOADED', 0.39, {
		left: true,
		track: 0.02,
		weight: 700
	});
	private readonly type = new THREE.Group();
	private readonly behind = new Shade(12, 8.4);
	private readonly mist = mist(40, 20);

	constructor() {
		super(SCENES.cloud, SCENES.race);
		const list: Candle[] = [];
		const each = 15;
		for (let n = 0; n < LIGHTS; n++) {
			const r = Math.floor(n / each);
			const u = (n % each) - (each - 1) / 2 + (r % 2 ? 0.25 : -0.25);
			const x = u * (1.06 + r * 0.13) + (rand(n, 1) - 0.5) * 0.36;
			list.push({
				x,
				z: -2.2 - r * 1.5 - 0.014 * x * x + (rand(n, 2) - 0.5) * 0.5,
				high: 0.85 + r * 0.24 + 0.5 * rand(n, 3) + 0.004 * x * x,
				thick: 0.15 + 0.08 * rand(n, 4)
			});
		}
		// The nearest to the first burns next
		const far = (c: Candle) => Math.hypot(c.x - FIRST.x, (c.z - FIRST.z) * 1.4);
		list.sort((a, b) => far(a) - far(b));
		list[0] = { ...FIRST, thick: 0.17 };
		this.candles = new Candles(list);
		this.when = list.map((_, i) => this.start - 0.1 + 0.8 * (i / (LIGHTS - 1)) ** 0.75);
		this.mist.position.set(0, 5.5, -13);
		this.slash = new THREE.Mesh(
			new THREE.PlaneGeometry(9, 0.5),
			material({
				add: true,
				uniforms: { uHead: { value: 0 }, uHeat: { value: 0 } },
				head: `uniform float uHead, uHeat;`,
				fragment: `
	float x = vUv.x, y = (vUv.y - .5) * 2.;
	float wide = .16 * smoothstep(0., .5, x) * smoothstep(1., .5, x) + .004;
	float line = exp(-pow(y / wide, 2.));
	heat = uHeat * line * step(x, uHead) * exp(-max(0., uHead - x) * 1.6);
`
			})
		);
		this.slash.position.copy(CUT).add(new THREE.Vector3(0.3, 0, 0.7));
		this.slash.rotation.z = 0.42;
		this.no.position.set(0, 1.96, 0);
		for (const { word } of this.things) {
			word.position.set(0, 0, 0);
			this.type.add(word);
		}
		this.works.position.set(0.05, -0.44, 0.05);
		this.once.position.set(0.05, -0.93, 0.05);
		this.behind.position.set(3.4, 1.4, -0.7);
		this.type.add(this.no, this.works, this.once, this.behind);
		this.type.scale.setScalar(1.06);
		pin(this.type, REST, -0.115, 0.018, 11, -0.04);
		this.root.add(this.crypt.group, this.candles, this.upper, this.lower, this.drops);
		this.root.add(this.slash, this.type, this.mist);
		this.scene.add(this.pool.mesh);
		const u = this.pool.uniforms;
		u.uPlane.value = -4;
		u.uSwell.value = 0.03;
		u.uSwellSize.value = 1.5;
		u.uDeep.value = 0.012;
		u.uSky.value = 0;
		this.samples = 32;
		this.bursts = [
			{ from: this.start, to: this.start + 2 * BEAT, samples: 64 },
			{ from: this.cut, to: this.cut + BEAT, samples: 48 },
			{ from: this.end - 0.8 * BEAT, to: this.end, samples: 88 }
		];
		this.bloom = 1.15;
	}

	/** The upper end's middle line at a time: it hangs from the dark, a little bent. */
	private hang(t: number) {
		const age = t - this.cut;
		return (s: number, out: THREE.Vector3) => {
			const { across, along } = whip(s, age, LONG, 0.62);
			return out.set(
				CUT.x + 0.3 * Math.sin(s * 0.55) - across,
				CUT.y + s + along,
				CUT.z + 0.22 * Math.sin(s * 0.8 + 1) + 0.35 * across
			);
		};
	}
	/** The lower end's: down into the pool; once cut it topples and goes under. */
	private stand(t: number) {
		const age = Math.max(0, t - this.cut);
		const lean = 1.15 * age * age + 0.22 * age;
		const sunk = 3.6 * age * age;
		return (s: number, out: THREE.Vector3) => {
			const up = STUMP - s;
			const a = lean * (0.4 + 0.12 * up);
			return out.set(
				CUT.x - 0.18 * Math.sin(s * 0.9) + Math.sin(a) * up,
				CUT.y - STUMP + Math.cos(a) * up - sunk,
				CUT.z + 0.22 * Math.sin(1 - s * 0.8) + 0.2 * Math.sin(a) * up
			);
		};
	}

	/** What flies when it is cut, and what drips from it after. */
	private flying(i: number): Flying {
		const r = (n: number) => rand(i, 40 + n);
		if (i < SPRAY) {
			const a = r(0) * Math.PI * 2;
			const fast = 1 + 4.2 * r(1) ** 1.6;
			return {
				born: this.cut + 0.04 * r(2),
				from: CUT,
				// Mostly the way the blade went
				speed: new THREE.Vector3(
					Math.cos(a) * fast * 0.7 + 2.4 * r(3),
					Math.sin(a) * fast * 0.7 + 2.2 * r(3) + 0.8,
					(r(4) - 0.3) * 2
				),
				size: 0.018 + 0.065 * r(5) ** 2.4
			};
		}
		const n = i - SPRAY;
		const born = this.cut + 0.12 + n * 0.125;
		const from = this.hang(born + 0.16)(0, new THREE.Vector3());
		from.add(new THREE.Vector3((r(0) - 0.5) * 0.75, -1.05 - 0.4 * r(1), (r(2) - 0.5) * 0.5));
		return { born, from, size: 0.05 + 0.055 * r(3) };
	}

	update(t: number) {
		const { cut } = this;
		const after = t - cut;
		const burning = this.when.filter((w) => t >= w).length / LIGHTS;
		// They flinch as it is cut, and then burn higher than before
		const flinch = 0.62 * smooth(after, 0, 0.05) * (1 - smooth(after, 0.08, 0.3));
		const higher = 0.28 * smooth(after, 0.12, 0.45);
		this.candles.update((i) => {
			const s = t - this.when[i];
			return {
				up: outBack(span(s, -0.42, 0.02), 0.9),
				lit: smooth(s, 0, 0.12) * (1 + 0.8 * hit(s, 0.03, 0.12) - flinch + higher)
			};
		});

		const open = after > 0 ? outBack(span(after, 0, 0.16), 2) : 0;
		const run = (t - this.start) * 1.9 + 0.2;
		const beat = 0.5 + 0.5 * Math.exp(-((run % 1) * 3));
		this.upper.update(this.hang(t), {
			splay: open,
			hurt: after > 0 ? 0.75 + 0.5 * beat + 3.5 * hit(after, 0, 0.1) : 0,
			live: 1,
			run,
			time: t
		});
		// What was cut off is dead at once
		this.lower.visible = after < 1.1;
		if (this.lower.visible)
			this.lower.update(this.stand(t), {
				splay: open,
				hurt: after > 0 ? 3 * hit(after, 0, 0.14) : 0,
				live: 1 - smooth(after, 0, 0.12),
				run,
				time: t
			});
		this.drops.visible = after > 0;
		if (after > 0) this.drops.update(t, (i) => this.flying(i));
		const head = span(after, -0.045, 0.035);
		this.slash.visible = after > -0.045 && after < 0.2;
		this.slash.material.uniforms.uHead.value = head * 1.02;
		this.slash.material.uniforms.uHeat.value = 16 * (1 - smooth(after, 0.02, 0.19));

		const strike = (w: Word, on: number, off = this.end + 1) => {
			w.visible = t > on - 0.05 && t < off - 0.034;
			w.set('uShow', (i) => smooth(t, on + i * 0.012 - 0.04, on + i * 0.012 - 0.01));
			w.set('uFlash', (i) => 9 * hit(t, on + i * 0.012, 0.11));
			w.set('uHeat', 2.7);
			w.place((i) => ({ z: 1.8 * (1 - outExpo(span(t, on + i * 0.012 - 0.04, on + 0.42))) }));
		};
		strike(this.no, cut);
		this.things.forEach(({ word, on }, i) => strike(word, on, this.things[i + 1]?.on));
		const said = cut + BEAT;
		this.works.heat = 3.3 * smooth(t, said, said + 0.14);
		this.once.heat = 2.7 * smooth(t, said + 0.12, said + 0.3);
		this.behind.dark = 0.7 * smooth(after, -0.2, 0.05);

		const pulse = Math.exp(-(((t - this.start) / BEAT) % 1) * 3);
		const glow = burning * (1 + 0.1 * pulse) * (1 - 0.6 * flinch + 0.5 * higher);
		this.mist.material.uniforms.uHeat.value = 0.08 + 0.14 * glow;
		shared.uFog.value = 0.028;
		shared.uFogHeat.value = 0.004;
		setAreas([
			{ from: [-1, 0.35, 0.15], heat: 5, size: [0.16, 1.4] },
			{ from: [1, 0.35, 0.1], heat: 4.2, size: [0.18, 1.4] },
			{ from: [0.3, 0.3, 1], heat: 0.7, size: [0.06, 1.4] },
			{ from: [0, 1, 0.1], heat: 1.4, size: [0.9, 0.3] }
		]);
		const mouth = this.hang(t)(0, new THREE.Vector3());
		mouth.y -= 0.9;
		setPoints([
			{ at: [FIRST.x, 1.9, FIRST.z], heat: 1.2 * clamp(burning * LIGHTS), fall: 0.5 },
			{ at: [-4, 2.6, -4.5], heat: 4 * glow, fall: 0.06 },
			{ at: [4, 2.6, -4.5], heat: 4 * glow, fall: 0.06 },
			{ at: mouth, heat: after > 0 ? 1.6 + 1.2 * beat + 9 * hit(after, 0, 0.09) : 0, fall: 0.35 }
		]);
		for (let i = 0; i < 4; i++) {
			const j = [0, 9, 17, 40][i];
			const c = this.candles.list[j];
			this.pool.ring(i, c.x, c.z, t - this.when[j] + 0.35, 0.035);
		}
		this.pool.ring(4, CUT.x + 1, CUT.z, after - 0.35, 0.12);

		// Out of the heart of the rose is out of the first flame
		const e = inOut(span(t, this.start - 0.27, cut + 0.2));
		const leave = inCubic(span(t, this.end - 0.3, this.end));
		const shake = 0.07 * hit(t, cut, 0.16);
		const push = 0.1 * Math.max(0, after);
		this.aim(
			[
				mix(FIRST.x, REST.from[0], e) + 0.03 * drift(t * 1.6, 5) + shake * drift(t * 24, 1),
				mix(1.42, REST.from[1], outCubic(e)) + shake * drift(t * 24, 2),
				mix(FIRST.z + 0.45, REST.from[2] - push, e)
			],
			[
				mix(FIRST.x, REST.to[0], e) + leave * 26,
				mix(1.47, REST.to[1], e),
				mix(FIRST.z, REST.to[2], e)
			],
			mix(30, REST.fov, e)
		);
		// The first flame must not flash at an eye that comes out of the dark
		this.exposure = mix(0.4, 1, smooth(t, this.start - 0.05, this.start + 0.4));
		this.aperture = mix(0.03, 0.045, e);
		this.focus = mix(0.45, 11.4, e);
	}

	before(r: THREE.WebGLRenderer) {
		this.pool.reflect(r, this.scene, this.root, this.camera);
	}
}
