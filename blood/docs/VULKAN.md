# The port on Vulkan

The engine on Linux and Windows: `vulkan/` (device, shaders, recorded programs), `vkengine/` (weights, cache, towers,
decoder) and `vkcli/` (the `yue2` command, with `cli/`'s command line). `core/` is shared with the Metal
port, as are the model's config, the GGUF header and most of the command line. The rules of
[PORT.md](PORT.md) hold.

## What exact means here

The same bytes as the C++ engine **built with ggml's Vulkan backend on the same machine**: score, tokens,
latents, WAV. That depends on more than the GPU:

- **The driver.** Its compiler decides which multiplies and adds are fused, whether a conversion to half precision
  and back stays, and how closely an exponential is worked out. Our attention can be built for Mesa's choices or
  for those of AMD's Windows driver; its trial finds which give ggml's bits.
- **The processor.** ggml's Vulkan backend refuses the decoder's float32 products, so the C++ engine does
  them on the CPU. With AVX-512 it adds up 16 numbers side by side, with AVX2 8. The decoder reads
  `/proc/cpuinfo` and adds up in the same order, on the GPU.
- **The C library.** glibc's `sincosf` and libstdc++'s sort order over ties (`core/platform.blood`).
- **Which GPU.** Of several, the first that is not a software renderer, or the one `YUE2_GPU` counts to from 0.
  The parity suite runs the C++ engine on the same one. No machine with two GPUs has run it.

Tested on one machine: Radeon 760M (RDNA 3), Mesa 26.2.4, Ryzen 5 7640HS. ggml picks other shaders on other
GPUs, and the port follows its choices only for GPUs like this one: elsewhere it may run and give another
song than the C++ engine does. It needs 16 x 16 x 16 cooperative matrices of 8-bit integers and of halves,
8-bit dot products, and subgroups of 32 and 64.

### RDNA 4 is not validated

Nobody has run any of this on such a card. The program leaves the song to the C++ engine if that is there
([README](../README.md#on-other-gpus)), and else refuses, unless `YUE2_UNTESTED_GPU=1` is set. Then it says on stderr that
support is not fully validated. What there is for it was written from documents:

- **The layout of matrices.** A thread there holds other rows of a sum than on RDNA 3, and half as much of a factor.
  `kernels/vulkan/own/held.glsl` has both, and the sources: ggml, Mesa, and AMD's compiler LLPC. ggml's product shader is
  told so, as ggml does. Of our own, the ones that take matrices apart by element, `product`, `product_second` and
  `attention`, have a build for it, `NAME_held`. RDNA 3 keeps its own files, to the byte.
- **Tested on RDNA 3 only, with the layout imitated.** The unit tests move elements between threads as they would lie on RDNA
  4: with that, its forms give ggml's bytes, and RDNA 3's do not. This shows that they fit what the sources say. It does
  not show that a card does that, and says nothing of speed.
- **The others assume nothing.** `step_attention` loads and stores whole matrices, as ggml's attention does. The rest of
  ours does without the matrix units.
- **The trials stand guard there too.** Where a shader of ours gives other bits, ggml's does the work, and the program
  says so.

To validate it on such a card, with `YUE2_UNTESTED_GPU=1` set:

1. `blood test vkengine` and `blood test vulkan` in `blood/`, after `bun kernels/vulkan/build.ts`. The tests try every
   shader of ours against ggml's; the two that imitate the layout are left out there.
2. Make a song: a `Note:` names whatever fell back on ggml's shaders.
3. `bun blood/parity/parity.ts` on Linux compares everything with the C++ engine. ggml picks some shaders by the
   generation, and the port follows its choices for RDNA 3 and knows of one difference, the layout: only this suite shows
   whether there are more.

If the products or the attention fall back, find out first whether the layout is what `held.glsl` says: load a matrix whose
elements are their own places and have each thread write down what it holds, for both factors and for a sum. If it is,
the rounding differs: for the attention that may take another `Manner` (`vkengine/attention.blood`), and for steps of
several tokens, what hidden values do to a sum (see below) was found on RDNA 3 and may be otherwise. All sizes (`WIDE`,
`CACHED`, `TOGETHER`, those in `step_product.blood`) were tuned on RDNA 3.

## Windows

The engine builds and opens the GPU there, with the same shaders and choices. What the system does otherwise is in
`vulkan/csrc/host.c` (files, sleep, fills), `vulkan/csrc/vk.c` (the clock) and `vkengine/csrc/math.c` (AVX-512, sine
and cosine).

- **Tested on one machine:** Radeon 760M (RDNA 3), AMD's drivers 26.9.2 and 26.12.1, Ryzen 5 7640HS. Both models make songs
  there, and Vulkan's validation layer finds nothing wrong. An Intel N100, whose GPU has no matrix units and no
  subgroups of 64, is refused with a message.
- **All of our shaders pass their trials there.** With AMD's compiler ggml's attention rounds the sums of weights in
  another way than with Mesa's (`Manner` in `vkengine/attention.blood`), and a new driver may choose yet another: if
  none that we know of fits, ggml's shader does the work, and the program says so.
- **Smaller limits than Mesa's.** A workgroup shares 32 KB: products of Q8_0 weights take ggml's 64 x 64 tile, as ggml
  does there, and the decoder reads 64 channels at a time. Neither changes a bit. A buffer holds 2 GB, so a tower's
  weights may lie in several.
- **The GPU's own memory.** AMD's driver keeps it from the processor, and shaders read it faster than what both reach
  (a plain read: 68 to 70 GB/s against 64 to 67 here). The towers' weights and panels, work memory and the cache lie there; the
  processor's part is done with copies on the GPU (`vulkan/moves.blood`). Whether there is such memory is read from
  the driver's list of heaps (`own_memory` in `vk.c`). Where the processor reaches the GPU's largest heap, as with Mesa
  on this GPU, everything stays in memory both see.
- **Decode steps are bound by memory there too.** A step of the 3B model after 1100 tokens reads 1.34 GB in 19.5 ms, which
  is 69 GB/s: as much as a plain read. The processor and the way to the GPU and back add 0.3 ms.
- **The first run after an install is slower.** The driver compiles each shader once for every path of the executable:
  up to a second each, so that a first short run takes 5.5 s instead of 2.8. Pipelines are built side by side, each on a
  thread of its own, and those of all decode steps and of the attention's trial are begun before the weights are read.
- **Exact is not promised.** `core/platform.blood` gives Windows the arithmetic and the sort order of Linux. The C
  library's functions and the driver's compiler are others, so a song may differ from the one Linux makes. The parity
  suite does not run there. The C++ engine, built with Visual Studio 2022, was compared by hand with one song of 10 s for each
  model (driver 26.12.1): score, tokens and latents have the same bytes. The WAVs do not: of the 3B's, 0.03% of the values
  are 1 of 32768 apart. The C++ engine decodes partly on the processor.
- Windows, too, resets a GPU that works for 2 s on one piece.

## The shaders

`kernels/vulkan/ggml` holds ggml's, unmodified; `build.ts` compiles them with ggml's own flags, and
`--check` compares the result with a build of the reference. `kernels/vulkan/own` holds the port's own. Each
of these is tried against ggml's when it is first needed, on made-up values that show the differences we know
of; if a bit differs, ggml's does the work and the program says so. The decoder's have no such stand-in: ggml
has no shader for what it does there. Its trial covers the snake activation, and it tells of a difference.

| Shader                              | Instead of                                                | Why it is faster                                                          |
| ----------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------- |
| `attention`, `attention_inputs`     | the sound stage's and prompts' attention                  | 32 queries a subgroup, everything in registers; no mask in memory         |
| `attention_lean`, `_leaner`         | the same, where they are faster than `attention`          | the same work with registers to spare, or with half of them               |
| `product`, `product_pack`, `_tiles` | products of many rows, with norm, sum and gating          | weights repacked as the matrix units load them; what comes after is fused |
| `product_second`                    | the same, where it is the fastest                         | sums are scaled in half the instructions                                  |
| `product_light`                     | the same, where it is the fastest                         | half the registers: more subgroups take turns, so that waits are filled   |
| `heads_queries`, `_keys`, `_values` | norm, rotation and halving before that attention          | three dispatches for five, no floats through memory in between            |
| `step_attention`                    | attention of a decode step                                | up to 8 tokens share one read of the keys                                 |
| `step_product`                      | products of 1 to 8 tokens or streams, with sum and gating | the activations are read once for several rows of weights, not for each   |
| `step_norm`, `step_heads`           | norms, turn of the heads, storing of keys and values      | an eightieth of ggml's code, one dispatch instead of four                 |
| `keep_rows`                         | copies of cache rows before a step of several tokens      | part of the step's own commands                                           |
| `decoder_conv`, `_point`, `_up`     | the CPU's products, and unfolding and folding around them | runs on the GPU, reads its input where it is                              |

### Several forms of a shader

What a compiler makes of a shader changes with every driver: with AMD's 26.12.1 for Windows two of ours took up to three
times as long as with 26.9.2. So the engine asks neither for a driver's name nor for its version. Where much time is
spent, a shader has a few forms with the same bits, and `vkengine/choice.blood` times them on the GPU at hand, once in
every run: about 10 ms for the products, and for the attention 12 ms and the trial of the form that wins.

- **The first form of a list stays unless another takes 5% less.** The same choice came out in every start tried.
- **It is timed on a warm GPU,** after the first prompt or before the music's. From idle the Radeon 760M runs at 1 GHz for
  40 ms and reaches 2.6 GHz after 150 to 200. At 1 GHz memory is fast for the shaders: a form that took 87% of
  another's time in full flight took 95 to 98% there.
- **Each form still has to give ggml's bits** in its trial before it is used.
- **A new form should need few registers by the way it is written.** AMD's compiler moves work within a block of code
  without a branch as it likes. In the attention it began eight products at once and put off their sums until the next
  block of keys, which took 256 registers and 672 bytes of scratch memory a thread. Loops whose values have names, and
  a branch that is never taken but would write out what must be done by then (`SETTLE` in `attention_lean.comp`), hold
  it to 211 and none: without that branch the same shader took 28 ms, with it 8.
- `YUE2_ATTENTION=attention_lean` with `yue2 probe script` has the attention take that form without timing it.
- **The decoder's shader has one form, and a constant to choose:** how many steps ahead its wide convolutions read their
  weights. With 26.12.1 two steps take 129 registers, one more than leaves room for four subgroups, and one step takes 90.
- `YUE2_GPU_TIMES=1` tells what was chosen, and the registers and scratch memory of every shader. A line with `SPILLS` is
  the first thing to look at with a new driver.

## Scores are guessed ahead in exact mode too

On Metal, checking several guessed tokens in one forward rounds differently, so only `--fast-math` does it.
Here a forward of up to 8 tokens gives the bits of one after another. With AMD's Windows driver 2 to 4 tokens take 3 to 8%
longer than one, and 7 take 40% longer with Q6_K weights and 13% with Q8_0, so that even a poor guess is worth reading
along (`each_is_cheap`):

- the shader for a few columns does the same arithmetic for each (ggml's own choice for several rows, 8-bit
  activations, is left out);
- the keys are added up in the parts a single token would use, and tokens that would see different windows of
  keys go one by one;
- **hidden rows of the cache are what they would have been.** AMD's matrix units line up the terms of a sum by
  the greatest exponent, and a hidden value counts there although its weight is 0. So the shader shows every
  token the rows after it as they were before the forward, and rows of wrong guesses get their old values back.

`--fast-math` therefore changes next to nothing here: it only leaves out a third stream that equals the first.

## Working on it

- `YUE2_GPU_TIMES=1` with `yue2 probe script` or `yue2 probe vae` times every shader and tells its registers; `YUE2_TRACE_FILE` writes the
  dispatches; `YUE2_GGML_STEP=1` has ggml's shaders do the decode steps.
- `bun blood/parity/trace.ts diff` pairs the dispatches of such a file with the traced reference's by the hash
  of each shader's file: ggml calls the same file by other names.
- No part handed to the GPU may take long: the kernel stops a compute job after 2 s by default.
- AMD's Windows compiler leaves long loops marked `[[unroll]]` as they are, and then picks matrices out of registers
  by comparing indices: repeat such steps by macros. It builds ggml's `coopMatLoad` as reads of 16 bits each; ours
  read 16 bytes at a time and fill the matrices by element.
- A product of 8-bit integers costs the matrix units about 35 clocks (4096 multiply-adds; measured on the Radeon 760M,
  2.6 GHz), and scaling its 256 sums as ggml does cost 32 threads 32 more, until sums that start at the bits of
  1.5 * 2^23 saved the conversion and the compiler found pairs for the rest (`product_second.comp`). AMD's compiler
  pairs instructions when it has many alike at a time, whose factors lie in different registers: write a step for all
  values, then the next. `dotPacked4x8` is no way around the matrix units: it runs at half their rate.
- How many subgroups wait for each other's memory depends on the registers of one: RDNA 3 has room for 6 with up to
  160 registers on this GPU, for 5 with up to 192. One step more made products 4% faster.
- AMD's compiler moves reads down to their first use, where the threads then wait for each. 26.9.2 did not move them past
  a branch, not even one that is never taken; 26.12.1 does. What holds with both is a shader that needs few registers and
  uses what it reads soon: `product_light` has 95 to 130 where `product_second` has 163 to 216, and takes 72% of its
  time with Q6_K weights and 82% with Q8_0 (26.12.1).
- A sign of zero may change when the compiler turns `(a - b) * c` around. The trials compare bytes and find it.
- AMD's compiler orders a shader's instructions for as many subgroups side by side as its shared memory leaves room for.
  With little of it, it saves registers for 16, and sums wait for themselves. `step_product` therefore declares more
  shared memory than it needs: for four columns that alone was 67 GB/s instead of 44. What fits is found by trying it in
  the engine: the best size differs with every number of columns.
- The modes that `vulkan/shader.blood` adds to every shader (how halves are rounded) also change the order in which AMD's
  compiler adds up a `dot`. To compare its output with ggml's, add them first. Where the order matters, write it out.
- A trial needs numbers of like size, and enough results: one row's norm hides half of all differences in its sum.
- Long shaders cost time between the products: weights push them out of the caches, and they come back from RAM. ggml's
  norm took 6 us, ours takes 2.4.
- Time a shader in the engine too (`YUE2_GPU_TIMES`), not only by itself: touching memory ahead of its use made the
  attention 4% faster alone, and 13% slower between the products.
- A shader marked `unchecked` that touches memory outside its bindings hangs the GPU for the length of that
  timeout.
- With AMD's own compiler (Windows) an array that is indexed by what differs between invocations lies in memory, and
  every change to it is written there: it made the decoder three times slower. Index by constants and choose with
  `?:`. Loops that are unrolled whole, and workgroups of more than 512, run it out of registers, with the same effect.
  `VK_KHR_pipeline_executable_properties` tells: `scratchMemUsageInBytes` should be 0.
- glslc may rewrite `1 / (a / b)`, and Mesa drops a conversion to half precision and back. Match ggml's
  source form, then compare bytes.

## Speed

A song of 60 s with 32 steps on the Radeon 760M (8 cores, DDR5-4800), 24 December 2026, one run of each engine
on an idle machine (`bun blood/parity/bench.ts`). Seconds, C++ on ggml-Vulkan / this port in exact mode:

| Stage  | 3B Q6_K               | 4.6B Q8_0             |
| ------ | --------------------- | --------------------- |
| score  | 41.6 / 26.0           | 50.5 / 29.8           |
| music  | 36.6 / 34.7           | 56.7 / 55.2           |
| sound  | 165.9 / 71.9          | 224.7 / 79.4          |
| decode | 17.1 / 3.1            | 34.8 / 6.3            |
| total  | 263.1 / 136.8 (1.92x) | 369.6 / 172.0 (2.15x) |

- **Music** is bound by memory: shaders can read 75.4 GB/s of the 76.8 the RAM has in theory, and a step moves
  about 70. The C++ engine is close to that too.
- **Sound** is bound by the matrix units, about 10 TOPS at best: products reach 6.4 to 7.1, attention 7.1. ggml
  reached 3.4 to 4 and, on long songs, about 1.2: its attention read the keys from RAM again for every 16 queries.
- **Decode** ran on the processor in the C++ engine.
- **Memory:** the sound tower keeps a second copy of its weights, laid out for the matrix units: 2.3 GB for the
  4.6B. Without room for it, ggml's shaders do the products.

### On Windows

The same songs on the same kind of GPU and processor, 26 December 2026. Seconds, one run each: the first version that made
songs there with AMD's driver 26.9.2 / the version tuned for that driver / now, with driver 26.12.1.

| Stage  | 3B Q6_K               | 4.6B Q8_0             |
| ------ | --------------------- | --------------------- |
| score  | 41.6 / 21.3 / 22.0    | 54.2 / 26.7 / 27.2    |
| music  | 44.4 / 34.3 / 35.0    | 72.7 / 53.5 / 54.8    |
| sound  | 231.8 / 63.8 / 65.2   | 282.6 / 78.2 / 77.1   |
| decode | 18.2 / 2.5 / 2.7      | 37.0 / 5.2 / 5.7      |
| total  | 338.6 / 123.0 / 126.0 | 448.6 / 165.4 / 166.3 |

The version tuned for 26.9.2 took 184.4 and 229.0 s with 26.12.1, before the engine chose between forms of its shaders. Six
songs of 30 to 150 s, four of them guided, have the same bytes in all of these. None of it was run with Mesa since.

- **Music:** a step of one token reads 70 to 71 GB/s, as much as a plain read gets there: 91 to 93% of what the RAM has in
  theory. Only fewer bytes, or more tokens a step, would make it faster.
- **Sound:** with 26.9.2 products reached 6.0 (Q6_K) and 6.6 TOPS (Q8_0); a bare loop of the matrix units reaches 9.9. The rest goes into
  scaling the sums.
