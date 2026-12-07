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

## Applied: bit-identical speed-ups (on main)

Every change below is proven bit-identical to the engine before it, not just validated against
yue2.cpp:

- `tools/webgpu-gguf/run-validate.mjs --save-outputs` / `--compare-outputs` compare every output
  of fixed inputs exactly (maxAbs 0). The inputs cover:
  - prefill, including across the 2048-token chunk;
  - 1- and 3-stream decode, both LM-head windows and sampler draws;
  - the sound tower at several T;
  - both decoders across every tile seam.
- Variants are checked too: f32 and f16x32 attention, small-tile GPUs, small VAE cores and Q8_0
  weights.
- `tools/webgpu-gguf/ui-song.mjs` makes a fixed-seed song before and after, and its score, tokens
  and WAV SHA-256 must match.
- The evidence tables are in the commit messages.

### Batch 1 (26.4 M values compared, 0 mismatches)

1. Flash attention: XOR-swizzled Q/K tiles, P·V ownership remapped, K/V prefetched a phase ahead.
2. GEMM and conv kernels: strided thread ownership removes the 8-way `Bs` bank conflict.
3. Sound tower: balanced row chunks up to 2048, and one submit per layer at large T (also avoids
   Windows' 2 s GPU timeout).
4. Kernel strings memoised, one bind-group layout cached per pipeline, uniform buffers pooled, one
   persistent readback buffer.
5. Allocation-free sampler (size-k heap, streaming passes), with draws identical to yue2.cpp's.
6. VAE: dedicated final 64→2 conv, snake `sin()` computed once per element, tiles up to 1024 frames.

### Batch 2 (135.8 M values compared across 7 configurations, 0 mismatches)

7. **Prefill:** key tiles wholly below the causal diagonal skip the per-key mask, and prefill
   chunks before the last skip the final norm, the LM head and the readback.
8. **Unread logits:** `rows = 0` is a documented "no logits" request, used on the sealing forwards.
   The final end token is fed only to set 0, which the harness proved bit-identical for set 0's
   KV and the sound tower.
9. SwiGLU on `vec4`.
10. Q8_0 at 34 B per block: int8 contiguous, then the f16 scales two to a word. That is 5.6% fewer
    weight bytes.
11. **VAE halo:** cropped block by block from a backward receptive-field pass.
12. **VAE dispatches:** one transposed-conv dispatch per block with stacked phases, a reused
    latent buffer, submits only around the heavy blocks, and each readback overlapped with the
    next tile.
13. **Decode replay:** each decode step is recorded once and replayed: explicit layouts, dynamic
    uniform offsets, bind groups made once, `writeBuffer` for ids, info and rope. The
    `--replayCheck` debug flag compares a replay with an immediate run.

**Memory notes:**

- Decoder tiles are capped at 512 frames: two ~240 MiB activation buffers. Batch 1's 1024-frame
  tiles needed ~480 MiB each, and the cropped halo makes larger tiles save little work.
- The tile core is sized from the cropped tile, so GPUs with 128 MiB buffers get 272–273-frame
  tiles instead of 153–241.
- Both changes are proven bit-identical. Captures at the default and the 128 MiB limit compare
  equal to their baselines and to each other, so the output does not depend on the tile size.
- The sound tower's scratch grew to ~180 MB with 2048-row chunks.

## Deferred (changes rounding; validate against yue2.cpp before shipping)

Item 10 below (decode record/replay) shipped in batch 2.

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
