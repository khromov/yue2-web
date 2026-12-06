"""Capability probes for onnxruntime-web WebGPU: GQA shared KV buffer, MatMulNBits 8-bit,
MHA with a long non-causal block, GatherBlockQuantized. Writes models + reference data."""
import json, math, os, sys
import numpy as np
import onnx
from onnx import helper as oh, TensorProto as TP, numpy_helper as nh

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(0)
NH, NKV, HD = 16, 8, 128
THETA = 1e6


def save(nodes, name, inputs, outputs, inits=(), opset=21):
    g = oh.make_graph(nodes, name, inputs, outputs, list(inits))
    m = oh.make_model(g, opset_imports=[oh.make_opsetid("", opset), oh.make_opsetid("com.microsoft", 1)])
    m.ir_version = 10
    onnx.checker.check_model(m)
    onnx.save(m, f"{OUT}/{name}.onnx")


def vi(n, t, s):
    return oh.make_tensor_value_info(n, t, s)


blobs = {}


def blob(name, arr):
    blobs[name] = np.ascontiguousarray(arr)


# ---------------------------------------------------------------- GQA
MAXPOS = 4096
inv = 1.0 / (THETA ** (np.arange(0, HD, 2, dtype=np.float64) / HD))
ang = np.arange(MAXPOS, dtype=np.float64)[:, None] * inv[None]
cos_c, sin_c = np.cos(ang), np.sin(ang)

gqa_inputs = [
    vi("q", TP.FLOAT16, ["B", "S", NH * HD]), vi("k", TP.FLOAT16, ["B", "S", NKV * HD]),
    vi("v", TP.FLOAT16, ["B", "S", NKV * HD]),
    vi("past_key", TP.FLOAT16, ["B", NKV, "M", HD]), vi("past_value", TP.FLOAT16, ["B", NKV, "M", HD]),
    vi("seqlens_k", TP.INT32, ["B"]), vi("total_sequence_length", TP.INT32, []),
]
save([oh.make_node("GroupQueryAttention", ["q", "k", "v", "past_key", "past_value", "seqlens_k",
                                           "total_sequence_length", "cos_cache", "sin_cache"],
                   ["out", "present_key", "present_value"], domain="com.microsoft",
                   num_heads=NH, kv_num_heads=NKV, do_rotary=1, rotary_interleaved=0, scale=1 / math.sqrt(HD))],
     "gqa", gqa_inputs,
     [vi("out", TP.FLOAT16, ["B", "S", NH * HD]), vi("present_key", TP.FLOAT16, ["B", NKV, "M", HD]),
      vi("present_value", TP.FLOAT16, ["B", NKV, "M", HD])],
     [nh.from_array(cos_c.astype(np.float16), "cos_cache"), nh.from_array(sin_c.astype(np.float16), "sin_cache")])


def rope(x, pos):  # x [S, H, D]
    c = cos_c[pos][:, None, :].astype(np.float32)
    s = sin_c[pos][:, None, :].astype(np.float32)
    x1, x2 = x[..., :HD // 2], x[..., HD // 2:]
    return np.concatenate([x1 * c - x2 * s, x2 * c + x1 * s], -1)


def attn_ref(q, Kc, Vc, qpos):  # q [S,16,128] roped; Kc [L,8,128]; causal by position
    out = np.zeros_like(q)
    for h in range(NH):
        kh = h // 2
        sc = q[:, h] @ Kc[:, kh].T / math.sqrt(HD)  # [S, L]
        L = Kc.shape[0]
        mask = np.arange(L)[None, :] <= qpos[:, None]
        sc = np.where(mask, sc, -np.inf)
        p = np.exp(sc - sc.max(-1, keepdims=True))
        p /= p.sum(-1, keepdims=True)
        out[:, h] = p @ Vc[:, kh]
    return out


# A scenario on 3 sets of capacity M=64: set lengths evolve; the reference keeps per-set K/V
M = 64
sets_k = [np.zeros((0, NKV, HD), np.float32) for _ in range(3)]
sets_v = [np.zeros((0, NKV, HD), np.float32) for _ in range(3)]
steps = []


def step(sets_tok):  # list of (set, S)
    st = {"sets": [s for s, _ in sets_tok], "S": [n for _, n in sets_tok]}
    S = sets_tok[0][1]
    B = len(sets_tok)
    q = rng.standard_normal((B, S, NH, HD)).astype(np.float16)
    k = rng.standard_normal((B, S, NKV, HD)).astype(np.float16)
    v = rng.standard_normal((B, S, NKV, HD)).astype(np.float16)
    outs = []
    seqlens = []
    for b, (s, n) in enumerate(sets_tok):
        L0 = sets_k[s].shape[0]
        pos = np.arange(L0, L0 + n)
        qr = rope(q[b].astype(np.float32), pos)
        kr = rope(k[b].astype(np.float32), pos)
        # the cache holds fp16
        sets_k[s] = np.concatenate([sets_k[s], kr.astype(np.float16).astype(np.float32)])
        sets_v[s] = np.concatenate([sets_v[s], v[b].astype(np.float32)])
        outs.append(attn_ref(qr, sets_k[s], sets_v[s], pos))
        seqlens.append(L0 + n - 1)
    i = len(steps)
    blob(f"gqa{i}.q", q.reshape(B, S, -1)); blob(f"gqa{i}.k", k.reshape(B, S, -1)); blob(f"gqa{i}.v", v.reshape(B, S, -1))
    blob(f"gqa{i}.out", np.stack(outs).reshape(B, S, -1).astype(np.float32))
    st["seqlens"] = seqlens
    st["total"] = max(seqlens) + 1
    steps.append(st)


step([(0, 5)])          # prefill set 0
step([(1, 3)])          # prefill set 1
step([(0, 4)])          # continuation prefill set 0 (past 5)
step([(0, 1)])          # decode set 0
step([(0, 1), (1, 1)])  # batched decode, different lengths (10, 4)
step([(2, 7)])          # prefill set 2
step([(0, 1), (1, 1), (2, 1)])  # batch of 3: lengths 11, 5, 8
# final cache per set for checking in-place writes
for s in range(3):
    kc = np.zeros((NKV, M, HD), np.float32)
    kc[:, :sets_k[s].shape[0]] = sets_k[s].transpose(1, 0, 2)
    blob(f"gqa.final_k{s}", kc)
json.dump({"M": M, "steps": steps}, open(f"{OUT}/gqa.json", "w"))

# ---------------------------------------------------------------- MatMulNBits
def q8(w, block=32):  # w [N, K] -> uint8 [N, K/block, block], scales [N, K/block] (zero point 128)
    N, K = w.shape
    wb = w.reshape(N, K // block, block)
    amax = np.abs(wb).max(-1)
    sc = (amax / 127.0).astype(np.float32)
    sc = np.where(sc == 0, 1, sc)
    q = np.clip(np.round(wb / sc[..., None]), -127, 127).astype(np.int32) + 128
    return q.astype(np.uint8), sc


def q4(w, block=32):
    N, K = w.shape
    wb = w.reshape(N, K // block, block)
    amax = np.abs(wb).max(-1)
    sc = (amax / 7.0).astype(np.float32)
    sc = np.where(sc == 0, 1, sc)
    q = (np.clip(np.round(wb / sc[..., None]), -8, 7).astype(np.int32) + 8).astype(np.uint8)
    packed = q[..., 0::2] | (q[..., 1::2] << 4)
    return packed, sc, (q.astype(np.float32) - 8)


for (N, K) in [(6144, 2048), (2048, 6144)]:
    w = (rng.standard_normal((N, K)) * 0.02).astype(np.float32)
    qq, sc = q8(w)
    wd = ((qq.astype(np.float32) - 128) * sc[..., None]).reshape(N, K)
    for dt, tp, nm in [(np.float32, TP.FLOAT, "f32"), (np.float16, TP.FLOAT16, "f16")]:
        for acc in [0, 4]:
            name = f"mmn8_{N}x{K}_{nm}_acc{acc}"
            save([oh.make_node("MatMulNBits", ["a", "B", "scales"], ["y"], domain="com.microsoft",
                               K=K, N=N, bits=8, block_size=32, accuracy_level=acc)],
                 name, [vi("a", tp, ["M", K])], [vi("y", tp, ["M", N])],
                 [nh.from_array(qq, "B"), nh.from_array(sc.astype(dt).reshape(-1), "scales")])
        p4, s4, q4f = q4(w)
        wd4 = (q4f * s4[..., None]).reshape(N, K)
        name = f"mmn4_{N}x{K}_{nm}"
        save([oh.make_node("MatMulNBits", ["a", "B", "scales"], ["y"], domain="com.microsoft",
                           K=K, N=N, bits=4, block_size=32, accuracy_level=0)],
             name, [vi("a", tp, ["M", K])], [vi("y", tp, ["M", N])],
             [nh.from_array(p4, "B"), nh.from_array(s4.astype(dt).reshape(-1), "scales")])
    for Mr in [1, 3, 257]:
        a = rng.standard_normal((Mr, K)).astype(np.float32)
        blob(f"mmn_{N}x{K}.a{Mr}", a)
        blob(f"mmn8_{N}x{K}.y{Mr}", a.astype(np.float64) @ wd.T.astype(np.float64))
        blob(f"mmn4_{N}x{K}.y{Mr}", a.astype(np.float64) @ wd4.T.astype(np.float64))

# ---------------------------------------------------------------- MHA, long non-causal block over a prefix
# q [1, 2N, 8*128] (the two query heads of a KV head folded into the sequence), K/V BNSH [1, 8, P+N, 128]
save([oh.make_node("MultiHeadAttention", ["q", "k", "v"], ["out"], domain="com.microsoft", num_heads=NKV,
                   scale=1 / math.sqrt(HD), unidirectional=0)],
     "mha_f16", [vi("q", TP.FLOAT16, [1, "Q", NKV * HD]), vi("k", TP.FLOAT16, [1, NKV, "L", HD]),
                 vi("v", TP.FLOAT16, [1, NKV, "L", HD])], [vi("out", TP.FLOAT16, [1, "Q", NKV * HD])])
save([oh.make_node("MultiHeadAttention", ["q", "k", "v"], ["out"], domain="com.microsoft", num_heads=NKV,
                   scale=1 / math.sqrt(HD), unidirectional=0)],
     "mha_f32", [vi("q", TP.FLOAT, [1, "Q", NKV * HD]), vi("k", TP.FLOAT, [1, NKV, "L", HD]),
                 vi("v", TP.FLOAT, [1, NKV, "L", HD])], [vi("out", TP.FLOAT, [1, "Q", NKV * HD])])
# small correctness case
Q, L = 300, 700
q = rng.standard_normal((1, Q, NKV, HD)).astype(np.float16)
k = rng.standard_normal((1, NKV, L, HD)).astype(np.float16)
v = rng.standard_normal((1, NKV, L, HD)).astype(np.float16)
o = np.zeros((Q, NKV, HD), np.float32)
for h in range(NKV):
    sc = q[0, :, h].astype(np.float32) @ k[0, h].astype(np.float32).T / math.sqrt(HD)
    p = np.exp(sc - sc.max(-1, keepdims=True)); p /= p.sum(-1, keepdims=True)
    o[:, h] = p @ v[0, h].astype(np.float32)
blob("mha.q", q.reshape(1, Q, -1)); blob("mha.k", k); blob("mha.v", v); blob("mha.out", o.reshape(1, Q, -1))
json.dump({"Q": Q, "L": L}, open(f"{OUT}/mha.json", "w"))

# ---------------------------------------------------------------- GatherBlockQuantized (8-bit, block 32 on the last axis)
V, H = 1000, 2048
tab = (rng.standard_normal((V, H)) * 0.05).astype(np.float32)
qq, sc = q8(tab)
save([oh.make_node("GatherBlockQuantized", ["data", "ids", "scales"], ["y"], domain="com.microsoft",
                   bits=8, block_size=32, gather_axis=0, quantize_axis=1)],
     "gbq8", [vi("ids", TP.INT32, ["S"])], [vi("y", TP.FLOAT, ["S", H])],
     [nh.from_array(qq.reshape(V, H), "data"), nh.from_array(sc.astype(np.float32), "scales")])
ids = np.array([0, 5, 999, 17], np.int32)
blob("gbq.ids", ids)
blob("gbq.y", ((qq.astype(np.float32) - 128) * sc[..., None]).reshape(V, H)[ids])

# ---------------------------------------------------------------- blobs
index = {}
off = 0
with open(f"{OUT}/cap.bin", "wb") as f:
    for k_, a in blobs.items():
        b = a.tobytes()
        index[k_] = {"dtype": str(a.dtype), "shape": list(a.shape), "offset": off, "length": len(b)}
        f.write(b)
        off += len(b)
json.dump(index, open(f"{OUT}/cap.json", "w"))
print("ok", off / 1e6, "MB")
