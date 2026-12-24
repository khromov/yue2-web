#include <metal_stdlib>
#include <metal_tensor>
#include <MetalPerformancePrimitives/MetalPerformancePrimitives.h>
using namespace metal;
using namespace mpp::tensor_ops;

#include "../fast/version.h"

struct flash_args {
    int n_q, n_k;       // queries and keys; key and value rows up to the next multiple of 64 are read, and must be finite
    int n_head, per_kv; // query heads, and how many share a KV head
    ulong k_head;       // elements from one KV head to the next
};

// Flash attention on the matrix units: scores, weights and sums stay in registers. One simdgroup owns
// 32 queries of one head and goes through the keys 64 at a time. The hardware gives each thread rows b,
// b+8, b+16, b+24 of the scores and shares a row between threads t, t^1, t^8 and t^9; scores, weights
// and output agree on that, so a row's maximum and sum take two shuffles. `flash_layout` checks all of it
// before the kernel is used.
//
// Two things keep its speed in long songs. The queries stay in memory: they do not fit in the registers
// beside the rest, which would spill. And the simdgroups of a group wait for each other every 128 keys, so
// that they read the same keys and values while these are in the cache.
constexpr static ushort row_of(ushort i, ushort slots) { return ((i >> 2) & 1) | (i >= slots / 2 ? 2 : 0); }

constant constexpr int R = 32, C = 64, D = 128, NSG = 8, WAIT = 128;
constant constexpr auto SCORES = matmul2d_descriptor(R, C, D, false, true, false);
constant constexpr auto SUMS = matmul2d_descriptor(R, D, C, false, false, false, matmul2d_descriptor::mode::multiply_accumulate);
using QT = tensor<device half, extents<int, D, R>, tensor_inline>;
using KT = tensor<device half, extents<int, D, C>, tensor_inline>;

kernel void flash(
        constant flash_args & a [[buffer(0)]],
        device half         * q [[buffer(1)]],   // [n_q, n_head, 128], already scaled; rows up to the next multiple of 32 are read, whatever they hold
        device half         * k [[buffer(2)]],   // [kv_head, keys, 128]
        device half         * v [[buffer(3)]],
        device half         * d [[buffer(4)]],   // [n_q, n_head, 128]
        uint3 tg [[threadgroup_position_in_grid]],
        uint  sg [[simdgroup_index_in_threadgroup]]) {
    matmul2d<SCORES, execution_simdgroup> qk;
    matmul2d<SUMS, execution_simdgroup> pv;

    const int head = tg.y;
    const int iq   = (tg.x * NSG + sg) * R;
    // a simdgroup without queries still has to come to the barriers
    const bool idle = iq >= a.n_q;
    k += (head / a.per_kv) * a.k_head;
    v += (head / a.per_kv) * a.k_head;

    QT tq(q + ((long) iq * a.n_head + head) * D, extents<int, D, R>(), array<int, 2>({1, a.n_head * D}));
    auto held = qk.template get_left_input_cooperative_tensor<half, half, float>();
    auto s = qk.template get_destination_cooperative_tensor<decltype(held), KT, float>();
    auto p = pv.template get_left_input_cooperative_tensor<half, half, float>();
    auto o = pv.template get_destination_cooperative_tensor<decltype(p), KT, float>();
    const ushort ns = s.get_capacity(), no = o.get_capacity();
    #pragma clang loop unroll(full)
    for (ushort i = 0; i < no; ++i) o[i] = 0.0f;

    float4 M = -FLT_MAX / 2, S = 0.0f;
    for (int ic = 0; ic < a.n_k; ic += C) {
        if (ic % WAIT == 0) threadgroup_barrier(mem_flags::mem_none);
        if (idle) continue;
        KT tk(k + (long) ic * D, extents<int, D, C>());
        KT tv(v + (long) ic * D, extents<int, D, C>());
        qk.run(tq, tk, s);

        const int n = a.n_k - ic;
        if (n < C) {
            #pragma clang loop unroll(full)
            for (ushort i = 0; i < ns; ++i)
                if ((int) s.get_multidimensional_index(i)[0] >= n) s[i] = -INFINITY;
        }
        float4 m = M;
        #pragma clang loop unroll(full)
        for (ushort i = 0; i < ns; ++i) m[row_of(i, ns)] = max(m[row_of(i, ns)], s[i]);
        m = max(m, simd_shuffle_xor(m, 1));
        m = max(m, simd_shuffle_xor(m, 8));
        // the running maximum moves only when it grows by more than 8: e^8 fits a half
        const bool4 grew = m - M > 8.0f;
        if (any(grew)) {
            const float4 ms = select(float4(1.0f), exp(M - m), grew);
            M = select(M, m, grew);
            S *= ms;
            #pragma clang loop unroll(full)
            for (ushort i = 0; i < no; ++i) o[i] *= ms[row_of(i, no)];
        }
        #pragma clang loop unroll(full)
        for (ushort i = 0; i < ns; ++i) {
            const half e = (half) exp(s[i] - M[row_of(i, ns)]);
            p[i] = e;
            S[row_of(i, ns)] += (float) e;
        }
        pv.run(p, tv, o);
    }
    if (idle) return;

    S += simd_shuffle_xor(S, 1);
    S += simd_shuffle_xor(S, 8);
    const float4 w = 1.0f / S;
    auto h = pv.template get_destination_cooperative_tensor<decltype(p), KT, half>();
    #pragma clang loop unroll(full)
    for (ushort i = 0; i < no; ++i) h[i] = (half) (o[i] * w[row_of(i, no)]);
    auto td = tensor(d + ((long) iq * a.n_head + head) * D, dextents<int, 2>(D, a.n_q - iq), array<int, 2>({1, a.n_head * D}));
    h.store(td);
}

// Writes the version for every thread that sees the layout `row_of` and the shuffles above rely on. How a
// cooperative tensor's elements are shared out is Apple's to change with a chip or an OS.
kernel void flash_layout(device int * out [[buffer(1)]], uint lane [[thread_index_in_simdgroup]], uint lanes [[threads_per_simdgroup]]) {
    matmul2d<SCORES, execution_simdgroup> qk;
    matmul2d<SUMS, execution_simdgroup> pv;
    auto s = qk.template get_destination_cooperative_tensor<KT, KT, float>();
    auto p = pv.template get_left_input_cooperative_tensor<half, half, float>();
    auto o = pv.template get_destination_cooperative_tensor<KT, KT, float>();
    auto h = pv.template get_destination_cooperative_tensor<KT, KT, half>();
    const ushort ns = s.get_capacity(), no = o.get_capacity();
    bool ok = lanes == 32 && ns == R * C / 32 && no == R * D / 32 && p.get_capacity() == ns && h.get_capacity() == no;
    // the four threads of a group hold the same rows, and the eight groups all rows
    const int base = s.get_multidimensional_index((ushort) 0)[1];
    ok = ok && base >= 0 && base < 8 && simd_shuffle_xor(base, 1) == base && simd_shuffle_xor(base, 8) == base;
    ok = ok && simd_or(1u << (base & 31)) == 0xffu;
    // together they hold every column of each row, once
    uint2 seen[4] = { 0u, 0u, 0u, 0u };
    for (ushort i = 0; ok && i < ns; ++i) {
        const auto a = s.get_multidimensional_index(i), b = p.get_multidimensional_index(i);
        const int c = a[0];
        ok = ok && s.is_valid_element(i) && p.is_valid_element(i) && c == b[0] && a[1] == b[1];
        ok = ok && a[1] == base + 8 * row_of(i, ns) && c >= 0 && c < C;
        if (!ok) break;
        const uint bit = 1u << (c % 32);
        ok = (seen[row_of(i, ns)][c / 32] & bit) == 0;
        seen[row_of(i, ns)][c / 32] |= bit;
    }
    for (ushort r = 0; r < 4; ++r) {
        const uint2 one = popcount(seen[r]);
        uint2 all_of = seen[r] | simd_shuffle_xor(seen[r], 1);
        all_of |= simd_shuffle_xor(all_of, 8);
        ok = ok && one.x + one.y == C / 4 && all(all_of == 0xffffffffu);
    }
    for (ushort i = 0; ok && i < no; ++i) {
        const auto a = o.get_multidimensional_index(i), b = h.get_multidimensional_index(i);
        ok = ok && o.is_valid_element(i) && h.is_valid_element(i) && a[0] == b[0] && a[1] == b[1] && a[1] == base + 8 * row_of(i, no);
    }
    out[lane] = simd_all(ok) ? FAST_VERSION : 0;
}
