#include "common.h"
#include "dequantize.h"
#include "../fast/version.h"

// Weights as half, the form the matrix units want them in. ggml's matrix kernel makes the same
// values from the same blocks, again for every product.
struct widen_args { int rows, width; ulong row_bytes; };

template <typename block_q, short nl, void (*dequantize)(device const block_q *, short, thread half4x4 &)>
kernel void widen(constant widen_args & a [[buffer(0)]], device const char * x [[buffer(1)]], device half4x4 * y [[buffer(2)]],
        uint2 at [[thread_position_in_grid]]) {
    const int n = a.width / 16;
    if ((int) at.x >= n || (int) at.y >= a.rows) return;
    half4x4 r;
    dequantize((device const block_q *) (x + at.y * a.row_bytes) + at.x / nl, at.x % nl, r);
    y[(long) at.y * n + at.x] = r;
}
template [[host_name("widen_q8_0")]] kernel void widen<block_q8_0, 2, dequantize_q8_0>(constant widen_args &, device const char *, device half4x4 *, uint2);
template [[host_name("widen_q6_K")]] kernel void widen<block_q6_K, QK_NL, dequantize_q6_K>(constant widen_args &, device const char *, device half4x4 *, uint2);

kernel void widen_version(device int * out [[buffer(1)]], uint lane [[thread_index_in_simdgroup]]) { out[lane] = FAST_VERSION; }
