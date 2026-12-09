#!/usr/bin/env python3
"""Write tag-reference.md, the style tags writers pick from, from the 4.6B's training vocabulary.

Usage: python3 tag_reference.py ftw-vocabulary.json tag-reference.md

The vocabulary is dictionary/ftw-vocabulary.json of goldhub/YuE2-RS-FTW-4.6B on Hugging Face
(the file src/lib/ui/vocabulary.ts loads).
"""
import json
import sys
from collections import defaultdict

SPEECH = {'bible reading', 'audiobook narration', 'calm clear reading', 'russian spoken word',
          'no vocals', 'no singing', 'no sung chorus', 'clear diction'}
LIMITS = {'genre': 320, 'voice': 70, 'instrument': 170, 'mood': 90, 'emotion': 40, 'sound': 40,
          'theme': 32, 'form': 20, 'key': 24}


def main(src, dst):
    vocab = json.load(open(src, encoding='utf-8'))
    by = defaultdict(list)
    for t in vocab['tags']:
        by[t['category']].append(t)
    langs = {t['tag']: t['tracks'] for t in by['language']}
    out = [
        '# Style tags the model was trained on', '',
        'Format: `tag (training tracks / of them with sung lyrics)`. A tag the model met often is a '
        'tag it understands.',
        'Prefer these. Genre mashups are made by combining two or three genre tags '
        '(e.g. `jazz fusion, samba`).',
        'Free-form tags are allowed (e.g. `raspy male vocal`, `nyckelharpa`) but each style line '
        'should be mostly known tags.', '',
        f"Languages: English ({langs.get('English', 0)} tracks), Ukrainian "
        f"({langs.get('Ukrainian', 0)}), Swedish ({langs.get('Swedish', 0)}).", '',
        'Tempo: any `NNN BPM`; training tempos run 50–200 BPM, most 80–140.', '',
    ]
    for category, limit in LIMITS.items():
        tags = [t for t in by[category]
                if not (category == 'voice' and t['tag'].lower() in SPEECH)
                and not (category == 'key' and '(' in t['tag'])]
        tags.sort(key=lambda t: -t['tracks'])
        out += [f'## {category}',
                ', '.join(f"{t['tag']} ({t['tracks']}/{t.get('with_lyrics', 0)})"
                          for t in tags[:limit]), '']
    open(dst, 'w', encoding='utf-8').write('\n'.join(out))


if __name__ == '__main__':
    main(*sys.argv[1:3])
