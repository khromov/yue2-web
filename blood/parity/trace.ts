// Shows and compares dispatch traces.
//
//   bun blood/parity/trace.ts summary FILE
//   bun blood/parity/trace.ts show FILE [--from N] [--count N] [--pipeline TEXT] [--node TEXT]
//   bun blood/parity/trace.ts diff WANT GOT [--offsets] [--max N]

import { existsSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { KERNEL_HEADER, main, PUSH_CONSTANTS_HEADER, UserError } from './lib/config.ts';
import {
	align,
	decodeArgs,
	differences,
	parsePushConstants,
	parseStructs,
	pipelineKey,
	readTrace,
	type Dispatch
} from './lib/trace.ts';

const USAGE = `bun blood/parity/trace.ts summary FILE
bun blood/parity/trace.ts show FILE [--from N] [--count N] [--pipeline TEXT] [--node TEXT]
bun blood/parity/trace.ts diff WANT GOT [--offsets] [--max N]`;

await main(async () => {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: {
			from: { type: 'string', default: '0' },
			count: { type: 'string', default: '20' },
			pipeline: { type: 'string', default: '' },
			node: { type: 'string', default: '' },
			offsets: { type: 'boolean' },
			max: { type: 'string', default: '10' }
		}
	});
	const structs = new Map([
		...parseStructs(readFileSync(KERNEL_HEADER, 'utf8')),
		// The submodule may not be there. Without it these arguments are shown as numbers alone.
		...(existsSync(PUSH_CONSTANTS_HEADER)
			? parsePushConstants(readFileSync(PUSH_CONSTANTS_HEADER, 'utf8'))
			: [])
	]);
	const [command, first, second] = positionals;
	const title = (d: Dispatch) => `#${d.index} ${d.node}`;

	if (command === 'summary' && first) {
		const trace = readTrace(first);
		const counts = new Map<string, number>();
		for (const d of trace) counts.set(d.pipeline, (counts.get(d.pipeline) ?? 0) + 1);
		for (const [name, n] of [...counts].sort((a, b) => b[1] - a[1])) {
			console.log(`${String(n).padStart(6)}  ${name}`);
		}
		const encoders = new Set(trace.map((d) => d.encoder)).size;
		const barriers = trace.filter((d) => d.barrier).length;
		console.log(`${trace.length} dispatches, ${barriers} barriers, ${encoders} encoders`);
		return 0;
	}

	if (command === 'show' && first) {
		const all = readTrace(first).filter(
			(d) =>
				d.index >= Number(values.from) &&
				d.pipeline.includes(values.pipeline) &&
				d.node.includes(values.node)
		);
		for (const d of all.slice(0, Number(values.count))) {
			console.log(`${title(d)}${d.barrier ? '  (after a barrier)' : ''}`);
			console.log(`    ${d.pipeline}`);
			for (const { index, size, hex } of d.bytes) {
				const args = decodeArgs(d.pipeline, size, hex, structs);
				console.log(`    bytes ${index}: ${args.map(([k, v]) => `${k}=${v}`).join(' ')}`);
			}
			const buffers = d.buffers.map(
				(b) => `${b.index}=${b.buffer}+${b.offset}${b.range === undefined ? '' : `:${b.range}`}`
			);
			console.log(`    buffers: ${buffers.join(' ')}`);
			for (const [i, n] of d.threadgroupMemory) console.log(`    threadgroup memory ${i}: ${n}`);
			console.log(`    dispatch ${d.size}`);
		}
		const left = all.length - Number(values.count);
		if (left > 0) console.log(`... and ${left} more: --from, --count`);
		return 0;
	}

	if (command === 'diff' && first && second) {
		const [want, got] = [readTrace(first), readTrace(second)];
		const max = Number(values.max);
		let bad = 0;
		let barriers = 0;
		const report = (lines: string[]) => {
			if (bad++ < max) console.log(lines.join('\n'));
		};
		for (const [a, b] of align(want, got, (d) => pipelineKey(d.pipeline))) {
			if (a && b) {
				const lines = differences(a, b, structs, { offsets: values.offsets });
				if (lines.length) {
					report([`${title(a)} | ${title(b)}: ${a.pipeline}`, ...lines.map((l) => `    ${l}`)]);
				}
				if (a.barrier !== b.barrier) barriers++;
			} else if (a) report([`${title(a)}: missing in ${second}`, `    ${a.pipeline}`]);
			else if (b) report([`${title(b)}: only in ${second}`, `    ${b.pipeline}`]);
		}
		if (bad > max) console.log(`... and ${bad - max} more: --max`);
		if (barriers)
			console.log(`${barriers} dispatches have a barrier before them in one trace only`);
		console.log(
			bad
				? `${bad} differences (${want.length} dispatches | ${got.length})`
				: `The same ${want.length} dispatches${values.offsets ? ', offsets and all' : ''}`
		);
		return bad ? 1 : 0;
	}
	throw new UserError(USAGE);
});
