# WebGPU · GGUF engine: performance plan

The full catalogue of opportunities, with mechanisms, estimates, risks and prototypes, is in
[PERF_IMPROVEMENT_OPPORTUNITIES.md](../PERF_IMPROVEMENT_OPPORTUNITIES.md).

A December 2026 review by four agents (two Claude Opus, two Gemini Neon High) of
`src/lib/engines/webgpu-gguf/`. Every estimate below comes from byte, FLOP, bank and dispatch
counts against an Apple M3 (~100 GB/s, 10-core GPU), not from measurements. Time each change on a
quiet machine before you trust its gain.

## Where the time goes

- **Sound stage (NAR):** it dominates songs over ~30 s. Each of the ~48 evaluations attends over
  the AR prefix plus all T frames, so attention grows with T²: ~75% of a 3-minute song's sound
  stage and ~88% of an 8-minute one. The flash attention kernel runs at about a quarter of the
  GEMM's efficiency, for three reasons:
  - shared-memory bank conflicts;
  - exposed load latency at one workgroup per core;
  - five barriers per 32 keys.
- **Music tokens (AR decode):** effective weight traffic is 45–65 GB/s against ~100 available,
  and there are three causes:
  - unpacking Q6_K costs ~150 ALU ops per 16 weights;
  - X is re-read once per stream;
  - in decode attention each lane reads a key row 256 B from the next lane's, so few bytes of
    each cache line are used.
    On long songs the KV cache becomes 48–66% of the bytes moved.
- **Between steps (CPU):**
  - kernel source strings are rebuilt for every dispatch (113 per step);
  - a bind group and layout are created per dispatch;
  - a new readback buffer is made each step;
  - the sampler allocates ~2.4 MB per score token.

## Applied first (bit-identical; branch `perf/bit-identical`)

1. Flash attention: XOR-swizzled Q/K tiles, P·V ownership remapped, K/V prefetched a phase ahead.
2. GEMM and conv kernels: strided thread ownership removes the 8-way `Bs` bank conflict.
3. Sound tower: balanced row chunks up to 2048, and one submit per layer at large T (also avoids
   Windows' 2 s GPU timeout).
4. Kernel strings memoised, one bind-group layout cached per pipeline, uniform buffers pooled, one
   persistent readback buffer.
5. Allocation-free sampler (size-k heap, streaming passes), with draws identical to yue2.cpp's.
6. VAE: dedicated final 64→2 conv, snake `sin()` computed once per element, tiles up to 1024 frames.

## Deferred (changes rounding; validate against yue2.cpp before shipping)

| #   | Change                                                                                                                                                                        | Estimated gain                                   | Notes                                                                                        |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| 7   | New subgroup flash attention (64 rows × 64 keys, register softmax, `subgroupShuffle` P hand-off, 32 KiB)                                                                      | sound stage 2–3× on top of #1                    | Opus prototype `flash_sg64.ts` (emulated, never compiled); needs shader-f16 + subgroups ≥ 16 |
| 8   | Decode GEMV rewrite: R rows per subgroup, X loaded once, Q6_K bits permuted so 16 weights unpack in ~16 int ops + `extractBits`, scale factored per group; Q8_0 at 34 B/block | music tokens ~25–30%                             | ggml-metal `kernel_mul_mv_q6_K_f32` pattern; ~3e-7 rel. difference                           |
| 9   | Coalesced decode attention: 8–16 lanes per key, subgroup reductions, single-chunk fast path                                                                                   | −25 to −90 s of a 3-minute song's music stage    | biggest AR win for long songs; profile `attn_decode` first                                   |
| 10  | Record each decode step's dispatch list once, replay with persistent bind groups                                                                                              | rest of the ~1.5–3.5 ms per step of CPU overhead | same idea as onnxruntime-web's graph capture                                                 |
| 11  | Reuse the score stage's KV cache for the conditional music stream                                                                                                             | 2–5 s per song, both engines                     | **declined for now:** seed-for-seed parity with yue2.cpp would diverge earlier               |

Estimated outcome of 1–10 on the 3B: a 3-minute song from ~36 to ~18–20 min, a 30-second song
from ~6.5 to ~4 min.

## Rejected

- **Sampling on the GPU, and pipelining steps:** today's draw matches torch.multinomial at an
  equal seed using f64 maths that WGSL lacks, and each step depends on the token drawn.
- **f16 activations, f16 GEMM shared tiles, or an 8-bit KV cache:** they break the yue2.cpp
  tolerances (1e-4 logits, 1e-5 decoders).
- **Solver state kept on the GPU:** saves under 0.1% of a long song.
- **Fusing RMSNorm or SwiGLU into the GEMMs:** about 1% of traffic, and decode fusion measured
  slower.
- **Speculative decoding of the score:** large effort at ~0.9 temperature.
