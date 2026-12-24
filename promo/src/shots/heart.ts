import * as THREE from 'three';
import lines from '../../data/lyrics.json';
import { Shot, setAreas, setPoints, shared } from '../stage.ts';
import { SCENES, at } from '../timeline.ts';
import { drift, hit, inCubic, inOut, mix, outBack, outExpo, smooth, span } from '../maths.ts';
import { Pool } from '../pool.ts';
import { Word, pin } from '../type.ts';
import { Heart, STITCHES } from '../models/heart.ts';
import { TextStream, WaveStream } from '../models/stream.ts';
import { mist } from '../models/crypt.ts';

type P = [number, number, number];
const LEFT = { from: [-1.75, 2.45, 7.7] as P, to: [-1.75, 2.45, 0] as P, fov: 35 };
const RIGHT = { from: [2.0, 2.8, 7.7] as P, to: [2.0, 2.8, 0] as P, fov: 35 };
/** Height of the heart's middle: dead, and raised. */
const LOW = 2.15;
const RAISED = 2.75;

/** The song's words go into a dead heart while it is sewn up; it starts to beat, and the song comes out. */
export class HeartShot extends Shot {
	private readonly pool = new Pool(60);
	private readonly heart = new Heart();
	private readonly body = new THREE.Group();
	private readonly lyrics = [
		new Word('LYRICS', 1.42, { left: true, track: 0.005 }),
		new Word('IN', 1.42, { left: true })
	];
	private readonly song = [
		new Word('SONG', 1.34, { left: true, track: 0.005 }),
		new Word('OUT', 1.34, { left: true })
	];
	private readonly inn = new THREE.Group();
	private readonly out = new THREE.Group();
	private readonly texts: TextStream[];
	private readonly wave: WaveStream;
	private readonly mist = mist(22, 13);
	private readonly alive = SCENES.alive;
	constructor() {
		super(SCENES.heart, SCENES.strands);
		this.body.add(this.heart);
		this.lyrics[0].position.y = 1.17;
		this.song[0].position.y = 1.1;
		this.inn.add(...this.lyrics);
		this.out.add(...this.song);
		pin(this.inn, LEFT, -0.89, -0.52, 7, 0.1);
		pin(this.out, RIGHT, -0.02, -0.52, 7, -0.08);
		const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
		this.texts = [0, 1, 2].map((i) => {
			const y = [0.05, -0.32, 0.42][i];
			const z = [0.25, -0.15, -0.5][i];
			return new TextStream(
				lines
					.map((l) => l.text)
					.slice(i * 2, i * 2 + 4)
					.join('  ') + '  ',
				[
					v(-7.8, 1.75 + y, z),
					v(-4.6, 2.0 + y, z),
					v(-2.4, 2.1 + y * 0.9, z),
					v(-1.15, 2.32 + y * 0.5, z * 0.5),
					v(-0.64, 2.05, 0.02),
					v(-0.57, 1.55, 0)
				],
				[0.34, 0.3, 0.27][i],
				i * 0.37
			);
		});
		this.wave = new WaveStream(
			[v(1.02, 1.0, -0.06), v(1.5, 1.2, 0), v(2.6, 1.46, 0.1), v(4.4, 1.38, 0), v(7.4, 1.6, -0.4)],
			1.15
		);
		this.body.add(...this.texts, this.wave);
		this.mist.position.set(0, 2.4, -4);
		this.root.add(this.body, this.inn, this.out, this.mist);
		this.scene.add(this.pool.mesh);
		const u = this.pool.uniforms;
		u.uSwell.value = 0.025;
		u.uSwellSize.value = 1.6;
		u.uSky.value = 0;
		u.uDeep.value = 0.01;
		this.samples = 32;
		this.bursts = [
			{ from: at(12), to: at(12, 1), samples: 72 },
			{ from: at(12, 1), to: at(13), samples: 80 },
			{ from: at(13, 3.4), to: at(14, 1.4), samples: 56 },
			{ from: at(15, 2.8), to: at(16), samples: 80 }
		];
		this.bloom = 1.05;
	}
	update(t: number) {
		const b = (bar: number, beat = 0) => at(12 + bar, beat);
		const live = this.alive;
		const beat = (t - live) / 0.4;
		const since = t < live ? -1 : (beat - Math.floor(beat)) * 0.4;
		const alive = t < live ? 0.05 * smooth(t, b(1), live) : 1;
		const sewn = span(t, b(0, 0.7), b(1, 3.2));
		// One stitch after another, each pulled tight
		const n = sewn * STITCHES;
		const tight = (Math.floor(n) + outExpo((n - Math.floor(n)) * 1.4)) / STITCHES;
		this.heart.update({ sewn: tight, alive, since, gape: 1 });
		const raise = outBack(span(t, live, live + 0.75), 1.1);
		this.body.position.set(0, mix(LOW, RAISED, raise) + 0.025 * drift(t * 0.9, 4), 0);
		this.heart.rotation.set(
			0.05 - 0.06 * raise,
			-0.28 + 0.4 * smooth(t, b(0), b(4)),
			0.02 * drift(t, 9)
		);
		// Words
		this.texts.forEach((s, i) => {
			const go = Math.max(0, t - b(0) + 0.35 - i * 0.12);
			// They rush in, then run at a pace that can be read
			s.material.uniforms.uHead.value = 8 * (1 - Math.exp(-2.4 * go)) + 2.4 * go;
			s.material.uniforms.uHeat.value = (1.9 - 0.35 * i) * (1 - smooth(t, live - 0.1, live + 0.5));
			s.visible = t < live + 0.5;
		});
		this.wave.visible = t >= live;
		this.wave.update(t, live, 4.2);
		const place = (w: Word, d: number, side: number) => {
			w.visible = t > d - 0.05;
			w.set('uShow', (i) => smooth(t, d + i * 0.016 - 0.03, d + i * 0.016));
			w.set('uFlash', (i) => 2.2 * hit(t, d + i * 0.016, 0.18));
			// From behind and from the middle, so that it never leaves the picture
			w.place((i) => {
				const k = 1 - outExpo(span(t, d + i * 0.016 - 0.03, d + 0.42));
				return { z: -1.4 * k, x: -side * 0.35 * k };
			});
		};
		place(this.lyrics[0], b(0, 2.5), -1);
		place(this.lyrics[1], b(0, 3.5), -1);
		this.inn.visible = t < live - 0.02;
		place(this.song[0], b(2, 1), 1);
		place(this.song[1], b(2, 2), 1);
		const pulse = t < live ? 0 : Math.exp(-since / 0.15);
		this.mist.material.uniforms.uHeat.value = 0.06 + (t < live ? 0 : 0.09 + 0.004 * pulse);
		this.mist.position.x = mix(0.3, -0.2, smooth(t, live - 0.3, live + 0.6));
		shared.uFog.value = 0.02;
		shared.uFogHeat.value = 0.002;
		setAreas([
			{ from: [-1, 0.45, -0.1], heat: 6, size: [0.3, 1.1] },
			{ from: [1, 0.35, -0.25], heat: 5, size: [0.26, 1.2] },
			{ from: [0.1, 1, 0.15], heat: 2.6, size: [0.9, 0.25] },
			{ from: [-0.5, 0.35, 1], heat: 1.1, size: [0.14, 0.7], roll: 0.3 }
		]);
		setPoints([
			{ at: [-1.6, 3.4, 2.4], heat: 1.8, fall: 0.12 },
			{ at: [1.9, 1.2, 1.8], heat: 1.3 + 0.3 * pulse, fall: 0.2 },
			{
				at: [0, this.body.position.y - 0.2, 1.6],
				heat: (t < live ? 0 : 0.5) + 0.4 * pulse + 2 * hit(t, live, 0.3),
				fall: 0.5
			},
			{
				at: [-0.6, this.body.position.y + 1.7, 0.6],
				heat: t < live + 0.4 ? 1.4 * smooth(t, b(0), b(0, 1)) : 0,
				fall: 0.8
			}
		]);
		this.pool.uniforms.uPlane.value = 0;
		for (let i = 0; i < 6; i++) {
			// A drop falls from the point of the heart on every other beat
			const start = live + i * 0.8;
			this.pool.ring(i, 0.6, 0.2, t < live ? (i ? 0 : t - b(0, 1)) : t - start, 0.06);
		}
		// Close on the needlework, back for the words, and across as it wakes
		const land = 1 - outExpo(span(t, b(0) - 0.02, b(0) + 0.45));
		const k = inOut(span(t, b(0, 0.5), b(0, 2.35)));
		const m = inOut(span(t, live - 0.22, live + 0.5));
		const jolt = 0.06 * hit(t, live, 0.16);
		const leave = inCubic(span(t, b(4) - 0.4, b(4)));
		const from = [
			mix(mix(0.5, LEFT.from[0], k), RIGHT.from[0], m) +
				jolt * drift(t * 26, 1) +
				0.02 * drift(t * 1.5, 3),
			mix(mix(LOW - 0.05, LEFT.from[1], k), RIGHT.from[1], m) + jolt * drift(t * 26, 2),
			mix(mix(3.1, LEFT.from[2], k), RIGHT.from[2], m) + 4 * land - 0.18 * (t - b(1))
		];
		const to = [
			mix(mix(-0.05, LEFT.to[0], k), RIGHT.to[0], m),
			mix(mix(LOW - 0.3, LEFT.to[1], k), RIGHT.to[1], m),
			0
		];
		// Into the heart at the end, and into the dark in the silence before "Byte"
		this.exposure = 1 - 0.88 * smooth(t, b(4) - 0.34, b(4) - 0.03);
		const h = [0.05, this.body.position.y - 0.2, 0.9];
		this.aim(
			[mix(from[0], h[0], leave), mix(from[1], h[1], leave), mix(from[2], h[2], leave)],
			[mix(to[0], h[0], smooth(leave, 0, 0.5)), mix(to[1], h[1], smooth(leave, 0, 0.5)), 0],
			mix(36, 35, k),
			-0.12 * (1 - k)
		);
		this.aperture = mix(0.05, 0.03, k);
		this.focus = Math.max(0.6, this.camera.position.z - 0.6);
	}
	before(r: THREE.WebGLRenderer) {
		this.pool.reflect(r, this.scene, this.root, this.camera);
	}
}
