"""Verify an uploaded export repo from the network side, as the browser will read it:
  - every local file is on the Hub at the given commit, with the same size;
  - a GET with `Range: bytes=a-b` and `Origin: <origin>` on .../resolve/<commit>/<path> (redirects
    followed, as fetch() does) answers 206 with the right Content-Range total and CORS headers on
    every hop, and the bytes equal the local file's;
  - a CORS preflight for the Range header is accepted.

  uv run python verify_hf.py --repo skhromov/YuE2-3B-ONNX-WebGPU --commit <sha> --local DIR
"""
from __future__ import annotations

import argparse
import os
import random
from pathlib import Path

import requests
from huggingface_hub import HfApi


def check(url, path: Path, origin: str, sess: requests.Session):
    size = path.stat().st_size
    a = random.randint(0, max(0, size - 64)) if size > 64 else 0
    b = min(size - 1, a + 63)
    r = sess.get(url, headers={"Range": f"bytes={a}-{b}", "Origin": origin}, allow_redirects=True, timeout=60)
    hops = list(r.history) + [r]
    cors = all(h.headers.get("Access-Control-Allow-Origin") in ("*", origin) for h in hops)
    total = r.headers.get("Content-Range", "").split("/")[-1]
    with open(path, "rb") as f:
        f.seek(a)
        want = f.read(b - a + 1)
    return {"status": r.status_code, "cors": cors, "total_ok": total == str(size), "bytes_ok": r.content == want,
            "hops": len(hops)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", required=True)
    ap.add_argument("--commit", required=True)
    ap.add_argument("--local", required=True)
    ap.add_argument("--origin", default="https://khromov.github.io")
    args = ap.parse_args()
    local = Path(args.local).expanduser()
    info = HfApi().model_info(args.repo, revision=args.commit, files_metadata=True)
    remote = {s.rfilename: s.size for s in info.siblings}
    files = sorted(str(p.relative_to(local)) for p in local.rglob("*")
                   if p.is_file() and not any(part.startswith(".") for part in p.relative_to(local).parts))
    missing = [f for f in files if f not in remote]
    wrong = [f for f in files if f in remote and remote[f] != (local / f).stat().st_size]
    extra = [f for f in remote if f not in files and f != ".gitattributes"]
    print(f"{args.repo}@{args.commit[:12]}: {len(files)} local files, {len(remote)} on the Hub; "
          f"missing {missing}, size mismatches {wrong}, extra {extra}")
    sess = requests.Session()
    bad = []
    for f in files:
        url = f"https://huggingface.co/{args.repo}/resolve/{args.commit}/{f}"
        r = check(url, local / f, args.origin, sess)
        if not (r["status"] == 206 and r["cors"] and r["total_ok"] and r["bytes_ok"]):
            bad.append((f, r))
    print(f"  Range+CORS fetch (Origin {args.origin}): {len(files) - len(bad)}/{len(files)} ok", bad[:5])
    url = f"https://huggingface.co/{args.repo}/resolve/{args.commit}/{files[0]}"
    p = sess.options(url, headers={"Origin": args.origin, "Access-Control-Request-Method": "GET",
                                   "Access-Control-Request-Headers": "range"}, timeout=60)
    print(f"  preflight: {p.status_code} allow-origin={p.headers.get('Access-Control-Allow-Origin')} "
          f"allow-headers={p.headers.get('Access-Control-Allow-Headers')}")
    print(f"  bytes on the Hub: {sum(remote.values())}")
    raise SystemExit(1 if (missing or wrong or bad) else 0)


if __name__ == "__main__":
    main()
