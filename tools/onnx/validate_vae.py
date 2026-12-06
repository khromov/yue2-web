"""Validate an exported decoder against its authors' PyTorch code, on CPU:
  - the whole-latent ONNX decode vs the PyTorch decode (modeling_vae.OobleckDecoder for map-vae,
    yue2_vae_rs.load_decoder for rs-x3-v1), seeded latents;
  - the tiled ONNX decode as the engine does it (core frames + the manifest's halo, cores kept)
    vs the same whole-latent PyTorch decode, so the seams are exact;
  - rs-x3-v1 with --rs-reference: Ruach Studio's own reference excerpts (verify.py's 1600 frames).
Writes the latents and the PyTorch audio for the browser bench (--browser-case).

  uv run python validate_vae.py --decoder map-vae --onnx DIR --src model.safetensors \
      --modeling modeling_vae.py [--frames 160 --core 64] [--browser-case PATH]
  uv run python validate_vae.py --decoder rs-x3-v1 --onnx DIR --src YuE2-VAE-RS-x3_v1.safetensors \
      --modeling yue2_vae_rs.py [--rs-reference yue2_vae_rs_reference.npz]
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import sys
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
import torch

from common import open_safetensors

HOP = 1920


def load_module(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


def torch_decoder(kind, src, modeling):
    if kind == "rs-x3-v1":
        mod = load_module(modeling, "yue2_vae_rs")
        dec = mod.load_decoder(src, "cpu")
        return lambda z: dec.decode(torch.from_numpy(z)).numpy()
    mod = load_module(modeling, "modeling_vae")
    cfg = json.load(open(Path(modeling).with_name("config.json")))["decoder_config"]
    dec = mod.OobleckDecoder(**{k: v for k, v in cfg.items() if k in (
        "out_channels", "channels", "latent_dim", "c_mults", "strides", "use_snake", "snake_type", "final_tanh")})
    st = open_safetensors(src)
    sd = {k[len("decoder."):]: torch.from_numpy(st.f32(k).copy()) for k in st.names() if k.startswith("decoder.")}
    dec.load_state_dict(sd, strict=True)
    dec.eval()

    def run(z):
        with torch.inference_mode():
            return dec(torch.from_numpy(z)).numpy()
    return run


def tiled(sess, z, core, halo, total):
    T = z.shape[-1]
    out = np.zeros((1, 2, total), np.float32)
    for s in range(0, T, core):
        e = min(T, s + core)
        lo, hi = max(0, s - halo), min(T, e + halo)
        y = sess.run(None, {"latent": np.ascontiguousarray(z[..., lo:hi])})[0]
        a, b = s * HOP, min(e * HOP, total)
        c0 = (s - lo) * HOP
        out[..., a:b] = y[..., c0:c0 + b - a]
    return out


def cmp(got, want):
    g, w = got.astype(np.float64).ravel(), want.astype(np.float64).ravel()
    return {"cos": float(g @ w / np.sqrt((g @ g) * (w @ w))), "max_abs": float(np.abs(g - w).max()),
            "ref_peak": float(np.abs(w).max()), "rms_ref": float(np.sqrt((w ** 2).mean()))}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--decoder", required=True, choices=["map-vae", "rs-x3-v1"])
    ap.add_argument("--onnx", required=True)
    ap.add_argument("--src", required=True)
    ap.add_argument("--modeling", required=True)
    ap.add_argument("--frames", type=int, default=160)
    ap.add_argument("--core", type=int, default=48)
    ap.add_argument("--seed", type=int, default=1234)
    ap.add_argument("--threads", type=int, default=4)
    ap.add_argument("--rs-reference", default="")
    ap.add_argument("--browser-case", default="")
    args = ap.parse_args()
    torch.set_num_threads(args.threads)
    d = Path(args.onnx)
    man = json.load(open(d / "manifest.json"))
    so = ort.SessionOptions()
    so.intra_op_num_threads = args.threads
    stages = [ort.InferenceSession(str(d / f"{g['name']}.onnx"), so, providers=["CPUExecutionProvider"])
              for g in man["graphs"]]

    class Chain:
        def run(self, _, feeds):
            x = feeds["latent"]
            for i, st in enumerate(stages):
                x = st.run(None, {"latent" if i == 0 else "x": x})[0]
            return [x]
    sess = Chain()
    ref = torch_decoder(args.decoder, args.src, args.modeling)

    g = torch.Generator().manual_seed(args.seed)
    z = (torch.randn(1, 64, args.frames, generator=g) * 0.8).numpy()
    t0 = time.time()
    want = ref(z)
    t1 = time.time()
    whole = sess.run(None, {"latent": z})[0]
    t2 = time.time()
    print(f"{args.decoder}: {args.frames} frames, torch {t1 - t0:.1f}s, ORT CPU {t2 - t1:.1f}s, out {whole.shape}")
    print("  whole ONNX vs torch:", cmp(whole, want))
    halo = man["receptive"]
    tl = tiled(sess, z, args.core, halo, want.shape[-1])
    print(f"  tiled ONNX (core {args.core}, halo {halo}) vs torch:", cmp(tl, want))
    short = tiled(sess, z, args.core, max(1, halo // 4), want.shape[-1])
    print(f"  (control: halo {max(1, halo // 4)} is too short) vs torch:", cmp(short, want))
    if args.browser_case:
        p = Path(args.browser_case)
        blobs = {"latents_tm": np.ascontiguousarray(z[0].T), "audio": want[0]}
        index, off = {}, 0
        with open(Path(str(p) + ".bin"), "wb") as f:
            for k, a in blobs.items():
                b = a.astype(np.float32).tobytes()
                index[k] = {"dtype": "float32", "shape": list(a.shape), "offset": off, "length": len(b)}
                f.write(b)
                off += len(b)
        json.dump({"frames": args.frames, "decoder": args.decoder, "blobs": index}, open(Path(str(p) + ".json"), "w"))
    if args.rs_reference:
        r = np.load(args.rs_reference)
        z = r["latents"]
        t0 = time.time()
        y = tiled(sess, z, 750, halo, HOP * z.shape[-1])
        win = 4096
        got = np.stack([y[0, :, o:o + win] for o in r["offsets"]])
        exp = r["v1_excerpts"]
        err = np.abs(got - exp).max(axis=(1, 2))
        print(f"  Ruach Studio reference ({z.shape[-1]} frames, core 750, halo {halo}, {time.time() - t0:.0f}s):"
              f" max abs per excerpt {err.tolist()} (their bar: 1e-4)")


if __name__ == "__main__":
    main()
