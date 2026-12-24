import * as THREE from 'three';
import { Shot, setAreas, setPoints, shared } from '../stage.ts';
import { BEAT, SCENES } from '../timeline.ts';
import { clamp, drift, hit, inCubic, inOut, mix, outExpo, smooth, span } from '../maths.ts';
import { Pool } from '../pool.ts';
import { Caption, Word } from '../type.ts';
import { Ampoule } from '../models/ampoule.ts';
import { mist } from '../models/crypt.ts';

/** Seconds for a 60 s song, 3B model, M5 Pro: blood/docs/PERFORMANCE.md. */
const CPP = 66.6;
const BLOOD = 40.9;
const HIGH = 3.55;
/** Where the two stand. */
const MINE = 3.15;
const THEIRS = 5.85;

/** Two ampoules fill, each in its engine's own time, to one scale. */
export class RaceShot extends Shot {
	private readonly pool = new Pool(70);
	private readonly mine = new Ampoule(HIGH, 0.62, 1, 2.5);
	private readonly theirs = new Ampoule(HIGH, 0.62, 2, 0.8);
	private readonly times = new Word('1.6×', 5.2, { left: true });
	private readonly faster = new Word('FASTER', 2.75, { left: true, track: 0.005 });
	private readonly labels = [
		new Caption('BLOOD', 0.42, { track: 0.08, weight: 800 }),
		new Caption('40.9 s', 0.42, { track: 0.02, weight: 800 }),
		new Caption('C++', 0.42, { track: 0.08, weight: 800 }),
		new Caption('66.6 s', 0.42, { track: 0.02, weight: 800 })
	];
	private readonly fine = new Caption('60 s SONG, 3B, M5 PRO, --fast-math', 0.4, {
		left: true,
		track: 0.02,
		weight: 700
	});
	private readonly mist = mist(34, 16);
	/** When Blood is done. */
	private readonly done = SCENES.race + 3 * BEAT;
	constructor() {
		super(SCENES.race, SCENES.organ);
		this.mine.position.set(MINE, 0.62, 0);
		this.theirs.position.set(THEIRS, 0.62, 0);
		this.times.position.set(-6.75, 3.15, -0.4);
		this.faster.position.set(-6.7, 0.95, -0.4);
		this.labels.forEach((l, i) => l.position.set(i < 2 ? MINE : THEIRS, i % 2 ? 6.38 : 6.86, 0));
		this.fine.position.set(-6.62, 0.48, -0.2);
		this.mist.position.set(1, 3, -7);
		this.root.add(this.mine, this.theirs, this.times, this.faster, ...this.labels, this.fine);
		this.root.add(this.mist);
		this.scene.add(this.pool.mesh);
		const u = this.pool.uniforms;
		u.uSwell.value = 0.012;
		u.uSwellSize.value = 1.3;
		u.uSky.value = 0.05;
		u.uGlint.value = 0.03;
		u.uDeep.value = 0.01;
		this.samples = 32;
		this.bursts = [
			{ from: this.start, to: this.start + BEAT, samples: 80 },
			{ from: this.done - 1.6 * BEAT, to: this.done + 0.6 * BEAT, samples: 48 },
			{ from: this.end - 0.8 * BEAT, to: this.end, samples: 88 }
		];
		this.bloom = 1.1;
	}
	update(t: number) {
		const { start, done, end } = this;
		const scale = (done - start) / BLOOD;
		const a = clamp((t - start) / (BLOOD * scale));
		const b = clamp((t - start) / (CPP * scale));
		const flash = hit(t, done, 0.12);
		this.mine.update(t, a, 1 - smooth(a, 0.93, 1), 1 + 1.4 * flash);
		this.theirs.update(t, b, 1 - smooth(b, 0.95, 1));
		const on = done;
		const shown = (i: number, d: number) => smooth(t, d + i * 0.016 - 0.03, d + i * 0.016);
		this.times.set('uShow', (i) => shown(i, on));
		this.times.set('uFlash', (i) => 10 * hit(t, on + i * 0.016, 0.11));
		this.times.place((i) => ({
			z: 2.2 * (1 - outExpo(span(t, on + i * 0.016 - 0.03, on + 0.45)))
		}));
		const next = done + BEAT;
		this.faster.set('uShow', (i) => shown(i, next));
		this.faster.set('uFlash', (i) => 8 * hit(t, next + i * 0.012, 0.1));
		this.faster.place((i) => ({
			y: -0.9 * (1 - outExpo(span(t, next + i * 0.012 - 0.03, next + 0.4)))
		}));
		this.fine.heat = 3 * smooth(t, on + 0.2, on + 0.4);
		this.labels.forEach(
			(l, i) => (l.heat = (i < 2 ? 3.2 : 2.6) * smooth(t, start + 0.2, start + 0.4))
		);
		const lit = smooth(t, on - 0.02, on + 0.1);
		this.mist.material.uniforms.uHeat.value = 0.16;
		shared.uFog.value = 0.02;
		shared.uFogHeat.value = 0.002;
		setAreas([
			{ from: [-1, 0.3, 0.35], heat: 4.4, size: [0.16, 1.4] },
			{ from: [1, 0.3, 0.15], heat: 3.4, size: [0.12, 1.4] },
			{ from: [0.1, 1, 0.2], heat: 1.6, size: [0.8, 0.3] },
			{ from: [0.35, 0.2, 1], heat: 1.1, size: [0.05, 1.3] }
		]);
		setPoints([
			{ at: [MINE, 0.6 + a * HIGH, 1.2], heat: 1.6 + 2 * flash, fall: 0.35 },
			{ at: [THEIRS, 0.6 + b * HIGH, 1.2], heat: 0.6, fall: 0.35 },
			{ at: [-4, 3.5, 1.5], heat: 2.5 * lit, fall: 0.1 }
		]);
		this.pool.ring(0, MINE, 0.2, t - done, 0.05);
		// Up along the glass with the blood, then back to see the outcome
		const land = 1 - outExpo(span(t, start - 0.02, start + 0.5));
		const k = inOut(span(t, start + 0.4, done + 0.24));
		const leave = inCubic(span(t, end - 0.3, end));
		const rise = 0.6 + clamp(a) * 3.0;
		this.aim(
			[
				mix(1.5, 0.15, k) - land * 9 + 0.03 * drift(t * 1.7, 2),
				mix(rise * 0.8 + 0.7, 3.0, k) - leave * 1.5,
				mix(5.4, 13.0 - 0.3 * (t - done), k)
			],
			[mix(4.2, 0, k) - land * 6, mix(rise + 0.75, 3.15, k) + leave * 17, 0],
			mix(36, 37, k),
			0.07 * (1 - k)
		);
		this.aperture = mix(0.06, 0.03, k);
		this.focus = mix(5.6, 13, k);
	}
	before(r: THREE.WebGLRenderer) {
		this.pool.reflect(r, this.scene, this.root, this.camera);
	}
}
