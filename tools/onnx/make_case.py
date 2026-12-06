"""Build the fixed validation case: a realistic token sequence (prompt, score and music codes from
the pipeline's tokenizer fixtures plus seeded random codes), NAR inputs, and a scenario of backend
calls (prefill, step decode, continuation prefill, trim, batched decode over 3 sets with different
lengths, NAR evaluations) that validate_cpu.py and the browser bench both execute.

  uv run python make_case.py --out case.npz [--codes 200] [--seed 7]
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np

EOD, ABC_START, ABC_END, MUSIC_START, MUSIC_END, CODEC_OFFSET = 151643, 151847, 151848, 151851, 151852, 151853
FIXTURES = Path(__file__).resolve().parents[2] / "src/lib/yue2/fixtures/reference.json"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--codes", type=int, default=200)
    ap.add_argument("--seed", type=int, default=7)
    args = ap.parse_args()
    fx = json.load(open(FIXTURES))["tokenizer"]
    prompt, score = fx[0]["ids"], fx[2]["ids"]
    rng = np.random.default_rng(args.seed)
    codes = (CODEC_OFFSET + rng.integers(0, 32768, args.codes)).tolist()
    seq = [EOD] + prompt + [ABC_START] + score + [ABC_END, MUSIC_START] + codes + [MUSIC_END]
    P = len(seq)
    A = seq.index(ABC_START) + 1
    M = seq.index(MUSIC_START) + 1
    c = args.codes
    if c < 40:
        raise SystemExit("--codes must be at least 40 (the batched steps run inside the music codes)")
    # the three sets' lengths in the batched decode: inside the codes, all different
    L1, L2, L0 = M + c // 10, M + c // 5, M + 3 * c // 10
    assert L0 + 6 < P - 1 and L2 + 5 < P, (L0, L2, P)

    def up(n):  # rows rounded up to 256, as the pipeline sizes the cache
        return ((n + 255) // 256) * 256

    score_rows, rows = up(M + 8), up(P + 8)
    sc = [
        {"op": "configure", "sets": 1, "rows": score_rows},
        {"op": "forward", "set": 0, "start": 0, "end": A, "phase": "abc"},
        *[{"op": "forward", "set": 0, "start": A + i, "end": A + i + 1, "phase": "abc"} for i in range(6)],
        {"op": "forward", "set": 0, "start": A + 6, "end": M, "phase": "semantic"},
        # the music stage: 3 sets, rows grown (set 0 keeps its rows)
        {"op": "configure", "sets": 3, "rows": rows},
        *[{"op": "forward", "set": 0, "start": M + i, "end": M + i + 1, "phase": "semantic"} for i in range(6)],
        {"op": "forward", "set": 0, "start": M + 6, "end": L0, "phase": "semantic"},
        {"op": "trim", "set": 1, "len": 0},
        {"op": "forward", "set": 1, "start": 0, "end": L1, "phase": "semantic"},
        {"op": "trim", "set": 2, "len": 0},
        {"op": "forward", "set": 2, "start": 0, "end": L2, "phase": "semantic"},
        *[{"op": "batch", "sets": [0, 1, 2], "pos": [L0 + i, L1 + i, L2 + i], "phase": "semantic"} for i in range(4)],
        {"op": "copy", "src": 2, "dst": 1},
        {"op": "batch", "sets": [0, 1, 2], "pos": [L0 + 4, L2 + 4, L2 + 4], "phase": "semantic"},
        # trim set 0 back and finish the sequence (continuation prefill over the trimmed rows)
        {"op": "trim", "set": 0, "len": L0 + 2},
        {"op": "forward", "set": 0, "start": L0 + 2, "end": P, "phase": "semantic"},
        # the sound stage: one set
        {"op": "configure", "sets": 1, "rows": up(P)},
        {"op": "nar", "set": 0, "arLen": P, "eval": 0},
        {"op": "nar", "set": 0, "arLen": P, "eval": 1},
    ]
    pos = set()
    for o in sc:
        if o["op"] == "forward":
            pos.add(o["end"] - 1)
        elif o["op"] == "batch":
            pos.update(o["pos"])
    T = args.codes
    x = rng.standard_normal((2, T, 64)).astype(np.float32)
    x[1] *= 0.3  # a later ODE state: smaller noise
    t = np.array([0.97, 0.21], np.float32)
    np.savez(args.out, ids=np.array(seq, np.int64), logit_pos=np.array(sorted(pos), np.int64), nar_x=x, nar_t=t,
             scenario=np.frombuffer(json.dumps(sc).encode(), np.uint8))
    print(f"case: {P} tokens (prompt {A}, score to {M}), {T} frames, {len(pos)} logit positions, {len(sc)} ops")


if __name__ == "__main__":
    main()
