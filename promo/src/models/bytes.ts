import * as THREE from 'three';
import { material } from '../stage.ts';

const CELL = 96;

/** The sixteen hex digits side by side. */
function digits() {
	const c = document.createElement('canvas');
	c.width = CELL * 16;
	c.height = CELL * 1.4;
	const x = c.getContext('2d')!;
	x.font = `700 ${CELL * 1.25}px Mono`;
	x.textAlign = 'center';
	x.textBaseline = 'middle';
	x.fillStyle = '#fff';
	[...'0123456789ABCDEF'].forEach((d, i) => x.fillText(d, (i + 0.5) * CELL, c.height / 2 + 4));
	const map = new THREE.CanvasTexture(c);
	map.minFilter = THREE.LinearMipmapLinearFilter;
	map.anisotropy = 8;
	return map;
}

/** Hex digits in space that always face the eye. */
export class Digits extends THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
	private readonly d = new THREE.Object3D();
	constructor(count: number) {
		const g = new THREE.PlaneGeometry(1, 1.4);
		g.setAttribute('aI', new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4));
		super(
			g,
			material({
				instanced: true,
				add: true,
				uniforms: { map: { value: digits() } },
				vertexPars: `varying vec2 vG;`,
				vertex: `
	mat3 look = transpose(mat3(viewMatrix));
	p = look * p;
	vG = vec2((uv.x * .92 + .04 + aI.x) / 16., uv.y);
`,
				head: `uniform sampler2D map; varying vec2 vG;`,
				fragment: `heat = texture2D(map, vG).r * vI.y;`
			}),
			count
		);
		this.frustumCulled = false;
	}
	put(i: number, digit: number, at: THREE.Vector3, size: number, heat: number) {
		this.d.position.copy(at);
		this.d.scale.setScalar(size);
		this.d.updateMatrix();
		this.setMatrixAt(i, this.d.matrix);
		(this.geometry.attributes.aI as THREE.InstancedBufferAttribute).setXYZW(i, digit, heat, 0, 0);
	}
	done() {
		this.instanceMatrix.needsUpdate = true;
		this.geometry.attributes.aI.needsUpdate = true;
	}
}
