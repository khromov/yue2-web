"""Run the validation scenario (make_case.py) through the exported graphs with onnxruntime's CPU
EP, the way the browser engine drives them (shared KV buffers, chunked continuation prefill,
batched decode over sets of different lengths, NAR over the cache), and compare with the PyTorch
reference (reference.py). Writes the ORT outputs so the browser run can be compared with them too.

  uv run python validate_cpu.py --onnx DIR --case case.npz --ref ref.npz --out cpu.npz
"""
from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort

from common import frame_pos_embed, rope_tables, timestep_features

NKV, HD = 8, 128
CHUNK = 256


def cmp(got, want):
    g, w = got.astype(np.float64).ravel(), want.astype(np.float64).ravel()
    return {"cos": float(g @ w / np.sqrt((g @ g) * (w @ w))), "max_abs": float(np.abs(g - w).max()),
            "ref_max": float(np.abs(w).max()), "argmax_eq": bool(np.argmax(g) == np.argmax(w))}


class CpuEngine:
    def __init__(self, d: Path, threads: int, nar_chunk: int = 0):
        self.man = json.load(open(d / "manifest.json"))
        so = ort.SessionOptions()
        so.intra_op_num_threads = threads
        so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        mk = lambda name: ort.InferenceSession(str(d / f"{name}.onnx"), so, providers=["CPUExecutionProvider"])
        self.L = self.man["layers"]
        ar, nar = self.man["ar"], self.man["nar"]
        self.embed = mk(ar["embed"]["name"])
        self.ar = [(mk(s["name"]), range(*s["layers"])) for s in ar["segments"]]
        self.heads = {ph: mk(h["name"]) for ph, h in ar["heads"].items()}
        self.nar_in = mk(nar["input"]["name"])
        self.nar_kv = [mk(g["name"]) for g in nar["kv"]]
        self.nar_attn = [mk(g["name"]) for g in nar["attn"]]
        self.nar_chunk = nar_chunk
        self.cos, self.sin = rope_tables(HD, self.man["rope_theta"], 24576)
        self.K = self.V = None
        self.sets, self.rows, self.len = 0, 0, []

    def configure(self, sets, rows):
        # one [1, 8, rows, 128] buffer per set and layer, as the browser engine keeps them
        K = [[np.zeros((1, NKV, rows, HD), np.float16) for _ in range(self.L)] for _ in range(sets)]
        V = [[np.zeros((1, NKV, rows, HD), np.float16) for _ in range(self.L)] for _ in range(sets)]
        lens = [0] * sets
        for s in range(min(sets, self.sets)):
            n = min(self.len[s], rows)
            for l in range(self.L):
                K[s][l][:, :, :n] = self.K[s][l][:, :, :n]
                V[s][l][:, :, :n] = self.V[s][l][:, :, :n]
            lens[s] = n
        self.K, self.V, self.sets, self.rows, self.len = K, V, sets, rows, lens

    def _run_ar(self, slots):  # [(set, tokens)], up to SLOTS; returns hidden [1, T, H] and last indices
        S = self.man.get("slots", 3)
        real = len(slots)
        slots = slots + [(None, [0])] * (S - real)  # dummy slots: one token over a 1-row cache
        ids, pos, last = [], [], []
        for s, toks in slots:
            n0 = self.len[s] if s is not None else 0
            ids += list(toks)
            pos += list(range(n0, n0 + len(toks)))
            last.append(len(ids) - 1)
        T = len(ids)
        cos, sin = self.cos[pos], self.sin[pos]
        feeds = {"position_ids": np.arange(T, dtype=np.int64)[None], "cos": cos, "sin": sin,
                 "slot_tokens": np.array([len(t) for _, t in slots], np.int64)}
        kv = {}
        for i, (s, toks) in enumerate(slots):
            n0 = self.len[s] if s is not None else 0
            feeds[f"seqlens_k.{i}"] = np.array([n0 + len(toks) - 1], np.int32)
            feeds[f"total_sequence_length.{i}"] = np.array(n0 + len(toks), np.int32)
            for l in range(self.L):
                if s is None:
                    kv[l, i] = (np.zeros((1, NKV, 1, HD), np.float16), np.zeros((1, NKV, 1, HD), np.float16))
                else:
                    kv[l, i] = (self.K[s][l], self.V[s][l])
        h = self.embed.run(None, {"ids": np.array([ids], np.int32)})[0]
        for sess, layers in self.ar:
            b = sess.io_binding()
            b.bind_cpu_input("hidden", h)
            for k_, v_ in feeds.items():
                b.bind_cpu_input(k_, v_)
            b.bind_output("hidden_out")
            for l in layers:
                for i in range(S):
                    ov = ort.OrtValue.ortvalue_from_numpy(kv[l, i][0]), ort.OrtValue.ortvalue_from_numpy(kv[l, i][1])
                    b.bind_ortvalue_input(f"past_key.{l}.{i}", ov[0])
                    b.bind_ortvalue_input(f"past_value.{l}.{i}", ov[1])
                    b.bind_ortvalue_output(f"present_key.{l}.{i}", ov[0])
                    b.bind_ortvalue_output(f"present_value.{l}.{i}", ov[1])
            sess.run_with_iobinding(b)
            h = b.get_outputs()[0].numpy()
        for s, toks in slots[:real]:
            self.len[s] += len(toks)
        return h, np.array(last[:real], np.int64)

    def forward(self, s, tokens, phase):
        for a in range(0, len(tokens), CHUNK):
            h, last = self._run_ar([(s, tokens[a:a + CHUNK])])
        return self.heads[phase].run(None, {"hidden": h, "last": last})[0][0]

    def batch(self, sets, tokens, phase):
        h, last = self._run_ar([(s, [t]) for s, t in zip(sets, tokens)])
        return self.heads[phase].run(None, {"hidden": h, "last": last})[0]

    def nar(self, x, ar_len, s, t):
        T = x.shape[0]
        N = T + 2
        xl = np.zeros((1, N, 64), np.float32)
        xl[0, 1:T + 1] = x
        pos = np.arange(ar_len, ar_len + N)
        rope = {"cos": self.cos[pos], "sin": self.sin[pos]}
        h = self.nar_in.run(None, {"x": xl, "tfeat": timestep_features(float(t))[None],
                                   "pe": frame_pos_embed(N, 2048)[None]})[0]
        # query chunks as the browser engine runs them: equal sizes, the last one ending at N
        C = N if self.nar_chunk <= 0 else -(-N // -(-N // self.nar_chunk))
        starts = sorted({min(a, N - C) for a in range(0, N, C)})
        for l in range(self.L):
            key, value = self.nar_kv[l].run(None, {"hidden": h, "position_ids": np.arange(N, dtype=np.int64)[None],
                                                   **rope, "ar_len": np.array([ar_len], np.int64),
                                                   f"past_key.{l}": self.K[s][l], f"past_value.{l}": self.V[s][l]})
            out = np.zeros((1, N, 64 if l == self.L - 1 else 2048), np.float32)
            for a in starts:
                out[:, a:a + C] = self.nar_attn[l].run(None, {
                    "hidden": h, "q_start": np.array([a], np.int64), "q_end": np.array([a + C], np.int64),
                    "position_ids": np.arange(a, a + C, dtype=np.int64)[None], **rope, "key": key, "value": value})[0]
            h = out
        return h[0, 1:T + 1]


def run_scenario(eng, case, log=print):
    ids = case["ids"]
    sc = json.loads(bytes(case["scenario"]).decode())
    outs = {}
    for i, o in enumerate(sc):
        t0 = time.time()
        op = o["op"]
        if op == "configure":
            eng.configure(o["sets"], o["rows"])
        elif op == "trim":
            eng.len[o["set"]] = o["len"]
        elif op == "copy":
            for l in range(eng.L):
                eng.K[o["dst"]][l][...] = eng.K[o["src"]][l]
                eng.V[o["dst"]][l][...] = eng.V[o["src"]][l]
            eng.len[o["dst"]] = eng.len[o["src"]]
        elif op == "forward":
            assert eng.len[o["set"]] == o["start"], (i, o, eng.len)
            outs[f"op{i}"] = eng.forward(o["set"], ids[o["start"]:o["end"]].tolist(), o["phase"])
        elif op == "batch":
            for s, p in zip(o["sets"], o["pos"]):
                assert eng.len[s] == p, (i, o, eng.len)
            outs[f"op{i}"] = eng.batch(o["sets"], [int(ids[p]) for p in o["pos"]], o["phase"])
        elif op == "nar":
            e = o["eval"]
            outs[f"op{i}"] = eng.nar(case["nar_x"][e], o["arLen"], o["set"], case["nar_t"][e])
        log(f"op {i} {op} {time.time() - t0:.2f}s")
    return sc, outs


def compare_all(sc, outs, case, ref):
    pos_index = {int(p): k for k, p in enumerate(ref["logit_pos"])}
    rows = []
    for i, o in enumerate(sc):
        key = f"op{i}"
        if key not in outs:
            continue
        if o["op"] == "forward":
            want = ref[f"logits_{o['phase']}"][pos_index[o["end"] - 1]]
            kind = "prefill" if o["start"] == 0 else ("decode" if o["end"] - o["start"] == 1 else "continuation")
            rows.append((i, kind, f"set {o['set']} [{o['start']},{o['end']})", cmp(outs[key], want)))
        elif o["op"] == "batch":
            for j, (s, p) in enumerate(zip(o["sets"], o["pos"])):
                want = ref[f"logits_{o['phase']}"][pos_index[p]]
                rows.append((i, "batch", f"set {s} @{p}", cmp(outs[key][j], want)))
        elif o["op"] == "nar":
            rows.append((i, "nar", f"t={case['nar_t'][o['eval']]:.2f}", cmp(outs[key], ref["velocity"][o["eval"]])))
    return rows


def write_browser_case(path: Path, case, ref, sc, outs):
    """case.json + case.bin for the browser bench: inputs, scenario, torch and ORT CPU outputs."""
    pos_index = {int(p): k for k, p in enumerate(ref["logit_pos"])}
    blobs = {"ids": case["ids"].astype(np.int32), "nar_x": case["nar_x"].astype(np.float32),
             "nar_t": case["nar_t"].astype(np.float32)}
    for i, o in enumerate(sc):
        key = f"op{i}"
        if key not in outs:
            continue
        blobs[f"cpu.{key}"] = outs[key].astype(np.float32)
        if o["op"] == "forward":
            blobs[f"ref.{key}"] = ref[f"logits_{o['phase']}"][pos_index[o["end"] - 1]]
        elif o["op"] == "batch":
            blobs[f"ref.{key}"] = np.stack([ref[f"logits_{o['phase']}"][pos_index[p]] for p in o["pos"]])
        elif o["op"] == "nar":
            blobs[f"ref.{key}"] = ref["velocity"][o["eval"]]
    index, off = {}, 0
    with open(Path(str(path) + ".bin"), "wb") as f:
        for k, a in blobs.items():
            b = np.ascontiguousarray(a).tobytes()
            index[k] = {"dtype": str(a.dtype), "shape": list(a.shape), "offset": off, "length": len(b)}
            f.write(b)
            off += len(b)
    json.dump({"scenario": sc, "blobs": index}, open(Path(str(path) + ".json"), "w"))


def print_rows(rows, title):
    print(title)
    for i, kind, what, c in rows:
        print(f"  op{i:<3} {kind:<12} {what:<24} cos={c['cos']:.6f} max_abs={c['max_abs']:.4g} "
              f"(ref max {c['ref_max']:.3g}) argmax_eq={c['argmax_eq']}")
    by = {}
    for _, kind, _, c in rows:
        by.setdefault(kind, []).append(c)
    for kind, cs in by.items():
        print(f"  {kind:<12} min cos {min(c['cos'] for c in cs):.6f}  max abs {max(c['max_abs'] for c in cs):.4g}"
              f"  argmax agree {sum(c['argmax_eq'] for c in cs)}/{len(cs)}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--from-npz", default="", help="skip the ORT run, reuse outputs saved by an earlier run")
    ap.add_argument("--onnx", required=True)
    ap.add_argument("--case", required=True)
    ap.add_argument("--ref", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--threads", type=int, default=4)
    ap.add_argument("--nar-chunk", type=int, default=64,
                    help="query rows per NAR attention run (<= 0: one run); small, so the chunked path is checked")
    ap.add_argument("--browser-case", default="", help="also write <path>.json/.bin for the browser bench")
    args = ap.parse_args()
    case, ref = np.load(args.case), np.load(args.ref)
    if args.from_npz:
        sc = json.loads(bytes(case["scenario"]).decode())
        outs = dict(np.load(args.from_npz))
    else:
        eng = CpuEngine(Path(args.onnx), args.threads, args.nar_chunk)
        sc, outs = run_scenario(eng, case)
    np.savez(args.out, **outs)
    if args.browser_case:
        write_browser_case(Path(args.browser_case), case, ref, sc, outs)
    print_rows(compare_all(sc, outs, case, ref), "ORT CPU vs PyTorch reference")


if __name__ == "__main__":
    main()
