---
license: cc-by-nc-sa-4.0
base_model:
  - goldhub/YuE2-RS-FTW-4.6B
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

# YuE2-RS-FTW-4.6B · ONNX for onnxruntime-web (WebGPU)

ONNX graphs of [goldhub/YuE2-RS-FTW-4.6B](https://huggingface.co/goldhub/YuE2-RS-FTW-4.6B),
Ruach Studio's 38-layer YuE2 grown from [m-a-p/YuE2-3B](https://huggingface.co/m-a-p/YuE2-3B), made
for the `onnx-webgpu` engine of [yue2-web](https://github.com/khromov/yue2-web): song generation that
runs entirely in the browser on onnxruntime-web's WebGPU execution provider.

All credit for the model goes to its authors: Ruach Studio (YuE2-RS-FTW-4.6B) and m-a-p (YuE2, its
architecture, tokenizer and the 3B it was grown from). This is a re-export of the weights (8-bit
quantized, re-laid out as ONNX graphs) and, as an adaptation, it is shared under the same licence:
**CC BY-NC-SA 4.0, non-commercial use only** (`LICENSE`, copied from goldhub/YuE2-RS-FTW-4.6B). The base
model's licence and notices are in `base/` (CC BY-NC 4.0, from m-a-p/YuE2-3B).

The authors advise against quantizations below 6 bits for this model: these graphs are 8-bit
(blocks of 32, one scale per block, the same scheme as their Q8_0 GGUF).

## Files (`q8/`)

| graphs                                                   | what                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ar_embed`                                               | token embedding, 8-bit (GatherBlockQuantized)                                                                                                                                                                                                                                                                                                                  |
| `ar_s0 … ar_s5`                                          | music tower (AR), 7 layers each (the last 3): MatMulNBits 8-bit, GroupQueryAttention over an external float16 KV cache (three sequences per call, one batch-1 attention each)                                                                                                                                                                                  |
| `ar_head_abc`, `ar_head_semantic`                        | final norm + only the LM-head rows a phase samples from                                                                                                                                                                                                                                                                                                        |
| `nar_in`, `nar_kv0 … nar_kv37`, `nar_attn0 … nar_attn37` | sound tower (NAR): `nar_in` embeds the latent frames; per layer, `nar_kv<l>` computes the keys/values (the AR cache's prefix + the block's own) once, `nar_attn<l>` runs attention + MLP over a chunk of query rows (the chunk sized to the device, so memory does not grow with the song); float16 matmuls with float32 accumulation, float32 residual stream |

Each `<graph>.onnx` keeps its weights in `<graph>.onnx.data`; `manifest.json` lists every file with
its size and sha256. About 3.00 GB (music tower) + 2.05 GB (sound tower). Decoders:
`YuE2-Decoders-ONNX-WebGPU`. Made reproducibly from `model.safetensors` at revision
`32da3a2bec7c6316cdbc43b62129171420be7c43` by the scripts in
[tools/onnx](https://github.com/khromov/yue2-web/tree/main/tools/onnx), which also document the graphs.
