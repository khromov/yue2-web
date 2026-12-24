#include <metal_stdlib>
using namespace metal;

#include "../fast/version.h"

// The sound tower's work between its matrix products.

struct norm_args { int rows, width; float eps; };

// y = x / rms(x) * w for each row, rounded to half for the matrix units
kernel void norm_half(constant norm_args & a [[buffer(0)]], device const float4 * x [[buffer(1)]], device const float4 * w [[buffer(2)]],
        device half4 * y [[buffer(3)]], uint row [[threadgroup_position_in_grid]], ushort lane [[thread_position_in_threadgroup]],
        ushort lanes [[threads_per_threadgroup]], ushort simd_lane [[thread_index_in_simdgroup]], ushort sg [[simdgroup_index_in_threadgroup]],
        ushort sgs [[simdgroups_per_threadgroup]], threadgroup float * sums [[threadgroup(0)]]) {
    const int n = a.width / 4;
    x += (long) row * n;
    y += (long) row * n;
    float sum = 0.0f;
    for (int i = lane; i < n; i += lanes) sum += dot(x[i], x[i]);
    sums[sg] = simd_sum(sum);
    threadgroup_barrier(mem_flags::mem_threadgroup);
    sum = 0.0f;
    for (ushort i = 0; i < sgs; ++i) sum += sums[i];
    const float scale = 1.0f / sqrt(sum / a.width + a.eps);
    for (int i = lane; i < n; i += lanes) y[i] = (half4) (x[i] * scale * w[i]);
}

struct turn_args { int first; float base; };

// Cosine and sine of the rotation of row `first + row` for each of 64 pairs. The expression is
// ggml's, rounding included: the cached keys of the music tower were turned by the same angles.
kernel void turns(constant turn_args & a [[buffer(0)]], device float2 * out [[buffer(1)]],
        uint row [[threadgroup_position_in_grid]], ushort lane [[thread_position_in_threadgroup]]) {
    const float theta_base = (float) (a.first + (int) row);
    const float inv_ndims = -1.f/128;
    const float theta = theta_base * pow(a.base, inv_ndims*(2*lane));
    out[row * 64 + lane] = float2(cos(theta), sin(theta));
}

struct heads_args {
    int rows, n_q, n_kv;      // rows of the block, query heads, KV heads
    int first;                // the cache row the block's first key lands in
    int tail;                 // cache rows after the last one to clear: the attention reads whole tiles
    ulong k_head;             // elements from one KV head to the next
    float eps, scale;         // of the norm; 1 / sqrt(128), folded into the queries
};

// Splits [rows, (n_q + 2 n_kv) * 128] into queries, keys and values: queries and keys get their
// RMS norm and their rotation, and keys and values go straight to their rows of the cache.
// One simdgroup per head and row: lane i holds elements i, i+32 (cosine half) and i+64, i+96.
kernel void split_heads(constant heads_args & a [[buffer(0)]], device const half * x [[buffer(1)]], device const float * q_norm [[buffer(2)]],
        device const float * k_norm [[buffer(3)]], device const float2 * turn [[buffer(4)]],   // [rows, 64] cosine and sine
        device half * q [[buffer(5)]], device half * k [[buffer(6)]], device half * v [[buffer(7)]],
        uint2 tg [[threadgroup_position_in_grid]], ushort sg [[simdgroup_index_in_threadgroup]], ushort lane [[thread_index_in_simdgroup]]) {
    const int row = tg.y, slot = tg.x * 4 + sg;
    if (slot >= a.n_q + 2 * a.n_kv) return;
    x += (long) row * (a.n_q + 2 * a.n_kv) * 128 + slot * 128;
    if (slot >= a.n_q + a.n_kv) {
        v += (slot - a.n_q - a.n_kv) * a.k_head + (long) (a.first + row) * 128;
        for (ushort i = lane; i < 128; i += 32) v[i] = x[i];
        if (row == a.rows - 1)
            for (int i = 128 + lane; i < (a.tail + 1) * 128; i += 32) v[i] = 0.0h;
        return;
    }
    const float4 e = float4(x[lane], x[lane + 32], x[lane + 64], x[lane + 96]);
    const float scale = 1.0f / sqrt(simd_sum(dot(e, e)) / 128.0f + a.eps);
    const bool query = slot < a.n_q;
    device const float * g = query ? q_norm : k_norm;
    const float4 n = e * scale * float4(g[lane], g[lane + 32], g[lane + 64], g[lane + 96]);
    turn += (long) row * 64;
    const float2 c0 = turn[lane], c1 = turn[lane + 32];
    float4 r = float4(n.x * c0.x - n.z * c0.y, n.y * c1.x - n.w * c1.y, n.x * c0.y + n.z * c0.x, n.y * c1.y + n.w * c1.x);
    device half * out;
    if (query) {
        r *= a.scale;
        out = q + ((long) row * a.n_q + slot) * 128;
    } else {
        out = k + (slot - a.n_q) * a.k_head + (long) (a.first + row) * 128;
    }
    out[lane] = r.x; out[lane + 32] = r.y; out[lane + 64] = r.z; out[lane + 96] = r.w;
    if (!query && row == a.rows - 1)
        for (int i = 128 + lane; i < (a.tail + 1) * 128; i += 32) out[i] = 0.0h;
}

kernel void sound_version(device int * out [[buffer(1)]], uint lane [[thread_index_in_simdgroup]]) { out[lane] = FAST_VERSION; }
