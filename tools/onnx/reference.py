"""PyTorch reference of the YuE2 backbone for fixed inputs, from the model's own modeling_yue2.py.

One hybrid pass (modeling_yue2's nar_velocity masks: AR causal, NAR block sees the AR prefix and
itself) over [AR tokens ; NAR block] gives both the AR logits at any AR position (causal, so
identical to a prefill or to step-by-step decoding) and the NAR velocity. The layers are built
from modeling_yue2.DecoderLayer and loaded one at a time from the memory-mapped checkpoint in
float32, so the whole model never sits in memory (about 0.5 GB peak beyond the activations).

Differences from nar_velocity, both on purpose: the flow time is given after the shift (as the
engine contract passes it), and the frame embedding is computed from its formula in float32 (as
yue2.cpp does) instead of read from the checkpoint's bf16 copy of the table.

Usage:
  uv run python reference.py --src model.safetensors --config config.json \
      --modeling path/to/modeling_yue2.py --case case.npz --out ref.npz
The case (from make_case.py) holds: ids [P] int64, logit_pos [K] int64, nar_x [E,T,64] f32,
nar_t [E] f32 (E evaluations over the same prefix ids).
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import sys
import time

import numpy as np
import torch

from common import SafeTensors, frame_pos_embed, timestep_features

PHASES = {"abc": (0, 151849), "semantic": (151852, 32769)}


def load_modeling(path):
    spec = importlib.util.spec_from_file_location("modeling_yue2", path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules["modeling_yue2"] = mod
    spec.loader.exec_module(mod)
    return mod


def t32(a):
    return torch.from_numpy(np.ascontiguousarray(a, dtype=np.float32))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True)
    ap.add_argument("--config", required=True)
    ap.add_argument("--modeling", required=True)
    ap.add_argument("--case", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--threads", type=int, default=4)
    ap.add_argument("--max-layers", type=int, default=0, help="debug: only the first N layers")
    args = ap.parse_args()
    torch.set_num_threads(args.threads)
    torch.set_grad_enabled(False)

    mod = load_modeling(args.modeling)
    cfgd = json.load(open(args.config))
    if args.max_layers:
        cfgd["num_hidden_layers"] = min(cfgd["num_hidden_layers"], args.max_layers)
    cfg = mod.YuE2Config(**{k: v for k, v in cfgd.items() if k in mod.YuE2Config._inference_fields})
    st = SafeTensors(args.src)
    case = np.load(args.case)
    ids = case["ids"].astype(np.int64)
    P = len(ids)
    xs, ts = case["nar_x"], case["nar_t"]
    E, T = xs.shape[0], xs.shape[1]
    N = T + 2
    S = P + N
    H = cfg.hidden_size

    # inputs: token embeddings for the AR rows, latent embedding for the NAR rows (per evaluation)
    emb_raw = st.raw("model.embed_tokens.weight")
    x_ar = t32((emb_raw[ids].astype(np.uint32) << 16).view(np.float32))  # [P, H]
    W = lambda n: t32(st.f32(n))
    x_lat = np.zeros((E, N, 64), np.float32)
    x_lat[:, 1:T + 1] = xs
    h_lat = t32(x_lat) @ W("vae2llm.weight").T + W("vae2llm.bias")
    feats = t32(np.stack([timestep_features(float(t)) for t in ts]))  # [E, 256]
    te = torch.nn.functional.silu(feats @ W("time_embedder.mlp.0.weight").T + W("time_embedder.mlp.0.bias"))
    te = te @ W("time_embedder.mlp.2.weight").T + W("time_embedder.mlp.2.bias")  # [E, H]
    h_lat = h_lat + te[:, None, :] + t32(frame_pos_embed(N, H))[None]
    x = torch.cat([x_ar[None].expand(E, P, H), h_lat], 1)  # [E, S, H]

    # hybrid mask and routing, as nar_velocity builds them
    ar_mask = torch.zeros(1, S, dtype=torch.bool)
    ar_mask[0, :P] = True
    nar_mask = ~ar_mask
    arq, ark = ar_mask.unsqueeze(2).float(), ar_mask.unsqueeze(1).float()
    nq, nk = nar_mask.unsqueeze(2).float(), nar_mask.unsqueeze(1).float()
    causal = torch.tril(torch.ones(S, S))
    m = (arq * ark * causal) + (nq * ark) + (nq * nk)
    attn_mask = m.unsqueeze(1).masked_fill(m.unsqueeze(1) == 0, float("-inf")).masked_fill(m.unsqueeze(1) > 0, 0.0)
    attn_mask = attn_mask.expand(E, 1, S, S)
    rot = mod.RotaryEmbedding(cfg.head_dim, cfg.rope_theta)
    cos, sin = rot(torch.arange(S)[None].expand(E, S))
    route = ar_mask.expand(E, S)

    t0 = time.time()
    hidden_mid = {}
    for l in range(cfg.num_hidden_layers):
        layer = mod.DecoderLayer(cfg)
        pre = f"model.layers.{l}."
        sd = {k[len(pre):]: t32(st.f32(k)) for k in st.names() if k.startswith(pre)}
        layer.load_state_dict(sd, strict=True)
        x = layer(x, cos, sin, attention_mask=attn_mask, ar_mask=route)
        if l in (0, cfg.num_hidden_layers // 2):
            hidden_mid[l] = x[0].numpy().copy()
        del layer, sd
        print(f"layer {l} {time.time() - t0:.0f}s |h|max={x.abs().max():.1f}", flush=True)

    norm = mod.RMSNorm(H, cfg.rms_norm_eps)
    norm.weight.data = W("model.norm.weight")
    h = norm(x)  # [E, S, H]
    vel = (h[:, P + 1:P + 1 + T] @ W("llm2vae.weight").T + W("llm2vae.bias")).numpy()

    pos = case["logit_pos"].astype(np.int64)
    hp = h[0, pos]  # AR rows are the same in every evaluation
    out = {"velocity": vel, "hidden_last": h[0, P - 1].numpy(), "logit_pos": pos,
           "hmax_ar": float(x[0, :P].abs().max()), "hmax_nar": float(x[:, P:].abs().max())}
    for ph, (r0, n) in PHASES.items():
        lg = np.zeros((len(pos), n), np.float32)
        for a in range(r0, r0 + n, 16384):
            b = min(r0 + n, a + 16384)
            lg[:, a - r0:b - r0] = (hp @ t32(st.f32("lm_head.weight", slice(a, b))).T).numpy()
        out[f"logits_{ph}"] = lg
    for l, v in hidden_mid.items():
        out[f"hidden_l{l}"] = v
    np.savez(args.out, **out)
    print("saved", args.out, {k: v.shape for k, v in out.items() if hasattr(v, "shape")},
          "hmax ar/nar", out["hmax_ar"], out["hmax_nar"])


if __name__ == "__main__":
    main()
