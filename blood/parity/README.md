# Parity and benchmarks

Proves that the port gives the same bytes as the C++ engine it was ported from, or, with
`--fast-math`, results within fixed tolerances; and measures how much faster it is. The scripts run
on Bun with no packages.

```sh
bun blood/parity/reference.ts build              # the C++ engine, out of tree (about 15 s)
bun blood/parity/parity.ts --quick               # 7 cases, about 15 s once the goldens exist
bun blood/parity/parity.ts                       # every case, about 3 minutes
bun blood/parity/parity.ts --fast-math           # within the tolerances instead of exact
bun blood/parity/bench.ts --work                 # what each engine asks of the GPU, counted
bun blood/parity/bench.ts --compare reference    # speed, next to a baseline: on a quiet machine
bun test blood/parity                            # the suite's own tests: no model, no GPU
```

The candidate is `blood/out/yue2`; `--candidate "path/to/yue2"` or `YUE2_CANDIDATE` names another.
`--candidate reference` runs the C++ engine behind the same command line, and must pass everything.
`--candidate corrupted` does the same with one value changed in every output, and must fail
every case that writes a file.

Outputs of the reference ("goldens") are made on first use and kept in `.cache/`, which git ignores.
They hold for one machine: ggml picks other kernels on other GPUs, and rounds differently there. A
golden is made again when its case, the reference's commit, the model file (size and time), the GPU
or the macOS build changes; on Linux, instead of the last, the GPU's driver or the processor.
`goldens.ts --prune` deletes the ones nothing asks for any more, and what failed runs left behind.

## Linux

The same scripts run on Linux, where the reference is ggml's Vulkan backend on the GPU the port opens: the
first, or the one `YUE2_GPU` names.

- **Needs** what ggml needs to build for Vulkan (cmake, ninja, `libvulkan-dev`, `glslc`,
  `spirv-headers`), and `vulkaninfo`, which names the GPU and its driver.
- **The decoder** runs partly on the processor: the reference asks for its matrix products in float32,
  which ggml's Vulkan backend turns down. So the processor counts for the goldens, and whether it has
  AVX-512, which decides the order of the sums.
- **Cases:** 34 more, where the Vulkan backend changes its kernel and Metal does not (`VULKAN_CASES` in
  `lib/cases.ts`).
- **The CPU side** (`cpu.ts`) is built by the C++ compiler here. For x86-64 it fuses no products and
  sums, and GNU's library sorts equals into another order than Apple's: `core/platform.blood` picks.
  `YUE2_BLOOD` names the Blood compiler, for when several are installed.
- **Idle check:** the GPU's own `gpu_busy_percent`, which an AMD GPU has. Which programs use it is only
  known of your own ones. The clock under the times is in MHz.
- **`--candidate reference --fast-math`** turns ggml's cooperative matrices and integer dot products off
  (`GGML_VK_DISABLE_COOPMAT`, `GGML_VK_DISABLE_INTEGER_DOT_PRODUCT`).
- **Two GPUs:** with `YUE2_GPU=N` the reference runs on that GPU too, and the goldens are kept for it.
  `MESA_VK_DEVICE_SELECT` and the loader's `VK_DRIVER_FILES` reach the reference as they reach the candidate.
  The idle check still reads the first GPU that says how busy it is. None of this was run on such a machine.

## The candidate's command line

```
yue2 probe lm   --model M.gguf --ids FILE --out PREFIX [--fast-math]
yue2 probe nar  --model M.gguf --ids ar_ids.i32 --x x.f32 --frames T
                (--raw-t F | --solve STEPS --solver NAME) --out v.f32 [--fast-math]
yue2 probe vae  --vae V.gguf --latents lat.f32 --frames T --out audio.f32 [--fast-math]
yue2 generate   --model M.gguf --vae V.gguf --request r.json --out song.wav
                [--tokens F] [--latent F] [--score F] [--duration S] [--steps N]
                [--seed N] [--lm-seed N] [--fast-math] [--timings F.json]
```

All numbers in files are little endian. Exit with 0 when every file is written, with anything else
when not. Write what you like to stderr: the suite shows its end when a run fails. The suite starts the
program in `blood/` and gives it absolute paths.

With the environment variable `YUE2_TRACE_FILE`, any of the commands also writes its dispatches to that
file, in the format under [Traces](#traces). `bench.ts --work` counts from it.

**`probe lm`** (`tests/test-lm.cpp`). `FILE` is text: token ids separated by spaces, sequences
separated by `/`, at least 2 ids each. Read all but the last id of each sequence into a cache set of
its own, one sequence after another; then decode the last ids of all sequences in one batched step.
Write the logits of every forward over the whole vocabulary (184,704 float32) to
`PREFIX_prefill_0_logits.bin`, `PREFIX_decode_0_logits.bin` and so on, numbered by sequence.

**`probe nar`** (`tests/test-nar.cpp`). `--ids` is raw int32, the whole prefix up to and including
`MUSIC_END`: read it into cache set 0 in one forward. `--x` is raw float32, `[T, 64]`, frame by frame.
`--raw-t` is the timestep before the sigmoid; write the velocity, `[T, 64]`. `--solve` starts from `x`,
takes STEPS steps and writes the latents. The suite asks for `midpoint` here, the one solver
`test-nar` has, and tests the others through `generate`.

**`probe vae`** (`tests/test-vae.cpp`). `--latents` is raw float32, `[T, 64]`. Decode as the pipeline
does: tiles of 512 frames, and a halo of 16 or of what the decoder's file asks for, whichever is more.
Write float32, the left channel and then the right, `T * 1920 - 64` samples each, before any gain. The Blood port
uses kernels of its own there: `YUE2_GGML_DECODER=1` makes it use ggml's, to compare traces. For the
decode steps of `probe lm` and `probe script`, `YUE2_GGML_STEP=1` does the same.

**`generate`** (`tools/yue-synth.cpp`). The request is the engine's JSON (`src/request.h`; the defaults
are in `request_init`). The flags win over the request.

- `--out`: the WAV the request's `output_format` names. The suite uses `wav16`: a 44 byte header and
  16-bit stereo. A song whose peak is past full scale is turned down as a whole (`audio_fit`).
- `--tokens`: the music tokens from 0 to 32767, joined with `,`, and a line feed.
- `--latent`: raw float32, `[T, 64]`.
- `--score`: the score as text, planned or supplied. Not written in `off` mode.
- A score the guard refuses ends the run with exit code 1 and no WAV. The guard's reason goes to
  stderr in the reference's words (`src/score-guard.h`): the suite looks for them.

**`--fast-math`** may change rounding and nothing else: the same steps, evaluations and streams.

**`--timings`** is a JSON object. Times are in milliseconds. The GPU works on its own time, so a
stage ends when its results have arrived, not when its commands are sent.

```json
{
	"total_ms": 78300,
	"load": { "ms": 645, "music_ms": 250, "sound_ms": 162, "decoder_ms": 233 },
	"score": {
		"ms": 14500,
		"prefill_ms": 86,
		"prompt": 291,
		"tokens": 1773,
		"streams": 1,
		"plans": 1
	},
	"music": { "ms": 12400, "prefill_ms": 459, "prompt": 2066, "tokens": 1500, "streams": 1 },
	"sound": {
		"ms": 45834,
		"prefill_ms": 0,
		"steps": 2,
		"evaluations": 3,
		"frames": 1500,
		"step_ms": [1450, 720]
	},
	"decode": { "ms": 4759, "frames": 1500, "tiles": 3 }
}
```

- `total_ms` runs from the start of the program to the last file.
- `load` is the reading of weights, wherever it happens: the AR half, the NAR half, the decoder.
- `ms` of `score` and `music` includes `prefill_ms`, the prompts of all streams. `tokens` leaves out
  the end token, and counts every plan when the score guard asked for more than one.
- `score` is missing when none was planned, `music` in a replay.
- The Blood port adds `forwards` and `rows` to `score` and `music`: how many forwards wrote the tokens,
  and how many tokens these read. In fast mode one forward of the score reads several.
- `sound.ms` is the solver alone. In a replay the prompt and the tokens are read into the cache first:
  that is `sound.prefill_ms`. `step_ms` has one number per step.

`parity.ts` checks the counts against the reference's, in both modes.

## What is compared

Exact mode compares bytes. When they differ, the suite says where they first do, how many values
differ, the largest error, the relative RMS, the cosine and, for logits, whether the top token agrees;
the candidate's files are kept. Stages feed each other, so look at the first file it names.

Fast mode uses the tolerances of [`docs/PORT.md`](../docs/PORT.md), in `lib/compare.ts`:

| Output                             | Has to hold                                      |
| ---------------------------------- | ------------------------------------------------ |
| logits                             | relative RMS at most 3e-4, and the top token     |
| velocity, latents of a solve       | cosine at least 0.9999                           |
| decoder                            | no further from float32 than the reference       |
| a song, tokens as in the reference | its latents as above; the WAV is only reported   |
| a song that drew another token     | whole files and the same work; the rest reported |

The limits come from the reference's own rounding, measured on an M5 Pro with ggml's other kernels
(below):

- Decoder: the reference's matrix kernels turn float32 weights and activations into half precision, so
  its output is about 3.6e-3 away from a float32 decode. In fast mode the suite also decodes on the
  processor, in float32, and measures both from that: largest error and relative RMS.
- Logits: ggml's two sets of kernels are 1e-4 to 2e-4 apart, with the same top token.

`--candidate reference --fast-math` runs the reference with `GGML_METAL_TENSOR_DISABLE=1`: other
kernels of ggml's own, so the same algorithm with other rounding.

## Cases

`parity.ts --list` prints them with the reason for each. They sit on both sides of every place where
ggml picks another kernel:

- **Rows of a forward**: 1; up to 8; up to 16; more. And whole tiles of 128.
- **Attention**: vector kernel below 20 rows; then the matrix kernel; the tensor kernel from 97 rows,
  if the number of keys is a multiple of 64. In the sound stage the keys are prefix + frames + 2.
- **Cache window**: it grows in steps of 256 rows. A prompt is always read in one forward: the
  reference does not split it.
- **Decoder**: one tile, one whole tile, a last tile of one frame, three tiles.
- **Songs**: one, two and three streams; `full`, `melody` and `off`; supplied score, supplied tokens;
  kept tokens to go on from; all four solvers; a score planned again; refused requests; 10 s songs with
  32 steps.

The two windows of the LM head are only reached by the songs: `test-lm` always takes the whole head.

## Traces

When outputs differ, compare what was dispatched. The traced reference is a patched copy of ggml
(`lib/trace-patch.ts`), built beside the plain one:

```sh
bun blood/parity/reference.ts build --traced
bun blood/parity/reference.ts trace want.trace probe nar --model ... # any command from above
bun blood/parity/trace.ts summary want.trace                         # which kernels, how often
bun blood/parity/trace.ts show want.trace --node node_34             # arguments by name
bun blood/parity/trace.ts diff want.trace got.trace
```

`diff` pairs up the dispatches by kernel and compares arguments, bound slots, threadgroup memory and
sizes. It ignores buffer addresses, and offsets too unless `--offsets` is given: another allocator
puts things elsewhere. A port that writes the same format can be compared the same way:

```
encoder                          a command encoder starts (written when it ends)
node MUL_MAT node_86             the graph node that follows
barrier                          a memory barrier over buffers
  pipeline NAME                  the kernel, its function constants in the name
  bytes INDEX SIZE HEX           an argument struct of blood/kernels/ggml/ggml-metal-impl.h
  buffer INDEX ADDRESS+OFFSET
  tgmem INDEX SIZE
  dispatch X Y Z / X Y Z         threadgroups / threads in each
```

With Vulkan the arguments are the push constants of ggml-vulkan-push-constants.h, an encoder is a graph,
a binding has its length, and the shader knows its threads:

```
  pipeline NAME spv=HASH spec=A,B,... denoms=X,Y,Z subgroup=N [full] [unchecked]
  bytes 0 SIZE HEX
  buffer INDEX ADDRESS+OFFSET:LENGTH
  dispatch X Y Z                 workgroups
```

`spv` is the FNV-1a hash of the shader's SPIR-V file, `spec` its specialization constants from 0 on,
`denoms` what ggml divides the elements by to get workgroups, `subgroup` the size asked for (0: any),
`full` whether subgroups must be full, `unchecked` that robust buffer access is off. A program's first
encoder is ggml's self-test.

The port writes the same line without `denoms`, and with its own name for the shader's file: ggml calls one
file by several names. So `diff` pairs Vulkan dispatches by `spv`, `spec`, `subgroup` and the flags. The names
do not count, and `denoms` only between two traces that both have them.

## Benchmark

### Work, on any machine

`bench.ts --work` counts what each engine asks of the GPU for one prompt, one token, one evaluation of
the sound stage and one decoder tile: dispatches, those that wait at a barrier, and compute encoders
(the reference gives each a command buffer of its own; copies are not counted). The counts come from
dispatch traces of the probes, so they are the same on a busy machine. They need the traced build, and
`YUE2_TRACE_FILE` in the candidate. They say how much is asked for, not how long it takes.

### Time, on a quiet one

`bench.ts` renders songs of 10, 60 and 180 s with both models. Reference and candidate take turns, and
swap who goes first, so that a warming laptop slows both. It reports the median and the range of every
stage. `--save NAME` writes all samples to `baselines/NAME.json`, `--compare NAME` puts them beside
today's. The baseline of the reference:

```sh
bun blood/parity/bench.ts --candidate none --save reference   # about 15 minutes
```

A busy machine can double every time, so before, between and after the runs `bench.ts` looks at the
machine for two seconds, with nothing of ours running. It is idle when

- no engine or test program of the reference runs (`yue-*`, `yue2*`, `test-lm` and so on),
- the GPU is at most 20% busy, and programs other than the desktop use at most 5% of it,
- the load average is at most half the number of processors,
- the laptop is plugged in.

During a run it looks for the same engines and at the GPU time of other programs. With `--save` or
`--compare` it waits for an idle machine (`--wait`, 120 s) and then gives up; a song that was disturbed
is neither saved nor compared. `--allow-busy` does it anyway, and marks the result as not valid. Every
baseline holds its checks. `--only` measures some songs again and leaves the rest of the file alone.

The chip slows down under steady load, which the check does not see. So under the times is the mean
state of the GPU's clock in each run, and the lowest of a second (1 is the slowest, 13 the fastest of an M5
Pro). Compare times only where these are alike.

The desktop counts too: windows that keep moving can take 40% of the GPU. Close them when the check
names `WindowServer`.

- The weights are read once before the clock starts, so the disk cache is warm for everybody.
- A 180 s song takes minutes, so it runs 4 of its 32 steps. Rows marked "projected" extend them with
  the time of one evaluation from the middle steps.

## Settings

| Variable                                    | Default                                          |
| ------------------------------------------- | ------------------------------------------------ |
| `YUE2_CANDIDATE`                            | `blood/out/yue2`                                 |
| `YUE2_3B`, `YUE2_3B_VAE`                    | Q6_K in `../yue2-models/Serveurperso/YuE2-GGUF/` |
| `YUE2_46B`, `YUE2_46B_VAE`                  | Q8_0 in `vendor/Ruach_Studio/build/models/`      |
| `YUE2_REFERENCE_BUILD`, `YUE2_TRACED_BUILD` | the suite's own builds, in `.cache/`             |
| `YUE2_BLOOD`                                | `blood`: the compiler `cpu.ts` uses              |
| `YUE2_PARITY_CACHE`                         | `blood/parity/.cache`                            |
| `YUE2_PARITY_BASELINES`                     | `blood/parity/baselines`                         |

Cases whose model is missing are skipped, and the summary says so. The reference runs without any
`GGML_*`, `YUE2_*` or `MTL_*` variable of your shell: some of them change its results.

`test-lm` ends with SIGABRT after it has written everything: ggml aborts over memory the program did
not hand back. The suite accepts that from the reference's test programs when every file is there and
whole, and from a candidate never.
