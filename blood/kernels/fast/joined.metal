// as in the folder of ggml's kernels, where the loader starts from
#include "common.h"
#include "dequantize.h"

#include "../fast/version.h"

// ggml's arithmetic for a decode step in fewer dispatches: every operation, its order and its
// threads are those of the kernels named, so the bytes are the same. What is new is only what
// follows inside one dispatch instead of in the next. That the compiler rounds both alike is not a
// given: engine/step_joined.blood tries it on the GPU at hand before these are used.

// kernel_mul_mv_q8_0_f32 and kernel_mul_mv_q6_K_f32 for one row, and with ADD the kernel_bin_fuse that
// adds the residual, with GATE the kernel_swiglu after them: then a threadgroup, or a simdgroup, has
// a row of the first half of the matrix and the same row of the second.
enum { ADD, GATE };

struct joined_args {
    ulong nb;       // bytes from one row of weights to the next
    int k;          // weights in a row
    int rows;       // values that come out
};

static float swiglu(float x0, float x1) {
    const float silu = x0 / (1.0f + exp(-x0));
    return silu*x1;
}

#define N_ROWS 2

template <int OUT>
kernel void joined_q8_0(constant joined_args & args [[buffer(0)]], device const char * src0 [[buffer(1)]], device const char * src1 [[buffer(2)]],
        device float * dst [[buffer(3)]], threadgroup float * shmem [[threadgroup(0)]], uint3 tgpig [[threadgroup_position_in_grid]],
        ushort tiisg [[thread_index_in_simdgroup]], ushort sgitg [[simdgroup_index_in_threadgroup]]) {
    constexpr short NSG = 4;
    constexpr short NW = N_SIMDWIDTH;
    constexpr short NQ = 8;

    const int nb = args.k/QK8_0;
    const int r0 = OUT == GATE ? tgpig.x : tgpig.x*N_ROWS;

    device const float * y = (device const float *) src1;
    device const block_q8_0 * ax[N_ROWS];
    FOR_UNROLL (short row = 0; row < N_ROWS; ++row) {
        ax[row] = (device const block_q8_0 *) (src0 + (ulong) (OUT == GATE ? r0 + row*args.rows : r0 + row)*args.nb);
    }

    float sumf[N_ROWS] = { 0.f };

    const short ix = tiisg/(NW/NQ);
    const short il = tiisg%(NW/NQ);
    const int ib0 = sgitg*NQ + ix;
    float yl[NQ];
    device const float * yb = y + ib0*QK8_0 + il*NQ;

    for (int ib = ib0; ib < nb; ib += NSG*NQ) {
        for (short i = 0; i < NQ; ++i) {
            yl[i] = yb[i];
        }
        for (short row = 0; row < N_ROWS; row++) {
            device const int8_t * qs = ax[row][ib].qs + il*NQ;
            float sumq = 0.f;
            FOR_UNROLL (short i = 0; i < NQ; ++i) {
                sumq += qs[i] * yl[i];
            }
            sumf[row] += sumq*ax[row][ib].d;
        }
        yb += NSG*NQ*QK8_0;
    }

    // helper_mv_reduce_and_write
    threadgroup float * shmem_f32[N_ROWS];
    for (short row = 0; row < N_ROWS; ++row) {
        shmem_f32[row] = shmem + NW*row;
        if (sgitg == 0) {
            shmem_f32[row][tiisg] = 0.0f;
        }
        sumf[row] = simd_sum(sumf[row]);
    }
    threadgroup_barrier(mem_flags::mem_threadgroup);
    for (short row = 0; row < N_ROWS; ++row) {
        if (tiisg == 0) {
            shmem_f32[row][sgitg] = sumf[row];
        }
    }
    threadgroup_barrier(mem_flags::mem_threadgroup);
    float tot[N_ROWS];
    for (short row = 0; row < N_ROWS; ++row) tot[row] = simd_sum(shmem_f32[row][tiisg]);

    if (tiisg != 0 || sgitg != 0) return;
    if (OUT == GATE) {
        if (r0 < args.rows) dst[r0] = swiglu(tot[0], tot[1]);
    } else {
        for (short row = 0; row < N_ROWS && r0 + row < args.rows; ++row) dst[r0 + row] = dst[r0 + row] + tot[row];
    }
}

template <int OUT>
kernel void joined_q6_K(constant joined_args & args [[buffer(0)]], device const char * src0 [[buffer(1)]], device const char * src1 [[buffer(2)]],
        device float * dst [[buffer(3)]], uint3 tgpig [[threadgroup_position_in_grid]],
        ushort tiisg [[thread_index_in_simdgroup]], ushort sgitg [[simdgroup_index_in_threadgroup]]) {
    constexpr short NSG = 2;
    constexpr uint8_t kmask1 = 0x03;
    constexpr uint8_t kmask2 = 0x0C;
    constexpr uint8_t kmask3 = 0x30;
    constexpr uint8_t kmask4 = 0xC0;

    const int nb = args.k/QK_K;
    const int first_row = OUT == GATE ? tgpig.x*NSG + sgitg : (tgpig.x*NSG + sgitg)*N_ROWS;
    const ulong step = OUT == GATE ? args.rows*args.nb : args.nb;

    device const block_q6_K * x = (device const block_q6_K *) (src0 + first_row*args.nb);
    device const float     * yy = (device const float      *) src1;

    float sumf[N_ROWS] = { 0.f };
    float yl[16];

    const short tid = tiisg/2;
    const short ix  = tiisg%2;
    const short ip  = tid/8;         // 0 or 1
    const short il  = tid%8;
    const short l0  = 4*il;
    const short is  = 8*ip + l0/16;

    const short y_offset   = 128*ip + l0;
    const short q_offset_l =  64*ip + l0;
    const short q_offset_h =  32*ip + l0;

    for (int i = ix; i < nb; i += 2) {
        device const uint8_t * q1 = x[i].ql + q_offset_l;
        device const uint8_t * q2 = q1 + 32;
        device const uint8_t * qh = x[i].qh + q_offset_h;
        device const int8_t  * sc = x[i].scales + is;
        device const half    * dh = &x[i].d;

        device const float * y = yy + i * QK_K + y_offset;

        for (short l = 0; l < 4; ++l) {
            yl[4*l + 0] = y[l +  0];
            yl[4*l + 1] = y[l + 32];
            yl[4*l + 2] = y[l + 64];
            yl[4*l + 3] = y[l + 96];
        }

        for (short row = 0; row < N_ROWS; ++row) {
            float4 sums = {0.f, 0.f, 0.f, 0.f};

            FOR_UNROLL (short l = 0; l < 4; ++l) {
                sums[0] += yl[4*l + 0] * ((int8_t)((q1[l] & 0xF) | ((qh[l] & kmask1) << 4)) - 32);
                sums[1] += yl[4*l + 1] * ((int8_t)((q2[l] & 0xF) | ((qh[l] & kmask2) << 2)) - 32);
                sums[2] += yl[4*l + 2] * ((int8_t)((q1[l]  >> 4) | ((qh[l] & kmask3) << 0)) - 32);
                sums[3] += yl[4*l + 3] * ((int8_t)((q2[l]  >> 4) | ((qh[l] & kmask4) >> 2)) - 32);
            }

            sumf[row] += dh[0] * (sums[0] * sc[0] + sums[1] * sc[2] + sums[2] * sc[4] + sums[3] * sc[6]);

            q1 += step;
            q2 += step;
            qh += step;
            sc += step;
            dh += step/2;
        }
    }

    float tot[N_ROWS];
    for (short row = 0; row < N_ROWS; ++row) tot[row] = simd_sum(sumf[row]);
    if (tiisg != 0) return;
    if (OUT == GATE) {
        if (first_row < args.rows) dst[first_row] = swiglu(tot[0], tot[1]);
    } else {
        for (short row = 0; row < N_ROWS && first_row + row < args.rows; ++row) dst[first_row + row] = dst[first_row + row] + tot[row];
    }
}

template [[host_name("joined_q8_0_add")]] kernel decltype(joined_q8_0<ADD>) joined_q8_0<ADD>;
template [[host_name("joined_q8_0_gate")]] kernel decltype(joined_q8_0<GATE>) joined_q8_0<GATE>;
template [[host_name("joined_q6_K_add")]] kernel decltype(joined_q6_K<ADD>) joined_q6_K<ADD>;
template [[host_name("joined_q6_K_gate")]] kernel decltype(joined_q6_K<GATE>) joined_q6_K<GATE>;

struct split_args {
    ulong k_head, k_set;    // halves from the rows of one head of the cache to the next's, and of one set
    int x_row;              // floats from one column of queries, keys and values to the next's
    float eps, base;        // of the norm, of the rotation
    uint zero;
};

// kernel_rms_norm_mul_f32_4 with one simdgroup, kernel_rope_neox_f32 and kernel_set_rows_f32_i64_f16, for
// the 16 heads of queries, 8 of keys and 8 of values of one token a stream: a simdgroup each.
kernel void joined_heads(constant split_args & args [[buffer(0)]], device const float4 * x [[buffer(1)]], device const float4 * q_norm [[buffer(2)]],
        device const float4 * k_norm [[buffer(3)]], device const int32_t * pos [[buffer(4)]],
        device half4 * k [[buffer(5)]], device half4 * v [[buffer(6)]], device float4 * q [[buffer(7)]],
        uint2 tgpig [[threadgroup_position_in_grid]], ushort sgitg [[simdgroup_index_in_threadgroup]], ushort tiisg [[thread_index_in_simdgroup]]) {
    const int head = tgpig.x*4 + sgitg, stream = tgpig.y;
    const float4 xs = x[stream*(args.x_row/4) + head*32 + tiisg];
    if (head >= 24) {
        v[(stream*args.k_set + (head - 24)*args.k_head)/4 + pos[stream]*32 + tiisg] = (half4) xs;
        return;
    }

    float sumf = dot(xs, xs);
    sumf = simd_sum(sumf);
    const float mean  = sumf/128;
    const float scale = 1.0f/sqrt(mean + args.eps);
    const float4 f0 = head < 16 ? q_norm[tiisg] : k_norm[tiisg];
    // The compiler, which does not know that zero is zero, cannot change the order of what it holds
    // apart: here ggml rounds x times scale, and there it stores what it has
    #define ROUNDED(X) as_type<float4>(as_type<uint4>(X) ^ args.zero)
    const float4 y = ROUNDED(ROUNDED(xs*scale)*f0);

    // pair ic turns elements ic and ic + 64: the lanes 16 apart have them
    const float4 other = simd_shuffle_xor(y, 16);
    const float theta_base = (float) pos[stream];
    const float inv_ndims = -1.f/128;
    float4 r;
    FOR_UNROLL (short i = 0; i < 4; ++i) {
        const int iw = 2*(4*(tiisg%16) + i);
        const float theta = theta_base * pow(args.base, inv_ndims*iw);
        const float cos_theta = cos(theta);
        const float sin_theta = sin(theta);
        const float x0 = tiisg < 16 ? y[i] : other[i];
        const float x1 = tiisg < 16 ? other[i] : y[i];
        // x0*cos - x1*sin and x0*sin + x1*cos, with the products ggml's compiler rounds alone
        r[i] = tiisg < 16 ? fma(x0, cos_theta, -(x1*sin_theta)) : fma(x1, cos_theta, x0*sin_theta);
    }
    if (head < 16) q[(stream*16 + head)*32 + tiisg] = r;
    else k[(stream*args.k_set + (head - 16)*args.k_head)/4 + pos[stream]*32 + tiisg] = (half4) r;
}

kernel void joined_version(device int * out [[buffer(1)]], ushort tiisg [[thread_index_in_simdgroup]]) { out[tiisg] = FAST_VERSION; }
