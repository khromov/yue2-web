// Compiles the Vulkan shaders to SPIR-V with glslc, into spirv/ beside this file.
//
//   bun blood/kernels/vulkan/build.ts [--check DIR]
//
// ggml/ holds ggml's shaders, unmodified, and is compiled with the flags of ggml's own generator
// (vulkan-shaders-gen.cpp): the same compiler then gives the same bytes as in the C++ engine.
// --check compares them with the .spv files of a build of the reference. own/ holds the port's own; each
// file there starts with a line "//! NAME DEFINES..." for every shader to make of it.
//
// On Windows it also copies the headers and the import library that the engine is built with from the Vulkan SDK
// (VULKAN_SDK, which its installer sets) to blood/vulkan/sdk/, where vulkan/package.blood looks for them.

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';

const HERE = import.meta.dirname;
const OUT = join(HERE, 'spirv');
const WINDOWS = process.platform === 'win32';
const SDK = WINDOWS ? process.env.VULKAN_SDK : undefined;
const GLSLC = Bun.which('glslc') ?? (SDK && Bun.which(join(SDK, 'Bin', 'glslc.exe')));

/** Name, source, whether the optimizer runs, defines. */
type Shader = [name: string, source: string, optimize: boolean, defines: string];

// prettier-ignore
const GGML: Shader[] = [
	['add_f32_f32_f32', 'add.comp', true, 'ADD_RMS=0 A_TYPE=float B_TYPE=float D_TYPE=float FLOAT_TYPE=float'],
	['contig_cpy_f32_bf16', 'contig_copy.comp', false, 'A_TYPE=float DATA_D_BF16=1 D_TYPE=uint16_t'],
	['cpy_f32_f16', 'copy.comp', true, 'A_TYPE=float D_TYPE=float16_t'],
	['fa_mask_opt', 'flash_attn_mask_opt.comp', true, ''],
	['fa_split_k_reduce', 'flash_attn_split_k_reduce.comp', true, ''],
	['flash_attn_f32_f16_cm1', 'flash_attn_cm1.comp', false, 'ACC_TYPE=float ACC_TYPEV2=vec2 ACC_TYPEV4=vec4 COOPMAT=1 DATA_A_IQ4_NL=1 D_TYPE=float D_TYPEV4=vec4 FLOAT16=1 FLOAT_TYPE=float16_t FLOAT_TYPEV2=f16vec2 FLOAT_TYPEV4=f16vec4 FLOAT_TYPE_MAX=float16_t(65504.0) Q_TYPE=float'],
	['get_rows_q6_k_f32', 'get_rows_quant.comp', true, 'B_TYPE=int DATA_A_Q6_K=1 D_TYPE=float FLOAT_TYPE=float FLOAT_TYPEV2=vec2 TEMP_TYPE=FLOAT_TYPE'],
	['get_rows_q8_0_f32', 'get_rows_quant.comp', true, 'B_TYPE=int DATA_A_Q8_0=1 D_TYPE=float FLOAT_TYPE=float FLOAT_TYPEV2=vec2 TEMP_TYPE=FLOAT_TYPE'],
	['matmul_bf16_fp32', 'mul_mm.comp', false, 'ACC_TYPE=float ACC_TYPEV2=vec2 ACC_TYPE_VEC4=vec4 B_IS_FLOAT=1 B_TYPE=u16vec4 B_TYPEV4=bf16vec4 B_TYPE_SCALAR=uint16_t DATA_A_BF16=1 DATA_B_BF16=1 D_TYPE=float FLOAT_TYPE=float FLOAT_TYPEV2=vec2 FLOAT_TYPEV4=vec4 LOAD_VEC_A=4 LOAD_VEC_B=4 TO_FLOAT_TYPE=bf16_to_fp32'],
	['matmul_q6_k_q8_1_cm1', 'mul_mmq_cm1.comp', false, 'ACC_TYPE=float ACC_TYPEV2=vec2 ACC_TYPE_VEC4=vec4 COOPMAT=1 DATA_A_Q6_K=1 D_TYPE=float D_TYPE_VEC4=vec4 FLOAT16=1 FLOAT_TYPE=float16_t FLOAT_TYPEV2=f16vec2 FLOAT_TYPEV4=f16vec4 FLOAT_TYPEV8=f16mat2x4'],
	['matmul_q8_0_q8_1_cm1', 'mul_mmq_cm1.comp', false, 'ACC_TYPE=float ACC_TYPEV2=vec2 ACC_TYPE_VEC4=vec4 COOPMAT=1 DATA_A_Q8_0=1 D_TYPE=float D_TYPE_VEC4=vec4 FLOAT16=1 FLOAT_TYPE=float16_t FLOAT_TYPEV2=f16vec2 FLOAT_TYPEV4=f16vec4 FLOAT_TYPEV8=f16mat2x4'],
	['split_k_reduce', 'mul_mat_split_k_reduce.comp', true, ''],
	['mul_mat_vec_bf16_f32_f32_subgroup_no_shmem', 'mul_mat_vec.comp', false, 'B_TYPE=float B_TYPEV2=vec2 B_TYPEV4=vec4 DATA_A_BF16=1 D_TYPE=float FLOAT_TYPE=float FLOAT_TYPEV2=vec2 USE_SUBGROUP_ADD_NO_SHMEM=1'],
	['mul_mat_vec_q6_k_f32_f32_subgroup_no_shmem', 'mul_mat_vec_q6_k.comp', true, 'B_TYPE=float B_TYPEV2=vec2 B_TYPEV4=vec4 DATA_A_Q6_K=1 D_TYPE=float FLOAT_TYPE=float FLOAT_TYPEV2=vec2 USE_SUBGROUP_ADD_NO_SHMEM=1'],
	['mul_mat_vec_q8_0_f32_f32_subgroup_no_shmem', 'mul_mat_vec.comp', true, 'B_TYPE=float B_TYPEV2=vec2 B_TYPEV4=vec4 DATA_A_Q8_0=1 D_TYPE=float FLOAT_TYPE=float FLOAT_TYPEV2=vec2 USE_SUBGROUP_ADD_NO_SHMEM=1'],
	['mul_mat_vec_q8_0_q8_1_f32_subgroup_no_shmem', 'mul_mat_vecq.comp', true, 'ACC_TYPE=float DATA_A_Q8_0=1 D_TYPE=float FLOAT_TYPE=float FLOAT_TYPEV2=vec2 USE_SUBGROUP_ADD_NO_SHMEM=1'],
	['quantize_q8_1_x4_subgroup', 'quantize_q8_1.comp', true, 'QBLOCK_X4=1 USE_SUBGROUPS=1'],
	['rms_norm_f32_subgroup', 'rms_norm.comp', true, 'A_TYPE=float B_TYPE=float D_TYPE=float FLOAT_TYPE=float FLOAT_TYPEV2=vec2 USE_SUBGROUP_ADD=1'],
	['rms_norm_mul_rope_f32_f32_subgroup', 'rms_norm.comp', false, 'A_TYPE=float B_TYPE=float D_TYPE=float FLOAT_TYPE=float FLOAT_TYPEV2=vec2 RMS_NORM_ROPE_FUSION=1 ROPE_D_TYPE=float USE_SUBGROUP_ADD=1'],
	['set_rows_f32_f16_i64', 'copy_to_quant.comp', true, 'B_SIZE=64 B_TYPE=uvec2 DATA_A_F16=1 D_TYPE=float FLOAT_TYPE=float SET_ROWS=1 S_TYPE=float'],
	['silu_f32', 'unary.comp', true, 'A_TYPE=float D_TYPE=float OP=op_silu'],
	['snake_f32', 'snake.comp', true, 'A_TYPE=float DATA_A_F32=1 D_TYPE=float'],
	['swiglu_f32', 'swiglu.comp', true, 'A_TYPE=float D_TYPE=float']
];

function own(): Shader[] {
	const shaders: Shader[] = [];
	for (const file of readdirSync(join(HERE, 'own')).sort()) {
		if (!file.endsWith('.comp')) continue;
		for (const line of readFileSync(join(HERE, 'own', file), 'utf8').split('\n')) {
			if (!line.startsWith('//! ')) break;
			const [name, ...defines] = line.slice(4).trim().split(/\s+/);
			shaders.push([name, file, false, defines.join(' ')]);
		}
	}
	return shaders;
}

async function compile(folder: string, [name, source, optimize, defines]: Shader) {
	const command = [GLSLC!, '-fshader-stage=compute', '--target-env=vulkan1.2'];
	command.push(join(HERE, folder, source), '-o', join(OUT, `${name}.spv`));
	if (optimize) command.push('-O');
	command.push(
		...defines
			.split(' ')
			.filter(Boolean)
			.map((d) => `-D${d}`)
	);
	const child = Bun.spawn(command, { stdout: 'inherit', stderr: 'pipe' });
	const said = await new Response(child.stderr).text();
	if ((await child.exited) !== 0) throw new Error(`${name}:\n${said}`);
}

const names = process.argv.slice(2);
if (!GLSLC) {
	console.error(
		`glslc is missing: install it (${WINDOWS ? 'the Vulkan SDK from vulkan.lunarg.com has it' : 'Debian and Ubuntu: apt install glslc'})`
	);
	process.exit(2);
}
if (WINDOWS) {
	const library = SDK && join(SDK, 'Lib', 'vulkan-1.lib');
	if (!library || !existsSync(library)) {
		console.error(
			'VULKAN_SDK does not name the folder of a Vulkan SDK: install one from vulkan.lunarg.com'
		);
		process.exit(2);
	}
	const to = join(HERE, '..', '..', 'vulkan', 'sdk');
	rmSync(to, { recursive: true, force: true });
	for (const part of ['vulkan', 'vk_video'])
		cpSync(join(SDK, 'Include', part), join(to, 'include', part), { recursive: true });
	cpSync(library, join(to, 'lib', 'vulkan-1.lib'));
}
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const jobs: [string, Shader][] = [
	...GGML.map((s): [string, Shader] => ['ggml', s]),
	...own().map((s): [string, Shader] => ['own', s])
];
let next = 0;
let failed = 0;
await Promise.all(
	Array.from({ length: availableParallelism() }, async () => {
		while (next < jobs.length) {
			const [folder, shader] = jobs[next++];
			try {
				await compile(folder, shader);
			} catch (e) {
				failed++;
				console.error(String((e as Error).message));
			}
		}
	})
);
if (failed) process.exit(1);
console.log(`${jobs.length} shaders in ${OUT}`);

if (names[0] === '--check') {
	const differ = GGML.filter(
		([name]) =>
			!readFileSync(join(OUT, `${name}.spv`)).equals(readFileSync(join(names[1], `${name}.spv`)))
	);
	for (const [name] of differ) console.error(`${name} is not what the reference has`);
	if (differ.length) process.exit(1);
	console.log(`ggml's ${GGML.length} are the same as in ${names[1]}`);
}
