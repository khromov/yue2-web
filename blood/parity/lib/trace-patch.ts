// Makes the traced ggml: a copy of the reference's, out of tree, whose Metal encoder writes down
// every call when GGML_TRACE_FILE is set. See README.md for the format.

import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

/** Part of the traced build's stamp: raise it when the patch below changes. */
export const PATCH_VERSION = 1;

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
	const metal = join(target, 'src/ggml-metal');
	patch(
		join(metal, 'ggml-metal-device.m'),
		DEVICE,
		'#include <stdarg.h>\n#include <stdio.h>\n#include <stdlib.h>\n'
	);
	patch(join(metal, 'ggml-metal-ops.cpp'), OPS);
}
