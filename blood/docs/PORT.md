# The port: design and rules

`blood/` is YuE2 song generation in Blood, on Apple GPUs and, with an engine of its own, on Linux and Windows
([VULKAN.md](VULKAN.md)). This page is about the first, and its rules hold for both. It is a port of the engine in
`vendor/Ruach_Studio/build` (C++ on ggml), with no ggml library, but for the one that `yue2` can load where its Vulkan
shaders do not do ([README](../README.md#when-the-c-engine-takes-over)). Blood owns everything on the CPU and
drives Metal itself. The goal is the shortest possible time from request to song.

## Two modes

- **Exact (default).** The same bytes as the reference on the same machine: score, music tokens,
  latents, audio. It dispatches ggml's own Metal kernels (`kernels/ggml/`, unmodified) with the same
  arguments, except where a kernel of ours is proven to give the same bytes: the decoder's convolutions
  (`kernels/fast/decoder.metal`) and most of a decode step (`kernels/fast/joined.metal`). Both are tried
  against ggml's on the GPU at hand when they are loaded; where they differ, ggml's do the work and the
  program says so. A speed-up that keeps every bit belongs here.
- **`--fast-math`.** May change float rounding and nothing else: same algorithm, solver and step
  count. How far it may move is set by how far the reference's own two kernel sets (with and without
  matrix units) are from each other on the same machine, measured on an M5 Pro:

  | Output                            | Limit                                                 | The reference's own spread |
  | --------------------------------- | ----------------------------------------------------- | -------------------------- |
  | logits                            | relative RMS 3e-4, same top token                     | 1.0e-4 to 2.0e-4           |
  | velocity, latents of a solve      | cosine 0.9999                                         | 0.99999 at the lowest      |
  | decoder, against a float32 decode | no further from it than the reference's own output is | about 3.6e-3 max abs error |

The spread is that of the parity suite's cases. A few short inputs of pure noise move the network
itself: there the reference's two kernel sets can be 1.5e-3 apart in cosine, and fast mode 2.2e-3 from
exact. At the lengths of real songs fast mode is within 5e-6, and closer than the two sets are to each
other in all but one of the cases measured.

Over a whole score, 4 to 7 tokens' logits (about 0.4%) are past 3e-4, up to 2e-3, always with the same
top token. The reference is no closer to itself: its own step for two streams differs from its step for
one by as much, at the same tokens. In 59 scores, 62,365 tokens, fast mode drew every token as exact
mode did. It need not: where two tokens are nearly tied, rounding can tip the draw, and the score goes
another way from there. One such score is known (two tokens 5e-5 apart).

The music's tokens come from the exact kernels in fast mode too. Kernels of our own for its decode steps were
built and taken out again: they saved about 3% of the music stage, and about 4 draws in 100,000 came out
different, which makes another song of perhaps one in 20 of 60 s.

Exact means exact _on one machine_: ggml's results differ between GPU generations, so reference
outputs are made locally by the parity suite and never committed.

## Scope

What the WebGPU engine supports (`src/lib/yue2/pipeline.ts`): one song at a time; YuE2-3B and
YuE2-RS-FTW-4.6B in Q8_0 and Q6_K; both decoders (m-a-p's, Ruach's RS x3); score modes `full`,
`melody` and `off`; a supplied score; replay of music tokens; single and dual guidance (1 to 3
streams); music that goes on from kept tokens (`semantic_keep`); the solvers `multistep`, `midpoint`,
`heun` and `euler`; the score guard with re-plans; plan-only runs; progress and cancellation; WAV output.
Not in scope: LoRAs, sliders, batches, harmony steering, transcription, the audio tokenizer, the VAE
encoder, MP3, the HTTP server.

Where the C++ fork and the TypeScript pipeline differ, the C++ is the reference for numbers (what
is computed) and the TypeScript for features (what is offered). One difference changes a song: a
replay longer than one window of the sound stage is cut there, with a note, as in the web app. The C++
renders it in joined pieces. For the same reason kept tokens that fill the window are refused.

`core/edit.blood` has what the web app's editor asks for beyond the C++ ([STUDIO.md](../../docs/STUDIO.md)):

- **Music without its sound.** With kept tokens, the same tokens as the C++ draws. One thing differs:
  the floor (`min_tokens`) holds as asked. The C++, and `generate` here, lower it to 10 s before the score's
  end, and a song then stopped a bar or more before the last section was over.
- **Guidance that changes at given frames.** All streams that any new frame needs are decoded from the
  start, and every frame is mixed from those its own guidance needs. One span for the whole song gives the
  bytes of a request with its scales.
- **Emphasis: something of the prompt that pulls harder.** One stream more for each, whose prompt has the
  style and the words without it, up to 8 streams with the guidance's own. After the guidance every logit gets
  `weight * (conditional - without)`, reckoned in doubles and rounded once, as `editMix` in
  `src/lib/yue2/edit.ts` has it. Without any the streams, their order and every byte are what they were.
- **The sound of given tokens, whole or a stretch.** Whole, it is a replay, byte for byte. A stretch is a
  short song of its own to the network: the prompt, then the tokens of the stretch and its margins, from the
  same piece of the noise. Margins whose latents are known get the velocity `noise - known` instead of the
  network's, which keeps them on the straight path between the two under every solver. What rounding leaves
  of them (a few millionths) is written over at the end.

## Packages

| Folder        | Namespace    | Holds                                                                                                                                                        | May use FFI |
| ------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- |
| `core/`       | `yue`        | everything that is not a forward pass: tokenizer, prompts, sampling, noise, solvers, request JSON, score guard, WAV, the pipeline                            | no          |
| `metal/`      | `metal`      | Metal: device, buffers, shader libraries, pipelines, encoders, timing                                                                                        | yes         |
| `engine/`     | `engine`     | GGUF weights, KV cache, the AR and NAR towers, the decoder: implements `yue.Backend`                                                                         | yes         |
| `cli/`        | `cli2`       | the `yue2` command: `generate`, `plan`, and the `probe` commands the parity suite drives                                                                     | no          |
| `vulkan/`     | `vulkan`     | Vulkan: device, buffers, shaders, recorded programs, over a thin C file                                                                                      | yes         |
| `vkengine/`   | `vkengine`   | the engine on Vulkan: implements `yue.Backend`, see VULKAN.md                                                                                                | yes         |
| `ggmlengine/` | `ggmlengine` | the C++ engine as another `yue.Backend`, for GPUs where `vkengine` does not do, the splitter and the note finder: a library that is loaded when it is needed | yes         |
| `sounds/`     | `sounds`     | what listens to sounds, for both programs: the splitter and the note finder of `ggmlengine`'s library                                                        | no          |
| `vkcli/`      | `vkcli`      | the `yue2` command on Linux and Windows, with `cli/`'s command line                                                                                          | no          |
| `worker/`     | `worker`     | the engine's process: orders on stdin, reports on stdout. The Mac app and `yue2 engine` put their engine behind it                                           | yes         |
| `lame/`       | `lame`       | MP3 encoding: LAME's source and its wrapper                                                                                                                  | yes         |
| `app/`        | `app`        | the Mac app, see APP.md                                                                                                                                      | yes         |
| `parity/`     |              | the parity and benchmark suite (Bun), which builds and runs the C++ reference                                                                                |             |

## The reference, and how to see what it does

- Source: `vendor/Ruach_Studio/build/src` (`qwen3-lm.h`, `qwen3-enc.h`, `nar.h`, `vae.h`,
  `generate.h`, `sampling.h`, `pipeline.h`) and `build/ggml/src/ggml-metal` (`ggml-metal-ops.cpp`
  encodes each op, `ggml-metal-device.cpp` picks pipelines and function constants).
- **Never modify anything under `vendor/`.**
- Dispatch traces of the reference, every pipeline, argument block, buffer offset, barrier and
  dispatch in order, are in `/tmp/yue2-base/trace/*.trace` with the matching outputs next to them. The
  text after `bytes N SIZE` is the hex of the argument struct in `kernels/ggml/ggml-metal-impl.h`; a
  pipeline's name spells out its function constants. When outputs differ, compare dispatches
  first: a different kernel, argument or function constant explains nearly every mismatch.
- `parity/README.md` says how to build the traced reference again.

## Rules

- Load the `blood` skill before writing Blood. Run `blood test` in the inner loop and `blood check` +
  `blood lint` once at the end.
- Match results by running them, not by reading: a stage is done when its bytes equal the
  reference's.
- Float expressions are ported operation by operation, in the same precision and order. C's `float`
  is `f32`; an intermediate `double` stays `f64`.
- Don't commit, stage or push. Don't touch files outside `blood/`.
- Several people work in this tree at once: stay in the folders you were given.
