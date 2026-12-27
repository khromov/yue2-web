# Engine contract

The app runs YuE2 in the browser through one of two interchangeable engines:

| id            | engine                                     | weights                                                    |
| ------------- | ------------------------------------------ | ---------------------------------------------------------- |
| `webgpu-gguf` | hand-written TypeScript + WGSL             | the official GGUF files, streamed from Hugging Face        |
| `onnx-webgpu` | onnxruntime-web, WebGPU execution provider | ONNX exports made by `tools/onnx/`, hosted on Hugging Face |

Both engines implement `YuE2Backend` (`src/lib/yue2/backend.ts`). Everything that is not a
forward pass is shared and lives in `src/lib/yue2/` so that both engines run the identical
algorithm: tokenizer, prompt assembly, sampling (incl. the Philox draw), classifier-free
guidance (single and dual), the noise RNG, the ODE solvers and the stage orchestration.

The reference implementation is **yue2.cpp**, ServeurpersoCom/yue2.cpp @ `e646d5228911ae1b81ac2a261115a255848ce85f`
(MIT). The weights' own code is `modeling_yue2.py` in m-a-p/YuE2-3B (identical in goldhub/YuE2-RS-FTW-4.6B).

## Model

One Qwen3-style stack of `L` layers (28 for YuE2-3B, 38 for FTW-4.6B; read `num_hidden_layers`),
hidden 2048, 16 query heads and 8 KV heads of 128, MLP 6144, RMSNorm eps 1e-6, RoPE NEOX
(rotate-half) with theta 1,000,000, vocabulary 184,704, untied embedding and LM head.
Every layer index holds two weight sets: the **AR** ("music") tower and the **NAR** ("sound") tower.

### AR tower: `arForward` / `arForwardBatch`

```
h = embed_tokens[ids]                                   # no scaling
for l in 0..L-1:
    n = rmsnorm(h) * input_layernorm
    q,k,v = n @ q_proj, n @ k_proj, n @ v_proj          # [S,16,128], [S,8,128], [S,8,128], no bias
    q = rmsnorm_over_head_dim(q) * q_norm               # QK-norm before RoPE
    k = rmsnorm_over_head_dim(k) * k_norm
    q,k = rope_neox(q, pos), rope_neox(k, pos)          # pos = the row the token lands in
    cache[l].append(k, v)                               # yue2.cpp keeps the cache in F16
    a = softmax(q k^T / sqrt(128) + causal) v           # GQA: query head h reads kv head h/2
    h = h + a @ o_proj
    n = rmsnorm(h) * post_attention_layernorm
    h = h + (silu(n @ gate_proj) * (n @ up_proj)) @ down_proj
logits = (rmsnorm(h_last) * model.norm) @ lm_head[row0 : row0+rows]^T
```

Only the LM-head rows of the phase are computed (`PHASES` in `src/lib/yue2/constants.ts`):
`abc` → rows [0, 151849), `semantic` → rows [151852, 184621). Return float32.

yue2.cpp: `src/qwen3-lm.h` (`qw3lm_build_attn`, `qw3lm_forward`, `qw3lm_forward_batch`).

#### `arForwardEach` (optional)

`arForwardEach(set, tokens, row0, rows)` appends 1 to 4 tokens (`EACH_MOST` in
`src/lib/yue2/guess.ts`) to **one** set, in one forward, and returns the logits of every one of
them: `[tokens.length × rows]` float32, token after token (empty for `rows = 0`).

- Row `i` is what a decode step of its own would return after `tokens[0..i]`: token `i` attends to
  the cache and to the tokens of the call before it, never to those after it.
- The set ends `tokens.length` rows longer. The caller may keep the first rows and `kvTrim` the
  others away.
- Several tokens in one forward may round differently than one after another (an engine picks
  kernels by the row count). So the pipeline calls it only when the request's `fast` flag is on,
  and its rows must stay within fast mode's tolerances (below) of one step per token.
- An engine without it omits the method, as the ONNX engine does. The pipeline then makes one
  `arForwardBatch` per token.

The pipeline uses it for the score's guessed tokens (see the score stage below).

### NAR tower: `narVelocity`

Inputs: `x` [T, 64] (the ODE state of T content frames), `arLen`, cache `set`, flow time `t`.

```
N = T + 2; X = [zeros(64); x; zeros(64)]                # LATENT_START, frames, LATENT_END
temb = (silu(timefeat(t) @ time_embedder.mlp.0 + b0)) @ time_embedder.mlp.2 + b2
       timefeat(t)[i] = cos(t * f_i), timefeat(t)[128 + i] = sin(t * f_i), f_i = exp(-ln(1e4) * i / 128)
pe[p][2i] = sin(p * d_i), pe[p][2i+1] = cos(p * d_i), d_i = exp(2i * -ln(1e4) / 2048)   # p = 0..N-1
h = X @ vae2llm + vae2llm.bias + temb + pe
for l in 0..L-1:                                        # nar_* weights
    n = rmsnorm(h) * nar_input_layernorm
    q,k,v = n @ nar_q/k/v_proj; QK-norm with nar_q_norm/nar_k_norm; RoPE at positions arLen + p
    K = concat(cache[set][l].k[0:arLen], k); V = concat(cache[set][l].v[0:arLen], v)
    a = softmax(q K^T / sqrt(128)) V                     # NO mask: frames see the prefix and each other
    h = h + a @ nar_o_proj
    n = rmsnorm(h) * nar_pre_mlp_layernorm
    h = h + swiglu_mlp_nar(n)
v = (rmsnorm(h) * model.norm) @ llm2vae + llm2vae.bias  # [N, 64]
return v[1 : N-1]                                       # drop START/END
```

The NAR never writes the cache. yue2.cpp: `src/nar.h` (`nar_build_graph`, `nar_build_attn`).
The pipeline passes `t` already shifted (`nar_shift_t(nar_logit_clamped(t_grid))`; with
`timestep_shift` 1.0 that is `sigmoid(clamp(logit(t_grid), ±20))`).

### VAE: `vaeDecode`

Oobleck decoder, 64-channel latents at 25 Hz → 48 kHz stereo (×1920):
`conv1(64→2048, k=7)` → 6 × [snake → ConvTranspose (upsample, padding ceil(stride/2)) → 3 × ResUnit]
→ snake → `conv2(→2, k=7, pad 3)`. ResUnit(dil): `x + conv1x1(snake(conv7_dil(snake(x))))`.
Snake: `x + 1/exp(beta) * sin(exp(alpha) * x)^2` (alpha, beta stored as logs).
Decode in tiles with an exact halo crop (yue2.cpp: core 512 frames, halo 16; any tiling whose halo
covers the receptive field gives the same samples). Two decoders exist with the same interface:
m-a-p's YuE2-Vae and Ruach Studio's RS x3 (wider, no encoder; v1 and v2 have the same shapes).
yue2.cpp: `src/vae.h`.

### KV cache

Per set and layer: K and V of [rows, 8, 128]. F16 storage matches the reference; the guidance
streams are 2–3 sets. The studio's emphasis adds more, up to 8 in all (`MAX_STREAMS` in
`src/lib/yue2/edit-request.ts`), so `kvConfigure` and `arForwardBatch` must take 8 sets.
Size per token per set: `L × 2 × 8 × 128 × 2 B` (152 KiB for 38 layers).
The pipeline sizes `rows` to the stage (prompt + budget + end token, rounded up to 256) and
shrinks to one set before the NAR (see the 4.6B's INTEGRATION.md §7).

### Fast mode (optional)

`setFastMode(on)` lets an engine switch to faster kernels that change float rounding but not
the algorithm. The pipeline calls it before every run with the request's `fast` flag (default on).

- **Off:** the engine's exact kernels. A seed gives the same song as yue2.cpp / Ruach Studio,
  within the engine's usual parity.
- **On:** the result must stay within the yue2.cpp tolerances:
  - logits rel. RMS ≤ 3e-4 with the same top token;
  - sound-tower velocity cos ≥ 0.9999;
  - decoders no further from a float32 decode than yue2.cpp's own, about 3.6e-3 max abs (today's
    fast ones stay below 1e-5).

  A fast kernel runs only on GPUs where it was timed and won (webgpu-gguf's `fastprofile.ts`); on
  the others the switch changes nothing.

  Same-seed songs then differ from yue2.cpp's by rounding, so they become a different take once
  sampling diverges.

Weights stay loaded across the switch. The first time fast mode is turned on, the engine may
test its fast kernels, so the method may return a promise; the pipeline awaits it, and a
rejection is a run error. An engine without fast kernels omits the method; the ONNX engine does.

`kernels()`, optional too, says which kernels the next run gets in the music tower, the sound tower and
the decoder (`f16`, `fast`, `exact`), or why all are exact: fast mode is off, nobody has timed that
kind of GPU, or the fast ones do not run on it. The pipeline sends it on as a `kernels` event after
`setFastMode`, and Pro mode's run panel shows it under the stages, for a remote run the server's.

### Paced mode (optional)

`setPacing(pref)` lets an engine that schedules its own GPU work hand it to the GPU a piece at a
time, waiting for each, so a display that shares the GPU keeps drawing (phones and tablets: many
cannot pause a long compute job to draw a frame, and a song froze a Pixel 10 Pro's screen). `pref`
is `true`, `false`, or `null` for the engine's choice for the device; the method returns whether
pacing is on. It changes the scheduling only: results stay bit for bit the same. The session
calls it once the engine is up, and again when the page asks (`?paced=1` or `?paced=0`). The
WebGPU · GGUF engine paces phones and tablets by default (`pacing.ts`); the ONNX engine omits it.

## What the shared pipeline does (not the backend)

- **Prompt** (`prompt.h`): `[EOD] + bpe(instruction + "\n[Tags]\n" + style + "\n[Lyrics]\n" + lyrics + "\n") + [ABC_START] + score + [ABC_END, MUSIC_START]`;
  unconditional stream `[EOD] + bpe(instruction) + [ABC_START] + score + [ABC_END, MUSIC_START]`;
  dual guidance adds the style-only stream (lyrics section left empty).
- **Score stage**: no guidance, one set, prefix up to ABC_START.
  - Exact mode: one forward per token, as yue2.cpp makes them.
  - Fast mode, on an engine with `arForwardEach`: the tokens are **guessed and checked**
    (`writeAhead` in `pipeline.ts`, the guesser in `guess.ts`; from the Blood port). A forward reads
    the last token and up to three guesses at the tokens after it: what followed the same tokens
    the last time the score had them. An engine can say no for a device (`guesses`).
  - Every token is still drawn by the sampler from its own row's logits, with the step, seed,
    history, penalties and end-token rules it has without guessing. A guess is kept only while the
    sampler draws that very token; the rows after the first wrong guess are trimmed (`kvTrim`).
  - So guessing changes how many forwards a score takes, not what is drawn from which logits. A
    score differs from the one-forward-per-token score only where the rounding of a several-row
    forward tips a draw.
  - No guess reaches past the token budget, so the cache never holds more rows than without
    guessing. The last token (if no guess read it) and the end token share the sealing forward.
- **Music stage**: sets = 1 (no guidance), 2 (`cfg_scale`), 3 (`cfg_scale` + `cfg_lyrics`; more in the studio, below), decoded in lockstep with `arForwardBatch`.
  `logits = U + g·(C − U)` or `U + g_music·(S − U) + g_lyrics·(C − S)`.
- **Sampler** (`sampling.h`): phase window, end-token ban below `min_tokens`, windowed frequency repetition penalty, temperature, top-k with ties, top-p, then the Philox-4x32-10 exponential-race draw keyed on `(seed + song, step, token id)`.
- **NAR**: after the music stage the cache keeps set 0 with `prompt + codes + MUSIC_END` (`arLen = prompt + T + 1`);
  noise = `torch.randn` on a CPU generator (mt19937, 24-bit uniforms, Box–Muller in blocks of 16) seeded with `seed`;
  solver on the uniform grid t = 1 → 0: `midpoint` (m-a-p), `multistep` (Adams–Bashforth 2, Ruach Studio), `heun`, `euler`; `x ← x − v·dt`.
- **VAE** → audio, WAV/MP3 export.

### The studio's operations

`src/lib/yue2/edit.ts` runs the same stages for the editor, with no backend method of its own: a
backend that makes whole songs makes these. The jobs are `src/lib/yue2/edit-types.ts`, their rules
[STUDIO.md](STUDIO.md), "Engine operations". What a backend sees that a whole song never shows it:

- **Kept music tokens** end the prompt of every stream, so the prefill of a stream may hold thousands
  of codes (`semantic_keep` in the C++ engine). The stage after it is one of its own: draw step 0,
  an empty history for the repetition penalty, the budget and the floor less the kept tokens.
- **Up to 8 streams**, `[conditional, unconditional?, lyricless?, …without a tag or line]`:
  `logits = guided + Σ wᵢ·(C − Wᵢ)`, `guided` by the scales of the token's guidance span.
- **A window of a song**: `prompt + codes[lo..hi) + MUSIC_END` is read afresh into set 0 and
  `narVelocity` gets `T = hi − lo`. Its result must be an array the pipeline may write into: the
  velocity of known margin frames is replaced by `noise − known`.
- **`vaeDecode` of a part**: 60 latent frames around the samples that are kept must give those of
  the whole song's decode (the RS x3 decoders' halo; m-a-p's needs 16).

## Validating an engine

1. `yue2.cpp` builds natively on macOS (Metal) and dumps probes with its debug dumper (`tests/debug-nar-cossim.sh`,
   `tests/test-lm.sh`, `tests/test-vae.sh`). Compare logits, NAR probes and VAE output for the same inputs
   (cosine similarity ≥ 0.999 per probe for Q8_0 weights is a good bar).
2. End to end: same request and seeds through the app and through `yue-synth`: the score and the first
   music tokens should match exactly (argmax-stable steps), the audio should sound like the same take.

## Local model mirror for tests

Do not fill the browser's OPFS with multi-GB files during development: serve a local folder laid out as
`<repo>/<path>` (e.g. `~/yue2-models/Serveurperso/YuE2-GGUF/YuE2-3B-Q6_K.gguf`) with CORS + Range,
and open the app with `?models=http://localhost:8090`. `openSource()` then reads with Range requests
and never caches (`src/lib/yue2/storage.ts`).
