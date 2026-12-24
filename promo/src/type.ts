import * as THREE from 'three';
import { mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { type Font, parse } from 'opentype.js';
import { UNMIRRORED, material } from './stage.ts';

let display: Font;
const measure = document.createElement('canvas').getContext('2d')!;

export async function loadFonts() {
	const get = async (path: string) => (await fetch(path)).arrayBuffer();
	const files = {
		Display: 'fonts/noto-serif/NotoSerif-ExtraCondensedSemiBold.ttf',
		Subtitle: 'fonts/noto-serif/NotoSerif-SubtitleSemiBold.ttf',
		Mono: 'fonts/chivo-mono/ChivoMono[wght].ttf'
	};
	for (const [name, path] of Object.entries(files)) {
		const data = await get(path);
		if (name === 'Display') display = parse(data);
		const face = new FontFace(name, data, name === 'Mono' ? { weight: '100 900' } : {});
		document.fonts.add(await face.load());
	}
}

/** Width of a text in the display face with its kerning, in ems. */
function width(text: string) {
	measure.font = '1000px Display';
	measure.fontKerning = 'normal';
	return measure.measureText(text).width / 1000;
}

const glyphs = new Map<string, THREE.BufferGeometry>();
export const DEPTH = 0.15;

/** One letter as a solid: 1 em high, its front on z = 0, on the baseline. `chamfer` cuts its edges as a mason would. */
function solid(char: string, chamfer: number) {
	const key = `${char} ${chamfer}`;
	let g = glyphs.get(key);
	if (g) return g;
	const path = new THREE.ShapePath();
	for (const c of display.getPath(char, 0, 0, 1).commands) {
		if (c.type === 'M') path.moveTo(c.x, -c.y);
		else if (c.type === 'L') path.lineTo(c.x, -c.y);
		else if (c.type === 'Q') path.quadraticCurveTo(c.x1, -c.y1, c.x, -c.y);
		else if (c.type === 'C') path.bezierCurveTo(c.x1, -c.y1, c.x2, -c.y2, c.x, -c.y);
	}
	const shapes = path.toShapes();
	const raw = new THREE.ExtrudeGeometry(shapes, {
		depth: DEPTH,
		curveSegments: 20,
		bevelEnabled: true,
		bevelSize: chamfer || 0.008,
		bevelOffset: chamfer ? -chamfer * 0.6 : -0.004,
		bevelThickness: chamfer || 0.012,
		bevelSegments: chamfer ? 1 : 3
	});
	raw.translate(0, 0, -DEPTH);
	raw.deleteAttribute('uv');
	raw.deleteAttribute('normal');
	g = toCreasedNormals(mergeVertices(raw, 1e-5), 0.55);
	glyphs.set(key, g);
	return g;
}

/** The look of a letter: black iron that fills with glowing blood up to `uFill`. */
function letterMaterial() {
	return material({
		uniforms: {
			uFill: { value: 2 },
			uHeat: { value: 2.6 },
			uFlash: { value: 0 },
			uSlosh: { value: 0.02 },
			uSeed: { value: 0 },
			uShow: { value: 1 },
			uIron: { value: 1 }
		},
		head: `uniform float uFill, uHeat, uFlash, uSlosh, uSeed, uShow, uIron;`,
		fragment: `
	if (uShow < .004) discard;
	float front = smoothstep(.75, .98, vLN.z);
	vec3 R = reflect(-V, N);
	float F = fresnel(N, V, .2);
	// Iron: cast, scratched, wet. Black, but for the lights along its edges
	float pits = fbm(vec3(vL.xy * 22., vL.z * 22. + uSeed));
	vec3 I = normalize(N + (vec3(noise3(vL * 46.), noise3(vL * 46. + 7.), noise3(vL * 46. + 13.)) - .5) * .22);
	vec2 pt = points(vP, I, V, 42.);
	float bevel = (1. - front) * smoothstep(.12, .6, vLN.z);
	float iron = env(reflect(-V, I), .16) * (.22 + .8 * F) * (1. + 2.2 * bevel);
	iron += (pt.x * .022 + pt.y * .20 + soft(I) * .018) * (1. + 2. * bevel);
	iron *= (.35 + 1.2 * pits) * uIron;
	// Blood: it shines by itself, and moves a little
	float flow = fbm(vec3(vL.xy * 3.2 + vec2(uSeed, -uTime * .55), uTime * .5));
	float glow = uHeat * mix(.07 + .16 * max(0., N.y), (.66 + .42 * smoothstep(0., .72, vL.y)) * (1. + .75 * (flow - .5) * 2.), front);
	glow += bevel * uHeat * .9;
	glow += env(R, .12) * F * .3;
	float wave = sin(vL.x * 11. + uTime * 13. + uSeed) + .6 * sin(vL.x * 23. - uTime * 19.);
	float top = uFill + wave * uSlosh;
	float d = top - vL.y;
	float in_ = smoothstep(-.004, .004, d);
	heat = mix(iron, glow, in_);
	heat += in_ * exp(-max(d, 0.) * 26.) * 9. * step(uFill, 1.05);
	heat += (1. - in_) * exp(d * 9.) * .5 * step(uFill, 1.05) * step(-.02, uFill);
	heat += uFlash * mix(.35, 1., front) * in_;
	heat *= uShow;
`
	});
}

export type Letter = THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;

/** A word in 3D, centred on x = 0 (or from x = 0 with `left`), standing on y = 0. */
export class Word extends THREE.Group {
	readonly letters: Letter[] = [];
	readonly wide: number;
	constructor(
		text: string,
		size: number,
		o: { left?: boolean; track?: number; chamfer?: number } = {}
	) {
		super();
		const track = o.track ?? 0;
		this.wide = (width(text) + track * (text.length - 1)) * size;
		[...text].forEach((c, i) => {
			if (c === ' ') return;
			const m = new THREE.Mesh(solid(c, o.chamfer ?? 0), letterMaterial());
			m.frustumCulled = false;
			m.material.uniforms.uSeed.value = i * 3.7 + 1;
			// The place of a letter by its kerned text, less its own advance
			const x = width(text.slice(0, i + 1)) - width(c) + track * i;
			m.userData.x = x * size - (o.left ? 0 : this.wide / 2);
			m.userData.size = size;
			m.position.x = m.userData.x as number;
			m.scale.setScalar(size);
			this.letters.push(m);
			this.add(m);
		});
	}
	/** The middle of letter `i`, as an x. */
	middle(i: number) {
		const g = this.letters[i].geometry;
		g.computeBoundingBox();
		const size = this.letters[i].userData.size as number;
		return (
			(this.letters[i].userData.x as number) +
			((g.boundingBox!.min.x + g.boundingBox!.max.x) / 2) * size
		);
	}
	set(name: string, value: number | ((i: number) => number)) {
		this.letters.forEach((l, i) => {
			l.material.uniforms[name].value = typeof value === 'number' ? value : value(i);
		});
		return this;
	}
	/** Moves each letter from its own place: `f` gets its number and returns x, y, z and a turn. */
	place(f: (i: number) => { x?: number; y?: number; z?: number; rx?: number; ry?: number }) {
		this.letters.forEach((l, i) => {
			const p = f(i);
			l.position.set((l.userData.x as number) + (p.x ?? 0), p.y ?? 0, p.z ?? 0);
			l.rotation.set(p.rx ?? 0, p.ry ?? 0, 0);
		});
		return this;
	}
}

/** A line of small mono type on a plane, `high` units per em, its middle (or left edge) at 0. */
export class Caption extends THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
	readonly wide: number;
	constructor(
		text: string,
		high: number,
		o: { left?: boolean; track?: number; weight?: number } = {}
	) {
		const px = 96;
		const font = `${o.weight ?? 600} ${px}px Mono`;
		const c = document.createElement('canvas');
		const x = c.getContext('2d')!;
		x.font = font;
		x.letterSpacing = `${(o.track ?? 0.14) * px}px`;
		const w = Math.ceil(x.measureText(text).width) + 40;
		c.width = w;
		c.height = px * 1.6;
		x.font = font;
		x.letterSpacing = `${(o.track ?? 0.14) * px}px`;
		x.textBaseline = 'middle';
		x.fillStyle = '#fff';
		x.fillText(text, 20, c.height / 2);
		const map = new THREE.CanvasTexture(c);
		map.generateMipmaps = true;
		map.minFilter = THREE.LinearMipmapLinearFilter;
		map.anisotropy = 8;
		const g = new THREE.PlaneGeometry((w / px) * high, 1.6 * high);
		if (o.left) g.translate((w / px / 2 - 20 / px) * high, 0, 0);
		super(
			g,
			material({
				add: true,
				uniforms: { map: { value: map }, uHeat: { value: 1.8 }, uWipe: { value: 1 } },
				head: `uniform sampler2D map; uniform float uHeat, uWipe;`,
				fragment: `
	float a = texture2D(map, vUv).r;
	float d = uWipe * 1.1 - vUv.x;
	heat = a * uHeat * 1.7 * (smoothstep(-.0, .02, d) + 3. * exp(-abs(d) * 40.) * step(0., d) * step(uWipe, .995));
`
			})
		);
		this.wide = (w / px) * high;
		this.layers.set(UNMIRRORED);
	}
	get heat() {
		return this.material.uniforms.uHeat.value as number;
	}
	set heat(v: number) {
		this.material.uniforms.uHeat.value = v;
		this.visible = v > 0;
	}
	set wipe(v: number) {
		this.material.uniforms.uWipe.value = v;
	}
}

/**
 * Sets `o` where a camera at `from`, looking at `to`, sees it at (`x`, `y`) of its picture (-1..1),
 * `far` away and facing it. The shot's own camera ends up there, and may move on from it.
 */
export function pin(
	o: THREE.Object3D,
	view: { from: [number, number, number]; to: [number, number, number]; fov: number },
	x: number,
	y: number,
	far: number,
	turn = 0
) {
	const c = new THREE.PerspectiveCamera(view.fov, 16 / 9, 0.1, 100);
	c.position.set(...view.from);
	c.lookAt(...view.to);
	c.updateMatrixWorld();
	const high = far * Math.tan((view.fov * Math.PI) / 360);
	o.position.set(x * high * (16 / 9), y * high, -far).applyMatrix4(c.matrixWorld);
	o.quaternion.copy(c.quaternion);
	o.rotateY(turn);
}

/** Soft darkness behind type, for shots that are bright there. */
export class Shade extends THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
	constructor(wide: number, high: number) {
		super(
			new THREE.PlaneGeometry(wide, high),
			material({
				blend: true,
				uniforms: { uDark: { value: 0 } },
				head: `uniform float uDark;`,
				fragment: `
	vec2 q = abs(vUv - .5) * 2.;
	float a = smoothstep(1., .45, q.x) * smoothstep(1., .35, q.y);
	alpha = a * uDark;
`
			})
		);
		this.renderOrder = -1;
	}
	set dark(v: number) {
		this.material.uniforms.uDark.value = v;
		this.visible = v > 0;
	}
}
