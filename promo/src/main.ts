import { Stage, type Shot } from './stage.ts';
import { Subtitles } from './subtitles.ts';
import { loadFonts } from './type.ts';
import { FPS } from './timeline.ts';
import { shots as build } from './shots/index.ts';

declare global {
	interface Window {
		promo: {
			open(width: number, height: number): Promise<string>;
			/** Draws the frame at `time` and posts its pixels to `url`. */
			frame(time: number, quality: number, url: string): Promise<void>;
		};
	}
}

let stage: Stage;
let titles: Subtitles;
let shots: Shot[];
let pixels: Uint8Array<ArrayBuffer>;

window.promo = {
	async open(width, height) {
		await loadFonts();
		stage = new Stage(width, height);
		titles = new Subtitles(width, height);
		shots = build();
		pixels = new Uint8Array(width * height * 4);
		const gl = stage.renderer.getContext();
		const info = gl.getExtension('WEBGL_debug_renderer_info');
		return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
	},
	async frame(time, quality, url) {
		titles.update(time);
		stage.frame(shots, time, FPS, titles.texture, quality, pixels);
		const r = await fetch(url, { method: 'POST', body: pixels });
		if (!r.ok) throw new Error(`The renderer did not take the frame: ${r.status}`);
	}
};
