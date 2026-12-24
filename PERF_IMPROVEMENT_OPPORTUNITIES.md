# Performance improvement opportunities

Speed-ups found by a performance review in December 2026: two Claude Opus and two Gemini Neon High
agents, one of each per area.

**Status:** two batches of bit-identical speed-ups to the WebGPU · GGUF engine are on main, each
proven exactly identical (see [docs/PERFORMANCE.md](docs/PERFORMANCE.md)):

- **Batch 1:** flash-attention bank conflicts and prefetch, GEMM and conv thread ownership,
  balanced sound-tower chunks, caching of kernel strings, layouts and buffers, an
  allocation-free sampler, the VAE output conv and snake reuse.
- **Batch 2:** **O5**, **O6**, **O7**, **O8**, the exact parts of **O9** (causal split, no head on
  inner chunks) and **O10** (vec4 SwiGLU), and **O11**. Their sections below are kept for
  reference and marked _done_.

- **Fast mode (batch 3):** **O1**, **O2**, **O3** (without its Q6_K bit permutation) and **O4**
  ship behind a fast-mode switch. It is on by default; turning it off restores the exact kernels,
  bit-identical to batch 2. The kernels, fallbacks and evidence are in
  [docs/PERFORMANCE.md](docs/PERFORMANCE.md#fast-mode-on-by-default-changes-float-rounding-only).
  Their sections below are marked _in fast mode_.

Everything else here still changes float rounding, or needs a pipeline or contract change.

**Caveats for every number below:**

- Estimates come from byte, FLOP, bank, register and dispatch counts against an Apple M3 (10-core
  GPU, ~100 GB/s, Chrome with shader-f16 and 32-lane subgroups). They are not measurements.
- The reviewers had no quiet machine and were asked not to benchmark.
- Prototypes were checked only with CPU emulators (index math, bank models, numerics); none was
  compiled on a GPU.
- Time each change on a quiet machine before trusting its gain (see the last section).

**Correctness bar** for anything that changes rounding, against yue2.cpp (`tools/webgpu-gguf/`):

- logits rel. RMS ~1e-4 with the same top token;
- sound-tower velocity cos ≥ 0.9999;
- decoders ≤ 1e-5 against float32 references.

## Where the time goes (3B, M3, estimated)

| Song  | Sound stage | Music tokens | Score | Decoder |
| ----- | ----------- | ------------ | ----- | ------- |
| 30 s  | ~3.5 min    | ~25 s        | ~25 s | ~2 s    |
| 3 min | ~32 min     | ~4 min       | ~25 s | ~10 s   |
| 8 min | ~2.8 h      | ~10 min      | ~25 s | ~25 s   |

- **The sound stage dominates.** Each of its ~48 evaluations attends over the AR prefix plus all T
  frames. Attention therefore grows with T² and is ~75% of a 3-minute song's sound stage and
  ~88% of an 8-minute one.
- **AR decode moves 1.2–1.6 GB of weights per step.** On long songs the f16 KV cache adds as much
  again or more: 48–66% of the bytes moved.

## Summary

Ranked by expected gain for a long song. **Exact** means the change can be made bit-identical to
today; **rounding** means it changes float rounding and needs the full yue2.cpp validation.

| #       | Opportunity                                                                           | Area                | Est. gain                                           | Numerics                   | Effort       | Found by    |
| ------- | ------------------------------------------------------------------------------------- | ------------------- | --------------------------------------------------- | -------------------------- | ------------ | ----------- |
| O1      | Subgroup flash attention (SG64) _(fast mode)_                                         | sound, prefill      | sound stage 2–3× (on top of batch 1)                | rounding (~3e-5)           | M–L          | both        |
| O2      | Coalesced decode attention _(fast mode)_                                              | music tokens        | −25 to −90 s of a 3-min song; −130 s of an 8-min    | rounding                   | S–M          | both        |
| O3      | Decode GEMV rewrite + Q6_K bit layout _(fast mode, without the layout)_               | music tokens, score | −25–30% per AR step                                 | ~3e-7                      | M            | both        |
| O4      | GEMM tile reshape / outer-product FMA / 2× occupancy _(fast mode)_                    | sound, prefill, VAE | GEMMs up to 1.7×                                    | rounding                   | M            | both        |
| O5      | Record and replay each decode step _(done)_                                           | music tokens, score | −1.5 to −3.5 ms per step (whatever caching leaves)  | exact                      | M            | both        |
| O6      | VAE: crop the halo per block _(done)_                                                 | decoder             | RS x3 −18% FLOPs; ~42% faster on 128 MiB-limit GPUs | exact                      | S            | Gemini      |
| O7      | VAE: fused transposed conv, fewer submits _(done)_                                    | decoder             | +8–15% on the decoder                               | exact                      | S            | Gemini      |
| O8      | Q8_0 at 34 B per block, aligned rows _(done)_                                         | AR, sound           | −5.6% bytes for Q8_0 users                          | exact                      | S–M          | both        |
| O9      | Prefill: subgroup softmax, causal split, no head on inner chunks _(exact parts done)_ | prefill             | prefill ~380 → ~600 tok/s                           | exact / rounding           | M            | Gemini      |
| O10     | Elementwise kernels with vectors and subgroups _(exact parts done)_                   | all                 | ~1%                                                 | rounding (reduction order) | S            | Gemini      |
| O11     | Skip LM-head work nobody reads _(done)_                                               | AR                  | small, fixed per song                               | exact                      | S            | both        |
| O12     | Speculative n-gram drafting for the score                                             | score               | score stage 1.25–1.6× on repetitive scores          | needs proof                | M            | Gemini      |
| O13     | Reuse the score's KV cache for the music stage                                        | both engines        | −2 to −5 s per song                                 | rounding                   | S            | Opus        |
| O14     | Share long common prefixes between guidance streams                                   | both engines        | small                                               | exact                      | S            | Opus        |
| O15     | Mix guidance on the GPU before the LM head                                            | AR                  | −0.3 to −1 ms per guided step                       | rounding                   | M (contract) | both        |
| O16     | Several takes in lockstep                                                             | AR                  | ~N× AR throughput per extra take                    | exact                      | M (pipeline) | Opus        |
| O17–O21 | ONNX engine items                                                                     | ONNX                | see below                                           | —                          | —            | ONNX agents |
| O22     | Skip P·V for keys whose weights are all zero _(measured: 2.1%, not adopted)_          | sound, prefill      | ~1% of attention                                    | exact / rounding           | S            | Fable       |
| O23     | Decode attention against the global max, V rows skipped _(not adopted)_               | music tokens        | unknown (needs a sparsity count)                    | rounding                   | M            | Fable       |

---

## WebGPU · GGUF engine

### O1. Subgroup flash attention for the sound tower and prefill — _in fast mode (`ATTN_FLASH_SG64`)_

- **Where:** `kernels.ts` `ATTN_FLASH_F16_64` / `ATTN_FLASH_F16`; variant choice in `model.ts`.
- **Why it's slow even after batch 1:** the kernel does about five barriers per 32 keys, runs a
  64-thread serial statistics section, and round-trips `part`/`Ps` through shared memory.
  At 32 KB per workgroup only one workgroup fits per core, so nothing hides latency.
- **Proposal (Opus):** a new `ATTN_FLASH_SG64`.
  - 64 query rows per workgroup: 32 positions × the 2 query heads that share a KV head, so K/V
    reuse under GQA is kept. Keys are processed 64 at a time.
  - Each thread owns the same 4 rows in both phases: 4 rows × 4 keys in QK, then 4 rows × 8 dims
    in P·V.
  - Row max, sum and rescale stay in registers, using 16-lane `subgroupShuffleXor` butterflies.
  - P moves from the QK owner to the P·V owner by `subgroupShuffle`, as u32 bits, so f16 subgroup
    ops aren't needed.
  - Exactly 32,768 B of shared memory, conflict-free, K/V prefetched.
  - Per 64 keys per thread: shared loads drop from ~690 to 384, barriers from 10 to 4, and the
    serial section disappears.
- **Alternative (Gemini):** keep Q in registers, use 8-lane split-D reductions and 16 KiB
  double-buffered K/V tiles. Two workgroups per core, and native `vec4<f16>` FMA in P·V for 2×
  ALU throughput. Its f16 P·V accumulation is a numerics risk with large |V|; keep P·V in f32 if
  validation objects.
- **Estimated gain:** attention 2–3× (Opus) or up to ~3.5× (Gemini). A 3-minute 3B song's sound
  stage would fall from ~32 to ~15 min with O4 and batch 1.
- **Numerics:** emulated rel. RMS against exact f64 attention is 3.2–5.6e-4, the same as today's
  kernel. The difference from today's kernel is 1.7–4.1e-5, well inside cos ≥ 0.9999. Add a
  kernel-level attention test (random Q/K/V, partial tiles, causal and unmasked) to
  `debugKernels`.
- **Portability:**
  - needs shader-f16, subgroups ≥ 16 with a linear lane layout (probe
    `subgroup_invocation_id == local_index % size` once), and 32 KB of workgroup memory;
  - gate on subgroup size ≥ 16 rather than exactly 32, so AMD wave64 qualifies;
  - fallback chain: SG64 → F16_64 → F16_32 → f32;
  - check for register spills (~110–120 live values); if it spills, use 32-key tiles.
- **Prototype:** Opus `flash_sg64.ts` / `flash_sg64.wgsl` + `emulate.mjs` (session scratch
  `perf/opus-nar/`). Gemini's split-D variant: `reference/perf/neon-nar/` (gitignored).

### O2. Coalesced decode attention — _in fast mode (`ATTN_DECODE_SG`; no single-chunk path, since prompts exceed one chunk)_

- **Where:** `kernels.ts` `ATTN_DECODE` / `ATTN_COMBINE`; dispatch in `model.ts` `arTokens`.
- **Why it's slow:** each thread walks its own 256-byte key row, so adjacent lanes read 256 B
  apart and use ~12.5% of each 128 B cache line. Each 64 KB chunk also needs ~17–28 barriers.
  The KV cache is half the bytes of a long song's music stage.
- **Proposal:**
  - 8–16 lanes per key, each loading 16 contiguous bytes, so 256 B are read in one coalesced load;
  - Q held in registers;
  - QK dot products reduced with `subgroupShuffleXor`, and chunk max and sum with
    `subgroupMax` / `subgroupAdd` (3 barriers instead of 17);
  - when there is a single chunk, write `o / l` directly and skip `ATTN_COMBINE`;
  - choose the chunk size (64/128/256) from the length and stream count.
    This is the pattern of ggml-metal's `flash_attn_ext_vec`.
- **Estimated gain:** −4 to −6 ms per 3-stream step at 1000 rows; −12 to −20 ms per step at
  ~3250 rows. That is −55 to −90 s of a 3-minute song's music stage and −130 s at ~8 min. The
  biggest AR win for long songs.
- **Measure first:** profile `attn_decode` at 4000+ rows × 3 streams. If it already reaches ~80%
  of bandwidth, the gain is small.
- **Numerics:** softmax summation order only. Add a `validateLM` case with a 4–8k prefix.
- **Portability:** the subgroup reductions need `subgroups`. The coalesced layout and
  single-chunk path are core WGSL; fall back to shared-memory reductions.

### O3. Decode GEMV rewrite with a new Q6_K bit layout — _in fast mode, without the new layout_

The layout dequantized to identical values, but changing the exact kernels' unpack code changed
how Metal compiled the surrounding math, and their outputs moved by ~1 ulp. The fast GEMV unpacks
the existing layout with a SWAR spread of the 2-bit highs instead. Parts (a) and (c) shipped; (d)
did not.

- **Where:** `kernels.ts` `gemvKernel`, `wfetch`, `repackKernel` (Q6_K and Q8_0); `model.ts`
  `mm`; `weights.ts` upload.
- **Why it's slow:**
  - Unpacking 16 Q6_K weights costs ~150 ALU ops, ~15 G ops per music step (~8.7 ms of M3 ALU).
  - Each stream re-reads X from on-chip memory: 5.9 GB per step at 1 stream, 17.7 GB at 3.
  - This explains the 1→3-stream jump: +11 ms, of which only ~2.7 ms is extra KV. It also
    explains why staging X in shared memory didn't help.
- **Proposal:**
  - **(a) Several rows per lane group:** R = 4 rows per 32-lane group at 1–2 streams, R = 2 at 3,
    with X loaded once and reused for all R rows, and 4–8 groups per workgroup. This is the
    ggml-metal `kernel_mul_mv_q6_K_f32` / `N_R0` pattern.
  - **(b) Permute the Q6_K bits at repack, still 53 words per block:**
    - A0/A1 bytes hold nibble pairs;
    - C holds the 2-bit highs with the top bit flipped;
    - 16 weights then unpack in ~16 integer ops + 16 signed `extractBits(…, 6)`, which yield
      q − 32 directly.
    - Gemini's variant: SWAR + `unpack4x8unorm`, with the f16 super-scales moved to a row tail so
      blocks are 52 words and `vec4`-aligned.
  - **(c) Factor out the block scale:** apply d·scale once per 16-element dot.
  - **(d) Optional:** fuse the input RMSNorm by accumulating Σx² from the X loads the lanes
    already make, scaled at the end. This removes 57 dispatches per step without the per-workgroup
    re-reduction that made the earlier fusion slow.
  - Relax `useSubgroups` (it requires subgroup size exactly 32 today) with an xor-shuffle
    reduction, so AMD can use subgroups.
- **Estimated gain:** ~21 → ~17 ms per step at 1 stream and ~32 → ~22 ms at 3 streams (1000
  rows). For a 3-minute song that is −30 to −45 s of music tokens and −3 to −6 s of score.
- **Numerics:** the repack reproduces ggml's dequant bit for bit (4000 random blocks, 0
  mismatches), so GEMM, embed, prefill and NAR stay bit-identical. The GEMV differs by about
  3e-7 relative per group, from the factored scale.
- **Portability:** core WGSL; subgroups optional. Tune R and the workgroup size per vendor with
  `benchDecodeAB`.
- **Prototype:**
  - Opus: `gemv-r.ts`, `q6k-layout.mjs`, `emulate-gemv-r.mjs` (scratch `perf/opus-ar/`).
  - Gemini: `q6k-q8-repack-gemv.wgsl`, `verify-prototypes.mjs` (`reference/perf/neon-ar/`).

### O4. GEMM micro-kernel: tile shape, outer products, occupancy — _in fast mode (FMA accumulation, 64 × 128 tile)_

Shipped: FMA accumulation in k order (GEMM and conv), and the 64 × 128 tile with all threads
dequantizing. Kept at one workgroup per core (27.6 KB); the 16-wide K tile for two workgroups
per core is untested.

- **Where:** `kernels.ts` `gemmKernel` (also prefill and the VAE convolutions via `convKernel`).
- **Proposals, beyond batch 1's ownership fix:**
  - **Outer-product FMA:** `fma(vec4(a.x), b, acc)` instead of `acc += vec4(dot(…))`. Today's
    form costs 5 FP ops per 4 multiply-adds without fast-math.
  - **K-major shared tiles:** `BM=64, BN=128, BK=16` in f32 is 12.4 KiB, so two workgroups fit
    per core. On `gateUp` the larger N tile reads 36% less from L2, because X is f32 and W is
    ~6.6 bits.
  - **All 256 threads dequantize B:** only 128 of 256 do today.
  - **Try 128×128 tiles** with 8×8 per thread through the existing `benchGemm` `tiles` hook
    (register risk ~130).
  - **f16 shared tiles:** only `Bs`, never `As`, and only if `validateLM` stays ≤ 1e-4.
- **Estimated gain:** GEMMs from ~1.35 to ~2.1–2.8 TFLOPS (Gemini) or 1.2–1.5× (Opus, after
  batch 1).
- **Numerics:** outer-product order is a ~1e-7 rounding change. f16 activations are out (they
  break tolerances).
- **Portability:** core WGSL for the f32 variants.

### O5. Record and replay each decode step — _done (batch 2, bit-identical)_

- **Where:** `gpu.ts` (pipelines, bind groups, uniforms, readback); `model.ts` `arTokens`.
- **Proposal:**
  - Record the decode step's dispatch list once: pipelines, bind groups, one persistent uniform
    buffer with dynamic offsets (`hasDynamicOffset: true`, offsets aligned to 256).
  - Replay it each step with only `setPipeline` / `setBindGroup` / `dispatchWorkgroups`; write
    `ids`, `info` and `rope` with `writeBuffer`.
  - Key the recording by stream count, head window, chunk count (it changes once per 128 tokens)
    and buffer generations.
  - Size the attention `part` buffer for the maximum chunk count at `kvConfigure`.
  - Optionally encode step t+1 while step t runs.
    This is the same idea as onnxruntime-web's `enableGraphCapture`.
- **Estimated gain:** whatever CPU overhead batch 1's caching leaves, of the ~1.5–3.5 ms per step
  today (more on Windows / D3D12). Replay costs ~0.3–0.6 ms.
- **Numerics:** none. Add a debug check that replayed and immediate logits match bit for bit,
  then run `validateRobust`.
- **Prototype:** Opus `decode-graph.sketch.ts`.

### O6. VAE: crop the halo block by block — _done (batch 2, bit-identical)_

- **Where:** `vae.ts` tile loop and `maxActivation`.
- **Why it's wasteful:** each tile carries the full input halo (60 latent frames for RS x3, 115,200
  samples a side) through every block. Most of it is only needed by `conv1` and the
  pre-units: by `blk5` only ±81 samples are needed.
- **Proposal:**
  - compute each block boundary's exact valid span with a backward receptive-field pass;
  - trim through `convGemm`'s existing input-base and row-count parameters (no copy kernels);
  - size buffers by the cropped spans, which also allows larger tile cores.
- **Estimated gain:**
  - RS x3 at core 512: halo overhead +23.4% → +1.5%, so 17.7% fewer decoder FLOPs;
  - RS x3 on a GPU with a 128 MiB binding limit: core 153 → 272 frames, halo +78% → ~3%, so
    ~42% faster;
  - m-a-p: ~5.5% fewer FLOPs.
- **Numerics:** exact (`maxDiff = 0` emulated on a conv + transposed-conv chain). Validate with
  `validateRS` (seams, last tile, end) and `validateVAE`.

### O7. VAE: fused transposed conv and fewer submits — _done (batch 2, bit-identical)_

- **Where:** `vae.ts` transposed-conv phases and the submit cadence.
- **Proposal:**
  - stack the s phase weights into one buffer, so each input frame writes s contiguous output
    frames in one dispatch: 23 → 6 transposed-conv dispatches per tile, no strided writes, and
    double the N parallelism on `blk4`/`blk5`;
  - reuse the latent buffer instead of creating one per tile;
  - submit only after the heavy blocks;
  - overlap a tile's readback with the next tile's work.
- **Estimated gain:** +8–15% on the decoder; the decoder is ~1% of a long song.
- **Numerics:** exact (emulated `maxDiff = 0` for strides 6/5/4/2).

### O8. Q8_0 at 34 bytes per block — _done (batch 2, bit-identical)_

- **Where:** `kernels.ts` Q8_0 repack and `wfetch`, and `rowWords`.
- **Proposal:** int8 values contiguous per row, with the f16 scales packed two per word at the
  row's end. Today a block is 36 B.
- **Estimated gain:** −5.6% of weight bytes for Q8_0 users (~1 ms per AR step); the NAR GEMMs also
  read fewer bytes.

### O9. Prefill and flash-attention extras — _causal split and no head on inner chunks done (batch 2); subgroup softmax open_

- **Subgroup softmax in the existing flash kernel:** the 8 threads per row are consecutive lanes,
  so `part` and three barriers can become `subgroupShuffleXor` (6 → 3 barriers per tile).
  Rounding-level change.
- **Causal split:** ~95% of prefill tiles lie fully below the diagonal. Run them in an unmasked
  loop and only the diagonal tile with per-key checks. Exact if the arithmetic is unchanged.
- **No LM head on inner prefill chunks:** prompts over 2048 tokens compute a head row and stall
  on a readback for every chunk. Only the last chunk needs it. Exact.
- **Estimated gain:** prefill ~380 → ~600 tok/s together with O4, about −3.5 to −5.5 s per song.

### O10. Elementwise kernels — _vec4 SwiGLU done (batch 2); subgroup reductions open_

- **`RMSNORM`:** `vec4` loads, so X is read once into registers, and `subgroupAdd` with 1 barrier
  instead of 8.
- **`QKNORM_ROPE`:** subgroup reduction; neighbour dims through `subgroupShuffleXor`; V heads (no
  norm, no RoPE) take a zero-barrier path.
- **`SWIGLU`:** `vec4`.
- **Gain:** ~1%.
- **Numerics:** RMSNorm and QK-norm reduction order changes rounding; SWIGLU vectorisation is
  exact.

### O11. Skip LM-head work nobody reads — _done (batch 2, bit-identical)_

- The "owed" sealing steps that feed the end token through the KV cache don't need logits.
- The final end-token forward is needed only for set 0, the conditional stream the NAR reads.

### O12. Speculative n-gram drafting for the score — _in fast mode, not timed yet_

Shipped as "Guessed score tokens" (docs/PERFORMANCE.md), after the Blood port's guesser: the
longest repetition instead of a 3–4-gram map, a guess kept only while the same `draw()` draws it,
and a rest when guesses don't pay. `run-validate.mjs --run guess-parity` measures the caveat below.

- **Idea:** ABC scores repeat bars, chord blocks and barlines.
  - Keep a 3–4-gram suffix map of the tokens so far.
  - On a match, draft up to 3 tokens and verify them in one 4-row causal decode pass.
  - Accept while the exact same `draw()` reproduces each draft.
  - Trim the rejected KV rows.
- **Estimated gain:** score stage 1.25–1.6× on repetitive scores; no loss otherwise.
- **Caveat:** the claimed bit-exact token stream assumes the 4-row pass computes the same logits
  as four 1-row steps. It uses a different attention path, so it is rounding-level at best.
  Prove it with `compare-e2e` before relying on it.

### O22. Skip P·V for keys whose weights are all zero — _measured, not adopted_

- **Source:** a December 2026 Fable review for opportunities outside this list.
- **Idea:** P is rounded to f16, so a weight more than ~17 nats below the row's running max is
  exactly 0. Skip the V loads and FMAs of keys whose weights are zero for a whole subgroup.
  Optionally, prime the running max with the frames' own diagonal tile so zeros appear earlier.
- **Measured:** the debug kernel `ATTN_FLASH_SG64_COUNT` (`run-validate.mjs --run sparsity`)
  counted all-zero steps on yue2.cpp's real song state (T = 1100, prefix 1705, t = 0.2): 2.1% of
  a subgroup's key steps, 2.8% of a row group's. That is ~1% of attention, so not worth a branch.

### O23. Decode attention against the global max, V rows skipped — _not adopted_

Score all of a step's keys first, then read only the V rows whose weight against the global max
is non-zero. It would cut the V half of the KV traffic by the zero fraction φ. Not adopted:

- low confidence;
- it reshapes the kernel O2 rewrote;
- the sound tower's measured sparsity above suggests φ is small.

## Pipeline and contract level (both engines)

### O13. Reuse the score stage's KV cache for the music stage

After the score stage, set 0 holds open + score + ABC_END. The conditional music prompt is exactly
that plus MUSIC_START, so only one token needs prefilling instead of ~600–1700. That saves
−2 to −5 s per song on both engines with no contract change.

**Declined for now:** yue2.cpp re-prefills, so a song made with the same seed would start
differing from yue2.cpp / Ruach Studio at a different point (rounding only).

### O14. Share long common prefixes between guidance streams

The unconditional and lyricless streams share their score tail with the conditional one. Prefill
the common prefix once and copy it with `kvCopy`. Fix `copySet` first: today it copies the whole
capacity twice through a bounce buffer. Exact.

### O15. Mix guidance on the GPU before the LM head

Compute `(1−g)·n_u + (g−gl)·n_s + gl·n_c` on the final hidden states, then run the head once for
one stream instead of three. Needs a contract method such as
`arForwardGuided(tokens, sets, coefs, row0, rows)` in both engines. Saves −0.3 to −1 ms per guided
step; rounding only.

### O16. Several takes in lockstep

Generating N variations with different seeds in one batch shares the AR weight traffic: up to 8
rows per GEMV cost about the same as one. It needs pipeline and UI support for multi-take
generation.

## ONNX Runtime Web engine

### O17. Graph capture for decode

A decode step is ~1000 small kernels, and per-op overhead dominates. `enableGraphCapture` would
remove it, but it needs static shapes and a second session that duplicates the weights (GPU
memory). The JSPI build already cut decode by 16–31% against Asyncify.

### O18. A smaller prefill chunk

At `PREFILL_CHUNK` = 512, onnxruntime's buffer cache keeps ~0.8 GB of intermediates per 7-layer
run. A chunk of 256 would halve that at an unmeasured speed cost.

### O19. Separate Hugging Face pins per tower

The app caches files by URL, and each repo has one pinned revision. So re-exporting one tower makes
returning users re-download the unchanged other one (2.4–3 GB). Pinning AR, NAR and decoders
separately avoids that on the next re-export.

### O20. Flash attention in the sound tower

onnxruntime-web's `MultiHeadAttention` never takes its flash path in this build. The chunked graphs
now bound the score memory, but a flash path or a custom op would cut the sound stage's attention
cost and memory further.

### O21. Re-measure the decoder settings

The decoder context uses `storageBufferCacheMode: 'lazyRelease'`, and the context is reopened
between stages to drop onnxruntime's buffer cache. Both fixed memory blow-ups, but their speed
cost hasn't been measured.

## Considered and rejected

- **Sampling on the GPU, and pipelining steps on that basis:** today's draw reproduces
  torch.multinomial at an equal seed using f64 maths that WGSL doesn't have. After the sampler and
  caching fixes, the gap per step is ~1 ms.
- **GPU top-k to shrink the readback:** on unified memory the 607 KB readback costs ~0.1 ms, and
  the allocation-free sampler removes the CPU cost exactly.
- **f16 activations, f16 `As` tiles, f16 QK dot products, Q8/FP8 KV cache, or 8-bit activations
  with `dot4I8Packed`:** they break the yue2.cpp tolerances. Apple also has no DP4a and runs f16
  at the f32 rate.
- **Solver state kept on the GPU (`narSolve`):** saves ~5–30 ms per evaluation, under 0.1% of a
  long song.
- **Precomputing more per-song constants:** positional, RoPE and info tables are already cached.
  The prefix K/V can't be reused across evaluations because Q changes every evaluation.
- **Fusing RMSNorm or SwiGLU into the GEMMs:** about 1% of traffic, and decode fusion measured
  slower.
- **Attention as GEMM + softmax + GEMM:** ~18 GB of score traffic per layer at T = 11,500.
- **Split-K over the prefix:** the grid already has ≥ 280 workgroups.
- **Fewer solver steps:** this changes the output.
- **Subgroup matrices:** only behind `--enable-unsafe-webgpu`, so users don't have them.

## Measuring on a quiet machine

On a quiet machine (no VMs, no other GPU work, no swap), measure these with the tools already in
`src/lib/engines/webgpu-gguf/validate.ts`, driven through `tools/webgpu-gguf/bench-all.sh`:

- `profileOnce`: per-kernel GPU time from timestamp queries;
- `benchDecodeAB`, `benchGemm`, `benchVAE`.

Measure first:

1. `arForwardBatch` at 1000 and 4000 rows with 1 and 3 streams: kernel time against wall time
   (O5), GEMV GB/s per matrix (O3), and `attn_decode` GB/s (O2).
2. One sound-tower evaluation at T = 1100 and 4500: the attention TFLOPS (O1) and GEMM TFLOPS
   (O4).
3. `benchGemm` at [1024, 2048, 12288], [1024, 6144, 2048] and [2048, 6144, 2048], against the
   small and big tiles.
