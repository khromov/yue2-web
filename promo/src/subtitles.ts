import * as THREE from 'three';
import lines from '../data/lyrics.json';
import { LENGTH } from './timeline.ts';
import { clamp, mix, smooth } from './maths.ts';

/** The song's words, near the bottom: a line comes in just before it is sung, and each word lights up with its note. */
export class Subtitles {
	readonly texture: THREE.CanvasTexture;
	private readonly canvas = document.createElement('canvas');
	private readonly x: CanvasRenderingContext2D;
	private last = '';
	/** How much of the subtitles to show, by time: an end card may want them gone. */
	shown: (t: number) => number = () => 1;
	constructor(
		readonly width: number,
		readonly height: number
	) {
		this.canvas.width = width;
		this.canvas.height = height;
		this.x = this.canvas.getContext('2d')!;
		this.texture = new THREE.CanvasTexture(this.canvas);
		this.texture.premultiplyAlpha = true;
		this.texture.generateMipmaps = false;
		this.texture.minFilter = THREE.LinearFilter;
	}
	update(t: number) {
		const LEAD = 0.16;
		const i = lines.findLastIndex((l) => t >= l.words[0].start - LEAD);
		const line = lines[Math.max(0, i)];
		const next = lines[i + 1];
		const start = Math.max(0, line.words[0].start - LEAD);
		const until = Math.min(
			next ? line.words.at(-1)!.end + 0.7 : LENGTH + 1,
			next ? next.words[0].start - LEAD : LENGTH + 1
		);
		const first = i <= 0 ? 1 : smooth(t, start, start + 0.1);
		const alpha = first * (1 - smooth(t, until - 0.08, until)) * this.shown(t);
		const sung = line.words.map((w) => clamp((t - w.start + 0.03) / 0.09));
		const key = `${i} ${alpha.toFixed(3)} ${sung.map((s) => s.toFixed(2)).join()}`;
		if (key === this.last) return;
		this.last = key;
		const { x, width, height } = this;
		const u = height / 1080;
		x.clearRect(0, 0, width, height);
		if (alpha > 0) {
			x.font = `${60 * u}px Subtitle`;
			x.letterSpacing = `${0.6 * u}px`;
			x.textBaseline = 'alphabetic';
			x.globalAlpha = alpha;
			const space = x.measureText(' ').width;
			const wide = line.words.map((w) => x.measureText(w.word).width);
			const total = wide.reduce((a, b) => a + b, 0) + space * (wide.length - 1);
			const y = 1012 * u;
			const draw = (paint: (word: string, px: number, i: number) => void) => {
				let px = (width - total) / 2;
				line.words.forEach((w, i) => {
					paint(w.word, px, i);
					px += wide[i] + space;
				});
			};
			x.lineJoin = 'round';
			x.shadowColor = 'rgba(0,0,0,0.9)';
			x.shadowBlur = 16 * u;
			x.strokeStyle = 'rgba(0,0,0,0.72)';
			x.lineWidth = 9 * u;
			draw((w, px) => x.strokeText(w, px, y));
			x.shadowBlur = 0;
			draw((w, px, i) => {
				const k = sung[i];
				x.fillStyle = `rgb(${mix(214, 255, k)},${mix(120, 240, k)},${mix(112, 234, k)})`;
				x.fillText(w, px, y);
			});
			x.globalAlpha = 1;
		}
		this.texture.needsUpdate = true;
	}
}
