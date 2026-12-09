#!/usr/bin/env python3
"""Validate a batch of songs for the yue2-web inspiration list.

Usage: python3 validate.py songs.txt --language English --genre Jazz --count 20 [--json songs.json]
       (--genre any: any genre from the list below; .txt is the plain-text format, .json a JSON array)

Exits 0 when every song passes; prints one line per problem otherwise.
"""
import argparse
import json
import re
import sys
import unicodedata

GENRES = [
    'Pop', 'Rock', 'Punk & Emo', 'Metal', 'Hip Hop', 'R&B & Soul', 'Funk & Disco', 'Electronic',
    'Jazz', 'Blues', 'Country', 'Folk', 'Latin', 'Reggae & Caribbean', 'Gospel & Choral',
    'Cinematic & Stage', 'Chill & Downtempo', 'World Fusion', 'Experimental', 'Retro & Novelty',
]
LANGUAGES = ['English', 'Ukrainian', 'Swedish']
SECTIONS = ['[Intro]', '[Verse]', '[Pre-Chorus]', '[Chorus]', '[Bridge]', '[Interlude]',
            '[Instrumental]', '[Outro]']
# sections that may hold no sung lines
WORDLESS_OK = {'[Intro]', '[Interlude]', '[Instrumental]', '[Outro]'}
FIELDS = ['title', 'language', 'genre', 'subgenre', 'style', 'lyrics', 'duration']
KEY_RE = re.compile(r'^[A-G](#|b)? (major|minor)$')
BPM_RE = re.compile(r'^(\d{2,3}) BPM$')
# A voice tag names a voice; tenor, baritone and alto only when no instrument follows them
VOICE_RE = re.compile(r'\b(vocals?|vocalists?|voices?|singers?|singing|choir|choral|rappers?|rap|mcs?|duet|crooner|'
                      r'soprano|mezzo|contralto|falsetto|chant(ing)?|a cappella|harmon(y|ies))\b', re.I)
RANGE_RE = re.compile(r'\b(tenor|baritone|alto)\b', re.I)
INSTRUMENT_RE = re.compile(r'sax|guitar|horn|clarinet|flute|recorder|trombone|ukulele|violin|viola|'
                           r'banjo|drum|synth|piano', re.I)


def is_voice(tag):
    return bool(VOICE_RE.search(tag) or (RANGE_RE.search(tag) and not INSTRUMENT_RE.search(tag)))
REPEAT_RE = re.compile(r'(\bx\s?\d+\b|\b\d+\s?x\b|×\s?\d|\brepeat (the )?(chorus|verse|hook|x)|\((repeat|chorus|verse|instrumental|fade|guitar|solo|spoken|x\d)[^)]*\)|^(verse|chorus|bridge|intro|outro|hook|pre-chorus)\s*\d*\s*:)', re.I)
UK_ONLY = set('іїєґІЇЄҐ')
RU_ONLY = set('ыэъёЫЭЪЁ')
SV_ONLY = set('åäöÅÄÖ')

MIN_DURATION, MAX_DURATION = 210, 330
MIN_SUNG_LINES = 32
MIN_SECTIONS = 7
MAX_LINE = 90


def check_song(i, s, args):
    errs = []
    where = f'song {i + 1}'
    if not isinstance(s, dict):
        return [f'{where}: not an object']
    title = s.get('title')
    if isinstance(title, str) and title.strip():
        where = f'song {i + 1} "{title}"'
    missing = [f for f in FIELDS if f not in s]
    extra = [f for f in s if f not in FIELDS]
    if missing:
        errs.append(f'{where}: missing fields {missing}')
    if extra:
        errs.append(f'{where}: unexpected fields {extra} (allowed: {FIELDS})')
    if missing:
        return errs

    if not isinstance(title, str) or not title.strip() or len(title) > 60:
        errs.append(f'{where}: title must be a non-empty string of at most 60 characters')
    if s['language'] != args.language:
        errs.append(f'{where}: language must be "{args.language}", got {s["language"]!r}')
    if args.genre == 'any':
        if s['genre'] not in GENRES:
            errs.append(f'{where}: genre must be one of {GENRES}, got {s["genre"]!r}')
    elif s['genre'] != args.genre:
        errs.append(f'{where}: genre must be "{args.genre}", got {s["genre"]!r}')
    sub = s['subgenre']
    if not isinstance(sub, str) or not sub.strip() or len(sub) > 48:
        errs.append(f'{where}: subgenre must be a short label (1-48 characters)')

    # style line
    style = s['style']
    if not isinstance(style, str):
        errs.append(f'{where}: style must be a string')
    else:
        tags = [t.strip() for t in style.split(',')]
        if any(not t for t in tags):
            errs.append(f'{where}: style has an empty tag (double or trailing comma)')
        if tags[0] != args.language:
            errs.append(f'{where}: style must start with the language tag "{args.language}", got {tags[0]!r}')
        if not 6 <= len(tags) <= 15:
            errs.append(f'{where}: style should have 6-15 comma-separated tags, has {len(tags)}')
        if len(style) > 240:
            errs.append(f'{where}: style is {len(style)} characters, keep it under 240')
        m = BPM_RE.match(tags[-1])
        if not m:
            errs.append(f'{where}: style must end with the tempo as "NNN BPM", ends with {tags[-1]!r}')
        elif not 50 <= int(m.group(1)) <= 200:
            errs.append(f'{where}: tempo {m.group(1)} BPM is outside 50-200')
        keys = [t for t in tags if KEY_RE.match(t)]
        if len(keys) != 1:
            errs.append(f'{where}: style needs exactly one key tag like "D minor" or "Bb major" (found {keys})')
        if not any(is_voice(t) for t in tags[1:]):
            errs.append(f'{where}: style needs a voice tag (e.g. "warm male vocal", "female vocal", "choir")')
        if 'instrumental' in [t.lower() for t in tags]:
            errs.append(f'{where}: these are sung songs; do not tag them Instrumental')
        lowered = [t.lower() for t in tags]
        if len(set(lowered)) != len(lowered):
            errs.append(f'{where}: style repeats a tag')

    # duration
    d = s['duration']
    if not isinstance(d, int) or isinstance(d, bool):
        errs.append(f'{where}: duration must be an integer number of seconds')
    elif not MIN_DURATION <= d <= MAX_DURATION or d % 5:
        errs.append(f'{where}: duration must be a multiple of 5 between {MIN_DURATION} and {MAX_DURATION} (3.5-5.5 min), got {d}')

    # lyrics
    lyrics = s['lyrics']
    if not isinstance(lyrics, str) or not lyrics.strip():
        errs.append(f'{where}: lyrics must be a non-empty string')
        return errs
    lyrics = unicodedata.normalize('NFC', lyrics)
    lines = lyrics.strip().split('\n')
    if not lines[0].startswith('['):
        errs.append(f'{where}: lyrics must start with a section tag line')
    sections = []  # [tag, sung line count]
    sung = []
    for n, raw in enumerate(lines, 1):
        line = raw.strip()
        if not line:
            continue
        if line.startswith('[') or line.endswith(']'):
            if line != raw:
                errs.append(f'{where}: lyrics line {n}: a section tag stands alone on its line, without spaces around it')
            if line not in SECTIONS:
                errs.append(f'{where}: lyrics line {n}: {line!r} is not an allowed section tag {SECTIONS}')
            sections.append([line, 0])
            continue
        if '[' in line or ']' in line:
            errs.append(f'{where}: lyrics line {n}: brackets are only for section tags on their own line')
        if REPEAT_RE.search(line):
            errs.append(f'{where}: lyrics line {n}: {line!r} looks like a stage direction or repeat marker; write every sung line out in full and nothing else')
        if len(line) > MAX_LINE:
            errs.append(f'{where}: lyrics line {n} is {len(line)} characters; one line is one sung phrase, keep it under {MAX_LINE}')
        if sections:
            sections[-1][1] += 1
        sung.append(line)
    if len(sections) < MIN_SECTIONS:
        errs.append(f'{where}: lyrics need at least {MIN_SECTIONS} sections for a 3.5+ minute song, have {len(sections)}')
    tags = [t for t, _ in sections]
    if tags.count('[Chorus]') < 2:
        errs.append(f'{where}: lyrics need the [Chorus] written out at least twice')
    if tags.count('[Verse]') < 2:
        errs.append(f'{where}: lyrics need at least two [Verse] sections')
    for t, c in sections:
        if c == 0 and t not in WORDLESS_OK:
            errs.append(f'{where}: a {t} section has no sung lines')
    if len(sung) < MIN_SUNG_LINES:
        errs.append(f'{where}: lyrics have {len(sung)} sung lines; a 3.5+ minute song needs at least {MIN_SUNG_LINES} (write repeated choruses out in full)')
    # one line per sung phrase: a 3.5 minute song should not be a wall of short lines either
    if isinstance(d, int) and len(sung) > 110:
        errs.append(f'{where}: {len(sung)} sung lines is too many for {d} seconds')

    # the title is in the lyrics' language too
    text = unicodedata.normalize('NFC', str(title)) + ''.join(sung)
    letters = [ch for ch in text if ch.isalpha()]
    if args.language == 'Ukrainian':
        cyr = sum(1 for ch in letters if 'CYRILLIC' in unicodedata.name(ch, ''))
        if letters and cyr / len(letters) < 0.9:
            errs.append(f'{where}: Ukrainian lyrics should be in Cyrillic')
        if any(ch in RU_ONLY for ch in text):
            errs.append(f'{where}: lyrics contain Russian-only letters ({sorted(set(ch for ch in text if ch in RU_ONLY))}); write Ukrainian')
        if not any(ch in UK_ONLY for ch in text):
            errs.append(f'{where}: lyrics have none of і ї є ґ; are they really Ukrainian?')
    elif args.language == 'Swedish':
        if any('CYRILLIC' in unicodedata.name(ch, '') for ch in letters):
            errs.append(f'{where}: Swedish lyrics contain Cyrillic')
        if not any(ch in SV_ONLY for ch in text):
            errs.append(f'{where}: lyrics have none of å ä ö; are they really Swedish?')
    elif args.language == 'English':
        non_ascii = sum(1 for ch in letters if ord(ch) > 127)
        if letters and non_ascii / len(letters) > 0.02:
            errs.append(f'{where}: English lyrics contain many non-English letters')
    if '\\n' in lyrics:
        errs.append(f'{where}: lyrics contain a literal backslash-n; use real line breaks')
    return errs


def parse_text(raw):
    """Songs in the plain-text format: a '=== Title' line, 'key: value' lines, then 'lyrics:'
    and the lyrics up to the next '=== ' line."""
    songs = []
    cur = None
    in_lyrics = False
    for n, line in enumerate(raw.split('\n'), 1):
        if line.startswith('=== '):
            cur = {'title': line[4:].strip()}
            songs.append(cur)
            in_lyrics = False
            continue
        if cur is None:
            if line.strip():
                raise ValueError(f'line {n}: text before the first "=== Title" line')
            continue
        if in_lyrics:
            cur['lyrics'] += line.strip() + '\n'
            continue
        if not line.strip():
            continue
        key, sep, value = line.partition(':')
        key = key.strip().lower()
        if not sep or key not in ('language', 'genre', 'subgenre', 'style', 'duration', 'lyrics'):
            raise ValueError(f'line {n}: expected "language:", "genre:", "subgenre:", "style:", "duration:" or "lyrics:", got {line!r}')
        if key == 'lyrics':
            in_lyrics = True
            cur['lyrics'] = value.strip() + '\n' if value.strip() else ''
        elif key == 'duration':
            try:
                cur['duration'] = int(value.strip())
            except ValueError:
                cur['duration'] = value.strip()
        else:
            cur[key] = value.strip()
    for s in songs:
        if isinstance(s.get('lyrics'), str):
            s['lyrics'] = s['lyrics'].strip('\n') + '\n'
        # field order as in the JSON format
        for k in FIELDS:
            if k in s:
                s[k] = s.pop(k)
    return songs


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('file')
    ap.add_argument('--language', required=True, choices=LANGUAGES)
    ap.add_argument('--genre', required=True, help='one of the genres, or "any"')
    ap.add_argument('--count', type=int, default=0, help='expected number of songs')
    ap.add_argument('--json', help='when every song passes, also write them to this JSON file')
    args = ap.parse_args()
    if args.genre != 'any' and args.genre not in GENRES:
        sys.exit(f'--genre must be one of {GENRES} or "any"')
    try:
        with open(args.file, encoding='utf-8') as f:
            raw = f.read()
        songs = parse_text(raw) if args.file.endswith('.txt') else json.loads(raw)
    except Exception as e:  # noqa: BLE001
        sys.exit(f'FAIL: {args.file} could not be read: {e}')
    if not isinstance(songs, list):
        sys.exit('FAIL: the file must hold a JSON array of song objects')
    errs = []
    if args.count and len(songs) != args.count:
        errs.append(f'expected {args.count} songs, found {len(songs)}')
    for i, s in enumerate(songs):
        errs += check_song(i, s, args)
    seen = {}
    for i, s in enumerate(songs):
        if isinstance(s, dict):
            for f in ('title', 'style', 'subgenre'):
                k = str(s.get(f, '')).strip().lower()
                if f == 'subgenre':
                    continue
                if k in seen.get(f, {}):
                    errs.append(f'song {i + 1}: same {f} as song {seen[f][k] + 1}; every song must be distinct')
                seen.setdefault(f, {})[k] = i
    # variety report (not errors)
    bpms, keys, durs, subs = [], [], [], []
    for s in songs:
        if not isinstance(s, dict):
            continue
        tags = [t.strip() for t in str(s.get('style', '')).split(',')]
        m = BPM_RE.match(tags[-1]) if tags else None
        if m:
            bpms.append(int(m.group(1)))
        keys += [t for t in tags if KEY_RE.match(t)]
        if isinstance(s.get('duration'), int):
            durs.append(s['duration'])
        subs.append(s.get('subgenre'))
    print(f'{len(songs)} songs; BPM {min(bpms, default=0)}-{max(bpms, default=0)}; '
          f'{len(set(keys))} distinct keys; {len(set(subs))} distinct subgenres; '
          f'duration {min(durs, default=0)}-{max(durs, default=0)} s')
    if errs:
        print(f'FAIL: {len(errs)} problem(s)')
        for e in errs:
            print(' -', e)
        sys.exit(1)
    if args.json:
        with open(args.json, 'w', encoding='utf-8') as f:
            json.dump(songs, f, ensure_ascii=False, indent=1)
        print(f'wrote {args.json}')
    print('OK')


if __name__ == '__main__':
    main()
