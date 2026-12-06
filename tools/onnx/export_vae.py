"""Export a YuE2 decoder (Oobleck VAE decoder) to a chain of ONNX stage graphs:
  latent [1, 64, T] float32 -> vae_s0 -> x -> vae_s1 -> ... -> audio [1, 2, L] float32
  m-a-p/YuE2-Vae (map-vae):           L = 1920*T - 64 (modeling_vae.py: no output padding)
  goldhub/YuE2-VAE-RS-x3 v1 (rs-x3-v1): L = 1920*T   (yue2_vae_rs.py: output_padding on the stride-5 block)
Weight norm is folded at export (w = g * v / ||v||, norm over every axis but 0, as torch._weight_norm),
SnakeBeta is x + 1/(exp(beta) + 1e-9) * sin(exp(alpha) * x)^2 with its constants precomputed, all in
float32 (the RS decoder is specified float32-only). The manifest records `receptive`: the latent frames
of context each side a tile needs for its core to equal the whole-latent decode (the engine decodes
in tiles with that halo and keeps the cores).

  uv run python export_vae.py --decoder map-vae --src model.safetensors --out DIR
  uv run python export_vae.py --decoder rs-x3-v1 --src YuE2-VAE-RS-x3_v1.safetensors --out DIR
"""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import numpy as np
from onnx import TensorProto as TP

from common import Graph, SafeTensors, file_info, vi

STRIDES = (6, 5, 4, 4, 2, 2)
WIDTHS = (2048, 1024, 512, 256, 128, 64, 64)
DIL = (1, 3, 9)


def wn(st: SafeTensors, g_name: str, v_name: str) -> np.ndarray:
    v = st.f32(v_name).astype(np.float64)
    g = st.f32(g_name).astype(np.float64).reshape(-1)
    norm = np.sqrt((v.reshape(v.shape[0], -1) ** 2).sum(1))
    return (v * (g / norm).reshape(-1, *([1] * (v.ndim - 1)))).astype(np.float32)


class Layout:
    """Tensor names of one decoder layout."""

    def __init__(self, st: SafeTensors, kind: str):
        self.st, self.kind = st, kind

    def conv(self, prefix):
        st = self.st
        if f"{prefix}.weight_v" in st:
            w = wn(st, f"{prefix}.weight_g", f"{prefix}.weight_v")
        else:
            w = wn(st, f"{prefix}.parametrizations.weight.original0", f"{prefix}.parametrizations.weight.original1")
        b = st.f32(f"{prefix}.bias") if f"{prefix}.bias" in st else None
        return w, b

    def snake(self, prefix):
        a = np.exp(self.st.f32(f"{prefix}.alpha").astype(np.float64))
        b = np.exp(self.st.f32(f"{prefix}.beta").astype(np.float64))
        return a.astype(np.float32), (1.0 / (b + 1e-9)).astype(np.float32)


def plan(kind: str):
    """The decoder as a list of ops: (op, prefix, args)."""
    ops = []
    if kind == "map-vae":
        ops.append(("conv", "decoder.layers.0", dict(k=7, pad=3, dil=1)))
        for i in range(6):
            b = f"decoder.layers.{i + 1}.layers"
            ops.append(("snake", f"{b}.0", {}))
            s = STRIDES[i]
            ops.append(("convT", f"{b}.1", dict(stride=s, pad=math.ceil(s / 2), outpad=0)))
            for j, d in enumerate(DIL):
                u = f"{b}.{j + 2}.layers"
                ops.append(("unit", u, dict(dil=d, names=(f"{u}.0", f"{u}.1", f"{u}.2", f"{u}.3"))))
        ops.append(("snake", "decoder.layers.7", {}))
        ops.append(("conv", "decoder.layers.8", dict(k=7, pad=3, dil=1)))
    elif kind == "rs-x3-v1":
        ops.append(("conv", "conv1", dict(k=7, pad=3, dil=1)))
        for j in range(3):
            u = f"pre.{j}"
            ops.append(("unit", u, dict(dil=DIL[j], names=(f"{u}.snake1", f"{u}.conv1", f"{u}.snake2", f"{u}.conv2"))))
        for i in range(6):
            s = STRIDES[i]
            ops.append(("snake", f"blocks.{i}.snake1", {}))
            ops.append(("convT", f"blocks.{i}.conv_t1", dict(stride=s, pad=math.ceil(s / 2), outpad=s % 2)))
            for j in range(6):
                u = f"blocks.{i}.units.{j}"
                ops.append(("unit", u, dict(dil=DIL[j % 3], names=(f"{u}.snake1", f"{u}.conv1", f"{u}.snake2", f"{u}.conv2"))))
        ops.append(("snake", "snake1", {}))
        ops.append(("conv", "conv2", dict(k=7, pad=3, dil=1)))
    else:
        raise ValueError(kind)
    return ops


def required_halo(ops, core: int, hop: int = 1920) -> int:
    """m-a-p's interval rule (modeling_vae._dependency_interval): walk the core's output samples
    back through every op to the latent frames they depend on."""
    lo, hi = 0, core * hop - 1

    def conv_back(lo, hi, k, s, p, d):
        return lo * s - p, hi * s - p + d * (k - 1)

    def convT_back(lo, hi, k, s, p, d):
        return -(-(lo + p - d * (k - 1)) // s), (hi + p) // s

    for op, _, a in reversed(ops):
        if op == "conv":
            lo, hi = conv_back(lo, hi, a["k"], 1, a["pad"], a["dil"])
        elif op == "convT":
            lo, hi = convT_back(lo, hi, 2 * a["stride"], a["stride"], a["pad"], 1)
        elif op == "unit":
            l2, h2 = conv_back(lo, hi, 1, 1, 0, 1)
            l2, h2 = conv_back(l2, h2, 7, 1, 3 * a["dil"], a["dil"])
            lo, hi = min(lo, l2), max(hi, h2)
    return max(0, -lo, hi - core + 1)


def stages(kind: str, budget: float):
    """Group the ops into consecutive stages whose intermediates stay under `budget` floats per
    latent frame. onnxruntime's WebGPU EP does not reuse a buffer within one run, so a run holds
    every intermediate it makes: bounding each stage bounds the decoder's memory."""
    C, R = 64, 1
    groups, cur, used = [], [], 0.0
    for op, prefix, a in plan(kind):
        if op == "conv":
            C = 2 if prefix.endswith(("layers.8", "conv2")) else 2048
            cost = C * R
        elif op == "snake":
            cost = 5 * C * R
        elif op == "convT":
            i = len([g for g in groups for o in g if o[0] == "convT"]) + len([o for o in cur if o[0] == "convT"])
            C, R = WIDTHS[i + 1], R * a["stride"]
            cost = C * R
        else:
            cost = 13 * C * R
        if cur and used + cost > budget:
            groups.append(cur)
            cur, used = [], 0.0
        cur.append((op, prefix, a))
        used += cost
    groups.append(cur)
    return groups


def build(st: SafeTensors, kind: str, out: Path, name: str, ops, first: bool, last: bool):
    lay = Layout(st, kind)
    g = Graph(out, name)
    g.inputs.append(vi("latent" if first else "x", TP.FLOAT, [1, 64 if first else "C", "T"]))
    x = "latent" if first else "x"

    def snake(x, prefix):
        a, ib = lay.snake(prefix)
        ax = g.node("Mul", [x, g.init(prefix + ".a", a.reshape(1, -1, 1))])
        s = g.node("Sin", [ax])
        return g.node("Add", [x, g.node("Mul", [g.node("Mul", [s, s]), g.init(prefix + ".ib", ib.reshape(1, -1, 1))])])

    def conv(x, prefix, k, pad, dil):
        w, b = lay.conv(prefix)
        assert w.shape[2] == k, (prefix, w.shape)
        ins = [x, g.init(prefix + ".w", w)] + ([g.init(prefix + ".b", b)] if b is not None else [])
        return g.node("Conv", ins, kernel_shape=[k], pads=[pad, pad], dilations=[dil], strides=[1])

    for op, prefix, a in ops:
        if op == "conv":
            x = conv(x, prefix, a["k"], a["pad"], a["dil"])
        elif op == "snake":
            x = snake(x, prefix)
        elif op == "convT":
            w, b = lay.conv(prefix)
            s = a["stride"]
            x = g.node("ConvTranspose", [x, g.init(prefix + ".w", w), g.init(prefix + ".b", b)], kernel_shape=[2 * s],
                       strides=[s], pads=[a["pad"], a["pad"]], output_padding=[a["outpad"]])
        elif op == "unit":
            n0, n1, n2, n3 = a["names"]
            y = snake(x, n0)
            y = conv(y, n1, 7, 3 * a["dil"], a["dil"])
            y = snake(y, n2)
            y = conv(y, n3, 1, 0, 1)
            x = g.node("Add", [x, y])
    out_name = "audio" if last else "y"
    g.node("Identity", [x], [out_name])
    g.outputs.append(vi(out_name, TP.FLOAT, [1, 2 if last else "C2", "L"]))
    return g.save()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--decoder", required=True, choices=["map-vae", "rs-x3-v1"])
    ap.add_argument("--src", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--source", default="")
    ap.add_argument("--budget", type=float, default=1.7e6,
                    help="intermediate floats per latent frame per stage graph (memory of one run / tile frames)")
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    for f in out.glob("vae_*.onnx*"):
        f.unlink()
    st = SafeTensors(args.src)
    groups = stages(args.decoder, args.budget)
    graphs = []
    for i, ops in enumerate(groups):
        path = build(st, args.decoder, out, f"vae_s{i}", ops, i == 0, i == len(groups) - 1)
        files = [file_info(path)]
        data = path.with_name(path.name + ".data")
        if data.exists():
            files.append(file_info(data))
        graphs.append({"name": path.stem, "files": files, "ops": [o[1] for o in ops]})
    halo = max(required_halo(plan(args.decoder), c) for c in (64, 128, 256, 512, 1024))
    man = {"format": "yue2-onnx-webgpu/1", "decoder": args.decoder, "source": args.source, "dtype": "float32",
           "receptive": halo, "output_length": "1920*T" if args.decoder == "rs-x3-v1" else "1920*T-64",
           "budget": args.budget, "graphs": graphs, "bytes": sum(f["size"] for gg in graphs for f in gg["files"])}
    json.dump(man, open(out / "manifest.json", "w"), indent=1)
    print("wrote", out, len(graphs), "stages, halo", halo, "bytes", man["bytes"])


if __name__ == "__main__":
    main()
