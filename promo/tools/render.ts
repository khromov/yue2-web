/**
 * Renders the film in segments and joins them with the sound:
 * bun tools/render.ts [--size 1920] [--fps 30] [--quality 1] [--jobs 3] [--from 0] [--to 34.4] [--crf 16] [--out out/yue2-in-blood.mp4]
 * With `--only 0,5` it draws just those segments and copies the others from the film that is there.
 */
import { mkdir, rename, rm } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { CUTS, FIRST_BEAT, FPS, LENGTH } from '../src/timeline.ts';
import { openStage } from './browser.ts';

const { values: o } = parseArgs({
	args: Bun.argv.slice(2),
	options: {
		size: { type: 'string', default: '1920' },
		fps: { type: 'string', default: String(FPS) },
		quality: { type: 'string', default: '1' },
		jobs: { type: 'string', default: '3' },
		from: { type: 'string', default: '0' },
		to: { type: 'string', default: String(LENGTH) },
		crf: { type: 'string', default: '16' },
		preset: { type: 'string', default: 'slow' },
		only: { type: 'string' },
		out: { type: 'string', default: 'out/yue2-in-blood.mp4' }
	}
});
const root = new URL('../', import.meta.url).pathname;
const width = Number(o.size);
const height = Math.round((width * 9) / 16 / 2) * 2;
const fps = Number(o.fps);
const first = Math.round(Number(o.from) * fps);
const last = Math.round(Number(o.to) * fps);
const out = o.out.startsWith('/') ? o.out : root + o.out;
const parts = `${out}.parts`;
await rm(parts, { recursive: true, force: true });
await mkdir(parts, { recursive: true });

// Segments end where the film cuts, so that a new one costs no quality
const cuts = CUTS.map((t) => Math.round(t * fps));
const edges = [first, ...cuts.filter((c) => c > first && c < last), last];
const segments = edges.slice(1).map((to, i) => ({ from: edges[i], to, file: `${parts}/${i}.mp4` }));

async function ffmpeg(
	args: string[],
	input?: (write: (b: Uint8Array) => Promise<void>) => Promise<void>
) {
	const p = Bun.spawn(['ffmpeg', '-v', 'error', '-y', ...args], {
		stdin: input ? 'pipe' : 'ignore',
		stdout: 'inherit',
		stderr: 'inherit'
	});
	if (input) {
		const pipe = p.stdin!;
		await input(async (b) => {
			void pipe.write(b);
			await pipe.flush();
		});
		await pipe.end();
	}
	if (await p.exited) throw new Error(`ffmpeg failed: ${args.join(' ')}`);
}

const began = performance.now();
let done = 0;
const only = o.only?.split(',').map(Number);
const queue = segments.filter((_, i) => !only || only.includes(i));
const total = queue.reduce((n, s) => n + s.to - s.from, 0);
if (only) {
	const old =
		await Bun.$`ffprobe -v error -select_streams v -show_entries stream=width,r_frame_rate,nb_frames -of csv=p=0 ${out}`.text();
	if (old.trim() !== `${width},${fps}/1,${last - first}`)
		throw new Error(`The film that is there is of another kind (${old.trim()}): render all of it`);
	// Every segment starts with a frame that stands alone, so the old film comes apart there as it is
	await ffmpeg([
		...['-i', out, '-map', '0:v', '-c', 'copy', '-f', 'segment', '-reset_timestamps', '1'],
		...[
			'-segment_frames',
			edges
				.slice(1, -1)
				.map((e) => e - first)
				.join()
		],
		...['-segment_format', 'mp4', '-segment_format_options', `video_track_timescale=${fps * 256}`],
		`${parts}/%d.mp4`
	]);
}
async function work() {
	const stage = await openStage(width, height);
	try {
		for (let s = queue.shift(); s; s = queue.shift()) {
			const { from, to, file } = s;
			await ffmpeg(
				[
					...['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-r', String(fps)],
					...['-i', '-', '-an'],
					'-vf',
					'vflip,scale=in_range=full:out_range=tv:out_color_matrix=bt709:flags=lanczos+accurate_rnd+full_chroma_int,format=yuv420p,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
					...['-c:v', 'libx264', '-profile:v', 'high', '-preset', o.preset, '-crf', o.crf],
					...[
						'-x264-params',
						`aq-mode=3:aq-strength=0.9:deblock=-1,-1:keyint=${fps * 2}:open-gop=0`
					],
					...['-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709'],
					...['-color_range', 'tv', '-video_track_timescale', String(fps * 256), file]
				],
				async (write) => {
					for (let f = from; f < to; f++) {
						await write(await stage.frame(f / fps, Number(o.quality)));
						done++;
						if (done % 120 === 0) {
							const s = (performance.now() - began) / 1000;
							const left = (s / done) * (total - done);
							console.log(`${done}/${total} frames, ${left.toFixed(0)} s to go`);
						}
					}
				}
			);
		}
	} finally {
		await stage.close();
	}
}
await Promise.all(Array.from({ length: Math.min(Number(o.jobs), queue.length) }, work));

const list = `${parts}/list.txt`;
await Bun.write(list, segments.map((s) => `file '${s.file}'`).join('\n'));
await ffmpeg([
	...['-f', 'concat', '-safe', '0', '-i', list],
	...['-ss', String(first / fps), '-t', String((last - first) / fps), '-i', `${root}out/audio.wav`],
	...['-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '320k'],
	...['-t', String((last - first) / fps), '-movflags', '+faststart'],
	...['-metadata', 'title=YuE2 in Blood', `${parts}/film.mp4`]
]);
const count =
	await Bun.$`ffprobe -v error -count_packets -select_streams v -show_entries stream=nb_read_packets -of csv=p=0 ${parts}/film.mp4`.text();
if (Number(count) !== last - first)
	throw new Error(`The film has ${count.trim()} frames, not ${last - first}`);
await rename(`${parts}/film.mp4`, out);
await rm(parts, { recursive: true });
console.log(
	`${out}: ${last - first} frames, ${total} of them new, in ${((performance.now() - began) / 1000).toFixed(0)} s (the first beat is at ${FIRST_BEAT} s)`
);
