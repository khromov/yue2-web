# Regenerates src/lib/yue2/fixtures/reference.json from PyTorch and tiktoken.
#   uv venv -p 3.13 .venv && uv pip install torch tiktoken numpy
#   .venv/bin/python tools/fixtures/make_fixtures.py path/to/qwen.tiktoken src/lib/yue2/fixtures/reference.json

import base64, json, sys, torch, tiktoken
tk_path, out_path = sys.argv[1], sys.argv[2]
ranks = {}
for line in open(tk_path, 'rb'):
    if line.strip():
        b64, r = line.split()
        ranks[base64.b64decode(b64)] = int(r)
PAT = r"""(?i:'s|'t|'re|'ve|'m|'ll|'d)|[^\r\n\p{L}\p{N}]?\p{L}+|\p{N}| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+"""
enc = tiktoken.Encoding("qwen", pat_str=PAT, mergeable_ranks=ranks, special_tokens={})
texts = [
    "Generate a chord-annotated ABC transcription, then generate music with codec tokens from the given conditions.\n[Tags]\nEnglish, indie folk, warm male vocal, acoustic guitar, cello, soft frame drum, 84 BPM\n[Lyrics]\n[Verse]\nI left the lamp burning by the open door\nThe wind came in and read the letters on the floor\n\n[Chorus]\nBreathe on me, breathe on me\nLike the morning on the sea\n\n",
    "Russian, dark folk rock, low male voice, cello and frame drum, 84 BPM\n[verse]\nНе пекла́ меня беда, не погаси́ть огня\n",
    "X:1\nL:1/8\nM:4/4\nK:Dmin\n|: \"Dm\" A2 AG F2 E2 | \"C\" G4- G2 z2 :|\n",
    "中文歌词，测试。日本語の歌詞です！Ελληνικά, עברית, 1234  spaces   end\t\ttabs\r\n\r\n",
    "It's we're they've I'm you'll he'd DON'T   \n  ",
    "a \ufeffb c\u0085d e\u00a0 f\u3000\u3000g\u2028h \u0085\n i\ufeff\ufeff j",
]
seeds = [(0, 32), (42, 64 * 7), (1234567, 64 * 3 + 5), (2**33 + 17, 40)]
fixtures = {
    "tokenizer": [{"text": t, "ids": enc.encode_ordinary(t)} for t in texts],
    "randn": [],
}
for seed, n in seeds:
    g = torch.Generator().manual_seed(seed)
    v = torch.randn(n, generator=g, dtype=torch.float32)
    fixtures["randn"].append({"seed": seed, "n": n, "values": [float(x) for x in v.tolist()]})
json.dump(fixtures, open(out_path, "w"), ensure_ascii=False)
print("ok", [len(x["ids"]) for x in fixtures["tokenizer"]])
