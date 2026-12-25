# WebGPU · GGUF engine: performance plan

The full catalogue of opportunities, with mechanisms, estimates, risks and prototypes, is in
[PERF_IMPROVEMENT_OPPORTUNITIES.md](../PERF_IMPROVEMENT_OPPORTUNITIES.md).

A December 2026 review by four agents (two Claude Opus, two Gemini Neon High) of
`src/lib/engines/webgpu-gguf/`. Every estimate below comes from byte, FLOP, bank and dispatch
counts against an Apple M3 (~100 GB/s, 10-core GPU), not from measurements. Time each change on a
quiet machine before you trust its gain.

## Where it stands (24 December 2026)

The same song before and after, default settings (YuE2-3B Q6_K, fast mode), seconds:

| Stage   | M5 Pro, 60 s song | Pixel 6a, 10 s song |
| ------- | ----------------- | ------------------- |
| score   | 6.2 → 4.5         | 200 → 120           |
| music   | 14.6 → 14.6       | 160 → 106           |
| sound   | 54.4 → 36.4       | 434 → 275           |
| decoder | 0.8 → 0.8         | 5.0 → 5.5           |
| song    | 80.5 → 61.0       | 867 → 572           |

The score and the music tokens are the same before and after. The Mac was idle and on mains power, two
runs of each version in turns; the phone made each song once, from 30 °C, before it had
`ATTN_FLASH_SG2`. In exact mode both devices write the same WAV as before, to the byte. The sections
below say what changed. The estimates further down are older, for an M3, and were never timed.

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

## Paced mode: one piece queued ahead (bit-identical)

Phones get the work in small pieces, so that the display gets the GPU between them. `Gpu.pace()` used
to wait for each piece before it queued the next, and the GPU stood idle for a round trip each time:
about 1.3 s of a 6.4 s evaluation of the sound tower on a Pixel 6a. Now one piece runs while the next
waits its turn, never more than two.

| Pixel 6a, YuE2-3B Q6_K, exact mode     | Before       | 128 × 64 tile | and one ahead |
| -------------------------------------- | ------------ | ------------- | ------------- |
| Sound tower, one evaluation, T = 250   | 7.33–7.40 s  | 6.38–6.45 s   | 4.56–4.61 s   |
| Prefill, 1000 tokens                   | 24.6 s       | 20.4 s        | 17.3 s        |
| Decode step, 1 / 3 streams, ~1000 rows | 197 / 309 ms | 198 / 311 ms  | 159 / 273 ms  |

The longest waits between the page's frames were the same before and after (`frames:` in the
developer page's log): 99 in 100 under 67 ms in the towers, one of about 1.4 s in the RS x3 decoder
both ways. Only this phone was tried.

**A 10 s song on that phone** (default preset, fast mode, both runs started at 30 °C): 14 min 27 s
before, 9 min 32 s with the tile, the queue, the table below and guessed score tokens, with the same
score and music tokens. In exact mode, both runs on a warm phone: 13 min 6 s and 11 min 45 s, the same
WAV to the byte. A phone that never waits gets hotter and slows down, so whole songs gain less than
single evaluations.

## Fast mode (on by default; changes float rounding only)

Rounding-level speed-ups ship behind a **fast mode** switch. It is on by default and lives in
Pro settings, as "Faster GPU kernels". On a GPU nobody has timed it changes nothing (below). Turning it off gives the exact kernels, bit-identical to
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

### Only where it was timed (`fastprofile.ts`)

A fast kernel gives up bit-identity, so it runs only where it was timed against the exact one on
that kind of GPU and won. `fastprofile.ts` is that table, by the adapter's vendor and architecture;
`run-validate.mjs --kernels all` runs every fast kernel to take new timings. A GPU without a row
(NVIDIA, AMD, Intel, Qualcomm, other Arm GPUs) computes what exact mode does, and guesses no score
tokens, whatever the switch says: some of them would gain from fast kernels, and need timing. A check that timed the
kernels on each visitor's device was built and dropped: close calls flipped between two runs on
one phone, and the arithmetic, so a seed's song, would have flipped with them.

Measured on a Pixel 6a (Mali-G78, 16-lane subgroups, Chrome 159, paced, YuE2-3B Q6_K):

| Kernel                                 | Exact            | Fast                  | In use there         |
| -------------------------------------- | ---------------- | --------------------- | -------------------- |
| GEMM, M = 1024, K = 2048, N = 4096     | 93 ms (128 × 64) | 161–165 ms (64 × 128) | exact, never 64 × 64 |
| the same, both on the 128 × 64 tile    | 93 ms            | 93 ms                 |                      |
| Flash attention, one evaluation, T 250 | 312 ms           | 235 ms                | fast                 |
| GEMV, N = 12288, 1 / 3 rows            | 1.8 / 3.7 ms     | 2.4 / 2.6 ms          | fast from three rows |

So with every fast kernel on, as before the table, fast mode was slower than exact there: 8.48 s
against 7.40 s for an evaluation of the sound tower. Small paced pieces also fell under the grid
size that takes the 64 × 64 tile (132 ms in the first row); on this GPU they keep the 128 × 64 one
now, in both modes. The tiles give the same bits (`--run tiles`: 41.9 M outputs, 0 different).

Measured on an M5 Pro (Chrome 159, idle, medians of three runs in turns), before the f16 kernels below:

| Stage                                    | Exact         | Fast          |
| ---------------------------------------- | ------------- | ------------- |
| Sound tower, one evaluation, 60 s song   | 1512 ms       | 1313 ms       |
| Prefill, 1000 tokens                     | 781 ms        | 723 ms        |
| Decode step, 1 stream, all fast kernels  | 6.6 ms        | 6.9 ms        |
| the same, fast decode attention alone    | 6.6 ms        | 6.55 ms       |
| Decode step, 3 streams, all fast kernels | 8.4 ms        | 8.1 ms        |
| Decoder, 60 s of audio, m-a-p's / RS x3  | 0.98 / 1.90 s | 0.89 / 1.72 s |

So a Mac runs every fast kernel but the GEMV for one and two streams. The GEMM's tile makes no
difference there (64 × 128, 128 × 64 and 64 × 64 within the noise). The row covers every Apple GPU
in Chrome (`metal-` and a number), though only an M5 Pro was timed. Other browsers were not timed: one that names the GPU otherwise runs the exact kernels.

### The sound tower's f16 kernels

Apple's GPUs multiply-add f16 faster than f32: about 7.4 TFLOPS against 4.6 on an M5 Pro. Two
kernels use that in the sound tower only. Prefill and decode keep their kernels, so logits do not
move by a bit, and exact mode is untouched.

- **`gemmHalfKernel`** (profile field `gemmHalf`): the GEMM with both shared tiles in f16. X is
  clamped to the f16 range and rounded as it is staged, the weights as they are dequantized. The
  32 products of a K step sum into f16 registers, which go to the f32 sum after the step. The tile
  is 128 × 64 × 32 (13,824 bytes of shared memory), 64 × 64 on small grids. Needs shader-f16.
- **`ATTN_FLASH_SG2`** (`flash2`): `ATTN_FLASH_SG64` with three changes. Q is read from a buffer
  of f16 already scaled (`Q_HALF` writes it: 6 MB a minute of song) instead of shared memory. P
  goes to the P·V threads through shared memory instead of `subgroupShuffle`. The P·V products of
  a 64-key tile sum in f16 and go to the f32 output after the tile. The scores stay f32 sums.
  24,576 bytes of shared memory; it needs what `ATTN_FLASH_SG64` needs.

Measured on an M5 Pro (20 GPU cores, Chrome 159, YuE2-3B Q6_K), old and new in turns, medians:

| Kernel or stage                                      | Before (fast) | With the f16 kernels |
| ---------------------------------------------------- | ------------- | -------------------- |
| GEMM, M = 1024, K = 2048, N = 4096                   | 3.76 ms       | 2.29 ms              |
| GEMM, gate / up of a 60 s song (1502 × 2048 × 12288) | 15.9 ms       | 10.3 ms              |
| Attention, one layer of a 60 s song (4,002 keys)     | 12.5 ms       | 8.85 ms              |
| Attention, one layer of a 180 s song (10,002 keys)   | 89.7 ms       | 61.7 ms              |
| Sound tower, one evaluation, 60 s song               | 1283 ms       | 835 ms               |
| Sound tower, one evaluation, 180 s song              | 5243 ms       | 3534 ms              |
| A 60 s song, start to finish                         | 83.0 s        | 64.2 s               |

On the Pixel 6a the f16 GEMM is slower (129 against 98 ms for the first row) and stays off.
`ATTN_FLASH_SG2` is faster and on: 15.7 against 19.8 ms for a layer at T = 250, and 22.1 to 24.2 s
against 24.3 to 26.0 for an evaluation of a 30 s song (T = 750, prefix 1700; faster in each of
three pairs, by 4 to 10%).

Accuracy, the same checks as above:

- Sound-tower velocity against yue2.cpp (`--run nar`): cos 0.999993 and 0.999987, from 0.999996
  and 0.999994 (limit 0.9999). Against this engine's exact mode (`--run nar-drift`): cos 0.999997
  and 0.999998 on the 3B, 0.999992 and 1.000000 on the 4.6B Q8_0.
- Logits: bit-identical to fast mode before (`--compare-outputs`, 8.4 M values).
- Row chunks and tiles do not move a bit: `--run tiles` (41.9 M outputs, three tiles),
  `--run attention` (the same rows whole and in chunks of 64), and a paced capture of the sound
  tower against an unpaced one.
- An f16 sum overflows past 65,504. `--run half-range` reads the largest ones on the reference
  states and on noise: 84 in the GEMM, 1,026 in attention. Attention's is at most 64 times the
  largest |V|, and the weights bound |V| by 192 in both models, whatever the input (the same run
  computes it). Run it for a new model.

Measured, then dropped (M5 Pro):

- f16 tiles with f32 sums: 3.08 ms for the first GEMM of the table, against 2.29 with f16 sums.
- f16 sums of 8 or 16 products instead of 32: 11.9 and 10.8 ms for the gate / up product,
  against 10.3.
- Other tiles: 64 × 128 and 128 × 128 within 3% of 128 × 64, 64 × 64 5% slower.
- The fast GEMV's cheaper Q6_K unpacking: no difference (10.3 ms both ways).
- f16 sums for the attention scores: at most 7% of attention, and cos against yue2.cpp fell from
  0.999991 to 0.999976.
- In attention: no branch on the key source, V fetched later, unrolled loops: no difference.
- SwiGLU inside the gate / up GEMM: the whole SwiGLU pass is 1.4% of an evaluation.
- f16 activations between the kernels: the GEMM is bound by arithmetic, not by reading X (the
  tile that reads X twice as often takes the same time).
- Chrome's experimental subgroup matrices (`--run bench-sgmat`, behind `--enable-unsafe-webgpu`):
  8 × 8 × 8 products, f32 × f32 → f32 and f16 × f16 → f16 only. On plain operands they reach
  6.3 to 7.1 TFLOPS, against 7.9 for the f16 GEMM above with Q6_K weights. Nothing to gain yet.

### The self-test

The first time fast mode is turned on in an engine (`setFastMode(true)`), it runs two safeguards. With fast mode off
they never run, so exact users see the engine as it was.

- **Subgroup probe:** `SUBGROUP_PROBE` checks, in error scopes, that subgroup lanes follow
  invocation order with one size. The subgroup kernels also need the adapter to report a minimum
  subgroup size of at least 16 (32 for the GEMV butterfly): a driver that picks the width per
  kernel would otherwise break the 16-lane shuffles.
- **Self-test:** `fastcheck.ts` compiles every fast variant a run can dispatch inside error
  scopes. That is ~40 pipelines: GEMV for each format, row count and R; GEMM at both tiles; the
  three conv kernels; both attention kernels. It then runs a small case of each family against
  its exact kernel, on NaN-poisoned outputs, and judges each output on its own.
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

### Guessed score tokens

The score stage made one forward per token, and every forward reads all the weights. Scores repeat
themselves: bars, chord blocks, barlines. In fast mode the pipeline now guesses how the score goes
on and checks the guesses in the same forward. The idea and the guesser come from the Blood port
(`blood/core/guess.blood`, `write_ahead` in `blood/core/pipeline.blood`).

- **Guess** (`src/lib/yue2/guess.ts`): find where the score's last tokens stood before (the
  longest repetition of 2 to 12 tokens, the latest of those) and take what followed them, as many
  tokens as the repetition is long, at most three.
- **Check** (`writeAhead` in `src/lib/yue2/pipeline.ts`): one forward reads the last token and the
  guesses, and returns the logits of each (`YuE2Backend.arForwardEach`). The sampler draws from the
  first row as it always did. If it draws the first guess, the second row already holds the next
  logits, and so on. At the first guess it does not draw, the rows after it are trimmed from the
  KV cache.
- **Same draws:** every token comes from the same sampler call as without guessing: its own row's
  logits, the same step, seed, history, penalties and end-token rules. The score guard, re-plans,
  token budget, sealing, cancellation and progress events are unchanged. A song changes only if
  the rounding of a several-row forward tips a draw.
- **Rest:** wrong guesses cost rows. The guesser keeps a credit (a right guess counts as four
  rows, `RIGHT_IS_WORTH`) and stops guessing for 16 tokens when it runs out, twice as long each
  time up to 256, until a forward pays again.
- **Only where it is safe to differ:** fast mode, the score stage, one stream, a GPU whose profile
  says `guess`. Exact mode makes
  exactly the calls it made before. Engines without `arForwardEach` (ONNX) do too.

In the WebGPU · GGUF engine this needed no new kernel (`Backbone.decodeEach` in `model.ts`):

- A decode step whose rows share one KV set is already causal. In each layer `QKNORM_ROPE` writes
  the K and V rows of all the step's tokens before decode attention runs, and decode attention
  reads keys 0 up to the query's own row. Only the check that a set appears once in
  `arForwardBatch` forbade it.
- A forward takes at most four rows (`EACH_MOST` = `GEMV_FAST_MAX`): the fast GEMV reads the
  weights once for up to four activation rows, and a fifth row would take the exact GEMV.
- Steps of one to four rows are each recorded once and replayed. The recordings are now dropped
  one at a time, the one unused the longest first, instead of all at once.
- Decode attention's `part` buffer is sized once for the KV capacity. Sized for the chunks in use
  it was replaced every 128 tokens, which dropped every recording, in the music stage too. The
  kernels find their slots by the chunk count, not by the buffer's size.

The last two points change exact mode's allocations and recordings, and must not move a bit:
prove it with `--fast 0 --compare-outputs` against a capture of the commit before.

To measure and validate on a GPU (`tools/webgpu-gguf/run-validate.mjs`):

- `--run guess-parity`: the logits of one to four rows of one set in one forward against the same
  tokens fed one at a time (relative RMS and top token per row), inside a decode-attention chunk,
  across a chunk boundary and behind a long cache. A one-token forward must be bit-equal, and
  trimmed rows must leave no trace.
- `--run bench-guess`: ms per forward of one to four rows at about 1,000 KV rows with the score's
  LM-head window, in interleaved rounds, medians. Its `worthRows` is the measured value of
  `RIGHT_IS_WORTH`: set the constant from it.
- `--run score-ab`: whole scores through the pipeline's own `planScore`, with guessing and with
  one forward per token, in turns at the same seeds. It reports whether the scores are the same,
  the forwards made, how many guesses were right, and the time per token of each way.
- `--run outputs` also captures forwards of one to four tokens of one set (its `each` section),
  so later bit-identity checks cover them. A capture from before has none of them: they are
  reported as missing, not as differing.
- Unit tests, no GPU: `guess.spec.ts` (the Blood port's guesser tests), `pipeline-guess.spec.ts`
  (the same tokens, cache and events with and without guessing, on a scripted backend: right,
  wrong and partly right guesses, the end token and the budget inside a guess, cancellation,
  re-plans), `each.spec.ts` (the engine's rows, dispatch order and recordings on a stand-in
  device) and `score-ab.spec.ts` (the mock engine under the real pipeline, both ways).

How much faster the score stage gets depends on how often guesses are right and on what an extra
row costs on the device. On an M5 Pro a forward of one row took 7.5 ms and one of four 10.1, and
three whole scores came out the same 1.39 to 1.45 times as fast (`score-ab`).

On the Pixel 6a, before the changes to paced mode, a forward of one row took 248 ms and one of four
340 ms, and the first 400 tokens of a score took 178 ms each against 260 (247 forwards for 401), the
same tokens. With one kind of GEMV for every row count, one to four rows gave the bits of single
steps on both devices, in fast and in exact mode (`guess-parity`, 30 of 30 rows). The profiles mix
them (exact for one and two rows, fast for three and four): on the M5 Pro the logits are then up to
5.8e-5 apart (relative RMS), with the same top token, and six whole scores of 4,990 tokens in all
came out the same as without guessing.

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
- **f16 activations, f16 GEMM shared tiles, or an 8-bit KV cache, outside the sound tower:**
  they break the yue2.cpp tolerances (1e-4 logits, 1e-5 decoders). The sound tower's limit is
  looser, and it has f16 kernels (see "The sound tower's f16 kernels").
- **Solver state kept on the GPU:** saves under 0.1% of a long song.
- **Fusing RMSNorm or SwiGLU into the GEMMs:** about 1% of traffic, and decode fusion measured
  slower.
- **Speculative decoding of the score with a draft model:** large effort at ~0.9 temperature.
  Guessing from the score's own repetition shipped instead (see "Guessed score tokens").
