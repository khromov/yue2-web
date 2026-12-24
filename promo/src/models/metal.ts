import * as THREE from 'three';
import { material } from '../stage.ts';

/** Black iron, turned or cast, wet enough to catch the lights. */
export const iron = (
	o: { instanced?: boolean; rough?: number; grain?: number; side?: THREE.Side } = {}
) =>
	material({
		instanced: o.instanced,
		side: o.side,
		fragment: `
	vec3 I = normalize(N + (vec3(noise3(vP * ${(o.grain ?? 24).toFixed(1)}), noise3(vP * ${(o.grain ?? 24).toFixed(1)} + 5.), noise3(vP * ${(o.grain ?? 24).toFixed(1)} + 11.)) - .5) * .16);
	float F = fresnel(I, V, .12);
	vec2 pt = points(vP, I, V, 46.);
	heat = (env(reflect(-V, I), ${(o.rough ?? 0.14).toFixed(3)}) * (.10 + 1.1 * F) + pt.x * .03 + pt.y * .22) * (.6 + .8 * fbm(vP * 6.));
`
	});

export const lathe = (points: [number, number][], around = 48) =>
	new THREE.LatheGeometry(
		points.map(([x, y]) => new THREE.Vector2(x, y)),
		around
	);
