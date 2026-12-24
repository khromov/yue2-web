import * as THREE from 'three';
import { Shot, setAreas, setPoints, shared } from '../stage.ts';
import { BEAT, SCENES, at } from '../timeline.ts';
import { drift, hit, inCubic, inOut, mix, outCubic, outExpo, smooth, span } from '../maths.ts';
import { Pool } from '../pool.ts';
import { Caption, Shade, Word, pin } from '../type.ts';
import { Organ } from '../models/organ.ts';
import { crypt, mist } from '../models/crypt.ts';
import { band, bass, loudness } from '../spectrum.ts';

/** Where the camera comes to rest beside the organ, and in front of it. */
const SIDE = {
	from: [-6.2, 2.4, 13.4] as [number, number, number],
	to: [-3.6, 4.3, 0] as [number, number, number],
	fov: 40
};
const FRONT = {
	from: [0, 3.1, 19.2] as [number, number, number],
	to: [0, 4.75, 0] as [number, number, number],
	fov: 37
};

/** The organ plays the song you hear: every pipe is a band of its spectrum. */
export class OrganShot extends Shot {
	private readonly pool = new Pool(90);
	private readonly organ = new Organ();
	private readonly crypt = crypt({ half: 11, bay: 7, bays: 2, spring: 8, from: 6 });
	private readonly five = new Word('5×', 3.7, { left: true });
	private readonly decoder = new Word('DECODER', 1.95, { left: true });
	private readonly since = new Caption('SINCE OUR FIRST PORT:', 0.29, {
		left: true,
		track: 0.02,
		weight: 700
	});
	private readonly fine = new Caption('3,493 → 696 ms, SAME BYTES', 0.29, {
		left: true,
		track: 0.02,
		weight: 700
	});
	private readonly one = new Word('YOU ARE', 3.4, { track: 0.01 });
	private readonly two = new Word('HEARING IT', 2.75, { track: 0.005 });
	private readonly by = new Caption('SUNG AND PLAYED BY YuE2 IN BLOOD', 0.42, {
		track: 0.03,
		weight: 700
	});
	private readonly mist = mist(40, 22);
	private readonly left = new THREE.Group();
	private readonly beside = new Shade(14, 11);
	private readonly under = new Shade(26, 7.6);
	private readonly cut = SCENES.front;
	constructor() {
		super(SCENES.organ, SCENES.heart);
		this.mist.position.set(0, 6, -5);
		this.five.position.set(0, 2.32, 0);
		this.decoder.position.set(0.05, 0.78, 0);
		this.since.position.set(0.1, 0.42, 0.05);
		this.fine.position.set(0.1, 0.02, 0.05);
		this.beside.position.set(1.9, 1.7, -0.6);
		this.left.add(this.five, this.decoder, this.since, this.fine, this.beside);
		pin(this.left, SIDE, -0.9, -0.62, 9, 0.12);
		this.under.position.set(0, 2.7, 5);
		this.one.position.set(0, 2.05, 6);
		this.two.position.set(0, 2.25, 6);
		this.by.position.set(0, 1.72, 6.1);
		this.root.add(
			this.organ,
			this.crypt.group,
			this.mist,
			this.left,
			this.one,
			this.two,
			this.by,
			this.under
		);
		this.scene.add(this.pool.mesh);
		const u = this.pool.uniforms;
		u.uSwell.value = 0.03;
		u.uSwellSize.value = 1;
		u.uSky.value = 0;
		u.uDeep.value = 0.008;
		this.samples = 32;
		this.bursts = [
			{ from: this.start, to: this.start + BEAT, samples: 80 },
			{ from: this.start + BEAT, to: this.start + 2.6 * BEAT, samples: 48 },
			{ from: this.cut, to: this.cut + 0.8 * BEAT, samples: 56 },
			{ from: this.end - BEAT, to: this.end, samples: 88 }
		];
		this.bloom = 1.1;
	}
	update(t: number) {
		const first = t < this.cut;
		const b = (beat: number) => this.start + beat * BEAT;
		/** The beat of HEARING IT. */
		const it = at(11);
		const start = smooth(t, b(0) - 0.05, b(0) + 0.15);
		this.organ.update(
			(i) => start * (0.1 + 0.9 * band(t, i)),
			(x) => outCubic(span(t, b(0.6) + Math.abs(x) * 0.06, b(2.4) + Math.abs(x) * 0.06))
		);
		const loud = loudness(t);
		const low = bass(t);
		this.left.visible = first;
		this.one.visible = !first && t < it;
		this.two.visible = this.by.visible = t >= it;
		shared.uFog.value = 0.018;
		shared.uFogHeat.value = 0.003;
		this.mist.material.uniforms.uHeat.value = 0.17 + 0.03 * loud;
		setAreas([
			{ from: [-1, 0.5, 0.4], heat: 3.2, size: [0.16, 1.6] },
			{ from: [1, 0.4, 0.3], heat: 2.6, size: [0.12, 1.6] },
			{ from: [0.15, 0.5, 1], heat: 0.5, size: [0.06, 1.6] },
			{ from: [0, 1, 0.3], heat: 1.2, size: [1.2, 0.3] }
		]);
		setPoints([
			{ at: [0, 4.4, 3.4], heat: 2.3 + 1.0 * low, fall: 0.06 },
			{ at: [-7, 3.6, 3], heat: 1.8 + 0.5 * loud, fall: 0.08 },
			{ at: [7, 3.6, 3], heat: 1.8 + 0.5 * loud, fall: 0.08 },
			{ at: [0, 0.8, 5], heat: 0.8, fall: 0.2 }
		]);
		this.pool.uniforms.uPlane.value = first || t < this.cut + 0.04 ? 1 : 3;
		for (let i = 0; i < 4; i++) {
			const age = (t - b(2.4) + i * 0.4) % 1.6;
			this.pool.ring(i, [-6.6, 0.4, 6.4, -1.8][i], 1.3, t > b(2.4) ? age : 0, 0.05);
		}
		if (first) {
			const on = b(2);
			const next = b(3);
			const show = (i: number, d: number) => smooth(t, d + i * 0.018 - 0.03, d + i * 0.018);
			this.five.set('uShow', (i) => show(i, on));
			this.five.set('uFlash', (i) => 10 * hit(t, on + i * 0.018, 0.11));
			this.five.place((i) => ({ z: 2 * (1 - outExpo(span(t, on + i * 0.018 - 0.03, on + 0.45))) }));
			this.decoder.set('uShow', (i) => show(i, next));
			this.decoder.set('uFlash', (i) => 8 * hit(t, next + i * 0.014, 0.1));
			this.decoder.place((i) => ({
				y: -0.8 * (1 - outExpo(span(t, next + i * 0.014 - 0.03, next + 0.4)))
			}));
			this.since.heat = this.fine.heat = 2.5 * smooth(t, next + 0.15, next + 0.4);
			const typed = smooth(t, on - 0.15, on + 0.1);
			this.organ.light.value =
				(1 - 0.58 * typed) * (1 - 0.45 * smooth(t, this.cut - 0.2, this.cut));
			this.beside.dark = 0.86 * typed;
			this.under.dark = 0;
			// In on the pipes from below, then out to the side with the type
			const land = 1 - outExpo(span(t, b(0) - 0.02, b(0) + 0.5));
			const k = inOut(span(t, b(0.4), b(2.3)));
			const late = (t - b(4)) * 0.25;
			const eye = new THREE.Vector3(
				mix(-1.6, SIDE.from[0], k),
				mix(2.2, SIDE.from[1], k) - land * 1.2,
				mix(6.2, SIDE.from[2] - late, k)
			);
			const to = new THREE.Vector3(mix(0.5, SIDE.to[0], k), mix(6.2, SIDE.to[1], k) - land * 9, 0);
			this.aim(
				[eye.x + 0.03 * drift(t * 1.6, 2), eye.y, eye.z],
				[to.x, to.y, to.z],
				mix(48, SIDE.fov, k),
				0.1 * (1 - k)
			);
			this.exposure = mix(0.15, 1, smooth(t, b(0), b(1.4)));
			this.aperture = 0.03;
			this.focus = mix(7, 11, k);
		} else {
			for (const [w, d] of [
				[this.one, this.cut],
				[this.two, it]
			] as const) {
				w.set('uShow', (i) => smooth(t, d + i * 0.012 - 0.04, d + i * 0.012 - 0.01));
				w.set('uFlash', (i) => 2.4 * hit(t, d + i * 0.012, 0.16));
				w.place((i) => ({ z: 2.4 * (1 - outExpo(span(t, d + i * 0.012 - 0.04, d + 0.45))) }));
			}
			this.exposure = 1 - 0.85 * smooth(t, this.end - 0.3, this.end - 0.03);
			this.organ.light.value = 0.4;
			this.beside.dark = 0;
			this.under.dark = 0.76;
			this.by.heat = 2.8 * smooth(t, it + 0.5 * BEAT, it + 1.1 * BEAT);
			const k = outExpo(span(t, this.cut - 0.05, this.cut + 1.1));
			const leave = inCubic(span(t, this.end - 0.38, this.end));
			const z = mix(24, FRONT.from[2] + 0.4, k) - 0.35 * (t - this.cut);
			this.aim(
				[
					mix(5, 0, k) + 0.04 * drift(t * 1.4, 7),
					mix(1.2, FRONT.from[1], k) + leave * 1.5,
					mix(z, 3.0, leave)
				],
				[0, mix(6.5, FRONT.to[1], k) + leave * 3, 0],
				FRONT.fov,
				0.06 * (1 - k)
			);
			this.aperture = 0.04;
			this.focus = mix(z - 5, 3, leave);
		}
	}
	before(r: THREE.WebGLRenderer) {
		this.pool.reflect(r, this.scene, this.root, this.camera);
	}
}
