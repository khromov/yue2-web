# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "safetensors", "torch"]
# ///
"""Add the 256 chain's excerpts to Ruach Studio's decoder reference, which has none.

    uv run tools/webgpu-gguf/chain-reference.py <VAE-RS dir> out.npz
    bun tools/webgpu-gguf/make-reference.mjs --only rs --rs-npz out.npz --out <reference dir>

<VAE-RS dir> is that folder of goldhub/YuE2-VAE-RS-x3, with the chain's two files and kit/ (their
PyTorch code and reference/yue2_vae_rs_reference.npz). Runs on the CPU: about a minute.
"""

import sys
from pathlib import Path

import numpy as np
import torch

src, out = Path(sys.argv[1]), Path(sys.argv[2])
sys.path.insert(0, str(src / "kit"))
import yue2_vae_rs256 as wide  # noqa: E402

ref = dict(np.load(src / "kit/reference/yue2_vae_rs_reference.npz"))
chain = wide.load_chain(
    src / "YuE2-VAE-RS-U1_v1_165K.safetensors", src / "YuE2-VAE-RS-D256_v1_60K.safetensors"
)
audio = chain.decode_tiled(torch.from_numpy(ref["latents"]))[0].numpy()
win = ref["v1_excerpts"].shape[-1]
ref["chain_excerpts"] = np.stack([audio[:, o : o + win] for o in ref["offsets"]])
np.savez(out, **ref)
print(f"{out}: chain_excerpts {ref['chain_excerpts'].shape} at {ref['offsets'].tolist()}")
