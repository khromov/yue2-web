/**
 * What every material shares. The whole film has one hue, so light is one number, "heat": shaders
 * write it as grey, and only the last pass turns it into colour, from black over red to nearly white.
 */
export const noise = /* glsl */ `
float hash1(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float hash2(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float hash3(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float noise3(vec3 p) {
	vec3 i = floor(p), f = fract(p);
	f = f * f * f * (f * (f * 6. - 15.) + 10.);
	return mix(
		mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
		mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y),
		f.z);
}
float fbm(vec3 p) {
	float s = 0., a = .5;
	for (int i = 0; i < 4; i++) { s += a * noise3(p); p = p * 2.03 + 17.3; a *= .5; }
	return s;
}
`;

export const AREAS = 6;
export const POINTS = 6;

/** Rectangular lights far away (seen only in reflections and as soft shading) and points of light. */
export const light = /* glsl */ `
uniform vec4 uAreaN[${AREAS}];
uniform vec4 uAreaU[${AREAS}];
uniform vec4 uAreaV[${AREAS}];
uniform vec4 uPoint[${POINTS}];
uniform float uPointFall[${POINTS}];
uniform float uFog, uFogHeat;

float env(vec3 d, float rough) {
	float s = 0.;
	float e = rough * 1.6 + .05;
	for (int i = 0; i < ${AREAS}; i++) {
		float c = dot(d, uAreaN[i].xyz);
		if (c <= 0. || uAreaN[i].w == 0.) continue;
		vec2 p = abs(vec2(dot(d, uAreaU[i].xyz), dot(d, uAreaV[i].xyz)) / max(c, .02));
		vec2 h = vec2(uAreaU[i].w, uAreaV[i].w);
		vec2 q = smoothstep(h + e * .8, h - min(h * .8, vec2(e * .5)), p);
		float spread = (h.x * h.y) / ((h.x + e * .5) * (h.y + e * .5));
		s += uAreaN[i].w * q.x * q.y * mix(1., spread, .8);
	}
	return s;
}
float soft(vec3 n) {
	float s = 0.;
	for (int i = 0; i < ${AREAS}; i++) {
		float size = min(1., uAreaU[i].w * uAreaV[i].w);
		s += uAreaN[i].w * size * max(0., dot(n, uAreaN[i].xyz) * .7 + .3) * .35;
	}
	return s;
}
/** Diffuse and glossy light from the points. */
vec2 points(vec3 p, vec3 n, vec3 v, float gloss) {
	vec2 s = vec2(0.);
	for (int i = 0; i < ${POINTS}; i++) {
		if (uPoint[i].w == 0.) continue;
		vec3 l = uPoint[i].xyz - p;
		float d2 = dot(l, l);
		l *= inversesqrt(d2);
		float a = uPoint[i].w / (1. + d2 * uPointFall[i]);
		s.x += a * max(0., dot(n, l));
		s.y += a * pow(max(0., dot(n, normalize(l + v))), gloss) * (gloss + 8.) * .04;
	}
	return s;
}
float fresnel(vec3 n, vec3 v, float f0) { return f0 + (1. - f0) * pow(1. - clamp(dot(n, v), 0., 1.), 5.); }
float fogged(float heat, vec3 p, vec3 eye) {
	float k = exp(-distance(p, eye) * uFog);
	return heat * k + uFogHeat * (1. - k);
}
`;

export const vertexHead = /* glsl */ `
uniform float uFlip, uTime;
varying vec3 vP, vN, vL, vLN;
varying vec2 vUv;
#ifdef USE_INSTANCING
attribute vec4 aI;
varying vec4 vI;
#endif
`;

export const fragmentHead = /* glsl */ `
precision highp float;
uniform vec3 uEye;
uniform float uFlip, uTime, uCut;
varying vec3 vP, vN, vL, vLN;
varying vec2 vUv;
#ifdef INSTANCED
varying vec4 vI;
#endif
${noise}
${light}
`;
