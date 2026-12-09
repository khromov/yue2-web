# Songwriting brief: the yue2-web "Search for inspiration" list

yue2-web runs YuE2, a lyrics-to-song model, in the browser. People pick a song from a searchable
list of starting points, which fills in the **style line**, the **lyrics** and the **length**, and
the model sings it. You are writing a batch of those songs. They must be complete, original and
ready to sing, and every one must be different from the others.

## Output

A plain-text file, `songs.txt`, one block per song. A block starts with `=== ` and the title, then
the fields, then `lyrics:` and the lyrics up to the next `=== ` line:

```
=== Salt in the Carburetor
language: English
genre: Jazz
subgenre: Jazz fusion × samba
duration: 240
style: English, jazz fusion, samba, smooth male vocal, electric piano, fretless bass, congas, nylon guitar, playful, sunny, D minor, 132 BPM
lyrics:
[Intro]

[Verse]
First sung line
Second sung line
...

[Chorus]
...

=== The Next Song's Title
language: English
...
```

The validator turns the file into JSON (`--json songs.json`) once every song passes.

- `title`: the song's title, in the language of the lyrics, at most 60 characters.
- `language`: exactly the language you were assigned (`English`, `Ukrainian` or `Swedish`).
- `genre`: exactly the main genre you were assigned (or, if your assignment says "any", one of the
  genre names listed in `validate.py`).
- `subgenre`: a short English label people will search for, at most 48 characters, such as
  `Bluegrass`, `Doom metal`, `Jazz fusion × samba`, `Synthwave ballad`. Use `×` for a mashup.
- `style`: the style line, read by the model verbatim (rules below).
- `lyrics`: the whole song (rules below).
- `duration`: seconds, a multiple of 5, **between 210 and 330 (3.5 to 5.5 minutes)**.

## The style line

Comma-separated tags, in the order the model was trained on:

1. the language, exactly: `English` / `Ukrainian` / `Swedish` (always first; always English words)
2. one to three genre tags (a mashup is two or three genres side by side: `bluegrass, dubstep`)
3. the voice: `warm male vocal`, `breathy female vocal`, `raspy male vocal`, `male and female duet`,
   `gospel choir`, `a male rapper`, `soprano`... (required: every song is sung)
4. three to five instruments
5. one or two moods
6. the key, exactly like `A minor`, `Bb major`, `F# minor` (exactly one key tag)
7. the tempo, last, exactly like `128 BPM` (50–200)

6–15 tags, under 240 characters. All tags are in English, whatever the lyrics' language. Prefer
the tags in `tag-reference.md`: the model understands a tag it met often in training. You may use a
few free-form tags. Never name a real artist, band, song, album or brand anywhere.

## The lyrics

The model sings exactly what is written, so the lyrics are only sung words and section tags.

- Section tags on their own line, in square brackets, in English for every language, and only
  these: `[Intro]`, `[Verse]`, `[Pre-Chorus]`, `[Chorus]`, `[Bridge]`, `[Interlude]`,
  `[Instrumental]`, `[Outro]`. No numbers (`[Verse 2]` is wrong: write `[Verse]` again).
- A blank line between sections. `[Intro]`, `[Interlude]`, `[Instrumental]` and `[Outro]` may be
  empty (an instrumental passage); every other section has sung lines.
- **One line is one sung phrase**, under 90 characters.
- No stage directions, no repeat markers, no labels: never `(x2)`, `Repeat chorus`, `(guitar solo)`,
  `Chorus:`. **Write every repeated chorus out in full each time.** Parenthesised backing vocals
  that are actually sung, like `(hold on, hold on)`, are fine.
- **Long enough for 3.5+ minutes**: at least 7 sections, at least two `[Verse]`, the `[Chorus]` at
  least twice (usually three times), and **at least 32 sung lines** — typically 40–60, more for
  rap and fast songs, fewer (but never under 32) for slow ballads. Match `duration` to the
  amount of lyrics and the tempo: a slow 70 BPM ballad with 34 lines is ~4 minutes; a 95 BPM rap
  verse packs 16 lines into 40 seconds.
- A typical shape: `[Intro]` `[Verse]` `[Pre-Chorus]` `[Chorus]` `[Verse]` `[Pre-Chorus]`
  `[Chorus]` `[Bridge]` `[Chorus]` `[Outro]`. Vary the shapes across the batch (an
  `[Instrumental]` solo break, a double chorus at the end, a spoken-sung bridge, a song with no
  pre-chorus, a song that ends on a quiet verse...).

## Quality

- Original words only: never quote or paraphrase existing songs, poems or hymns.
- Real songwriting: a concrete subject and scene per song, vivid images, a chorus with a hook that
  people would sing along to, rhyme and meter that fit the genre and tempo (a rap song raps, a
  waltz sways, a sea shanty has a call and response). No filler, no generic "we will rise tonight"
  lines.
- Every song different: different subjects (love, work, cities, nature, humour, history, food,
  travel, science, friendship, grief, celebration, the sea, small domestic moments...), points of
  view, voices, keys, tempos, moods, structures and durations. Spread tempos across the genre's
  real range and use both major and minor keys.
- Lyrics suitable for a general audience: mild sadness, heartbreak and grit are fine; no slurs, no
  explicit sex, no gratuitous violence.
- For Ukrainian and Swedish: write natural, idiomatic, grammatical lyrics as a native songwriter
  would, with real rhymes in that language (not translated English). Ukrainian uses Ukrainian
  spelling and letters (і, ї, є, ґ), never Russian.

## Check your work

Run the validator and fix every problem it reports, until it prints `OK`:

```
python3 validate.py songs.txt --language <Language> --genre "<Genre>" --count <N> --json songs.json
```
