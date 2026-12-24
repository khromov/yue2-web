/**
 * Measures flashing against WCAG 2.3.1 and ITU-R BT.1702: no more than 3 flashes in any second.
 * bun tools/flash.ts [out/yue2-in-blood.mp4]
 *
 * A flash is a pair of opposing changes over a quarter or more of an area: of relative luminance by a tenth or
 * more, or of saturated red by 20 on the scale of WCAG. As EA's IRIS does it, an area's change from one frame to
 * the next is the mean over the pixels that change its prevailing way, added up for as long as that way
 * holds. Here that way must outweigh the other two to one: what moves through the picture brightens about as
 * much as it darkens and is no flash, what goes bright or dark together is. The areas are the whole picture
 * (BT.1702) and every window a third of it wide and high (WCAG's small field near the eye).
 */
const file = Bun.argv[2] ?? new URL('../out/yue2-in-blood.mp4', import.meta.url).pathname;
const W = 96;
const H = 54;
const AREAS = { 'whole picture': 1, 'a ninth of it': 3 };
const STEP = 4;
const LIMIT = 3;

const rate = (
	await Bun.$`ffprobe -v error -select_streams v -show_entries stream=r_frame_rate -of csv=p=0 ${file}`.text()
).split('/');
const fps = Number(rate[0]) / Number(rate[1]);
const raw = new Uint8Array(
	await Bun.$`ffmpeg -v error -i ${file} -vf scale=${W}:${H}:flags=area:in_color_matrix=bt709:in_range=tv,format=rgb24 -f rawvideo -`
		.quiet()
		.arrayBuffer()
);
const size = W * H * 3;
const frames = raw.length / size;
const linear = Float64Array.from({ length: 256 }, (_, v) =>
	v <= 10 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4
);

const kinds = {
	light: {
		need: 0.1,
		of: (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b
	},
	red: {
		need: 20,
		of: (r: number, g: number, b: number) =>
			r / Math.max(1e-6, r + g + b) >= 0.8 ? Math.max(0, r - g - b) * 320 : 0
	}
};
let bad = false;
for (const [area, part] of Object.entries(AREAS))
	for (const [name, { need, of }] of Object.entries(kinds)) {
		const [WIDE, HIGH] = [W / part, H / part];
		const picture = (f: number) =>
			Float64Array.from({ length: W * H }, (_, i) => {
				const p = f * size + i * 3;
				return of(linear[raw[p]], linear[raw[p + 1]], linear[raw[p + 2]]);
			});
		const windows: { x: number; y: number; sum: number; last: number; turns: number[] }[] = [];
		for (let y = 0; y + HIGH <= H; y += STEP)
			for (let x = 0; x + WIDE <= W; x += STEP) windows.push({ x, y, sum: 0, last: 0, turns: [] });
		let before = picture(0);
		for (let f = 1; f < frames; f++) {
			const now = picture(f);
			for (const w of windows) {
				const up = { n: 0, sum: 0 };
				const down = { n: 0, sum: 0 };
				for (let y = w.y; y < w.y + HIGH; y++)
					for (let x = w.x; x < w.x + WIDE; x++) {
						const d = now[y * W + x] - before[y * W + x];
						if (Math.abs(d) < need / 50) continue;
						const side = d > 0 ? up : down;
						side.n++;
						side.sum += d;
					}
				const most = up.sum > -down.sum ? up : down;
				const least = most === up ? down : up;
				// Movement brightens about as much as it darkens; only what clearly goes one way is a change
				const clear = Math.abs(most.sum) >= 2 * Math.abs(least.sum);
				const change = clear && most.n >= 0.25 * WIDE * HIGH ? most.sum / most.n : 0;
				if (!change) continue;
				w.sum = Math.sign(change) === Math.sign(w.sum) ? w.sum + change : change;
				if (Math.abs(w.sum) >= need && Math.sign(w.sum) !== w.last) {
					w.last = Math.sign(w.sum);
					w.turns.push(f / fps);
				}
			}
			before = now;
		}
		// For each second, the flashes of the window that has the most of them
		const found = windows
			.flatMap(({ x, y, turns }) =>
				turns.map((t) => ({
					flashes: turns.filter((u) => u >= t && u < t + 1).length / 2,
					t,
					place: `${Math.round((100 * x) / W)}% across, ${Math.round((100 * y) / H)}% down`
				}))
			)
			.sort((a, b) => b.flashes - a.flashes || a.t - b.t);
		const top = found[0]?.flashes ?? 0;
		bad ||= top > LIMIT;
		console.log(`${area}, ${name}: at most ${top} flashes in a second (the limit is ${LIMIT})`);
		const seen: number[] = [];
		for (const w of found) {
			if (w.flashes < Math.max(2, top - 1) || seen.some((t) => Math.abs(t - w.t) < 1)) continue;
			seen.push(w.t);
			console.log(`  ${w.flashes} from ${w.t.toFixed(2)} s, ${w.place}`);
		}
	}
if (bad) process.exit(1);
