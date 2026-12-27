# The Mac app

`app/` puts the engine in a window: the web app's composer, run panel and takes, drawn by Blood's own
UI toolkit (`ui`) on Metal. Build it and start it from `blood/`:

```sh
blood pkg fetch
blood build app.main -o out/yue2-app
out/yue2-app
```

The program finds its shaders, fonts and the list of songs through the folder it was built in
(`blood/out`), so leave it there, or set `YUE2_BLOOD` to the `blood` folder.

## What it does, next to the web app

The same: Simple and Pro mode, style tags with suggestions and the training vocabulary, section tags,
the songs to start from, length, the score (written, edited, transposed, chords changed), every Pro
setting and preset, the live run with cancel, takes with a waveform, WAV, MP3, new take, edit and reuse,
and the request file.

Different here:

- **Exact mode is the default,** as in the rest of the port. The web app starts in fast mode. As there,
  the switch in Pro mode holds in Simple mode too.
- **Weights:** Simple mode uses the ones whose songs were compared with the C++ engine's: Q8_0 of the
  4.6B model with RS x3, Q6_K of the 3B one with m-a-p's decoder. Pro mode has all and says which were not.
- **The score is text only.** Drawing notes would need an engraver, which Blood does not have.
- **Left out:** share links, the remote server, Swedish and Ukrainian.

## Where things are

Everything of the person's is in `~/Library/Application Support/YuE2` (`YUE2_HOME` names another folder):

- `settings.json`: the form, saved while it is changed.
- `takes/ID/`: `song.wav`, `song.json` (the request that makes the take again, which
  `yue2 generate --request` reads too) and `take.json`.
- `ftw-vocabulary.json`: the training vocabulary behind the tag suggestions (about 630 KB), fetched from
  Hugging Face when the window first opens. Without it there are only the built-in starter tags.
- `models/OWNER/REPO/FILE`: downloads. `YUE2_MODELS` lists more folders laid out like that, separated by
  colons, and "I have it…" in the Files sheet points to a single file.

## How it is built

One program plays every part; the window starts itself again for the others:

- `yue2-app`: the window. It never waits for anything: it looks at its helpers on a timer.
- `yue2-app engine`: the engine (`worker.blood`). It reads jobs on stdin and reports on stdout, one JSON
  value a line (`protocol.blood`). It keeps the model open for the next song, stops for a cancel within
  a token or a step, and ends when the window does. After three idle minutes the window ends it, which
  gives its memory back.
- `yue2-app mp3`: LAME, from `../lame`.
- `yue2-app fetch`: a download (`fetch.blood`). It runs `/usr/bin/curl`, which goes on where it stopped,
  and ends it when the window does; a lock keeps a second window off the same file. `/usr/bin/shasum`
  checks what came: a file counts only when it has the checksum in `catalog.blood`.

A Save panel stops the window's timer while it is open. The engine goes on: it leaves out the progress
nobody reads.

The state and what can happen to it are apart from the drawing: `state.blood`, `update.blood` and the
texts' own model `area.blood` need no window, and their tests give them scripted helpers.
`window_tests.blood` sends real clicks and keys to a window that is never shown.

The toolkit's multi-line editor does not get its keys from the toolkit's own app loop, so
`area.blood` and `area_view.blood` are one of our own. It counts in character cells of the mono face.
`text_input` in `window.blood` tells macOS when one of them has the keyboard: without it Option's
characters (`[` and `|` on many keyboards), accents and input methods do not arrive.

The page reaches up under the title bar. Its strip holds the window's buttons, the drop and the name, and
nothing to click: a press there moves the window. Hidden windows have no such buttons, so the pictures
draw them in.

The strip at the foot of the window is Ruach Studio's attribution, which
[its terms](../LICENSE-ADDITIONAL-TERMS.md) ask for word for word and in plain sight. It stays in both
modes and at every size.

## The look

The web app's studio console ([docs/DESIGN.md](../../docs/DESIGN.md), whose Restraint section holds
here too), lit by blood instead of lime.

- **Red means live, go or chosen,** and the section tags the model knows. Nothing else is red.
- **What went wrong is amber,** with a sign and words: red can't mean both.
- **Blood only where it shows something.** The run is a glass tube that fills; bubbles rise in it while
  the engine works and stop when it does. Each stage is a drop, an outline until it falls. A take's
  cover is blood cells: their colour comes from the music, their places from the sound, so new takes of
  one song look related.
- **Type:** Unbounded for titles and the go button, Doto for clocks, the system's own faces for
  everything read and typed.
- Every text colour is at least 4.5:1 on every surface; a test holds it there.

## Working on it

```sh
blood test app lame
out/yue2-app pictures FOLDER [SCENE...]   # draws the scenes of pictures.blood as PNGs, without a window
YUE2_HOME=/tmp/try out/yue2-app rehearse FOLDER   # a whole song through a hidden window (needs a model)
```

Draw pictures after a change to the look, `narrow` and `wide` too.
