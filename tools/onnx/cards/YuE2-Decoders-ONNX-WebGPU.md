---
license: cc-by-nc-4.0
base_model:
  - m-a-p/YuE2-Vae
  - goldhub/YuE2-VAE-RS-x3
library_name: onnxruntime
pipeline_tag: audio-to-audio
tags:
  - onnx
  - webgpu
  - onnxruntime-web
  - vae
  - yue2
---

# YuE2 decoders · ONNX for onnxruntime-web (WebGPU)

The two decoders (64-channel latents at 25 Hz → 48 kHz stereo) of the YuE2 models, as ONNX graphs
for the `onnx-webgpu` engine of [yue2-web](https://github.com/khromov/yue2-web):

| folder      | decoder                                                                                     | authors                                 | licence                                                            |
| ----------- | ------------------------------------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------ |
| `map-vae/`  | [m-a-p/YuE2-Vae](https://huggingface.co/m-a-p/YuE2-Vae) (decoder only)                      | m-a-p                                   | CC BY-NC 4.0 (`map-vae/LICENSE`, `map-vae/THIRD_PARTY_NOTICES.md`) |
| `rs-x3-v1/` | [goldhub/YuE2-VAE-RS-x3](https://huggingface.co/goldhub/YuE2-VAE-RS-x3) `YuE2-VAE-RS-x3_v1` | Ruach Studio, adapting m-a-p's YuE2-Vae | CC BY-NC 4.0 (`rs-x3-v1/LICENSE`)                                  |

Non-commercial use only. All credit for the decoders goes to their authors. These are re-exports of
their weights: weight norm folded, float32 as published (the RS decoder is specified float32-only),
split into a chain of stage graphs (`vae_s0 … vae_sN`, run in turn) so that onnxruntime-web keeps
less in GPU memory at once. `manifest.json` gives the files, their sha256, and `receptive`: the latent
frames of context a tile needs each side for an exact tiled decode (12 for m-a-p's decoder, 60 for RS
x3).

Validation: the RS x3 graphs reproduce Ruach Studio's reference decode (`VAE-RS/kit/verify.py`,
1600 frames, three tiles) within 1.3e-6 (their bar: 1e-4); both decoders match their PyTorch code
within 1.5e-5 (tiled, in Chrome on WebGPU). Made by
[tools/onnx/export_vae.py](https://github.com/khromov/yue2-web/tree/main/tools/onnx).
