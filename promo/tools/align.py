"""When each word of the song is sung: writes data/alignment.json, in song time.

The lyrics are known, so this does not transcribe: it aligns them to the separated voice with torchaudio's
MMS_FA model. From promo/, with everything on this machine (two public models are downloaded):

    uvx --python 3.11 --with 'torch<2.9' --with 'torchaudio<2.9' --with soundfile --with 'numpy<2' \
        demucs -n htdemucs --two-stems vocals -o out/stems ../blood/out/songs/port-it-to-blood.wav
    ffmpeg -i out/stems/htdemucs/port-it-to-blood/vocals.wav -ac 1 -ar 16000 out/voice.wav
    uv run --no-project --python 3.11 --with 'torch<2.9' --with 'torchaudio<2.9' --with soundfile \
        --with 'numpy<2' python tools/align.py
"""

import json
import re

import soundfile as sf
import torch
from torchaudio.pipelines import MMS_FA

# The sections as the lyrics have them, and where the score puts them, with a little room
SECTIONS = [
    ("verse1", 0.5, 28.3),
    ("chorus1", 27.6, 41.9),
    ("verse2", 41.0, 54.6),
    ("bridge", 54.0, 67.2),
    ("chorus2", 66.4, 80.2),
    ("outro", 79.3, 88.27),
]

request = json.load(open("song/port-it-to-blood.request.json"))
blocks = [b.split("\n")[1:] for b in request["lyrics"].strip().split("\n\n")]
samples, rate = sf.read("out/voice.wav", dtype="float32")
voice = torch.tensor(samples)[None]
model, tokenize, align = MMS_FA.get_model(with_star=False), MMS_FA.get_tokenizer(), MMS_FA.get_aligner()

out = []
for (name, start, end), lines in zip(SECTIONS, blocks):
    part = voice[:, int(start * rate) : int(end * rate)]
    words = [(line, w) for line in lines for w in line.split()]
    with torch.inference_mode():
        emission, _ = model(part)
    spans = align(emission[0], tokenize([re.sub(r"[^a-z']", "", w.lower()) for _, w in words]))
    second = part.shape[1] / emission.shape[1] / rate
    for (line, word), span in zip(words, spans):
        frames = sum(s.end - s.start for s in span)
        out.append(
            {
                "sec": name,
                "line": line,
                "word": word,
                "start": start + span[0].start * second,
                "end": start + span[-1].end * second,
                "score": sum(s.score * (s.end - s.start) for s in span) / frames,
            }
        )
json.dump(out, open("data/alignment.json", "w"), indent="\t")
