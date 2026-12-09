#!/usr/bin/env python3
"""Merge validated song batches into the app's song list.

Usage: python3 merge.py <batches dir> <out json> [--first originals.json]

Every <batches dir>/<batch>/songs.json is checked again with validate.py (language and genre from
the batch's assignment: en-* English, uk-* Ukrainian, sv-* Swedish). Songs get an id (language code
and a slug of the title, unique), are shuffled with a fixed seed so browsing mixes languages and
batches, and are written after the --first songs, which keep their order.
"""
import argparse
import json
import os
import random
import re
import subprocess
import sys
import unicodedata
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
CODES = {'English': 'en', 'Ukrainian': 'uk', 'Swedish': 'sv', 'French': 'fr', 'Japanese': 'ja',
         'Instrumental': 'inst'}
LANG_OF_PREFIX = {'en': 'English', 'uk': 'Ukrainian', 'sv': 'Swedish'}
FIELDS = ['title', 'language', 'genre', 'subgenre', 'style', 'lyrics', 'duration']


def slug(text):
    text = unicodedata.normalize('NFC', text.lower())
    return re.sub(r'[^\w]+', '-', text)[:48].strip('-_') or 'song'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('batches')
    ap.add_argument('out')
    ap.add_argument('--first', help='songs to put first, in order (JSON array)')
    args = ap.parse_args()

    first = json.load(open(args.first, encoding='utf-8')) if args.first else []
    for s in first:
        missing_fields = [k for k in FIELDS if k not in s]
        if missing_fields or not s['style'].startswith(s['language']):
            sys.exit(f'--first song {s.get("title")!r}: needs {FIELDS}, and a style line that '
                     'starts with its language')
    songs, origin, missing = [], [], []
    for batch in sorted(os.listdir(args.batches)):
        path = os.path.join(args.batches, batch, 'songs.json')
        if not os.path.isfile(path):
            missing.append(batch)
            continue
        prefix = batch.split('-')[0]
        if prefix not in LANG_OF_PREFIX:
            sys.exit(f'{batch}: a batch name starts with {sorted(LANG_OF_PREFIX)} and a hyphen')
        language = LANG_OF_PREFIX[prefix]
        # Each batch was checked against its own genre as it was written; here any listed genre
        check = subprocess.run(
            [sys.executable, '-I', os.path.join(HERE, 'validate.py'), path, '--language', language,
             '--genre', 'any'], capture_output=True, text=True)
        if check.returncode:
            sys.exit(f'{batch} fails validation:\n{check.stdout}{check.stderr}')
        batch_songs = json.load(open(path, encoding='utf-8'))
        songs += batch_songs
        origin += [batch] * len(batch_songs)

    order = list(range(len(songs)))
    random.Random(20261208).shuffle(order)
    merged, ids = [], set()
    for s in first + [songs[i] for i in order]:
        base = f"{CODES.get(s['language'], 'xx')}-{slug(s['title'])}"
        sid, n = base, 2
        while sid in ids:
            sid, n = f'{base}-{n}', n + 1
        ids.add(sid)
        merged.append({'id': sid, **{k: s[k] for k in FIELDS}})

    for field in ('title', 'style'):
        counts = Counter(s[field].strip().lower() for s in merged)
        dup = [v for v, c in counts.items() if c > 1]
        if dup:
            sys.exit(f'{field} used by more than one song (rename one; nothing written): {dup}')

    with open(args.out, 'w', encoding='utf-8') as f:
        json.dump(merged, f, ensure_ascii=False, indent='\t')
        f.write('\n')

    print(f'{len(merged)} songs ({len(first)} first) -> {args.out}')
    print('languages:', dict(Counter(s['language'] for s in merged)))
    print('genres:', dict(Counter(s['genre'] for s in merged)))
    print('batches:', dict(Counter(origin)))
    if missing:
        print('no songs.json yet:', missing)


if __name__ == '__main__':
    main()
