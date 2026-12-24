import * as THREE from 'three';
import { Shot, setAreas, setPoints, shared } from '../stage.ts';
import { BEAT, SCENES, at } from '../timeline.ts';
import {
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
import { Word } from '../type.ts';
import { crypt, mist, roseWindow } from '../models/crypt.ts';
import { Splash, blood, dropGeometry } from '../models/splash.ts';

/** A drop falls and the iron name fills with blood. It rises out of the pool, and under it comes what it is. */
export class NameShot extends Shot {
	private readonly pool = new Pool();
	private readonly name = new Word('YuE2', 4.6, { track: 0.01 });
	/** What it is, and the beat each part of that lands on. All three are cut to one width. */
	private readonly what = [
		{ word: new Word('OPEN-WEIGHTS', 1.84, { track: 0.012 }), on: at(0, 2) },
		{ word: new Word('LOCAL-FIRST', 2.02, { track: 0.03 }), on: at(1) },
		{ word: new Word('SUNO ALTERNATIVE', 1.45, { track: 0.01 }), on: at(1, 2) }
	];
	private readonly drop = new THREE.Mesh(dropGeometry(), blood({ glow: 3 }));
	private readonly splash = new Splash(at(0), 1, 1);
	/** What runs off the name as it leaves the pool. */
	private readonly shed = new Splash(at(0, 1.35), 1.0, 7, 7);
	/** A little wider than in the next shots: its piers must not stand before the words. */
	private readonly crypt = crypt({ half: 7.3 });
	private readonly window = roseWindow(3.6);
	private readonly mist = mist(30, 15);

	constructor() {
		super(SCENES.title, SCENES.dead);
		this.scene.add(this.pool.mesh);
		this.window.position.set(0, 5.4, -30);
		this.mist.position.set(0, 3.2, -10);
		this.splash.position.set(0, 0, 2.6);
		this.root.add(this.crypt.group, this.window, this.name, this.drop, this.splash, this.shed);
		this.root.add(this.mist);
		for (const { word } of this.what) {
			word.position.set(0, -0.03, 1.7);
			this.root.add(word);
		}
		this.bloom = 1.05;
		this.samples = 30;
		this.bursts = [{ from: at(0, 1.2), to: at(0, 2.4), samples: 48 }];
	}

	update(t: number) {
		const u = this.pool.uniforms;
		this.splash.update(t);
		this.shed.update(t);
		shared.uFog.value = 0.045;
		shared.uFogHeat.value = 0.012;
		// The blood is at the top of the letters with "Blood" in the song
		const full = at(0, 1.75);
		const level = outCubic(span(t, at(0, 0.5), full));
		const lit = smooth(t, at(0, 0.4), full);
		this.name.set('uFill', (i) => (t > full ? 2 : -0.06 + level * (0.86 + 0.02 * i)));
		this.name.set('uSlosh', 0.016 * (1 - lit * 0.6));
		const under = smooth(t, this.what[0].on - 0.1, this.what[0].on + 0.1);
		// Once it has company it steps back: what is new shines brightest
		this.name.set('uHeat', 2.5 - 1.05 * under);
		this.name.set('uFlash', 7 * hit(t, full, 0.09));
		const up = inOut(span(t, at(0, 1.05), at(0, 2.3)));
		this.name.position.set(0, -0.05 + 2.06 * up, 0);

		this.what.forEach(({ word, on }, n) => {
			const next = this.what[n + 1]?.on ?? this.end + 1;
			// It stands there in iron a moment before the beat, and is full on it
			const from = on - 0.09;
			word.visible = t >= from && t < next - 0.09;
			if (!word.visible) return;
			const mid = (word.letters.length - 1) / 2;
			const when = (i: number) => from + 0.006 * Math.abs(i - mid);
			word.set('uFill', (i) => {
				const k = span(t, when(i), when(i) + 0.12);
				return k >= 1 ? 2 : -0.04 + 0.84 * outCubic(k);
			});
			word.set('uSlosh', 0.012);
			word.set('uHeat', 3.3);
			word.set('uFlash', (i) => 9 * hit(t, when(i) + 0.05, 0.12));
			word.place((i) => ({ z: 0.9 * (1 - outExpo(span(t, when(i), on + 0.4))) }));
		});

		// Falling: it is at the surface at the first beat
		const s = at(0) - t;
		this.drop.visible = s > 0;
		this.drop.position.set(0, 0.16 + s * 6 + 4.9 * s * s, 2.6);
		this.drop.scale.setScalar(0.2);
		this.window.material.uniforms.uHeat.value = 0.5 + 0.4 * lit - 0.45 * under;
		this.mist.material.uniforms.uHeat.value = 1.0 - 0.75 * lit;

		const age = t - at(0);
		const last = this.what.findLast((w) => t >= w.on);
		this.pool.ring(0, 0, 2.6, age, 0.16);
		this.pool.ring(1, 0, 2.6, age - 0.55, 0.09);
		this.what.forEach(({ on }, i) => this.pool.ring(2 + i, 0, 2.2, t - on, 0.07));
		// The light of a wave goes out from each strike
		const since = last ? t - last.on : age;
		(u.uWave.value as THREE.Vector4).set(
			0,
			2.6,
			Math.max(0, since) * 6.2,
			since > 0 ? (last ? 1.5 : 2.6) * Math.exp(-since * 2.6) : 0
		);
		u.uPlane.value = mix(0, 1.7, under);
		u.uSwell.value = 0.03;
		u.uSwellSize.value = 1.1;
		u.uLines.value = 0.2 * lit;
		u.uGlint.value = 0.35 - 0.25 * lit;
		setAreas([
			{ from: [-1, 0.35, 0.5], heat: 5, size: [0.22, 1.2] },
			{ from: [1, 0.3, 0.25], heat: 4, size: [0.16, 1.4] },
			{ from: [0.05, 1, -0.1], heat: 3.4, size: [1.6, 0.3] },
			{ from: [0.42, 0.2, 1], heat: 0.5, size: [0.05, 1.2], roll: 0.5 },
			{ from: [-0.3, 0.2, 1], heat: 0.35, size: [0.09, 1.2], roll: 0.5 }
		]);
		setPoints([
			{
				at: this.drop.visible ? this.drop.position : [0, 0.4, 2.6],
				heat: this.drop.visible ? 2.4 : 6 * this.splash.flash(t) + 0.3,
				fall: 0.35
			},
			{ at: [-2.6, 1.8 + 2 * up, 1], heat: 3.2 * lit, fall: 0.07 },
			{ at: [2.6, 1.8 + 2 * up, 1], heat: 3.2 * lit, fall: 0.07 },
			{ at: [0, 5.6, -26], heat: 4 + 4 * lit - 3 * under, fall: 0.03 }
		]);
		const k = span(t, 0, this.end);
		const hero = span(t, 0, at(0, 1.2));
		const back = inOut(span(t, at(0, 0.9), at(0, 2.5)));
		const shake = 0.05 * hit(t, at(0), 0.18) + (last ? 0.025 * hit(t, last.on, 0.14) : 0);
		this.aim(
			[
				mix(-0.9, 0.35, k) + shake * drift(t * 24, 1),
				mix(mix(1.25, 1.15, hero), 1.35, back) + shake * drift(t * 24, 2),
				mix(11.6 - 0.9 * outCubic(hero), 14.7 - 0.16 * (t - this.what[0].on), back)
			],
			[0, mix(1.6, 1.55, back), 0],
			34
		);
	}

	before(r: THREE.WebGLRenderer) {
		this.pool.reflect(r, this.scene, this.root, this.camera);
	}
}

/** The dead iron C++ sinks, and BLOOD comes up in its place. */
export class PortShot extends Shot {
	private readonly pool = new Pool();
	private readonly old = new Word('C++', 5.4, { chamfer: 0.015 });
	private readonly blood = new Word('BLOOD', 3.7, { track: 0.01 });
	/** Beats, counted from the first one after the cut. */
	private readonly beat = (n: number) => SCENES.dead + (n + 1) * BEAT;
	private readonly rise = new Splash(this.beat(1.5), 1.15, 5, 9);
	private readonly crypt = crypt();
	private readonly window = roseWindow(3.6);
	private readonly mist = mist(30, 15);

	constructor() {
		super(SCENES.dead, SCENES.rose);
		this.scene.add(this.pool.mesh);
		this.window.position.set(0, 5.4, -30);
		this.mist.position.set(0, 3.2, -10);
		this.rise.position.set(0, 0, 0.6);
		this.root.add(this.crypt.group, this.window, this.old, this.blood, this.rise, this.mist);
		this.bloom = 1.1;
		this.samples = 28;
		this.bursts = [{ from: this.beat(2.4), to: this.end, samples: 84 }];
	}

	update(t: number) {
		shared.uFog.value = 0.045;
		shared.uFogHeat.value = 0.012;
		this.rise.update(t);
		const u = this.pool.uniforms;
		const b = this.beat;
		u.uSwellSize.value = 1.1;
		const sink = inCubic(span(t, b(0.9), b(1.8)));
		this.old.visible = sink < 1;
		this.old.position.set(0, -0.05 - sink * 4.7, 0);
		this.old.set('uFill', -1);
		this.old.set('uIron', 1.15);
		this.old.place((i) => ({ rx: 0, y: -sink * 0.12 * i }));
		this.blood.set('uHeat', 2.5);
		this.blood.set('uFlash', (i) => 10 * hit(t, b(1.75) + i * 0.012, 0.1));
		this.blood.position.set(0, -0.05, 0);
		this.blood.place((i) => {
			const k = outBack(span(t, b(1.35) + rand(i, 4) * 0.05, b(2.15) + rand(i, 5) * 0.07), 1.1);
			return { y: (k - 1) * 3.6 };
		});
		this.blood.visible = t > b(1.35);
		const lit = smooth(t, b(1.3), b(2));
		const push = inCubic(span(t, b(2.7), b(4)));
		this.pool.ring(0, 0, 0.3, t - b(0.9), 0.07);
		this.pool.ring(1, -2.4, 0.4, t - b(1.45), 0.1);
		this.pool.ring(2, 2.2, 0.4, t - b(1.5), 0.1);
		this.pool.ring(3, 0.2, 0.6, t - b(1.75), 0.12);
		(u.uWave.value as THREE.Vector4).set(
			0,
			0.4,
			Math.max(0, t - b(1.45)) * 7,
			t > b(1.45) ? 2 * Math.exp(-(t - b(1.45)) * 3) : 0
		);
		u.uSwell.value = 0.04;
		u.uLines.value = 0.3 * lit;
		u.uGlint.value = 0.1;
		// A bright arch for the dead letters to stand against; it goes down when BLOOD brings its own light
		this.window.material.uniforms.uHeat.value = 1.6 - 0.7 * lit;
		this.mist.material.uniforms.uHeat.value = 1.7 - 1.45 * lit;
		setAreas([
			{ from: [-1, 0.35, 0.5], heat: 6, size: [0.26, 1.2] },
			{ from: [1, 0.3, 0.3], heat: 5, size: [0.2, 1.4] },
			{ from: [0.05, 1, -0.1], heat: 4, size: [1.6, 0.3] },
			{ from: [0.3, 0.2, 1], heat: mix(0.2, 0.8, lit), size: [0.06, 1.2], roll: 0.5 },
			{ from: [-0.35, 0.2, 1], heat: mix(0.15, 0.6, lit), size: [0.12, 1.2], roll: 0.5 }
		]);
		setPoints([
			{ at: [0, 1.2, 2.2], heat: 5 * hit(t, b(1.6), 0.25), fall: 0.3 },
			{ at: [-3, 1.8, 1], heat: 3.4 * lit, fall: 0.07 },
			{ at: [3, 1.8, 1], heat: 3.4 * lit, fall: 0.07 },
			{ at: [0, 5.6, -26], heat: 5 + 4 * lit, fall: 0.03 }
		]);
		// Into the dark, not into a frame full of red: that would flash, with the cut that follows
		this.exposure = 1 - 0.86 * smooth(t, b(2.75), b(3.9));
		const settle = outExpo(span(t, this.start, this.start + 1.6));
		const k = Math.min(1, (t - b(0)) / 1.6);
		const shake = 0.07 * hit(t, b(1.6), 0.2);
		// Through the second O at the end
		const ox = this.blood.middle(3);
		this.aim(
			[
				mix(mix(1.1, 0.5, settle), ox, push) + shake * drift(t * 24, 1),
				mix(0.95, 1.42, push) + shake * drift(t * 24, 2),
				mix(10.4 - 0.5 * k, -0.4, push)
			],
			[mix(0, ox, smooth(push, 0, 0.5)), mix(1.6, 1.42, push), mix(0, -8, push)],
			36,
			0.02 * (1 - k)
		);
	}

	before(r: THREE.WebGLRenderer) {
		this.pool.reflect(r, this.scene, this.root, this.camera);
	}
}
