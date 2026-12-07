---
license: cc-by-nc-4.0
base_model:
  - m-a-p/YuE2-3B
library_name: onnxruntime
pipeline_tag: text-to-audio
tags:
  - onnx
  - webgpu
  - onnxruntime-web
  - music-generation
  - lyrics-to-song
  - yue2
---

# YuE2-3B · ONNX for onnxruntime-web (WebGPU)

ONNX graphs of [m-a-p/YuE2-3B](https://huggingface.co/m-a-p/YuE2-3B), the lyrics-to-song model by
m-a-p, made for the `onnx-webgpu` engine of [yue2-web](https://github.com/khromov/yue2-web): song
generation that runs entirely in the browser on onnxruntime-web's WebGPU execution provider.

All credit for the model goes to its authors, m-a-p. This is a re-export of their weights
(8-bit quantized, re-laid out as ONNX graphs) and keeps their licence: **CC BY-NC 4.0,
non-commercial use only** (see `LICENSE` and `THIRD_PARTY_NOTICES.md`, copied from m-a-p/YuE2-3B).

## Files (`q8/`)

| graphs                                                   | what                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ar_embed`                                               | token embedding, 8-bit (GatherBlockQuantized)                                                                                                                                                                                                                                                                                                                                                                                 |
| `ar_s0 … ar_s3`                                          | music tower (AR), 7 layers each: MatMulNBits 8-bit (blocks of 32), GroupQueryAttention over an external float16 KV cache (three sequences per call, one batch-1 attention each)                                                                                                                                                                                                                                               |
| `ar_head_abc`, `ar_head_semantic`                        | final norm + only the LM-head rows a phase samples from (score text + score end; music codes + music end)                                                                                                                                                                                                                                                                                                                     |
| `nar_in`, `nar_kv0 … nar_kv27`, `nar_attn0 … nar_attn27` | sound tower (NAR): `nar_in` embeds the latent frames; per layer, `nar_kv<l>` computes the keys/values (the AR cache's prefix + the block's own) once, `nar_attn<l>` runs attention + MLP over a chunk of query rows (the chunk sized to the device, so memory does not grow with the song); flow-matching velocity of the latent frames over the AR cache; float16 matmuls with float32 accumulation, float32 residual stream |

Each `<graph>.onnx` keeps its weights in `<graph>.onnx.data`. `manifest.json` lists every file with
its size and sha256. About 2.44 GB (music tower) + 1.52 GB (sound tower). The decoders are in
`YuE2-Decoders-ONNX-WebGPU`.

The graphs, their inputs and outputs, and the scripts that made them (reproducible, from
`model.safetensors` at revision `8f24312f187763b9854adeec87e437e2b03bbff1`) are documented in
[tools/onnx](https://github.com/khromov/yue2-web/tree/main/tools/onnx).

## Validation

Against the PyTorch reference (m-a-p's `modeling_yue2.py`, float32), on a fixed prompt + score +
music-code sequence with prefill, step decoding, continuation prefill and batched decoding over three
sequences of different lengths: logits cosine ≥ 0.99993, NAR velocity cosine ≥ 0.99987; the same
numbers in Chrome on WebGPU (browser vs onnxruntime CPU: cosine 1.000000 on the logits).
