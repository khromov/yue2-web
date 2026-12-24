#include <metal_stdlib>
#include <metal_tensor>
#include <MetalPerformancePrimitives/MetalPerformancePrimitives.h>
using namespace metal;
using namespace mpp::tensor_ops;

#include "../fast/version.h"

// Dense layers of the sound tower on the matrix units, with half operands: weights are
// dequantised to half once at load and activations are rounded to half where they are made.
// y[m, n] = x[m, k] . w[n, k]
struct dense_args { int m, n, k; };


#define TILE_M 32
#define TILE_N 64

// The nearest half, never an infinity: one would turn into NaN further on.
static half to_half(float x) { return (half) clamp(x, -65504.0f, 65504.0f); }

template <int M> struct tile {
    int im, in;
    tile(uint3 tg, uint sg) : im((tg.y * 2 + sg / 2) * M), in((tg.x * 2 + sg % 2) * TILE_N) {}
};

// The output tile's rows past the end are not stored; reading them must stay inside x, so x has
// room for a whole tile (rows rounded up to 64).
#define DENSE_SETUP(K) \
    const tile<TILE_M> t(tg, sg); \
    if (t.im >= a.m || t.in >= a.n) return; \
    constexpr auto desc = matmul2d_descriptor(TILE_M, TILE_N, K, false, true, false); \
    matmul2d<desc, execution_simdgroup> op; \
    using HT = tensor<device half, extents<int, K, 32>, tensor_inline>; \
    using WT = tensor<device half, extents<int, K, 64>, tensor_inline>; \
    HT tx(x + (long) t.im * K, extents<int, K, 32>()); \
    WT tw(w + (long) t.in * K, extents<int, K, 64>());

// y = x w, rounded to half
template <int K>
kernel void dense_half(constant dense_args & a [[buffer(0)]], device half * x [[buffer(1)]], device half * w [[buffer(2)]],
        device half * y [[buffer(3)]], uint3 tg [[threadgroup_position_in_grid]], uint sg [[simdgroup_index_in_threadgroup]]) {
    DENSE_SETUP(K)
    auto c = op.template get_destination_cooperative_tensor<HT, WT, float>();
    op.run(tx, tw, c);
    auto h = op.template get_destination_cooperative_tensor<HT, WT, half>();
    #pragma clang loop unroll(full)
    for (ushort i = 0; i < c.get_capacity(); ++i) h[i] = to_half(c[i]);
    auto ty = tensor(y + (long) t.im * a.n + t.in, dextents<int, 2>(TILE_N, min(TILE_M, a.m - t.im)), array<int, 2>({1, a.n}));
    h.store(ty);
}

// y += x w, in float: the residual stream keeps its precision
template <int K>
kernel void dense_add(constant dense_args & a [[buffer(0)]], device half * x [[buffer(1)]], device half * w [[buffer(2)]],
        device float * y [[buffer(3)]], uint3 tg [[threadgroup_position_in_grid]], uint sg [[simdgroup_index_in_threadgroup]]) {
    DENSE_SETUP(K)
    auto c = op.template get_destination_cooperative_tensor<HT, WT, float>();
    op.run(tx, tw, c);
    auto r = op.template get_destination_cooperative_tensor<HT, WT, float>();
    auto ty = tensor(y + (long) t.im * a.n + t.in, dextents<int, 2>(TILE_N, min(TILE_M, a.m - t.im)), array<int, 2>({1, a.n}));
    r.load(ty);
    #pragma clang loop unroll(full)
    for (ushort i = 0; i < c.get_capacity(); ++i) r[i] += c[i];
    r.store(ty);
}

// y = silu(x g) * (x u), where g and u are the two halves of w's rows
template <int K>
kernel void dense_swiglu(constant dense_args & a [[buffer(0)]], device half * x [[buffer(1)]], device half * w [[buffer(2)]],
        device half * y [[buffer(3)]], uint3 tg [[threadgroup_position_in_grid]], uint sg [[simdgroup_index_in_threadgroup]]) {
    DENSE_SETUP(K)
    WT tu(w + (long) (t.in + a.n) * K, extents<int, K, 64>());
    auto g = op.template get_destination_cooperative_tensor<HT, WT, float>();
    auto u = op.template get_destination_cooperative_tensor<HT, WT, float>();
    op.run(tx, tw, g);
    op.run(tx, tu, u);
    auto h = op.template get_destination_cooperative_tensor<HT, WT, half>();
    #pragma clang loop unroll(full)
    for (ushort i = 0; i < g.get_capacity(); ++i) h[i] = to_half(g[i] / (1.0f + exp(-g[i])) * u[i]);
    auto ty = tensor(y + (long) t.im * a.n + t.in, dextents<int, 2>(TILE_N, min(TILE_M, a.m - t.im)), array<int, 2>({1, a.n}));
    h.store(ty);
}

#define DENSE(K) \
    template [[host_name("dense_half_" #K)]]   kernel void dense_half<K>(constant dense_args &, device half *, device half *, device half *, uint3, uint); \
    template [[host_name("dense_add_" #K)]]    kernel void dense_add<K>(constant dense_args &, device half *, device half *, device float *, uint3, uint); \
    template [[host_name("dense_swiglu_" #K)]] kernel void dense_swiglu<K>(constant dense_args &, device half *, device half *, device half *, uint3, uint);
DENSE(2048)
DENSE(6144)

// Writes the version for every thread if float and half results of these products are shared out alike, with
// every element valid: the kernels above go from one to the other by index.
template <int K>
bool same_layout() {
    constexpr auto desc = matmul2d_descriptor(TILE_M, TILE_N, K, false, true, false);
    matmul2d<desc, execution_simdgroup> op;
    using HT = tensor<device half, extents<int, K, 32>, tensor_inline>;
    using WT = tensor<device half, extents<int, K, 64>, tensor_inline>;
    auto c = op.template get_destination_cooperative_tensor<HT, WT, float>();
    auto h = op.template get_destination_cooperative_tensor<HT, WT, half>();
    bool ok = c.get_capacity() == h.get_capacity();
    for (ushort i = 0; ok && i < c.get_capacity(); ++i) {
        const auto a = c.get_multidimensional_index(i), b = h.get_multidimensional_index(i);
        ok = c.is_valid_element(i) && h.is_valid_element(i) && a[0] == b[0] && a[1] == b[1];
    }
    return ok;
}
kernel void dense_layout(device int * out [[buffer(1)]], uint lane [[thread_index_in_simdgroup]]) {
    out[lane] = simd_all(same_layout<2048>() && same_layout<6144>()) ? FAST_VERSION : 0;
}
