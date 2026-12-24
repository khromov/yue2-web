#include "common.h"
#include "../fast/version.h"

// The input of the decoder's convolutions, without ggml's im2col: that lays the input out as a matrix,
// a column for every output sample, with a threadgroup for every sample and channel. Both kernels here
// give the bits of ggml's way, so exact mode uses them too (engine/decoder_ops.blood).

// Samples the convolution's window spans, not counting the ones that dilation skips.
constant int WINDOW [[function_constant(0)]];

// Channel `c` of the input is `length` samples from `c * stride` on. Output sample `row` starts reading
// `row + shift` samples in. `cols` is for decoder_conv alone.
struct conv_args { int length, stride, channels, dilation, shift, rows, cols; };

// What im2col puts in column `row` at sample `k` of channel `c`: zeros around the input.
static inline float unfolded(constant conv_args & a, device const float * x, int row, int c, int k) {
    const int at = row + a.shift + k * a.dilation;
    return at >= 0 && at < a.length ? x[(long) c * a.stride + at] : 0.0f;
}

// im2col with a thread, not a threadgroup, for a row and channel.
kernel void decoder_unfold(constant conv_args & a [[buffer(0)]], device const float * x [[buffer(1)]], device float * to [[buffer(2)]],
        uint2 at [[thread_position_in_grid]]) {
    const int c = at.x, row = at.y;
    if (c >= a.channels || row >= a.rows) return;
    to += ((long) row * a.channels + c) * WINDOW;
    for (int k = 0; k < WINDOW; ++k) to[k] = unfolded(a, x, row, c, k);
}

#ifdef GGML_METAL_HAS_TENSOR
// ggml's kernel_mul_mm for the matrix units (mul_mm.metal), step by step, but for where the rows of its
// first matrix come from: each value is read where the input has it. `w` is the second matrix, a row of
// weights for every output channel. It must not write over its input.
kernel void decoder_conv(constant conv_args & a [[buffer(0)]], device const float * x [[buffer(1)]], device float * w [[buffer(2)]],
        device float * to [[buffer(3)]], threadgroup half * tile [[threadgroup(0)]], uint3 tg [[threadgroup_position_in_grid]],
        ushort thread_index [[thread_index_in_threadgroup]]) {
    constexpr int NRB = SZ_SIMDGROUP * N_MM_BLOCK_X * N_MM_SIMD_GROUP_X;
    constexpr int NRA = SZ_SIMDGROUP * N_MM_BLOCK_Y * N_MM_SIMD_GROUP_Y;
    constexpr int THREADS = N_SIMDWIDTH * N_MM_SIMD_GROUP_X * N_MM_SIMD_GROUP_Y;
    static_assert(NRA == 64 && NRB == 128 && THREADS == 128 && N_MM_NK_TOTAL == 32, "decoder_ops.blood dispatches other tiles");

    const int K = WINDOW * a.channels, M = a.rows, N = a.cols;
    const int ra = tg.y * NRA, rb = tg.x * NRB;

    auto tA = tensor(tile, dextents<int32_t, 2>(N_MM_NK_TOTAL, NRA));
    auto tB = tensor(w, dextents<int32_t, 2>(K, N), array<int, 2>({1, K}));
    mpp::tensor_ops::matmul2d<
        mpp::tensor_ops::matmul2d_descriptor(NRB, NRA, static_cast<int>(dynamic_extent), false, true, true,
            mpp::tensor_ops::matmul2d_descriptor::mode::multiply_accumulate),
        execution_simdgroups<N_MM_SIMD_GROUP_X * N_MM_SIMD_GROUP_Y>> mm;
    auto cT = mm.get_destination_cooperative_tensor<decltype(tB), decltype(tA), float>();

    for (int from = 0; from < K; from += N_MM_NK_TOTAL) {
        for (int work = thread_index; work < NRA * N_MM_NK; work += THREADS) {
            const int row = work / N_MM_NK;
            const int first = from + work % N_MM_NK * 16;
            threadgroup half * out = tile + row * N_MM_NK_TOTAL + work % N_MM_NK * 16;
            int c = first / WINDOW, k = first % WINDOW;
            for (int i = 0; i < 16; ++i) {
                out[i] = ra + row < M && first + i < K ? (half) unfolded(a, x, ra + row, c, k) : (half) 0;
                if (++k == WINDOW) { k = 0; ++c; }
            }
        }
        threadgroup_barrier(mem_flags::mem_threadgroup);

        const int width = min(N_MM_NK_TOTAL, K - from);
        auto tAv = tensor(tile, dextents<int32_t, 2>(width, NRA), array<int, 2>({1, N_MM_NK_TOTAL}));
        auto tBv = tensor(w + from + (long) rb * K, dextents<int32_t, 2>(width, N - rb), array<int, 2>({1, K}));
        mm.run(tBv, tAv, cT);
        threadgroup_barrier(mem_flags::mem_threadgroup);
    }

    auto tD = tensor(to + (long) rb * M + ra, dextents<int32_t, 2>(min(NRA, M - ra), min(NRB, N - rb)), array<int, 2>({1, M}));
    cT.store(tD);
}
#endif

kernel void decoder_version(device int * out [[buffer(1)]]) { *out = FAST_VERSION; }
