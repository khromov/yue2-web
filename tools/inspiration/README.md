# The inspiration songs

`src/lib/ui/inspiration-songs.json` is the list behind "Search for inspiration": whole songs (a
style line, lyrics and a length) that fill in the compose form. The app loads it on demand
(`src/lib/ui/inspiration.ts`).

The songs were written for this app by language models: Claude Sonnet 5.5, Gemini 4 Neon (through
`agy`) and Hemmingway 1.5 (through `pi`, on a local Ollama server). They are original, and every
one passed `validate.py`. The six short songs at the top of the list are the app's old examples
(`originals.json`).

## Making more

1. `python3 tag_reference.py ftw-vocabulary.json tag-reference.md` writes the style tags writers
   choose from, out of the 4.6B's training vocabulary (`dictionary/ftw-vocabulary.json` of
   goldhub/YuE2-RS-FTW-4.6B).
2. Give a writer a directory with `brief.md` (the rules every song meets), `tag-reference.md`,
   `validate.py` and an `assignment.md` naming the language, the genre (or `any`), the number of
   songs and the sub-genres to draw from. The writer writes `songs.txt` in the plain-text format of
   the brief and runs
   `python3 validate.py songs.txt --language <Language> --genre "<Genre>" --count <N> --json songs.json`
   until it prints OK.
3. `python3 merge.py <batches dir> ../../src/lib/ui/inspiration-songs.json --first originals.json`
   checks every `<batch>/songs.json` again (batches are named `en-*`, `uk-*` or `sv-*` for their
   language), gives each song an id, shuffles them with a fixed seed so browsing mixes languages,
   and writes the list after the originals.

`validate.py` holds the rules the model needs: the style line starts with the language and ends
with the tempo, has one key and a voice; the lyrics use only the section tags the model was trained
on, have no stage directions or repeat markers, at least seven sections and 32 sung lines; the
length is 3.5 to 5.5 minutes; Ukrainian is in Ukrainian letters, never Russian ones.
