import * as THREE from 'three';
import { material, shared } from './stage.ts';

export const RINGS = 6;

/** Height of the blood at a place, from rings (x, z, age, strength) and a slow swell. */
const surface = /* glsl */ `
uniform vec4 uRing[${RINGS}];
uniform float uSwell, uSwellSize;
float ringHeight(vec2 p) {
	float h = 0.;
	for (int i = 0; i < ${RINGS}; i++) {
		vec4 g = uRing[i];
		if (g.w == 0. || g.z <= 0.) continue;
		float r = distance(p, g.xy);
		float front = g.z * 5.2;
		float x = r - front;
		// A packet of waves behind the front, longer ones first
		float packet = smoothstep(.35, -.15, x) * exp(min(0., x) * .55 / (1. + g.z * .35));
		h += g.w * packet * sin(x * 7.5 / (1. + .12 * r)) * exp(-g.z * .62) / (1. + r * .22);
	}
	return h;
}
float height(vec2 p) {
	float t = uTime;
	vec2 q = p * uSwellSize;
	float s = noise3(vec3(q * 1.1 + vec2(0., t * .35), t * .45));
	s += .55 * noise3(vec3(q.yx * 2.3 - vec2(t * .3, 0.), t * .6 + 9.));
	s += .22 * noise3(vec3(q * 5.1 + 3., t * .9));
	return ringHeight(p) + s * uSwell;
}
`;

/**
 * A pool of blood on y = 0. It mirrors the shot's root: the reflected ray is followed to the upright
 * plane where the subject stands and looked up in a mirror picture, so big slopes bend it as real
 * waves do.
 */
export class Pool {
	readonly mesh: THREE.Mesh;
	readonly rings = Array.from({ length: RINGS }, () => new THREE.Vector4());
	private readonly target: THREE.WebGLRenderTarget;
	private readonly eye = new THREE.PerspectiveCamera();
	/** How much wider the mirror sees than the camera. */
	private readonly wide = 1.6;
	readonly uniforms: Record<string, THREE.IUniform> = {
		uRing: { value: this.rings },
		uSwell: { value: 0.03 },
		uSwellSize: { value: 1 },
		uMirror: { value: null },
		uMirrorView: { value: new THREE.Matrix4() },
		uPlane: { value: 0 },
		uDeep: { value: 0.02 },
		uGain: { value: 1 },
		uLines: { value: 0 },
		uWave: { value: new THREE.Vector4() },
		uBlur: { value: 0 },
		uSky: { value: 0.5 },
		uGlint: { value: 0.35 }
	};

	constructor(size = 80, pixels = 1536) {
		this.target = new THREE.WebGLRenderTarget(pixels, Math.round((pixels * 9) / 16), {
			type: THREE.HalfFloatType,
			minFilter: THREE.LinearMipmapLinearFilter,
			magFilter: THREE.LinearFilter,
			generateMipmaps: true
		});
		this.uniforms.uMirror.value = this.target.texture;
		const g = new THREE.PlaneGeometry(size, size);
		g.rotateX(-Math.PI / 2);
		this.mesh = new THREE.Mesh(
			g,
			material({
				uniforms: this.uniforms,
				head: `
uniform sampler2D uMirror; uniform mat4 uMirrorView;
uniform float uPlane, uDeep, uGain, uLines, uBlur, uSky, uGlint;
uniform vec4 uWave;
${surface}
float mirror(vec2 uv, float lod) {
	vec2 e = smoothstep(vec2(0.), vec2(.04), uv) * smoothstep(vec2(1.), vec2(.96), uv);
	return textureLod(uMirror, uv, lod).r * e.x * e.y;
}`,
				fragment: `
	float far = distance(uEye, vP);
	float e = .012 + far * .0022;
	vec2 p = vP.xz;
	float h0 = height(p);
	vec2 slope = vec2(height(p + vec2(e, 0.)) - h0, height(p + vec2(0., e)) - h0) / e;
	slope *= 1. / (1. + far * .035);
	N = normalize(vec3(-slope.x, 1., -slope.y));
	vec3 R = reflect(-V, N);
	R.y = abs(R.y) + .002;
	float behind = uPlane - vP.z;
	float s = R.z < -.001 && behind < 0. ? min(behind / R.z, 60.) : 60.;
	vec3 q = vP + R * s;
	vec4 c = uMirrorView * vec4(q.x, -q.y, q.z, 1.);
	vec2 uv = c.xy / max(c.w, .001) * .5 + .5;
	float lod = uBlur + clamp(s * .12, 0., 2.);
	float F = mix(.38, 1., pow(1. - clamp(dot(N, V), 0., 1.), 3.));
	float m = c.w > 0. ? mirror(uv, lod) * .85 + mirror(uv, lod + 3.) * .2 : 0.;
	heat = m * F * uGain;
	heat += env(R, .04) * F * uSky;
	vec2 pt = points(vP, N, V, 260.);
	heat += pt.y * uGlint + pt.x * uDeep;
	// Light gathered by the waves into lines
	float curve = (height(p + vec2(e * 3., 0.)) + height(p - vec2(e * 3., 0.)) + height(p + vec2(0., e * 3.)) + height(p - vec2(0., e * 3.)) - 4. * h0) / (e * e * 9.);
	heat += uLines * smoothstep(.2, 2.6, -curve) * exp(-length(p - vec2(uWave.x, uWave.y)) * .16);
	// The glow a drop sends out through the pool
	float w = length(p - uWave.xy) - uWave.z;
	heat += uWave.w * (exp(-w * w * 5.) + .5 * exp(-max(0., -w) * .9) * step(w, 0.)) * (.55 + .9 * smoothstep(-.4, .8, slope.x * V.x + slope.y * V.z + .2));
`
			})
		);
		this.mesh.frustumCulled = false;
	}

	/** Sets ring `i`: where a drop fell, how long ago and how hard. */
	ring(i: number, x: number, z: number, age: number, strength: number) {
		this.rings[i].set(x, z, age, age > 0 ? strength : 0);
	}

	/** Draws the mirror picture. The pool itself must be outside `root`. */
	reflect(r: THREE.WebGLRenderer, scene: THREE.Scene, root: THREE.Object3D, camera: THREE.Camera) {
		const main = camera as THREE.PerspectiveCamera;
		const eye = this.eye;
		eye.fov = (2 * Math.atan(Math.tan((main.fov * Math.PI) / 360) * this.wide) * 180) / Math.PI;
		eye.aspect = main.aspect;
		eye.near = main.near;
		eye.far = main.far;
		eye.position.copy(main.position);
		eye.quaternion.copy(main.quaternion);
		eye.updateProjectionMatrix();
		eye.updateMatrixWorld();
		(this.uniforms.uMirrorView.value as THREE.Matrix4).multiplyMatrices(
			eye.projectionMatrix,
			eye.matrixWorldInverse
		);
		root.scale.y = -1;
		this.mesh.visible = false;
		shared.uFlip.value = -1;
		shared.uCut.value = 1;
		shared.uEye.value.copy(main.position).setY(-main.position.y);
		r.setRenderTarget(this.target);
		r.setClearColor(0, 1);
		r.clear();
		r.render(scene, eye);
		root.scale.y = 1;
		this.mesh.visible = true;
	}
}
