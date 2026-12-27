// Builds `yue2-ggml`, the C++ engine's networks as a library, and puts it beside the program, into blood/out/.
//
//   bun blood/ggmlengine/build.ts [--cuda] [-j N] [-D...]
//
// `yue2` makes songs without it, but for GPUs its own shaders do not do on (blood/README.md, "When the C++ engine takes
// over"). It takes them apart, and finds their notes, only with it ("Stems and notes").
// It needs CMake and a C++ compiler, which on Windows come with Visual Studio's Build Tools, the C++ engine's source
// (git submodule update --init vendor/Ruach_Studio), and for Vulkan what the program itself needs. On a Mac it is built for
// Metal. --cuda is for NVIDIA's CUDA in place of Vulkan. What begins with -D goes to CMake.

import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';

const HERE = import.meta.dirname;
const OUT = join(HERE, '..', 'out');
const WINDOWS = process.platform === 'win32';
const MAC = process.platform === 'darwin';
const NAME = `yue2-ggml.${WINDOWS ? 'dll' : MAC ? 'dylib' : 'so'}`;

/** CMake on PATH, or on Windows the one of Visual Studio. */
function findCmake(): string | null {
	const own = Bun.which('cmake');
	if (own || !WINDOWS) return own;
	const programs = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)';
	const vswhere = join(programs, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
	if (!existsSync(vswhere)) return null;
	const found = Bun.spawnSync([
		vswhere,
		'-latest',
		'-products',
		'*',
		'-property',
		'installationPath'
	]);
	const studio = found.stdout.toString().trim().split(/\r?\n/)[0];
	const cmake = join(studio, 'Common7/IDE/CommonExtensions/Microsoft/CMake/CMake/bin/cmake.exe');
	return studio && existsSync(cmake) ? cmake : null;
}

const args = process.argv.slice(2);
const at = args.indexOf('-j');
const jobs = at < 0 ? availableParallelism() : Number(args[at + 1]);
const cuda = args.includes('--cuda');
const given = args.filter((a) => a.startsWith('-D'));
const cmake = findCmake();
if (!cmake) {
	console.error(
		`CMake is missing: install it (${WINDOWS ? 'Visual Studio’s Build Tools have it, with the C++ workload' : MAC ? 'brew install cmake' : 'Debian and Ubuntu: apt install cmake g++ spirv-headers'})`
	);
	process.exit(2);
}
if (!Number.isInteger(jobs) || jobs < 1) {
	console.error('-j takes the number of files to compile at once');
	process.exit(2);
}

const gpu = cuda ? 'cuda' : MAC ? 'metal' : 'vulkan';
const work = join(OUT, `ggml-${gpu}`);
function run(...command: string[]) {
	const { exitCode } = Bun.spawnSync([cmake!, ...command], {
		stdout: 'inherit',
		stderr: 'inherit'
	});
	if (exitCode !== 0) process.exit(exitCode || 1);
}
mkdirSync(work, { recursive: true });
run(
	...['-S', join(HERE, 'lib'), '-B', work, '-DCMAKE_BUILD_TYPE=Release'],
	...[`-DGGML_${gpu.toUpperCase()}=ON`, ...given]
);
run('--build', work, '--config', 'Release', '--target', 'yue2-ggml', '--parallel', String(jobs));
// Visual Studio puts it into a folder of the configuration's name
const made = [join(work, 'Release', NAME), join(work, NAME)].find((path) => existsSync(path));
if (!made) {
	console.error(`${NAME} was not built in ${work}`);
	process.exit(1);
}
copyFileSync(made, join(OUT, NAME));
console.log(`${NAME} is in ${OUT}`);
