// Print the metadata and tensor table of a GGUF file with the engine's own parser.
//   node tools/webgpu-gguf/inspect-gguf.ts ~/yue2-models/Serveurperso/YuE2-GGUF/YuE2-3B-Q6_K.gguf [filter]
import { openSync, readSync, fstatSync } from 'node:fs';
import { parseGGUF, GGML_TYPE_NAMES } from '../../src/lib/engines/webgpu-gguf/gguf.ts';

const path = process.argv[2];
const filter = process.argv[3] ?? '';
const fd = openSync(path, 'r');
const size = fstatSync(fd).size;
const src = {
	size,
	async read(offset: number, length: number) {
		const b = new Uint8Array(length);
		readSync(fd, b, 0, length, offset);
		return b;
	}
};
const f = await parseGGUF(src);
console.log(`version ${f.version}, ${f.tensors.size} tensors, data at ${f.dataOffset}`);
for (const [k, v] of f.metadata) {
	if (Array.isArray(v)) console.log(`  ${k}: [array]`);
	else console.log(`  ${k}: ${String(v).slice(0, 400)}`);
}
const counts: Record<string, number> = {};
for (const t of f.tensors.values()) {
	const tn = GGML_TYPE_NAMES[t.type] ?? String(t.type);
	counts[tn] = (counts[tn] ?? 0) + 1;
	if (t.name.includes(filter))
		console.log(
			`${t.name.padEnd(60)} ${tn.padEnd(5)} [${t.dims.join(', ')}] @${t.offset} ${t.bytes}`
		);
}
console.log(counts);
