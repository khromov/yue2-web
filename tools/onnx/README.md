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

| checkpoint | file | revision |
| --- | --- | --- |
| m-a-p/YuE2-3B | `model.safetensors`, `config.json`, `modeling_yue2.py` | `8f24312f187763b9854adeec87e437e2b03bbff1` |
| goldhub/YuE2-RS-FTW-4.6B | `model.safetensors`, `config.json`, `modeling_yue2.py` | `32da3a2bec7c6316cdbc43b62129171420be7c43` |
| m-a-p/YuE2-Vae | `model.safetensors`, `config.json`, `modeling_vae.py` | `152733a19ad43aa67e367f9b5503ef8075bb5126` |
| goldhub/YuE2-VAE-RS-x3 | `VAE-RS/YuE2-VAE-RS-x3_v1.safetensors`, `VAE-RS/kit/yue2_vae_rs.py` (+ `reference/`) | `34fffc5d08d7f0595a0ec6b9405b4e1aded70803` |

```sh
R=https://huggingface.co/m-a-p/YuE2-3B/resolve/8f24312f187763b9854adeec87e437e2b03bbff1
curl -L -C - -o ~/yue2-models/onnx-src/m-a-p/YuE2-3B/model.safetensors $R/model.safetensors   # and config.json, modeling_yue2.py
```

## Export

```sh
OUT=~/yue2-models/onnx-placeholder        # a local mirror laid out as <repo>/<path>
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

## The graphs

Every graph keeps its weights in `<graph>.onnx.data` next to `<graph>.onnx`; the engine loads one
graph at a time (so a load never holds more than one segment, ~400–600 MB, in JS memory).

**AR (music tower)**, run in order for one forward:

| graph | inputs → outputs |
| --- | --- |
| `ar_embed` | `ids [1,T]` int32 → `hidden [1,T,2048]` (GatherBlockQuantized, 8-bit) |
| `ar_s0 … ar_sK` | `hidden`, `position_ids [1,T]`, `cos/sin [T,64]`, `slot_tokens [3]`, per slot `seqlens_k.i`, `total_sequence_length.i`, per layer and slot `past_key.l.i / past_value.l.i [1,8,R,128]` f16 → `hidden_out`, `present_key.l.i / present_value.l.i` |
| `ar_head_abc`, `ar_head_semantic` | `hidden`, `last [n]` int64 → `logits [n,151849]` / `[n,32769]`: final norm + only the phase's LM-head rows |

One AR call carries up to three sequences ("slots", the guidance streams) concatenated along the
token axis: the projections and the MLP run on all tokens at once (the weights are read once per
step for the three streams), the attention is split per slot into three batch-1
`GroupQueryAttention` nodes, each bound to its own set's KV buffers. Batch-1 matters: onnxruntime's
WebGPU flash attention (prefill and split-KV decode) only runs at batch 1. Unused slots get one
dummy token over a one-row dummy cache. The KV buffers are bound as GQA's past **and** present
tensors (shared buffer), so the new rows are written in place at each set's length. RoPE angles
come from the engine (computed in float64) through `cos/sin` rows indexed by `position_ids`.

**NAR (sound tower)**: `nar_s0 … nar_sK`; the first takes `x [1,N,64]` (START/END zero frames
included), `tfeat [1,256]` (time features) and `pe [1,N,2048]` (frame embedding); the last
outputs `velocity [1,N,64]`. Each layer reads rows `[0, ar_len)` of its layer's AR cache, joins its
own K/V of the block and runs `MultiHeadAttention` without a mask (the two query heads of a KV head
folded into the sequence axis).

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
node tools/onnx/browser/run.mjs song    '"http://localhost:8091"' '"yue2-3b"' '"q8"' '"map-vae"' '{"duration":10}'
```

`dev/` holds the capability and performance probes used to choose the design.
