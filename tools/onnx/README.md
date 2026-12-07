# ONNX exports for the `onnx-webgpu` engine

Scripts that turn the YuE2 checkpoints into the ONNX graphs run by `src/lib/engines/onnx/`
(onnxruntime-web, WebGPU execution provider), and that validate them. The graphs are written by
hand, tensor by tensor, from the memory-mapped safetensors: nothing is traced, the whole model
never sits in memory (an export peaks at a few hundred MB beyond the page cache).

## Setup

```sh
cd tools/onnx
uv sync --python 3.13        # numpy, onnx, onnxruntime, safetensors; torch + transformers for the references
```

Sources (pinned revisions, the same as `src/lib/yue2/models.ts`), e.g. under `~/yue2-models/onnx-src/`:

| checkpoint               | file                                                                                 | revision                                   |
| ------------------------ | ------------------------------------------------------------------------------------ | ------------------------------------------ |
| m-a-p/YuE2-3B            | `model.safetensors`, `config.json`, `modeling_yue2.py`                               | `8f24312f187763b9854adeec87e437e2b03bbff1` |
| goldhub/YuE2-RS-FTW-4.6B | `model.safetensors`, `config.json`, `modeling_yue2.py`                               | `32da3a2bec7c6316cdbc43b62129171420be7c43` |
| m-a-p/YuE2-Vae           | `model.safetensors`, `config.json`, `modeling_vae.py`                                | `152733a19ad43aa67e367f9b5503ef8075bb5126` |
| goldhub/YuE2-VAE-RS-x3   | `VAE-RS/YuE2-VAE-RS-x3_v1.safetensors`, `VAE-RS/kit/yue2_vae_rs.py` (+ `reference/`) | `34fffc5d08d7f0595a0ec6b9405b4e1aded70803` |

```sh
R=https://huggingface.co/m-a-p/YuE2-3B/resolve/8f24312f187763b9854adeec87e437e2b03bbff1
curl -L -C - -o ~/yue2-models/onnx-src/m-a-p/YuE2-3B/model.safetensors $R/model.safetensors   # and config.json, modeling_yue2.py
```

## Export

```sh
OUT=~/yue2-models/skhromov        # a local mirror laid out as <owner>/<repo>/<path>
uv run python export_lm.py --model-id yue2-3b \
  --src  ~/yue2-models/onnx-src/m-a-p/YuE2-3B/model.safetensors \
  --config ~/yue2-models/onnx-src/m-a-p/YuE2-3B/config.json \
  --out $OUT/YuE2-3B-ONNX-WebGPU/q8 --bits 8 --layers-per-segment 7 \
  --source "m-a-p/YuE2-3B@8f24312f187763b9854adeec87e437e2b03bbff1"
uv run python export_lm.py --model-id ftw-4.6b ... --out $OUT/YuE2-RS-FTW-4.6B-ONNX-WebGPU/q8   # same for the 4.6B
uv run python export_vae.py --decoder map-vae  --src .../YuE2-Vae/model.safetensors --out $OUT/YuE2-Decoders-ONNX-WebGPU/map-vae
uv run python export_vae.py --decoder rs-x3-v1 --src .../YuE2-VAE-RS-x3_v1.safetensors --out $OUT/YuE2-Decoders-ONNX-WebGPU/rs-x3-v1
uv run python gen_catalog.py --root $OUT  # writes src/lib/engines/onnx/catalog.ts (files and sizes)
```

`--bits 4` makes the optional int4 variant (`--out .../q4`). Each output folder has a
`manifest.json` (files, sizes, sha256, layer ranges) that `gen_catalog.py` turns into the engine's
catalog. Serve the mirror with CORS and Range (`npx http-server ~/yue2-models --cors -p 8091`) and
open the app with `?models=http://localhost:8091`.

## Hosting

The exports are public model repos on Hugging Face, pinned in `src/lib/engines/onnx/descriptor.ts`
(`ONNX_HF_OWNER`, `ONNX_REPOS`):

| repo                                                                                                  | commit                                     | files | bytes         |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------ | ----- | ------------- |
| [skhromov/YuE2-3B-ONNX-WebGPU](https://huggingface.co/skhromov/YuE2-3B-ONNX-WebGPU)                   | `200e89e27f275188ce4d51ec197bd56088677936` | 135   | 3,955,411,272 |
| [skhromov/YuE2-RS-FTW-4.6B-ONNX-WebGPU](https://huggingface.co/skhromov/YuE2-RS-FTW-4.6B-ONNX-WebGPU) | `a1ded17d143f31d5ddf52e95a5322826d07fc8ca` | 180   | 5,057,034,626 |
| [skhromov/YuE2-Decoders-ONNX-WebGPU](https://huggingface.co/skhromov/YuE2-Decoders-ONNX-WebGPU)       | `902cb5e1ddbf5675ce9d02b112b970d252868dca` | 61    | 1,068,434,527 |

Each holds the mirror folder as it is: the model card (`cards/*.md` as `README.md`), the licence
and attribution files of the source repos, the graphs and their manifests.

```sh
uv run python upload_hf.py --owner skhromov --root ~/yue2-models/skhromov   # resumable; prints the commits
uv run python verify_hf.py --repo skhromov/YuE2-3B-ONNX-WebGPU --commit <sha> --local ~/yue2-models/skhromov/YuE2-3B-ONNX-WebGPU
```

`verify_hf.py` checks every file's size on the Hub and fetches a random 64-byte range of each from
`…/resolve/<commit>/<path>` as the browser does (`Origin: https://khromov.github.io`, redirects
followed): 206, the right `Content-Range` total, CORS headers on every hop, the bytes equal to the
local file's, and a CORS preflight for `Range`. A new upload needs the new commits pinned in the
descriptor.

## The graphs

Every graph keeps its weights in `<graph>.onnx.data` next to `<graph>.onnx`; the engine loads one
graph at a time (so a load never holds more than one segment, ~400–600 MB, in JS memory).

**AR (music tower)**, run in order for one forward:

| graph                             | inputs → outputs                                                                                                                                                                                                                                 |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ar_embed`                        | `ids [1,T]` int32 → `hidden [1,T,2048]` (GatherBlockQuantized, 8-bit)                                                                                                                                                                            |
| `ar_s0 … ar_sK`                   | `hidden`, `position_ids [1,T]`, `cos/sin [T,64]`, `slot_tokens [3]`, per slot `seqlens_k.i`, `total_sequence_length.i`, per layer and slot `past_key.l.i / past_value.l.i [1,8,R,128]` f16 → `hidden_out`, `present_key.l.i / present_value.l.i` |
| `ar_head_abc`, `ar_head_semantic` | `hidden`, `last [n]` int64 → `logits [n,151849]` / `[n,32769]`: final norm + only the phase's LM-head rows                                                                                                                                       |

One AR call carries up to three sequences ("slots", the guidance streams) concatenated along the
token axis: the projections and the MLP run on all tokens at once (the weights are read once per
step for the three streams), the attention is split per slot into three batch-1
`GroupQueryAttention` nodes, each bound to its own set's KV buffers. Batch-1 matters: onnxruntime's
WebGPU flash attention (prefill and split-KV decode) only runs at batch 1. Unused slots get one
dummy token over a one-row dummy cache. The KV buffers are bound as GQA's past **and** present
tensors (shared buffer), so the new rows are written in place at each set's length. RoPE angles
come from the engine (computed in float64) through `cos/sin` rows indexed by `position_ids`.

**NAR (sound tower)**, run in this order for one velocity evaluation:

| graph         | inputs → outputs                                                                                                                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nar_in`      | `x [1,N,64]` (START/END zero frames included), `tfeat [1,256]` (time features), `pe [1,N,2048]` (frame embedding) → `hidden [1,N,2048]`                                                           |
| `nar_kv<l>`   | `hidden`, `position_ids [1,N]`, `cos/sin [N,64]`, `ar_len [1]`, `past_key.l / past_value.l [1,8,R,128]` → `key / value [1,8,ar_len+N,128]` f16: the cache's prefix rows, then the block's own K/V |
| `nar_attn<l>` | `hidden`, `q_start / q_end [1]`, `position_ids [1,C]`, `cos/sin`, `key / value` → `hidden_out [1,C,2048]` (the last layer: `velocity [1,C,64]`)                                                   |

Per layer, `nar_kv<l>` runs once over the layer's whole input (input norm, K/V projections,
QK-norm, RoPE at positions `ar_len + i`) and joins rows `[0, ar_len)` of its layer's AR cache;
then `nar_attn<l>` runs once per chunk of C query rows: its own rows of `hidden`, the query
projection, `MultiHeadAttention` without a mask over all the keys (the two query heads of a KV
head folded into the sequence axis), the output projection and the MLP. The engine copies each
chunk's rows into the next layer's input (two `[N, 2048]` buffers in turn); the last layer's chunks
end with the final norm and `llm2vae`. One run's attention scores are `[8, 2C, ar_len + N]` float16,
so the memory of a run is set by C, not by the song (see the design notes).

**Decoder**: `vae_decoder`: `latent [1,64,T]` → `audio [1,2,L]`, weight norm folded, float32.
The manifest's `receptive` is the exact halo (in latent frames) a tile needs: 12 for m-a-p's
decoder, 60 for RS x3 (three dilated units at the latent rate).

## Precision

- Weights: `MatMulNBits` 8-bit symmetric, blocks of 32, one scale per block (as GGUF Q8_0); the
  embedding is `GatherBlockQuantized` 8-bit with the same blocks. onnxruntime-web 1.31's WebGPU EP
  supports `bits=8` (checked bit-exact against numpy, `src/routes/dev/onnx/cap.ts`).
- AR activations float32 (the residual stream holds values up to ~1.7e4 on the first token),
  attention and the KV cache float16 (as yue2.cpp).
- NAR: residual stream, norms and RoPE float32; matmuls and attention float16 (`--nar-dtype f16`,
  the default; `f32` is ~2.5× slower).
- Decoders float32.

## Validation

```sh
uv run python make_case.py --out case.npz          # tokens from the pipeline's tokenizer fixtures + seeded codes
uv run python reference.py --src .../model.safetensors --config .../config.json \
    --modeling .../modeling_yue2.py --case case.npz --out ref.npz          # PyTorch, modeling_yue2.DecoderLayer
uv run python validate_cpu.py --onnx $OUT/YuE2-3B-ONNX-WebGPU/q8 --case case.npz --ref ref.npz \
    --out cpu.npz --browser-case ~/yue2-models/onnx-dev/val/case-3b-q8       # ORT CPU vs PyTorch
uv run python validate_vae.py --decoder map-vae --onnx $OUT/YuE2-Decoders-ONNX-WebGPU/map-vae \
    --src .../YuE2-Vae/model.safetensors --modeling .../modeling_vae.py --browser-case ~/yue2-models/onnx-dev/val/vae-map
```

The case is a scenario of backend calls (prefill, step decode, continuation prefill, trim, copy,
batched decode over three sets of different lengths, NAR evaluations); `validate_cpu.py` runs it
through the graphs with ORT CPU, and the browser bench runs the same scenario through the real
engine (`window.yue2onnx.runCase` on `/dev/onnx`), comparing with both:

```sh
npm run dev -- --port 5180 &
node tools/onnx/browser/run.mjs runCase '"http://localhost:8091"' '"http://localhost:8091/onnx-dev/val/case-3b-q8"' '"yue2-3b"' '"q8"'
node tools/onnx/browser/run.mjs runVae  '"http://localhost:8091"' '"http://localhost:8091/onnx-dev/val/vae-map"' '"map-vae"'
node tools/onnx/browser/run.mjs bench   '"http://localhost:8091"' '"yue2-3b"' '"q8"' '{"decoder":"map-vae"}'
# one sound-tower evaluation near the end of the window (T = 8000 over a 9500-row prefix)
node tools/onnx/browser/run.mjs bench   '"http://localhost:8091"' '"yue2-3b"' '"q8"' '{"skipAR":true,"narT":[8000],"narPrefix":9500,"narReps":0}'
node tools/onnx/browser/run.mjs song    '"http://localhost:8091"' '"yue2-3b"' '"q8"' '"map-vae"' '{"duration":10}'
# the deployed path: production build under /yue2-web, files from Hugging Face cached in OPFS,
# the pipeline in the app's engine worker; two songs, the second loading from the cache
BASE_PATH=/yue2-web npm run build && BASE_PATH=/yue2-web npx vite preview --port 5190 &
node tools/onnx/browser/run.mjs --persistent --url http://localhost:5190/yue2-web/dev/onnx \
  workerSong null '"yue2-3b"' '"q8"' '"map-vae"' '{"duration":10,"steps":24}' 2
```

`--persistent` runs Chrome on a real profile in a temp folder (deleted at the end): Playwright's
default contexts are incognito-like, keep OPFS in memory, and stall after about 1 GB of downloads.

`dev/` holds the capability and performance probes used to choose the design.

### Results (q8, 2026-12-06)

The case: 348 tokens (prompt 99, score to 147, 200 seeded music codes, music end), 200 latent frames,
NAR at t = 0.97 and 0.21. "cos" is the cosine similarity of the whole output vector (151,849 or
32,769 logits; 200×64 velocities), "max" the largest absolute difference, "argmax" how many logit
vectors pick the same top token. The PyTorch reference runs the bf16 checkpoint in float32.

|      | stage                       | ORT CPU vs PyTorch                    | Chrome WebGPU vs PyTorch          | Chrome WebGPU vs ORT CPU   |
| ---- | --------------------------- | ------------------------------------- | --------------------------------- | -------------------------- |
| 3B   | prefill (3)                 | cos ≥ 0.999983, max 0.083, argmax 3/3 | cos ≥ 0.999983, max 0.080, 3/3    | cos 1.000000, max 0.0042   |
|      | decode (12)                 | cos ≥ 0.999963, max 0.150, 11/12¹     | cos ≥ 0.999963, max 0.147, 11/12¹ | cos 1.000000, max 0.023    |
|      | continuation (3)            | cos ≥ 0.999949, max 0.088, 3/3        | cos ≥ 0.999950, max 0.088, 3/3    | cos 1.000000, max 0.0057   |
|      | batched decode, 3 sets (15) | cos ≥ 0.999937, max 0.086, 15/15      | cos ≥ 0.999938, max 0.085, 15/15  | cos 1.000000, max 0.0056   |
|      | NAR velocity (2)²           | cos ≥ 0.999879, max 0.169             | cos ≥ 0.999880, max 0.171         | cos ≥ 0.999998, max 0.020  |
| 4.6B | prefill (3)                 | cos ≥ 0.999989, max 0.067, 3/3        | cos ≥ 0.999989, max 0.068, 3/3    | cos 1.000000, max 0.0037   |
|      | decode (12)                 | cos ≥ 0.999964, max 0.267, 12/12      | cos ≥ 0.999966, max 0.261, 12/12  | cos 1.000000, max 0.028    |
|      | continuation (3)            | cos ≥ 0.999958, max 0.088, 3/3        | cos ≥ 0.999958, max 0.086, 3/3    | cos 1.000000, max 0.0061   |
|      | batched decode, 3 sets (15) | cos ≥ 0.999974, max 0.062, 15/15      | cos ≥ 0.999974, max 0.061, 15/15  | cos 1.000000, max 0.0031   |
|      | NAR velocity (2)²           | cos ≥ 0.999788, max 0.045             | cos ≥ 0.999789, max 0.045         | cos ≥ 0.999997, max 0.0055 |

¹ the one miss is a near-tie in the reference itself (top two logits 7.7444 and 7.7386).
² the chunked sound tower (2026-12-07), run in 4 chunks of 51 query rows (`validate_cpu.py
--nar-chunk 64`, `runCase`'s default) so the chunk seams are checked. The earlier one-run-per-layer
graphs gave cos ≥ 0.999876 / 0.999806 against PyTorch (3B / 4.6B), and the two agree with each other
at cos ≥ 0.999995 / 0.999982 on ORT CPU: the change is float16 rounding order (the residual add no
longer fused into the next layer's norm), up in one case, down in the other.

Decoders (seeded latents, tiles with the exact halo so the seams are checked; audio peak ≈ 0.9):

| decoder               | ORT CPU vs PyTorch (whole / tiled) | Chrome WebGPU tiled vs PyTorch | reference of the authors                                                           |
| --------------------- | ---------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------- |
| map-vae (160 frames)  | max 1.2e-5 / 1.2e-5                | max 1.1e-5                     | —                                                                                  |
| rs-x3-v1 (200 frames) | max 3.5e-6 / 3.5e-6                | max 1.5e-5                     | Ruach Studio's `verify.py` excerpts (1600 frames, core 750): max 1.3e-6 (bar 1e-4) |

A tile with a halo shorter than the receptive field misses by 0.14 (map-vae) and 0.034 (RS x3):
the halo is load-bearing, the recorded one exact.

End to end through the shared pipeline (`window.yue2onnx.song`, and `workerSong` through the app's
engine worker from the production build under `/yue2-web`): 3B + map-vae and 4.6B + RS x3, 10 s,
dual guidance (3 streams), 24 multistep steps: sensible ABC scores, finite audio (RMS 0.09 / 0.17).

The chunked sound tower (2026-12-07): one evaluation of the 3B at T = 8000 over a 9500-row prefix
(`bench` with `narT: [8000]`, the device's `maxBufferSize` 4,294,967,292) completed with finite
velocities, in 9 chunks of 890 query rows (475 MiB of scores per run); the earlier graphs needed
one 4.48 GB score buffer there. A 10 s song through the main UI (`ui-song.mjs`, 3B) finished from
the local mirror and again from Hugging Face at the pinned commits, on a temporary on-disk profile.

## Performance (Apple M3, 16 GB, Chrome 158, JSPI build, 2026-12-06)

**Measured on a shared, heavily loaded machine** (other agents' browsers on the same GPU, a Linux
VM, 11–14 GB of swap in use): the same run varied up to 10× between attempts. The table gives the
best observed value and, in brackets, the range; re-run serially for a fair comparison
(`node tools/onnx/browser/run.mjs --gpumem bench ...`).

|                               | 3B q8                                                       | 4.6B q8                            |
| ----------------------------- | ----------------------------------------------------------- | ---------------------------------- |
| AR prefill                    | 336 tok/s (256-token prompt), 308 tok/s (1500); worst 68    | 151 tok/s in a song; worst 58      |
| AR decode, 1 set              | 51–57 ms/step at 256–1500 tokens (up to 870 under swapping) | 125 ms/token in a song (141–886)   |
| AR decode, 3 sets             | 65–77 ms/step (up to 766)                                   | 127 ms/step in a song (171–881)    |
| NAR, T = 250, 1500-row prefix | 1.0 s (T=200, 348 prefix) – 2.0 s per evaluation            | 0.89 s                             |
| NAR, T = 1500                 | 8.5 s                                                       | 8.9 s                              |
| NAR, T = 4500                 | 28.7 s                                                      | 49 s                               |
| VAE, s per minute of audio    | map-vae 17–39 s; RS x3 73–91 s                              | (decoder independent of the model) |
| GPU process peak (footprint)  | AR 3.7 GB (3 sets, 1792 rows); NAR 6.1 GB (T=4500)          | AR 4.5 GB; NAR 7.4 GB (T=4500)     |
| Decoder peak                  | 6–7 GB (map-vae and RS x3, tiles of 128 frames)             |                                    |

The NAR rows were measured with the earlier sound-tower graphs (one run per layer over the whole
block, before 2026-12-07). The chunked graphs that replaced them do the same arithmetic in more,
smaller runs and have not been re-timed; their GPU memory no longer grows with the attention
scores (512 MiB at most per run instead of 1.5 GB at T = 4500).

"GPU process peak" is the footprint of Chrome's GPU process (Metal allocations land there on
macOS), sampled every 0.5 s by `run.mjs --gpumem`: weights + KV cache + onnxruntime's buffer cache.
Downloads: 3B 3.96 GB (2.44 music tower + 1.52 sound tower), 4.6B 5.06 GB (3.00 + 2.05), decoders
0.27 GB (map-vae) and 0.80 GB (RS x3).

## Design notes and known limits

- **Flash attention only at batch 1.** onnxruntime's WebGPU GQA/MHA use flash attention (prefill
  and split-KV decode) only for batch 1; batched decode at B=3 fell back to a path 2–4× slower
  with length. Hence the slotted AR graphs (one batch-1 GQA per stream).
- **NAR attention is the naive path, so it runs in query chunks.** `MultiHeadAttention` without
  a KV cache never takes the flash path in this build (tested with past/present inputs and with 16
  expanded heads too): its float16 scores are materialised in one buffer. Over the whole block
  they were [8, 2N, arLen + N]: 1.5 GB at T = 4500 (3:00 with a 1500-token prompt), 5.6 GB at
  T = 9000, past the 4 GB `maxBufferSize` of Apple GPUs, which limited songs to about 5 minutes
  until 2026-12-07. Now each layer computes its keys/values once (`nar_kv<l>`) and the attention
  and MLP run over chunks of C query rows in separate runs (`nar_attn<l>`; chunks inside one run
  would all stay alive). `narChunks` (math.ts) picks C, the same for every chunk (one shape, so the
  runs reuse their buffers; the last chunk ends at N and may overlap the one before), as large as
  keeps the scores [8, 2C, arLen + N] under min(512 MiB, maxBuffer / 2): one chunk for short songs,
  17 of 677 rows at the end of the sound window (T ≈ 11,500, 8:00, over a 1,500-token prompt). What
  still grows with T is small: a layer's hidden state [N, 2048] float32 (94 MB at the window's end)
  and its keys/values [8, arLen + N, 128] float16 (50 MB), under even WebGPU's default 128 MB
  binding limit. `narVelocity` keeps a preflight on those as a safety net, which songs within the
  window never reach.
- **One run keeps all its intermediates.** onnxruntime-web's WebGPU buffer manager does not reuse
  a buffer within a run (and `storageBufferCacheMode: 'disabled'` crashes with "buffer used in
  submit while destroyed"), so a run's memory is the sum of its intermediates: the NAR runs one
  layer's chunk per run, the decoders are split into stage graphs and decoded in uniform windows
  (128 frames + the halo each side, a short tail never decoded twice).
- **The buffer cache never shrinks while onnxruntime's WebGPU context lives.** The engine reopens
  the context whenever nothing is resident (no tower, no KV cache), which in the pipeline happens
  before the decoder and before the next song's music tower; the decoder's context frees each
  run's buffers (`storageBufferCacheMode: 'lazyRelease'`). In a 10 s song through the UI the GPU
  process went from 4.7 GB (sound stage) to 0.75 GB before the decoder, peaked at 2.6 GB while
  decoding and held 1.0 GB afterwards, where earlier builds held the decoder's 6–7 GB cache.
- **Per-op overhead.** A decode step is ~1000 small kernels; the JSPI build of onnxruntime-web
  (used when `WebAssembly.Suspending` exists, i.e. Chrome 137+) cut the decode step by 16% (1 set)
  to 31% (3 sets) against the Asyncify build, which is the fallback elsewhere. Graph capture would remove the overhead but
  needs static shapes and would duplicate the weights in a second session.
- **fp16 NAR matmuls** use `enableMatmulFp32Accumulation` (fp32 accumulators): with it the fp16
  sound tower is as accurate as the fp32 one (table above) and ~2.2× faster.
- **map-vae length.** m-a-p's decoder makes 1920·T − 64 samples (no output padding, as its
  `modeling_vae.py`); the engine returns 1920·T per channel with the last 64 samples zero. RS x3
  makes 1920·T.
- No int4 variant was exported: it was not faster than int8 in the WebGPU MatMulNBits probes
  (`dev/make_perf_probes.py`), and the 4.6B authors advise against < 6-bit. `--bits 4` works.
