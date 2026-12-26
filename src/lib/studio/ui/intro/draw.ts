// A pose of motion.ts on a canvas.

import { CHOSEN, HEIGHT, isBar, SHAPES, WIDTH, type Ink, type Inks } from './figures';
import { STRIDE, type Pose } from './motion';
import { COLUMNS, STEMS } from './outline';

/** A colour of the page's own tokens (studio.css), "#feaac7". */
function inkOf(style: CSSStyleDeclaration, token: string): Ink {
	const hex = style.getPropertyValue(token).trim();
	const n = parseInt(hex.slice(1), 16) || 0;
	return [n >> 16, (n >> 8) & 255, n & 255];
}

export function inksOf(element: Element): Inks {
	const style = getComputedStyle(element);
	const ink = (token: string) => inkOf(style, token);
	const each = (suffix: string) =>
		Object.fromEntries(
			[...STEMS, 'strings', 'recording'].map((kind) => [kind, ink(`--stem-${kind}${suffix}`)])
		);
	return {
		wave: each('') as Inks['wave'],
		fill: each('-fill') as Inks['fill'],
		note: ink('--stem-strings-fill-2'),
		song: ink('--text'),
		signal: ink('--signal'),
		row: ink('--panel-2'),
		slot: ink('--line-2'),
		cap: ink('--tick')
	};
}

/** From this shape through all that go on from it (LINE in figures.ts); the last one of them. */
function line(ctx: CanvasRenderingContext2D, pose: Pose, first: number): number {
	const at = first * STRIDE;
	let last = first;
	ctx.beginPath();
	ctx.moveTo(pose[at] - pose[at + 2] / 2, pose[at + 1]);
	for (; ; last++) {
		const [x, y] = [pose[last * STRIDE], pose[last * STRIDE + 1]];
		ctx.lineTo(x, y);
		const next = (last + 1) * STRIDE;
		// a part that fades is a line of its own: one stroke has one opacity
		const alike = Math.abs(pose[next + 8] - pose[at + 8]) < 0.1;
		if (!(pose[next + 4] < 0 && alike && pose[next] > x)) break;
	}
	// what comes from a wave or becomes one is high for a moment, and no line
	ctx.lineWidth = Math.min(4, pose[at + 3]);
	ctx.lineCap = ctx.lineJoin = 'round';
	ctx.stroke();
	return last;
}

/** Exactly on the shape that is so many before it. */
function covers(pose: Pose, shape: number, before: number): boolean {
	const at = shape * STRIDE;
	for (let k = at; k < at + STRIDE; k++) if (pose[k] !== pose[k - before * STRIDE]) return false;
	return true;
}

/** `scale`: pixels of the canvas in one of the picture. */
export function draw(ctx: CanvasRenderingContext2D, pose: Pose, scale: number) {
	ctx.setTransform(scale, 0, 0, scale, 0, 0);
	ctx.clearRect(0, 0, WIDTH, HEIGHT);
	let colour = '';
	for (let shape = 0; shape < SHAPES; shape++) {
		const i = shape * STRIDE;
		const [w, h, opacity] = [pose[i + 2], pose[i + 3], pose[i + 8]];
		if (opacity < 0.01 || w < 0.2 || h < 0.2) continue;
		// many bars are one note, and seven layers one wave: drawn once, or round corners turn into steps
		if (
			isBar(shape) &&
			(covers(pose, shape, 1) || (isBar(shape - COLUMNS) && covers(pose, shape, COLUMNS)))
		)
			continue;
		const next = `rgb(${Math.round(pose[i + 5])} ${Math.round(pose[i + 6])} ${Math.round(pose[i + 7])})`;
		if (next !== colour) ctx.fillStyle = ctx.strokeStyle = colour = next;
		ctx.globalAlpha = Math.min(1, opacity);
		const [x, y] = [pose[i] - w / 2, pose[i + 1] - h / 2];
		if (pose[i + 4] < 0) {
			shape = line(ctx, pose, shape);
			continue;
		}
		const radius = Math.min(pose[i + 4], w / 2, h / 2);
		if (radius < 0.3) {
			ctx.fillRect(x, y, w, h);
			continue;
		}
		ctx.beginPath();
		ctx.roundRect(x, y, w, h, radius);
		if (shape === CHOSEN) {
			ctx.lineWidth = 1.5;
			ctx.stroke();
		} else ctx.fill();
	}
}
