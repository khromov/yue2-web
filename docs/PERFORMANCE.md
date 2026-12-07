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

## Fast mode (on by default; changes float rounding only)

Rounding-level speed-ups ship behind a **fast mode** switch. It is on by default and lives in
Pro settings, as "Faster GPU kernels". Turning it off gives the exact kernels, bit-identical to
the engine before fast mode, so a seed gives the same song as yue2.cpp / Ruach Studio.

- **Contract:** `YuE2Backend.setFastMode?` (docs/ENGINE_CONTRACT.md).
- **Request:** `GenerateRequest.fast` is stored with each take. Reusing a take made before fast
  mode keeps it exact.
- **Engine:** `Backbone.fastPaths()` reports what a device gets. Each kernel falls back to the
  exact one on devices that lack what it needs:

| PERF item                     | Fast kernel                                                                                                                                                                                                                                                                    | Needs                                                                      |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| O1 subgroup flash attention   | `ATTN_FLASH_SG64`: 64 rows × 64-key tiles, register softmax (16-lane xor butterflies), P handed over by `subgroupShuffle`, 32 KiB                                                                                                                                              | shader-f16, subgroups ≥ 16 in invocation order, 32 KiB of workgroup memory |
| O2 coalesced decode attention | `ATTN_DECODE_SG`: 16 lanes per key row (one coalesced 256 B load), subgroup max/sum, 5 barriers instead of 17                                                                                                                                                                  | subgroups ≥ 16 in invocation order                                         |
| O3 decode GEMV                | `gemvFastKernel`: R = 4 / 2 rows per lane group (1–2 / 3–4 activation rows; halved until a call has ≥ 128 workgroups; 5–8 rows keep the exact GEMV), X loaded once, the scale applied once per 16-element group; Q6_K unpacked as integers by a SWAR spread of the 2-bit highs | nothing (subgroups only choose the reduction)                              |
| O4 GEMM / conv                | FMA accumulation in k order (`tileProducts`), and a 64 × 128 GEMM tile (`GEMM_FAST`: X read from L2 half as often, all 256 threads dequantize)                                                                                                                                 | nothing                                                                    |

Fast mode is on by default, and only the Apple M3 has run these kernels. So the first time fast
mode is turned on in an engine (`setFastMode(true)`), it runs two safeguards. With fast mode off
they never run, so exact users see the engine as it was.

- **Subgroup probe:** `SUBGROUP_PROBE` checks, in error scopes, that subgroup lanes follow
  invocation order with one size. The subgroup kernels also need the adapter to report a minimum
  subgroup size of at least 16 (32 for the GEMV butterfly): a driver that picks the width per
  kernel would otherwise break the 16-lane shuffles.
- **Self-test:** `fastcheck.ts` compiles every fast variant a run can dispatch inside error
  scopes. That is ~40 pipelines: GEMV for each format, row count and R; GEMM at both tiles; the
  three conv kernels; both attention kernels. It then runs a small case of each family against
  its exact kernel, on NaN-poisoned outputs.
  - A compile error, a non-finite result or a deviation far beyond rounding turns that family
    alone back to exact: flash, decode attention, GEMV, or GEMM + conv. It logs a console
    warning (`Backbone.fastBroken`, reflected in `fastPaths()`).
  - No fast kernel runs before the test has (`Backbone.fastReady`).
- **Crash memory:** a device lost during the test (a driver crash or hang) is remembered for that
  GPU, in the worker's memory and in IndexedDB (`yue2-webgpu-gguf` / `fastcheck`). So is a test
  that started but never finished, as when the page itself died. That run fails with a message;
  the next one starts a fresh engine with fast mode off on that GPU. Bumping
  `FAST_KERNELS_VERSION` tests such GPUs again.

The fast GEMV uses `subgroupAdd` wherever the exact GEMV does, so its reduction is never slower.

**Not shipped:** the doc's new Q6_K bit layout (part of O3). It dequantized to the same values,
1,228,800 GPU values compared, 0 different. Yet changing the exact kernels' unpack code moved
their GEMM/GEMV outputs by ~1 ulp: Metal contracts the surrounding math differently. The exact
path therefore keeps its WGSL byte-identical to before; all 64 exact kernel variants were checked
by a source dump. The fast GEMV unpacks the existing layout instead, with about half of today's
integer work.

### Evidence (Apple M3, Chrome; `tools/webgpu-gguf/run-validate.mjs`)

**Fast mode off, against captures from the engine before fast mode** (`--fast 0 --compare-outputs`):

| Configuration                         | Values     | Differing |
| ------------------------------------- | ---------- | --------- |
| Default (every output, both decoders) | 41,447,811 | 0         |
| No subgroups                          | 6,503,811  | 0         |
| 24 KiB workgroup memory (small tiles) | 6,503,811  | 0         |
| `--replayCheck 1` (29 replayed steps) | 6,108,098  | 0         |

The baseline is deterministic: a second capture on the old engine compared equal to the first
(41,447,811 values).

**Fast mode on, against yue2.cpp** (`--run lm,nar,vae,rs`), exact mode for comparison:

| Check                                                | Exact                       | Fast                        |
| ---------------------------------------------------- | --------------------------- | --------------------------- |
| LM logits, 4 prefills + 4 decodes (rel. RMS)         | 4.5e-5 – 2.1e-4, argmax 8/8 | 4.5e-5 – 2.4e-4, argmax 8/8 |
| Sound tower, T = 50 / 1100 (cos)                     | 0.999996 / 0.999993         | 0.999996 / 0.999993         |
| m-a-p decoder vs yue2.cpp (F16 weights)              | rel. RMS 7.1e-4 – 4.1e-3    | the same                    |
| Both decoders vs Ruach Studio's float32, 40 excerpts | max abs 1.55e-6             | max abs 2.33e-6             |

**Fast against exact, on the same inputs** (`--compare-outputs` with fast mode on):

- logits max abs ≤ 4.5e-3 per prefill or step, and up to 4.0e-2 after a 24-step decode whose
  differences carry through the KV cache;
- sampler draws: 2 of 4,608 differ (near-ties);
- sound-tower velocities max abs ≤ 1.6e-2;
- decoders max abs ≤ 3.5e-5.

The fallbacks run and stay close:

- with no subgroups, 1 draw of 4,608 differs;
- with 24 KiB of workgroup memory, none does.

**Kernels** (`--run attention,formats,tiles`):

- **SG64:** against f64 it has the exact kernel's error, rel. RMS 3–5e-4, from f16 Q. Against
  the exact kernel the rel. RMS difference is 1.0e-5 to 7.7e-5. The cases cover partial tiles,
  both key sources, causal and unmasked.
- **Decode attention:** 0.9–3.9e-7 from the exact kernel, at lengths from 1 to 4,417 keys.
- **GEMV:** ~1e-7 relative to f64 in every weight format, the same as exact.
- **GEMM:** 8e-7 relative to f64, against 4e-7 for exact: the sequential FMA chain accumulates a
  little more rounding than four-wide dots, but stays far inside the tolerance.
- **Tiles:** the 64 × 128 and 64 × 64 fast tiles are bit-identical to each other (41.9 M outputs).

### Measured, then not adopted: skipping zero attention weights

A review for opportunities outside the list proposed skipping P·V work where every f16 weight
of a key is zero. The debug variant `ATTN_FLASH_SG64_COUNT` (`--run sparsity`) counted them on
yue2.cpp's real song state (T = 1100, prefix 1705, t = 0.2): **2.1%** of a subgroup's key steps
(2.8% of a row group's). That is about 1% of attention, far below the 10% bar.

Timings are still estimates (see the table below and PERF_IMPROVEMENT_OPPORTUNITIES.md). Measure
fast against exact with `profileOnce` / `benchDecodeAB` / `benchGemm` on a quiet machine.

## Deferred (changes rounding; validate against yue2.cpp before shipping)

Item 10 below (decode record/replay) shipped in batch 2.

| #   | Change                                                                                                                                                                                                                             | Estimated gain                                   | Notes                                                                                        |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| 7   | **In fast mode.** New subgroup flash attention (64 rows × 64 keys, register softmax, `subgroupShuffle` P hand-off, 32 KiB)                                                                                                         | sound stage 2–3× on top of #1                    | Opus prototype `flash_sg64.ts` (emulated, never compiled); needs shader-f16 + subgroups ≥ 16 |
| 8   | **In fast mode** (without the Q6_K bit permutation). Decode GEMV rewrite: R rows per subgroup, X loaded once, Q6_K bits permuted so 16 weights unpack in ~16 int ops + `extractBits`, scale factored per group; Q8_0 at 34 B/block | music tokens ~25–30%                             | ggml-metal `kernel_mul_mv_q6_K_f32` pattern; ~3e-7 rel. difference                           |
| 9   | **In fast mode** (no single-chunk path). Coalesced decode attention: 8–16 lanes per key, subgroup reductions, single-chunk fast path                                                                                               | −25 to −90 s of a 3-minute song's music stage    | biggest AR win for long songs; profile `attn_decode` first                                   |
| 10  | Record each decode step's dispatch list once, replay with persistent bind groups                                                                                                                                                   | rest of the ~1.5–3.5 ms per step of CPU overhead | same idea as onnxruntime-web's graph capture                                                 |
| 11  | Reuse the score stage's KV cache for the conditional music stream                                                                                                                                                                  | 2–5 s per song, both engines                     | **declined for now:** seed-for-seed parity with yue2.cpp would diverge earlier               |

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
