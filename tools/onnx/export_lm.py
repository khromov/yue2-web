"""Export the YuE2 backbone (m-a-p/YuE2-3B or goldhub/YuE2-RS-FTW-4.6B) to ONNX graphs for
onnxruntime-web's WebGPU EP, implementing docs/ENGINE_CONTRACT.md.

The graphs are written by hand, tensor by tensor, from the memory-mapped safetensors (nothing is
traced, no torch). Every graph keeps its weights in its own `<graph>.onnx.data` file.

AR ("music") tower, run in this order for a forward:
  ar_embed            ids [B,S] int32 -> hidden [B,S,2048]          (GatherBlockQuantized, 8-bit)
  ar_s0 .. ar_sK      hidden -> hidden, layers [a, b)              (MatMulNBits + GroupQueryAttention)
  ar_head_abc         hidden [B,S,2048] -> logits [B,151849]       (last position, rows [0, 151849))
  ar_head_semantic    hidden [B,S,2048] -> logits [B,32769]        (last position, rows [151852, 184621))
The KV cache lives outside the graphs: past_key.<l> / past_value.<l> [B,8,R,128] float16 are bound
to the engine's GPU buffers as inputs AND as the present_* outputs (GQA's shared buffer), row r of
batch row b holding position r of that sequence. RoPE is applied by RotaryEmbedding from cos/sin
rows the engine supplies (cos/sin [P,64] float32 + position_ids [B,S] indexing them), so the
angles are exact (computed in float64) and no table is stored.

NAR ("sound") tower, one evaluation:
  nar_in              x [1,N,64], tfeat [1,256], pe [1,N,2048] -> hidden [1,N,2048]
  per layer l:
    nar_kv<l>         hidden -> key, value [1,8,ar_len+N,128] f16: rows [0, ar_len) of the layer's AR
                      cache (past_key.<l> [1,8,R,128]) joined to the latent block's own K/V
    nar_attn<l>       hidden, rows [q_start, q_end) -> hidden_out [1,C,2048] (the last layer: velocity
                      [1,C,64]), run once per chunk of query rows: unmasked MultiHeadAttention over
                      key/value (the two query heads of each KV head folded into the sequence), the
                      output projection and the MLP of those rows
onnxruntime-web keeps every intermediate of a run alive, so the attention scores of one run
([8, 2C, ar_len+N] f16) are bounded by the chunk the engine picks, not by the song length.

Activations are float32; attention runs in float16 (the cache is float16, as in yue2.cpp).

Usage:
  uv run python export_lm.py --src model.safetensors --config config.json --out DIR [--bits 8]
      [--parts ar,nar] [--layers-per-segment 7] [--nar-dtype f16] [--max-layers N (debug)]
"""
from __future__ import annotations

import argparse
import json
import math
import time
from pathlib import Path

import numpy as np
from onnx import TensorProto as TP

from common import Graph, SafeTensors, file_info, open_safetensors, quantize_sym, vi

H, NH, NKV, HD, FF = 2048, 16, 8, 128, 6144
LATENT = 64
EPS = 1e-6
VOCAB = 184704
PHASES = {"abc": (0, 151849), "semantic": (151852, 32769)}


class LM:
    def __init__(self, st: SafeTensors, bits: int, block: int):
        self.st, self.bits, self.block = st, bits, block

    # y = x @ W^T with W [N, K] from the checkpoint, quantized
    def quantized(self, wname: str, rows: slice | None = None, bits: int | None = None, scale_dtype=np.float32):
        """Quantize a checkpoint matrix in chunks of rows (the vocabulary matrices are 1.5 GB in f32)."""
        bits = bits or self.bits
        full = self.st.shape(wname)
        r0, r1 = (rows.start, rows.stop) if rows else (0, full[0])
        qs, ss = [], []
        for a in range(r0, r1, 8192):
            q, s = quantize_sym(self.st.f32(wname, slice(a, min(r1, a + 8192))), bits, self.block, scale_dtype)
            qs.append(q)
            ss.append(s)
        return np.concatenate(qs), np.concatenate(ss), (r1 - r0, full[1])

    def linear_q(self, g: Graph, x: str, wname: str, rows: slice | None = None, f16: bool = False) -> str:
        """MatMulNBits; with f16 the input, the scales and the output are float16."""
        sdt = np.float16 if f16 else np.float32
        packed, scale, (N, K) = self.quantized(wname, rows, scale_dtype=sdt)
        base = wname.replace("model.", "")
        scale = scale.reshape(-1).astype(sdt)  # exact: the scales were rounded to sdt before quantizing
        ins = [x, g.init(base + ".q", packed), g.init(base + ".s", scale)]
        return g.node("MatMulNBits", ins, domain="com.microsoft", K=K, N=N, bits=self.bits,
                      block_size=self.block, accuracy_level=0)

    # y = x @ W^T + b in float32 (small projections)
    def linear_f32(self, g: Graph, x: str, wname: str, bname: str | None) -> str:
        y = g.node("MatMul", [x, g.init(wname + ".t", np.ascontiguousarray(self.st.f32(wname).T))])
        if bname:
            y = g.node("Add", [y, g.init(bname, self.st.f32(bname))])
        return y

    def rms(self, g: Graph, x: str, wname: str) -> str:
        return g.node("SimplifiedLayerNormalization", [x, g.init(wname, self.st.f32(wname))],
                      axis=-1, epsilon=EPS, stash_type=1)

    def skip_rms(self, g: Graph, x: str, skip: str, wname: str):
        o = g.node("SkipSimplifiedLayerNormalization", [x, skip, g.init(wname, self.st.f32(wname))],
                   [g.t("ln"), "", "", g.t("sum")], domain="com.microsoft", epsilon=EPS)
        return o[0], o[3]

    def head_norm(self, g: Graph, x: str, wname: str, nheads: int) -> str:
        r = g.node("Reshape", [x, g.const_i64([0, 0, nheads, HD])])
        r = self.rms(g, r, wname)
        return g.node("Reshape", [r, g.const_i64([0, 0, nheads * HD])])

    def rope(self, g: Graph, x: str, nheads: int) -> str:
        return g.node("RotaryEmbedding", [x, "position_ids", "cos", "sin"], domain="com.microsoft",
                      interleaved=0, num_heads=nheads)

    def qkv(self, g: Graph, ln: str, p: str, tower: str, f16: bool = False):
        """q, k (QK-norm and RoPE applied, in float32) and v. With f16 the projections run in
        float16 and q, k, v come out float16; otherwise float32."""
        a = "nar_self_attn" if tower == "nar" else "self_attn"
        x = g.node("Cast", [ln], to=TP.FLOAT16) if f16 else ln
        q = self.linear_q(g, x, f"{p}{a}.q_proj.weight", f16=f16)
        k = self.linear_q(g, x, f"{p}{a}.k_proj.weight", f16=f16)
        v = self.linear_q(g, x, f"{p}{a}.v_proj.weight", f16=f16)
        if f16:
            q, k = (g.node("Cast", [t], to=TP.FLOAT) for t in (q, k))
        q = self.rope(g, self.head_norm(g, q, f"{p}{a}.q_norm.weight", NH), NH)
        k = self.rope(g, self.head_norm(g, k, f"{p}{a}.k_norm.weight", NKV), NKV)
        if f16:
            q, k = (g.node("Cast", [t], to=TP.FLOAT16) for t in (q, k))
        return q, k, v

    def mlp(self, g: Graph, ln: str, p: str, tower: str, f16: bool = False) -> str:
        """SwiGLU MLP; returns float32. With f16 the matmuls and the gating run in float16."""
        m = "nar_mlp" if tower == "nar" else "mlp"
        x = g.node("Cast", [ln], to=TP.FLOAT16) if f16 else ln
        gate = self.linear_q(g, x, f"{p}{m}.gate_proj.weight", f16=f16)
        up = self.linear_q(g, x, f"{p}{m}.up_proj.weight", f16=f16)
        act = g.node("Mul", [g.node("Mul", [gate, g.node("Sigmoid", [gate])]), up])
        y = self.linear_q(g, act, f"{p}{m}.down_proj.weight", f16=f16)
        return g.node("Cast", [y], to=TP.FLOAT) if f16 else y


def common_inputs(g: Graph, batch, seq):
    g.inputs += [vi("position_ids", TP.INT64, [batch, seq]), vi("cos", TP.FLOAT, ["P", HD // 2]),
                 vi("sin", TP.FLOAT, ["P", HD // 2])]


def kv_io(g: Graph, l: int, batch, with_outputs: bool):
    g.inputs += [vi(f"past_key.{l}", TP.FLOAT16, [batch, NKV, "R", HD]),
                 vi(f"past_value.{l}", TP.FLOAT16, [batch, NKV, "R", HD])]
    if with_outputs:
        g.outputs += [vi(f"present_key.{l}", TP.FLOAT16, [batch, NKV, "R", HD]),
                      vi(f"present_value.{l}", TP.FLOAT16, [batch, NKV, "R", HD])]


# ---------------------------------------------------------------- AR

SLOTS = 3  # sequences one AR call can carry (the guidance streams); each gets its own GQA


def build_ar_embed(lm: LM, out: Path):
    g = Graph(out, "ar_embed")
    g.inputs.append(vi("ids", TP.INT32, [1, "T"]))
    # embedding rows are quantized at 8 bits whatever the matmul precision (gathered, not multiplied)
    q, s, _ = lm.quantized("model.embed_tokens.weight", bits=8)
    g.node("GatherBlockQuantized", [g.init("embed.q", q.reshape(VOCAB, H)), "ids", g.init("embed.s", s)],
           ["hidden"], domain="com.microsoft", bits=8, block_size=lm.block, gather_axis=0, quantize_axis=1)
    g.outputs.append(vi("hidden", TP.FLOAT, [1, "T", H]))
    return g.save()


def build_ar_segment(lm: LM, out: Path, name: str, layers: range):
    """Tokens of up to SLOTS sequences, concatenated: hidden [1, T, H], T = sum(slot_tokens). The
    projections and the MLP run on all T rows at once; attention splits them per slot, each slot a
    batch-1 GroupQueryAttention over its own KV buffers (flash attention needs batch 1)."""
    g = Graph(out, name)
    g.inputs.append(vi("hidden", TP.FLOAT, [1, "T", H]))
    common_inputs(g, 1, "T")
    g.inputs.append(vi("slot_tokens", TP.INT64, [SLOTS]))
    for i in range(SLOTS):
        g.inputs += [vi(f"seqlens_k.{i}", TP.INT32, [1]), vi(f"total_sequence_length.{i}", TP.INT32, [])]
    x, delta = "hidden", None
    for l in layers:
        p = f"model.layers.{l}."
        for i in range(SLOTS):
            g.inputs += [vi(f"past_key.{l}.{i}", TP.FLOAT16, [1, NKV, f"R{i}", HD]),
                         vi(f"past_value.{l}.{i}", TP.FLOAT16, [1, NKV, f"R{i}", HD])]
            g.outputs += [vi(f"present_key.{l}.{i}", TP.FLOAT16, [1, NKV, f"R{i}", HD]),
                          vi(f"present_value.{l}.{i}", TP.FLOAT16, [1, NKV, f"R{i}", HD])]
        if delta is None:
            ln = lm.rms(g, x, p + "input_layernorm.weight")
        else:
            ln, x = lm.skip_rms(g, delta, x, p + "input_layernorm.weight")
        q, k, v = lm.qkv(g, ln, p, "ar")
        qs, ks, vs = (g.node("Split", [g.node("Cast", [t], to=TP.FLOAT16), "slot_tokens"], SLOTS, axis=1)
                      for t in (q, k, v))
        outs = []
        for i in range(SLOTS):
            outs.append(g.node("GroupQueryAttention",
                               [qs[i], ks[i], vs[i], f"past_key.{l}.{i}", f"past_value.{l}.{i}", f"seqlens_k.{i}",
                                f"total_sequence_length.{i}"],
                               [g.t("attn"), f"present_key.{l}.{i}", f"present_value.{l}.{i}"],
                               domain="com.microsoft", num_heads=NH, kv_num_heads=NKV, do_rotary=0,
                               scale=1.0 / math.sqrt(HD))[0])
        a = g.node("Cast", [g.node("Concat", outs, axis=1)], to=TP.FLOAT)
        o = lm.linear_q(g, a, p + "self_attn.o_proj.weight")
        ln2, x = lm.skip_rms(g, o, x, p + "post_attention_layernorm.weight")
        delta = lm.mlp(g, ln2, p, "ar")
        print(f"  {name}: layer {l}", flush=True)
    g.node("Add", [x, delta], ["hidden_out"])
    g.outputs.insert(0, vi("hidden_out", TP.FLOAT, [1, "T", H]))
    return g.save()


def build_ar_head(lm: LM, out: Path, phase: str):
    """Logits of the rows [row0, row0 + rows) of the phase for the tokens at indices `last`."""
    row0, rows = PHASES[phase]
    g = Graph(out, f"ar_head_{phase}")
    g.inputs += [vi("hidden", TP.FLOAT, [1, "T", H]), vi("last", TP.INT64, ["n"])]
    h = g.node("Gather", ["hidden", "last"], axis=1)  # [1, n, H]
    n = lm.rms(g, h, "model.norm.weight")
    y = lm.linear_q(g, n, "lm_head.weight", slice(row0, row0 + rows))
    g.node("Reshape", [y, g.const_i64([-1, rows])], ["logits"])
    g.outputs.append(vi("logits", TP.FLOAT, ["n", rows]))
    return g.save()


# ---------------------------------------------------------------- NAR

def build_nar_in(lm: LM, out: Path):
    """x [1,N,64], tfeat [1,256], pe [1,N,2048] -> hidden [1,N,2048] (the sound tower's input)."""
    g = Graph(out, "nar_in")
    g.inputs += [vi("x", TP.FLOAT, [1, "N", LATENT]), vi("tfeat", TP.FLOAT, [1, 256]),
                 vi("pe", TP.FLOAT, [1, "N", H])]
    h = lm.linear_f32(g, "x", "vae2llm.weight", "vae2llm.bias")
    t = lm.linear_f32(g, "tfeat", "time_embedder.mlp.0.weight", "time_embedder.mlp.0.bias")
    t = g.node("Mul", [t, g.node("Sigmoid", [t])])
    t = lm.linear_f32(g, t, "time_embedder.mlp.2.weight", "time_embedder.mlp.2.bias")  # [1, H]
    g.node("Add", [g.node("Add", [h, t]), "pe"], ["hidden"])
    g.outputs.append(vi("hidden", TP.FLOAT, [1, "N", H]))
    return g.save()


def build_nar_kv(lm: LM, out: Path, l: int, f16: bool = True):
    """The keys and values one NAR layer attends to: rows [0, ar_len) of the layer's AR cache, then
    the latent block's own K/V (QK-norm, RoPE at positions ar_len + i), from the layer's whole input.
    hidden [1,N,2048] -> key, value [1,8,ar_len+N,128] float16."""
    g = Graph(out, f"nar_kv{l}")
    g.inputs.append(vi("hidden", TP.FLOAT, [1, "N", H]))
    common_inputs(g, 1, "N")
    g.inputs.append(vi("ar_len", TP.INT64, [1]))
    kv_io(g, l, 1, False)
    p, a = f"model.layers.{l}.", "nar_self_attn"
    ln = lm.rms(g, "hidden", p + "nar_input_layernorm.weight")
    x = g.node("Cast", [ln], to=TP.FLOAT16) if f16 else ln
    k = lm.linear_q(g, x, f"{p}{a}.k_proj.weight", f16=f16)
    v = lm.linear_q(g, x, f"{p}{a}.v_proj.weight", f16=f16)
    if f16:
        k = g.node("Cast", [k], to=TP.FLOAT)
    k = lm.rope(g, lm.head_norm(g, k, f"{p}{a}.k_norm.weight", NKV), NKV)
    k16 = g.node("Cast", [k], to=TP.FLOAT16)
    v16 = v if f16 else g.node("Cast", [v], to=TP.FLOAT16)
    zero, ax2 = g.const_i64([0]), g.const_i64([2])
    for name, t, past in (("key", k16, f"past_key.{l}"), ("value", v16, f"past_value.{l}")):
        blk = g.node("Transpose", [g.node("Reshape", [t, g.const_i64([1, -1, NKV, HD])])], perm=[0, 2, 1, 3])
        pre = g.node("Slice", [past, zero, "ar_len", ax2])
        g.node("Concat", [pre, blk], [name], axis=2)
        g.outputs.append(vi(name, TP.FLOAT16, [1, NKV, "K", HD]))
    print(f"  nar_kv{l}", flush=True)
    return g.save()


def build_nar_attn(lm: LM, out: Path, l: int, last: bool, f16: bool = True):
    """Layer l of the sound tower for the query rows [q_start, q_end) of its input: attention over
    nar_kv's key/value (unmasked), output projection, MLP. hidden [1,N,2048] -> hidden_out [1,C,2048]
    (the last layer: final norm + llm2vae -> velocity [1,C,64]). One run's attention scores are
    [8, 2C, ar_len+N] float16: the engine picks C so they fit the device's buffers."""
    g = Graph(out, f"nar_attn{l}")
    g.inputs += [vi("hidden", TP.FLOAT, [1, "N", H]), vi("q_start", TP.INT64, [1]), vi("q_end", TP.INT64, [1])]
    common_inputs(g, 1, "C")  # position_ids [1,C] index cos/sin [N,64] (rows of positions ar_len + i)
    g.inputs += [vi("key", TP.FLOAT16, [1, NKV, "K", HD]), vi("value", TP.FLOAT16, [1, NKV, "K", HD])]
    p, a = f"model.layers.{l}.", "nar_self_attn"
    x = g.node("Slice", ["hidden", "q_start", "q_end", g.const_i64([1])])
    ln = lm.rms(g, x, p + "nar_input_layernorm.weight")
    q = lm.linear_q(g, g.node("Cast", [ln], to=TP.FLOAT16) if f16 else ln, f"{p}{a}.q_proj.weight", f16=f16)
    if f16:
        q = g.node("Cast", [q], to=TP.FLOAT)
    q16 = g.node("Cast", [lm.rope(g, lm.head_norm(g, q, f"{p}{a}.q_norm.weight", NH), NH)], to=TP.FLOAT16)
    # query head h = 2g + r reads KV head g: fold r into the sequence -> [1, 2C, 8*128]
    q5 = g.node("Reshape", [q16, g.const_i64([1, -1, NKV, NH // NKV, HD])])  # n,g,r,d
    q5 = g.node("Transpose", [q5], perm=[0, 3, 1, 2, 4])  # r,n,g,d
    qf = g.node("Reshape", [q5, g.const_i64([1, -1, NKV * HD])])
    att = g.node("MultiHeadAttention", [qf, "key", "value"], domain="com.microsoft", num_heads=NKV,
                 scale=1.0 / math.sqrt(HD), unidirectional=0)
    att = g.node("Reshape", [att, g.const_i64([1, NH // NKV, -1, NKV, HD])])  # r,n,g,d
    att = g.node("Transpose", [att], perm=[0, 2, 3, 1, 4])  # n,g,r,d
    att = g.node("Reshape", [att, g.const_i64([1, -1, H])])
    if f16:
        o = g.node("Cast", [lm.linear_q(g, att, p + "nar_self_attn.o_proj.weight", f16=True)], to=TP.FLOAT)
    else:
        o = lm.linear_q(g, g.node("Cast", [att], to=TP.FLOAT), p + "nar_self_attn.o_proj.weight")
    ln2, x = lm.skip_rms(g, o, x, p + "nar_pre_mlp_layernorm.weight")
    delta = lm.mlp(g, ln2, p, "nar", f16=f16)
    if last:
        n, _ = lm.skip_rms(g, delta, x, "model.norm.weight")
        y = g.node("MatMul", [n, g.init("llm2vae.weight.t", np.ascontiguousarray(lm.st.f32("llm2vae.weight").T))])
        g.node("Add", [y, g.init("llm2vae.bias", lm.st.f32("llm2vae.bias"))], ["velocity"])
        g.outputs.append(vi("velocity", TP.FLOAT, [1, "C", LATENT]))
    else:
        g.node("Add", [x, delta], ["hidden_out"])
        g.outputs.append(vi("hidden_out", TP.FLOAT, [1, "C", H]))
    print(f"  nar_attn{l}", flush=True)
    return g.save()


def segments(n_layers: int, per: int):
    return [range(a, min(n_layers, a + per)) for a in range(0, n_layers, per)]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", required=True)
    ap.add_argument("--config", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--bits", type=int, default=8, choices=[4, 8])
    ap.add_argument("--block", type=int, default=32)
    ap.add_argument("--parts", default="ar,nar")
    ap.add_argument("--layers-per-segment", type=int, default=7)
    ap.add_argument("--nar-dtype", default="f16", choices=["f16", "f32"],
                    help="NAR matmuls/attention precision (residual stream and norms stay float32)")
    ap.add_argument("--max-layers", type=int, default=0, help="debug: export only the first N layers")
    ap.add_argument("--model-id", default="")
    ap.add_argument("--source", default="", help="provenance note for the manifest (repo@revision)")
    args = ap.parse_args()

    cfg = json.load(open(args.config))
    L = cfg["num_hidden_layers"]
    if args.max_layers:
        L = min(L, args.max_layers)
    assert cfg["hidden_size"] == H and cfg["num_attention_heads"] == NH and cfg["num_key_value_heads"] == NKV
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    st = open_safetensors(args.src)
    lm = LM(st, args.bits, args.block)
    man_path = out / "manifest.json"
    man = json.load(open(man_path)) if man_path.exists() else {}
    man.update({
        "format": "yue2-onnx-webgpu/1", "model": args.model_id, "source": args.source,
        "layers": L, "hidden": H, "heads": NH, "kv_heads": NKV, "head_dim": HD,
        "rope_theta": cfg["rope_theta"], "rms_norm_eps": EPS, "bits": args.bits, "block": args.block,
        "phases": {k: {"row0": v[0], "rows": v[1]} for k, v in PHASES.items()}, "slots": SLOTS,
    })
    parts = args.parts.split(",")
    # graphs of an earlier export of these towers (other segment sizes) must not linger
    for part in parts:
        for f in out.glob(f"{part}_*.onnx*"):
            f.unlink()
    t0 = time.time()

    def graph_entry(path, extra):
        files = [file_info(path)]
        data = path.with_name(path.name + ".data")
        if data.exists():
            files.append(file_info(data))
        return {"name": path.stem, "files": files, **extra}

    if "ar" in parts:
        ar = {"embed": graph_entry(build_ar_embed(lm, out), {})}
        ar["segments"] = []
        for i, r in enumerate(segments(L, args.layers_per_segment)):
            p = build_ar_segment(lm, out, f"ar_s{i}", r)
            ar["segments"].append(graph_entry(p, {"layers": [r.start, r.stop]}))
        ar["heads"] = {ph: graph_entry(build_ar_head(lm, out, ph), {"row0": PHASES[ph][0], "rows": PHASES[ph][1]})
                       for ph in PHASES}
        man["ar"] = ar
        print(f"AR done in {time.time() - t0:.0f}s", flush=True)
    if "nar" in parts:
        f16 = args.nar_dtype == "f16"
        nar = {"input": graph_entry(build_nar_in(lm, out), {}), "kv": [], "attn": [], "dtype": args.nar_dtype}
        for l in range(L):
            nar["kv"].append(graph_entry(build_nar_kv(lm, out, l, f16), {"layers": [l, l + 1]}))
            nar["attn"].append(graph_entry(build_nar_attn(lm, out, l, l == L - 1, f16), {"layers": [l, l + 1]}))
        man["nar"] = nar
        print(f"NAR done in {time.time() - t0:.0f}s", flush=True)
    for tower in ("ar", "nar"):
        if tower in man:
            t_ = man[tower]
            gs = ([t_["embed"], *t_["segments"], *t_["heads"].values()] if tower == "ar"
                  else [t_["input"], *t_["kv"], *t_["attn"]])
            man[tower]["bytes"] = sum(f["size"] for gg in gs for f in gg["files"])
    json.dump(man, open(man_path, "w"), indent=1)
    print("manifest", man_path, {k: man[k]["bytes"] for k in ("ar", "nar") if k in man})


if __name__ == "__main__":
    main()
