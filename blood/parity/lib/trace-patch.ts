// Makes the traced ggml: a copy of the reference's, out of tree, whose Metal encoder (or, on
// Linux, Vulkan backend) writes down every call when GGML_TRACE_FILE is set. See README.md for the format.

import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

/** Part of the traced build's stamp: raise it when the patch below changes. */
export const PATCH_VERSION = 2;

type Replacement = [from: string, to: string];

const DEVICE: Replacement[] = [
	[
		`struct ggml_metal_pipeline {
    id<MTLComputePipelineState> obj;
};`,
		`struct ggml_metal_pipeline {
    id<MTLComputePipelineState> obj;
    char name[256];
};`
	],
	[
		`        res.pipeline->obj = obj;

        ggml_metal_pipelines_add(`,
		`        res.pipeline->obj = obj;
        snprintf(res.pipeline->name, 256, "%s", name);

        ggml_metal_pipelines_add(`
	],
	[
		`struct ggml_metal_encoder {
    id<MTLComputeCommandEncoder> obj;
};`,
		String.raw`struct ggml_metal_encoder {
    id<MTLComputeCommandEncoder> obj;
    char * log;
    size_t len, cap;
};

// Tracing: with GGML_TRACE_FILE set, each encoder's calls are appended to that file when it ends.
static void trace_add(struct ggml_metal_encoder * e, const char * fmt, ...) {
    if (!getenv("GGML_TRACE_FILE")) return;
    if (e->cap - e->len < 4096) { e->cap = e->cap ? 2*e->cap : 65536; e->log = realloc(e->log, e->cap); }
    va_list ap; va_start(ap, fmt);
    int n = vsnprintf(e->log + e->len, 4096, fmt, ap);
    va_end(ap);
    e->len += n < 4095 ? n : 4095;
}
void ggml_metal_trace_note(struct ggml_metal_encoder * e, const char * op, const char * name) {
    trace_add(e, "node %s %s\n", op, name);
}`
	],
	[
		`    [encoder->obj setComputePipelineState:pipeline.pipeline->obj];
`,
		String.raw`    [encoder->obj setComputePipelineState:pipeline.pipeline->obj];
    trace_add(encoder, "  pipeline %s\n", pipeline.pipeline->name);
`
	],
	[
		`    [encoder->obj setBytes:data length:size atIndex:idx];
`,
		String.raw`    [encoder->obj setBytes:data length:size atIndex:idx];
    if (getenv("GGML_TRACE_FILE")) {
        char hex[2*1024 + 1]; size_t n = size < 1024 ? size : 1024;
        for (size_t i = 0; i < n; i++) snprintf(hex + 2*i, 3, "%02x", ((const unsigned char *) data)[i]);
        hex[2*n] = 0;
        trace_add(encoder, "  bytes %d %zu %s\n", idx, size, hex);
    }
`
	],
	[
		`    [encoder->obj setBuffer:buffer.metal offset:buffer.offs atIndex:idx];
`,
		String.raw`    [encoder->obj setBuffer:buffer.metal offset:buffer.offs atIndex:idx];
    trace_add(encoder, "  buffer %d %p+%zu\n", idx, buffer.metal, buffer.offs);
`
	],
	[
		`    [encoder->obj setThreadgroupMemoryLength:size atIndex:idx];
`,
		String.raw`    [encoder->obj setThreadgroupMemoryLength:size atIndex:idx];
    trace_add(encoder, "  tgmem %d %zu\n", idx, size);
`
	],
	[
		`threadsPerThreadgroup:MTLSizeMake(tptg0, tptg1, tptg2)];
`,
		String.raw`threadsPerThreadgroup:MTLSizeMake(tptg0, tptg1, tptg2)];
    trace_add(encoder, "  dispatch %d %d %d / %d %d %d\n", tg0, tg1, tg2, tptg0, tptg1, tptg2);
`
	],
	[
		`    [encoder->obj memoryBarrierWithScope:MTLBarrierScopeBuffers];
`,
		String.raw`    [encoder->obj memoryBarrierWithScope:MTLBarrierScopeBuffers];
    trace_add(encoder, "barrier\n");
`
	],
	[
		`void ggml_metal_encoder_end_encoding(ggml_metal_encoder_t encoder) {
`,
		String.raw`void ggml_metal_encoder_end_encoding(ggml_metal_encoder_t encoder) {
    if (encoder->log) {
        static NSLock * lock; static dispatch_once_t once;
        dispatch_once(&once, ^{ lock = [NSLock new]; });
        [lock lock];
        FILE * f = fopen(getenv("GGML_TRACE_FILE"), "ab");
        fprintf(f, "encoder\n"); fwrite(encoder->log, 1, encoder->len, f); fclose(f);
        [lock unlock];
        free(encoder->log); encoder->log = NULL; encoder->len = encoder->cap = 0;
    }
`
	]
];

const OPS: Replacement[] = [
	[
		'static int ggml_metal_op_encode_impl(',
		`extern "C" void ggml_metal_trace_note(ggml_metal_encoder_t e, const char * op, const char * name);

static int ggml_metal_op_encode_impl(`
	],
	[
		String.raw`        if (ctx->debug_graph > 0) {
            GGML_LOG_DEBUG("%s: node[%5d] - %-12s %-12s %s\n"`,
		String.raw`        ggml_metal_trace_note(ctx->enc, ggml_op_desc(node), ggml_get_name(node));

        if (ctx->debug_graph > 0) {
            GGML_LOG_DEBUG("%s: node[%5d] - %-12s %-12s %s\n"`
	]
];

// ---------------------------------------------------------------- Vulkan

/** Included by the patched files: appends to GGML_TRACE_FILE. */
const VULKAN_TRACE_HEADER = String.raw`#pragma once
#include <cstdarg>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <mutex>
inline FILE * ggml_vk_trace_file() {
    static FILE * f = getenv("GGML_TRACE_FILE") ? fopen(getenv("GGML_TRACE_FILE"), "ab") : nullptr;
    return f;
}
inline void ggml_vk_trace(const char * fmt, ...) {
    FILE * f = ggml_vk_trace_file();
    if (!f) return;
    static std::mutex m;
    std::lock_guard<std::mutex> guard(m);
    va_list ap; va_start(ap, fmt); vfprintf(f, fmt, ap); va_end(ap);
    fflush(f);
}
`;

const VULKAN_TYPES: Replacement[] = [
	[
		`struct vk_pipeline_struct {
    std::string name;`,
		`struct vk_pipeline_struct {
    std::string name;
    std::string trace;`
	]
];

const VULKAN_COMMON: Replacement[] = [
	[
		`    subctx->s->buffer->buf.pushConstants(pipeline->layout,`,
		String.raw`    if (ggml_vk_trace_file()) {
        ggml_vk_trace("  pipeline %s\n", pipeline->trace.c_str());
        std::string hex;
        const unsigned char * raw = (const unsigned char *) push_constant_data(push_constants);
        for (size_t i = 0; i < push_constant_size(push_constants); i++) {
            char two[3]; snprintf(two, sizeof two, "%02x", raw[i]); hex += two;
        }
        ggml_vk_trace("  bytes 0 %zu %s\n", (size_t) push_constant_size(push_constants), hex.c_str());
        int slot = 0;
        for (const vk::DescriptorBufferInfo & info : descriptor_buffer_infos) {
            ggml_vk_trace("  buffer %d %p+%llu:%llu\n", slot++, (void *) (VkBuffer) info.buffer,
                          (unsigned long long) info.offset, (unsigned long long) info.range);
        }
        ggml_vk_trace("  dispatch %u %u %u\n", wg0, wg1, wg2);
    }
    subctx->s->buffer->buf.pushConstants(pipeline->layout,`
	]
];

const VULKAN_BACKEND: Replacement[] = [
	[
		`    GGML_ASSERT(parameter_count > 0);
    GGML_ASSERT(parameter_count <= MAX_PARAMETER_COUNT);
    GGML_ASSERT(wg_denoms[0] > 0`,
		String.raw`    if (ggml_vk_trace_file()) {
        // the shader is named by the FNV-1a hash of its SPIR-V file
        uint64_t hash = 14695981039346656037ull;
        for (size_t i = 0; i < spv_size; i++) hash = (hash ^ ((const unsigned char *) spv_data)[i]) * 1099511628211ull;
        char text[64];
        snprintf(text, sizeof text, " spv=%016llx spec=", (unsigned long long) hash);
        pipeline->trace = pipeline->name + text;
        for (size_t i = 0; i < specialization_constants.size(); i++) {
            pipeline->trace += (i ? "," : "") + std::to_string(specialization_constants[i]);
        }
        pipeline->trace += " denoms=" + std::to_string(wg_denoms[0]) + "," + std::to_string(wg_denoms[1]) + "," + std::to_string(wg_denoms[2]);
        pipeline->trace += " subgroup=" + std::to_string(required_subgroup_size) + (require_full_subgroups ? " full" : "") + (disable_robustness ? " unchecked" : "");
    }
    GGML_ASSERT(parameter_count > 0);
    GGML_ASSERT(parameter_count <= MAX_PARAMETER_COUNT);
    GGML_ASSERT(wg_denoms[0] > 0`
	],
	[
		`    const bool transfer_queue = subctx->p->q->transfer_only;
`,
		String.raw`    ggml_vk_trace("barrier\n");
    const bool transfer_queue = subctx->p->q->transfer_only;
`
	],
	[
		`    ggml_backend_vk_context * ctx = (ggml_backend_vk_context *)backend->context;

    ctx->device->diag_cgraph = nullptr;`,
		String.raw`    ggml_backend_vk_context * ctx = (ggml_backend_vk_context *)backend->context;
    ggml_vk_trace("encoder\n");

    ctx->device->diag_cgraph = nullptr;`
	],
	[
		`        bool enqueued = ggml_vk_build_graph(ctx, cgraph, i,`,
		String.raw`        ggml_vk_trace("node %s %s\n", fusion_string ? fusion_string : ggml_op_desc(cgraph->nodes[i]), cgraph->nodes[i]->name);
        bool enqueued = ggml_vk_build_graph(ctx, cgraph, i,`
	]
];

function patch(path: string, replacements: Replacement[], prefix = '') {
	let source = readFileSync(path, 'utf8');
	for (const [from, to] of replacements) {
		if (!source.includes(from)) {
			throw new Error(
				`${path}: the traced build's patch does not fit this ggml any more. Not found:\n${from}`
			);
		}
		// A function, because "$" has a meaning in a replacement string.
		source = source.replace(from, () => to);
	}
	writeFileSync(path, prefix + source);
}

/** Copies ggml from `source` to `target` (replacing it) and patches the copy. */
export function makeTracedGgml(source: string, target: string) {
	rmSync(target, { recursive: true, force: true });
	cpSync(source, target, {
		recursive: true,
		filter: (path) =>
			!['docs', 'examples', '.github'].includes(basename(path)) && !/\.md$/.test(path)
	});
	if (process.platform !== 'darwin') {
		const vulkan = join(target, 'src/ggml-vulkan');
		writeFileSync(join(vulkan, 'ggml-vulkan-trace.h'), VULKAN_TRACE_HEADER);
		const include = '#include "ggml-vulkan-trace.h"\n';
		patch(join(vulkan, 'ggml-vulkan-types.h'), VULKAN_TYPES);
		patch(join(vulkan, 'ggml-vulkan-common.h'), VULKAN_COMMON, include);
		patch(join(vulkan, 'ggml-vulkan.cpp'), VULKAN_BACKEND, include);
		return;
	}
	const metal = join(target, 'src/ggml-metal');
	patch(
		join(metal, 'ggml-metal-device.m'),
		DEVICE,
		'#include <stdarg.h>\n#include <stdio.h>\n#include <stdlib.h>\n'
	);
	patch(join(metal, 'ggml-metal-ops.cpp'), OPS);
}
