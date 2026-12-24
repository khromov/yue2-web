import * as THREE from 'three';
import { Shot, setAreas, setPoints, shared } from '../stage.ts';
import { BEAT, SCENES } from '../timeline.ts';
import { drift, hit, inCubic, inOut, mix, outCubic, outExpo, smooth, span } from '../maths.ts';
import { Pool } from '../pool.ts';
import { Caption, Word } from '../type.ts';
import { Rose, chip, traces } from '../models/rose.ts';
import { mist } from '../models/crypt.ts';

/** A rose of black iron opens on a chip, and light runs out from it through the metal. */
export class RoseShot extends Shot {
	private readonly pool = new Pool(60);
	private readonly rose = new Rose();
	private readonly chip = chip(1.25);
	private readonly traces = traces(1.25, 15);
	private readonly word = new Word('METAL', 4.3, { track: 0.03 });
	private readonly small = new Caption('STRAIGHT TO', 0.52, { track: 0.4, weight: 700 });
	private readonly mist = mist(30, 14);
	constructor() {
		super(SCENES.rose, SCENES.cloud);
		this.rose.position.y = 0.2;
		this.rose.scale.setScalar(1.75);
		this.traces.position.y = 0.012;
		this.word.position.set(0, 1.95, -4.2);
		this.small.position.set(0, 5.7, -4.2);
		this.mist.position.set(0, 2.6, -9);
		this.root.add(this.rose, this.chip.group, this.traces, this.word, this.small, this.mist);
		this.scene.add(this.pool.mesh);
		const u = this.pool.uniforms;
		u.uPlane.value = -4.2;
		u.uSwell.value = 0.006;
		u.uSwellSize.value = 1.6;
		u.uDeep.value = 0.01;
		u.uSky.value = 0;
		this.samples = 40;
		this.bursts = [
			{ from: this.start, to: this.start + BEAT, samples: 72 },
			{ from: this.end - 1.2 * BEAT, to: this.end, samples: 88 }
		];
		this.bloom = 1.1;
	}
	update(t: number) {
		const b = (beat: number) => this.start + beat * BEAT;
		const beat = (t - this.start) / BEAT;
		const pulse = Math.exp(-(beat - Math.floor(beat)) * 3.2);
		const open = mix(0.25, 1, inOut(span(t, b(-1.2), b(2.6))));
		this.rose.update(open, 1, pulse);
		this.rose.rotation.y = 0.9 + (t - this.start) * 0.4;
		const run = this.traces.material.uniforms;
		run.uReach.value = 1 + 16 * outCubic(span(t, b(-0.2), b(2.2)));
		const on = b(1.25);
		this.word.visible = t > on - 0.05;
		this.word.set('uFlash', (i) => 11 * hit(t, on + i * 0.01, 0.1));
		this.word.set('uShow', (i) => smooth(t, on + i * 0.01 - 0.03, on + i * 0.01));
		this.word.set('uHeat', 2.4);
		this.word.place((i) => ({
			z: -1.6 * (1 - outExpo(span(t, on + i * 0.01 - 0.03, on + 0.45)))
		}));
		this.small.heat = 1.9 * smooth(t, on, on + 0.14);
		const lit = smooth(t, on - 0.02, on + 0.1);
		this.mist.material.uniforms.uHeat.value = 0.16 + 0.05 * lit;
		shared.uFog.value = 0.03;
		shared.uFogHeat.value = 0.003;
		setAreas([
			{ from: [-1, 0.5, -0.5], heat: 5.5, size: [0.35, 0.9] },
			{ from: [1, 0.35, -0.3], heat: 4.5, size: [0.2, 1.1] },
			{ from: [0.1, 1, -0.7], heat: 2.6, size: [0.9, 0.22] },
			{ from: [0.6, 0.7, 1], heat: 0.8, size: [0.12, 0.8], roll: 0.4 }
		]);
		setPoints([
			{ at: [0, 1.3, 0], heat: 1.6 + 1.4 * pulse, fall: 1.2 },
			{ at: [-2.5, 2.4, -3], heat: 3 * lit, fall: 0.12 },
			{ at: [2.5, 2.4, -3], heat: 3 * lit, fall: 0.12 }
		]);
		// Down out of the letter onto the bud, back until the word is in view, and into the heart
		const k = inOut(span(t, b(-0.25), b(2.1)));
		const land = 1 - outExpo(span(t, b(0), b(1.2)));
		const dive = inCubic(span(t, b(2.8), b(4)));
		const a = mix(1.5, 0.05, k) + 0.03 * (t - b(2)) * k;
		const far = mix(mix(1.95, 9.4, k) - 0.25 * (t - b(2)) * k + 2.6 * land, 0.12, dive);
		const high = mix(mix(3.9, 1.75, k) + 2.6 * land, 2.05, smooth(dive, 0, 0.75));
		this.aim(
			[Math.sin(a) * far + 0.03 * drift(t * 2, 3), high, Math.cos(a) * far],
			[0, mix(mix(1.4, 2.75, k), 1.1, smooth(dive, 0, 0.6)), mix(0, -1.6, k) * (1 - dive)],
			mix(34, 36, k),
			0.05 * (1 - k) - 0.5 * dive
		);
		// Through the dark of its heart, so that the red petals do not flash
		this.exposure = 1 - 0.85 * smooth(t, b(3.2), b(3.95));
		this.aperture = mix(mix(0.08, 0.04, k), 0.02, dive);
		this.focus = mix(mix(2.9, 9.6, k) + 3.5 * land, 1.2, dive);
	}
	before(r: THREE.WebGLRenderer) {
		this.pool.reflect(r, this.scene, this.root, this.camera);
	}
}
