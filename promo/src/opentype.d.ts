declare module 'opentype.js' {
	type Command = {
		type: 'M' | 'L' | 'C' | 'Q' | 'Z';
		x: number;
		y: number;
		x1: number;
		y1: number;
		x2: number;
		y2: number;
	};
	export type Font = {
		getPath(text: string, x: number, y: number, size: number): { commands: Command[] };
	};
	export function parse(data: ArrayBuffer): Font;
}
