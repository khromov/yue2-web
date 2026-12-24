/**
 * Stills, for looking at the film while making it, on one sheet:
 * bun tools/still.ts --at 0,1.5,2 | --from 3 --to 3.4 --step 0.0333 [--size 960] [--columns 3] [--quality 1] [--out out/still.png]
 */
import { parseArgs } from 'node:util';
import { openStage } from './browser.ts';

const { values: o } = parseArgs({
	args: Bun.argv.slice(2),
	options: {
		at: { type: 'string' },
		from: { type: 'string' },
		to: { type: 'string' },
		step: { type: 'string', default: '0.1' },
		size: { type: 'string', default: '960' },
		columns: { type: 'string', default: '3' },
		quality: { type: 'string', default: '1' },
		out: { type: 'string', default: 'out/still.png' }
	}
});
const times = o.at
	? o.at.split(',').map(Number)
	: Array.from(
			{ length: Math.floor((Number(o.to) - Number(o.from)) / Number(o.step) + 1e-6) + 1 },
			(_, i) => Number(o.from) + i * Number(o.step)
		);
const width = Number(o.size);
const height = Math.round((width * 9) / 16 / 2) * 2;
const columns = Math.min(times.length, Number(o.columns));
const stage = await openStage(width, height);
const ffmpeg = Bun.spawn(
	[
		...['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba'],
		...['-s', `${width}x${height}`, '-r', '1', '-i', '-'],
		...['-vf', `vflip,tile=${columns}x${Math.ceil(times.length / columns)}`],
		...['-frames:v', '1', '-q:v', '2', o.out]
	],
	{ stdin: 'pipe', stdout: 'inherit', stderr: 'inherit' }
);
const began = performance.now();
try {
	for (const t of times) {
		void ffmpeg.stdin.write(await stage.frame(t, Number(o.quality)));
		await ffmpeg.stdin.flush();
	}
} catch (e) {
	await stage.close();
	throw e;
}
const each = (performance.now() - began) / times.length;
await ffmpeg.stdin.end();
await ffmpeg.exited;
await stage.close();
console.log(`${o.out}: ${times.length} stills, ${each.toFixed(0)} ms each, ${stage.gpu}`);
