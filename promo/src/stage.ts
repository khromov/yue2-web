import * as THREE from 'three';
import { AREAS, POINTS, fragmentHead, vertexHead } from './glsl.ts';

export type Area = {
	/** Where the light is, as a direction from the subject. */
	from: [number, number, number];
	heat: number;
	/** Half its width and height, as tangents. */
	size: [number, number];
	roll?: number;
};
export type Point = { at: THREE.Vector3 | [number, number, number]; heat: number; fall?: number };

/** Uniforms every material refers to; each shot sets them before it is drawn. */
export const shared = {
	uEye: { value: new THREE.Vector3() },
	uFlip: { value: 1 },
	uTime: { value: 0 },
	uCut: { value: 0 },
	uFog: { value: 0 },
	uFogHeat: { value: 0 },
	uAreaN: { value: Array.from({ length: AREAS }, () => new THREE.Vector4()) },
	uAreaU: { value: Array.from({ length: AREAS }, () => new THREE.Vector4()) },
	uAreaV: { value: Array.from({ length: AREAS }, () => new THREE.Vector4()) },
	uPoint: { value: Array.from({ length: POINTS }, () => new THREE.Vector4()) },
	uPointFall: { value: Array.from({ length: POINTS }, () => 1) }
};

export function setAreas(areas: Area[]) {
	for (let i = 0; i < AREAS; i++) {
		const a = areas[i];
		const n = shared.uAreaN.value[i];
		if (!a) {
			n.set(0, 1, 0, 0);
			continue;
		}
		const d = new THREE.Vector3(...a.from).normalize();
		const up = Math.abs(d.y) > 0.98 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
		const u = new THREE.Vector3().crossVectors(up, d).normalize();
		const v = new THREE.Vector3().crossVectors(d, u);
		if (a.roll) {
			u.applyAxisAngle(d, a.roll);
			v.applyAxisAngle(d, a.roll);
		}
		n.set(d.x, d.y, d.z, a.heat);
		shared.uAreaU.value[i].set(u.x, u.y, u.z, a.size[0]);
		shared.uAreaV.value[i].set(v.x, v.y, v.z, a.size[1]);
	}
}

export function setPoints(points: Point[]) {
	for (let i = 0; i < POINTS; i++) {
		const p = points[i];
		const at = p ? (Array.isArray(p.at) ? p.at : p.at.toArray()) : [0, 0, 0];
		shared.uPoint.value[i].set(at[0], at[1], at[2], p?.heat ?? 0);
		shared.uPointFall.value[i] = p?.fall ?? 1;
	}
}

type Uniforms = Record<string, THREE.IUniform>;

/**
 * A material from two pieces of GLSL. `vertex` may change `p` (position) and `n` (normal) in local
 * space; `fragment` must set `heat`, and may set `alpha`. In it `N` is the normal towards the eye and
 * `V` the way to the eye.
 */
export function material(o: {
	fragment: string;
	vertex?: string;
	head?: string;
	vertexPars?: string;
	uniforms?: Uniforms;
	instanced?: boolean;
	add?: boolean;
	blend?: boolean;
	side?: THREE.Side;
	depthTest?: boolean;
}) {
	return new THREE.ShaderMaterial({
		uniforms: { ...shared, ...o.uniforms },
		defines: o.instanced ? { INSTANCED: 1 } : {},
		vertexShader: `${vertexHead}${o.vertexPars ?? ''}
void main() {
	vec3 p = position, n = normal;
	vUv = uv;
	vL = position;
	vLN = normal;
	#ifdef USE_INSTANCING
	vI = aI;
	#endif
	{
	${o.vertex ?? ''}
	}
	mat4 m = modelMatrix;
	#ifdef USE_INSTANCING
	m = m * instanceMatrix;
	#endif
	vec4 w = m * vec4(p, 1.);
	mat3 r = mat3(m);
	vec3 s = vec3(dot(r[0], r[0]), dot(r[1], r[1]), dot(r[2], r[2]));
	vN = r * (n / max(s, vec3(1e-8)));
	vP = w.xyz * vec3(1., uFlip, 1.);
	vN.y *= uFlip;
	gl_Position = projectionMatrix * viewMatrix * w;
}`,
		fragmentShader: `${fragmentHead}${o.head ?? ''}
void main() {
	if (uCut > .5 && vP.y < 0.) discard;
	vec3 V = normalize(uEye - vP);
	vec3 N = normalize(vN);
	if (dot(N, V) < 0. && ${o.side === THREE.DoubleSide ? 'true' : 'false'}) N = -N;
	float heat = 0., alpha = 1.;
	${o.fragment}
	${o.add || o.blend ? 'heat *= exp(-distance(vP, uEye) * uFog);' : 'heat = fogged(heat, vP, uEye);'}
	gl_FragColor = vec4(vec3(max(heat, 0.)), alpha);
}`,
		side: o.side ?? THREE.FrontSide,
		transparent: !!(o.add || o.blend),
		depthWrite: !(o.add || o.blend),
		depthTest: o.depthTest ?? true,
		blending: o.add ? THREE.CustomBlending : THREE.NormalBlending,
		...(o.add ? { blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor } : {}),
		toneMapped: false
	});
}

/** The layer of what the pool must not mirror: small type, which would only litter it. */
export const UNMIRRORED = 1;

export abstract class Shot {
	readonly scene = new THREE.Scene();
	/** Everything the pool mirrors is in here. */
	readonly root = new THREE.Group();
	readonly camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.05, 200);
	/** Radius of the lens, and how far away it is sharp. */
	aperture = 0;
	focus = 10;
	exposure = 1;
	bloom = 1;
	vignette = 0.35;
	/** Pictures for each 120th of a second that the shutter is open; more where the camera moves fast. */
	samples = 24;
	bursts: { from: number; to: number; samples: number }[] = [];
	/** How much of a frame's time the shutter is open. */
	shutter = 0.5;
	constructor(
		readonly start: number,
		readonly end: number
	) {
		this.scene.add(this.root);
		this.camera.layers.enable(UNMIRRORED);
	}
	/** Puts everything where it is at trailer time `t`; must depend on nothing else. */
	abstract update(t: number): void;
	/** Draws what the shot needs before its own picture (reflections). */
	before?(renderer: THREE.WebGLRenderer): void;
	/** Points the camera; `roll` in radians. */
	aim(from: [number, number, number], to: [number, number, number], fov: number, roll = 0) {
		const c = this.camera;
		c.fov = fov;
		c.position.set(...from);
		c.up.set(0, 1, 0);
		c.lookAt(...to);
		c.rotateZ(roll);
		c.updateProjectionMatrix();
		c.updateMatrixWorld();
	}
}

const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
quad.frustumCulled = false;
const quadScene = new THREE.Scene().add(quad);
const quadCamera = new THREE.Camera();

const pass = (fragmentShader: string, uniforms: Uniforms, add = false) =>
	new THREE.ShaderMaterial({
		uniforms,
		vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
		fragmentShader: `precision highp float; varying vec2 vUv;\n${fragmentShader}`,
		depthTest: false,
		depthWrite: false,
		transparent: add,
		blending: add ? THREE.CustomBlending : THREE.NoBlending,
		blendSrc: THREE.OneFactor,
		blendDst: THREE.OneFactor,
		toneMapped: false
	});

const LEVELS = 8;

export class Stage {
	readonly renderer: THREE.WebGLRenderer;
	private readonly sub: THREE.WebGLRenderTarget;
	private readonly sum: THREE.WebGLRenderTarget;
	private readonly out: THREE.WebGLRenderTarget;
	private readonly downs: THREE.WebGLRenderTarget[] = [];
	private readonly ups: THREE.WebGLRenderTarget[] = [];
	private readonly add = pass(
		`uniform sampler2D map; uniform float k; void main() { gl_FragColor = vec4(min(texture2D(map, vUv).rgb, vec3(60.)) * k, k); }`,
		{ map: { value: null }, k: { value: 1 } },
		true
	);
	private readonly down = pass(
		`uniform sampler2D map; uniform vec2 px;
		vec3 s(float x, float y) { return texture2D(map, vUv + vec2(x, y) * px).rgb; }
		void main() {
			vec3 c = s(0., 0.) * .125;
			c += (s(-2., 2.) + s(2., 2.) + s(-2., -2.) + s(2., -2.)) * .03125;
			c += (s(0., 2.) + s(-2., 0.) + s(2., 0.) + s(0., -2.)) * .0625;
			c += (s(-1., 1.) + s(1., 1.) + s(-1., -1.) + s(1., -1.)) * .125;
			gl_FragColor = vec4(c, 1.);
		}`,
		{ map: { value: null }, px: { value: new THREE.Vector2() } }
	);
	private readonly up = pass(
		`uniform sampler2D map, own; uniform vec2 px; uniform float weight, gain;
		vec3 s(float x, float y) { return texture2D(map, vUv + vec2(x, y) * px).rgb; }
		void main() {
			vec3 c = s(0., 0.) * 4. + (s(-1., 0.) + s(1., 0.) + s(0., 1.) + s(0., -1.)) * 2. + s(-1., 1.) + s(1., 1.) + s(-1., -1.) + s(1., -1.);
			gl_FragColor = vec4(c / 16. * gain + texture2D(own, vUv).rgb * weight, 1.);
		}`,
		{
			map: { value: null },
			own: { value: null },
			px: { value: new THREE.Vector2() },
			weight: { value: 1 },
			gain: { value: 1 }
		}
	);
	private readonly finish = pass(
		`uniform sampler2D map, glow, titles; uniform float seed, exposure, bloom, vignette, dim;
		float h(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
		float tri(vec2 p) { return h(p) + h(p + 71.7) - 1.; }
		vec3 srgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, vec3(1e-5)), vec3(1. / 2.4)) - .055, step(.0031308, c)); }
		void main() {
			vec2 px = gl_FragCoord.xy;
			float heat = texture2D(map, vUv).r + texture2D(glow, vUv).r * bloom;
			vec2 q = (vUv - .5) * vec2(1., .8);
			heat *= exposure * dim * mix(1., smoothstep(.78, .2, length(q)), vignette);
			vec4 t = texture2D(titles, vUv);
			// The words need a dark ground, whatever the shot does behind them
			heat *= 1. - .62 * smoothstep(.2, .03, vUv.y) * smoothstep(.0, .3, 1. - abs(vUv.x - .5) * 1.7);
			// A toe: faint haze sinks into black, what glows stays as it is
			heat *= heat / (heat + .11);
			float red = 1. - exp(-1.25 * heat);
			float hot = 1. - exp(-pow(max(heat - 2.4, 0.) / 9., 1.15));
			vec3 c = vec3(red, .0105 * red + .80 * hot, .0185 * red + .70 * hot);
			c = srgb(c);
			// Grain that also breaks up the bands of a dark red gradient
			float grain = tri(px + seed * vec2(37.1, 17.3));
			c += grain * vec3(1., .45, .5) * (.0045 + .028 * c.r * (1. - .6 * c.r)) * step(1e-5, heat);
			c = c * (1. - t.a) + t.rgb;
			c += tri(px * 1.7 + seed * vec2(11.9, 53.1) + 9.) / 255. * step(1e-5, heat);
			gl_FragColor = vec4(c, 1.);
		}`,
		{
			map: { value: null },
			glow: { value: null },
			titles: { value: null },
			seed: { value: 0 },
			exposure: { value: 1 },
			bloom: { value: 1 },
			vignette: { value: 0.3 },
			dim: { value: 1 }
		}
	);

	constructor(
		readonly width: number,
		readonly height: number
	) {
		const canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false });
		this.renderer.setPixelRatio(1);
		this.renderer.setSize(width, height, false);
		this.renderer.autoClear = false;
		this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
		this.renderer.debug.onShaderError = (gl, _program, vertex, fragment) => {
			const log = gl.getShaderInfoLog(vertex) || gl.getShaderInfoLog(fragment);
			throw new Error(`A shader does not compile: ${log}`);
		};
		const gl = this.renderer.getContext();
		for (const e of ['EXT_color_buffer_float', 'EXT_float_blend', 'OES_texture_float_linear'])
			if (!gl.getExtension(e)) throw new Error(`No ${e}`);
		const target = (w: number, h: number, type: THREE.TextureDataType, depth = false) =>
			new THREE.WebGLRenderTarget(w, h, {
				type,
				depthBuffer: depth,
				minFilter: THREE.LinearFilter,
				magFilter: THREE.LinearFilter,
				colorSpace: THREE.NoColorSpace
			});
		this.sub = target(width, height, THREE.HalfFloatType, true);
		this.sum = target(width, height, THREE.FloatType);
		this.out = target(width, height, THREE.UnsignedByteType);
		for (let i = 1; i <= LEVELS; i++) {
			const w = Math.max(2, Math.round(width / 2 ** i));
			const h = Math.max(2, Math.round(height / 2 ** i));
			this.downs.push(target(w, h, THREE.HalfFloatType));
			this.ups.push(target(w, h, THREE.HalfFloatType));
		}
	}

	private draw(m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget) {
		quad.material = m;
		this.renderer.setRenderTarget(to);
		this.renderer.render(quadScene, quadCamera);
	}

	/** Draws frame `frame` and returns its pixels, bottom row first. */
	frame(
		shots: Shot[],
		time: number,
		fps: number,
		titles: THREE.Texture,
		quality = 1,
		pixels = new Uint8Array(this.width * this.height * 4)
	) {
		const r = this.renderer;
		const pick = (t: number) => shots.find((s) => t < s.end) ?? shots[shots.length - 1];
		// A hair later, so that a frame that starts on a cut is on the far side of it
		const now = time + 1e-6;
		const main = pick(now);
		const burst = main.bursts.find((b) => now >= b.from && now < b.to);
		const open = main.shutter / fps;
		const samples = Math.max(
			1,
			Math.round((burst?.samples ?? main.samples) * open * 120 * quality)
		);
		// The golden step spreads near and far places of the lens evenly over the time the shutter is open;
		// it must have no factor in common with the number of pictures, or it would miss some of them
		const common = (a: number, b: number): number => (b ? common(b, a % b) : a);
		let step = Math.max(1, Math.round(samples * 0.618));
		while (common(step, samples) > 1) step++;
		r.setRenderTarget(this.sum);
		r.setClearColor(0, 0);
		r.clear();
		let exposure = 0;
		let bloom = 0;
		let vignette = 0;
		for (let i = 0; i < samples; i++) {
			const t = now + ((i + 0.5) / samples) * open;
			const shot = pick(t);
			shot.update(t);
			// Where in the pixel and where on the lens: two sequences that don't follow the time
			const j = i + 1;
			const dx = ((j * 0.7548776662) % 1) - 0.5;
			const dy = ((j * 0.5698402909) % 1) - 0.5;
			const k = (i * step + 3) % samples;
			const radius = Math.sqrt((k + 0.5) / samples) * shot.aperture;
			const angle = k * 2.399963;
			const c = shot.camera;
			const ox = Math.cos(angle) * radius;
			const oy = Math.sin(angle) * radius;
			c.setViewOffset(this.width, this.height, dx, dy, this.width, this.height);
			if (radius > 0) {
				c.translateX(ox);
				c.translateY(oy);
				const e = c.projectionMatrix.elements;
				e[8] -= (e[0] * ox) / shot.focus;
				e[9] -= (e[5] * oy) / shot.focus;
				c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
			}
			c.updateMatrixWorld();
			shared.uTime.value = t;
			shot.before?.(r);
			shared.uEye.value.copy(c.position);
			shared.uFlip.value = 1;
			shared.uCut.value = 0;
			r.setRenderTarget(this.sub);
			r.setClearColor(0, 1);
			r.clear();
			r.render(shot.scene, c);
			c.clearViewOffset();
			this.add.uniforms.map.value = this.sub.texture;
			this.add.uniforms.k.value = 1 / samples;
			this.draw(this.add, this.sum);
			exposure += shot.exposure / samples;
			bloom += shot.bloom / samples;
			vignette += shot.vignette / samples;
		}
		let from = this.sum;
		for (const d of this.downs) {
			this.down.uniforms.map.value = from.texture;
			(this.down.uniforms.px.value as THREE.Vector2).set(1 / from.width, 1 / from.height);
			this.draw(this.down, d);
			from = d;
		}
		// Weights of the glow from the smallest halo to the widest
		const weights = [0.07, 0.07, 0.065, 0.055, 0.042, 0.03, 0.02, 0.012];
		let low = this.downs[LEVELS - 1];
		for (let i = LEVELS - 2; i >= 0; i--) {
			const u = this.up.uniforms;
			u.map.value = low.texture;
			u.own.value = this.downs[i].texture;
			(u.px.value as THREE.Vector2).set(1 / low.width, 1 / low.height);
			u.weight.value = weights[i];
			u.gain.value = i === LEVELS - 2 ? weights[LEVELS - 1] : 1;
			this.draw(this.up, this.ups[i]);
			low = this.ups[i];
		}
		const f = this.finish.uniforms;
		f.map.value = this.sum.texture;
		f.glow.value = low.texture;
		f.titles.value = titles;
		f.seed.value = Math.round(time * fps) % 977;
		f.exposure.value = exposure;
		f.bloom.value = bloom;
		f.vignette.value = vignette;
		this.draw(this.finish, this.out);
		r.readRenderTargetPixels(this.out, 0, 0, this.width, this.height, pixels);
		return pixels;
	}
}
