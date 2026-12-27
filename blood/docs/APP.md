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
- `yue2-app engine`: the engine (`../worker/worker.blood`). It reads jobs on stdin and reports on stdout, one JSON
  value a line (`../worker/protocol.blood`). It keeps the model open for the next song, stops for a cancel within
  a token or a step, and ends when the window does. After three idle minutes the window ends it, which
  gives its memory back.
- `yue2-app mp3`: LAME, from `../lame`.
- `yue2-app fetch`: a download (`fetch.blood`). It runs `/usr/bin/curl`, which goes on where it stopped,
  and ends it when the window does; a lock keeps a second window off the same file. `/usr/bin/shasum`
  checks what came: a file counts only when it has the checksum in `catalog.blood`.

A Save panel stops the window's timer while it is open. The engine goes on: it leaves out the progress
nobody reads.

The engine takes other orders too, which the window never gives: [For the web app's
editor](#for-the-web-apps-editor).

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

## For the web app's editor

The studio ([docs/STUDIO.md](../../docs/STUDIO.md)) makes songs in parts. Its server drives
`yue2-app engine` as the window does, with three orders more. The operations themselves are
`core/edit.blood`.

Every order and report is one JSON value on a line of its own: a string when it has no fields
(`"Cancel"`, `"Stopped"`), else an object with one key, its name. Below they are broken up to be read.

**`Music`** writes the music to a score, and no sound:

```json
{
	"Music": {
		"job": {
			"model": "/models/YuE2-3B-Q6_K.gguf",
			"decoder": "/models/YuE2-Vae-F32.gguf",
			"request": "{\"style\": \"folk\", \"cot\": \"full\", \"abc\": \"X:1...\", \"duration\": 30}",
			"fast": true,
			"keep": [17367, 2056, 94],
			"guidance": [
				{ "from": 0, "cfg_scale": 1.6, "cfg_lyrics": null },
				{ "from": 240, "cfg_scale": 1.6, "cfg_lyrics": 2.5 }
			],
			"folder": "/jobs/12"
		}
	}
}
```

- `request` is the text of a request file. It needs its score (`abc`), unless `cot` is `off`. Its
  `duration` counts the kept codes; its `semantic_tokens` and `semantic_keep` are not looked at.
- `keep` holds the codes the music begins with, or nothing. The new ones are drawn as the C++ engine draws
  them for `semantic_keep`: in exact mode they are the same.
- `guidance` says how hard the style and the lyrics pull from a frame on, counted from the song's start,
  25 a second. The first begins at 0. `cfg_lyrics` may be `null`: the same as `cfg_scale`. An empty list
  leaves the request's own in place.
- Answer: `{"Wrote":{"kept":3,"lm_seed":7,"truncated":true}}`, after `tokens.json` is in `folder`: a
  JSON array of all the codes, the kept ones first. `truncated` says that the length ended the music, not
  the model.

**`Emphasised`** writes music in which something of the prompt pulls harder:

```json
{
	"Emphasised": {
		"job": { "model": "..." },
		"emphasis": [{ "style": "folk", "lyrics": "[Verse]\nla", "weight": 1 }]
	}
}
```

- `job` is a `Music` order's, and so is the answer.
- `style` and `lyrics` are the request's without the thing that shall be heard more: without `saxophone`, for
  a request whose style is `folk, saxophone`. `weight` says how hard it pulls; 0 does nothing, below 0 it
  pulls less. There may be 8 streams in all: five of these beside guidance with a `cfg_lyrics` of its own.
- It is an order of its own because a program from before it would pass over a field it doesn't know, and make
  the music without. An order it doesn't know it answers with `Failed`.

**`Render`** makes the sound of codes that are given:

```json
{
	"Render": {
		"job": {
			"model": "/models/YuE2-3B-Q6_K.gguf",
			"decoder": "/models/YuE2-Vae-F32.gguf",
			"request": "{...}",
			"fast": true,
			"tokens": "/jobs/12/tokens.json",
			"window": { "from": 240, "to": 480, "margin": 150, "known": "/jobs/13/known.f32" },
			"folder": "/jobs/13"
		}
	}
}
```

- `tokens` names a file as `Music` writes it, with the codes of the whole song, also for a part of it.
- `window` is `null` for the whole song: the same sound as a replay's, bit for bit. Else `from` is the
  first frame wanted and `to` one past the last. `margin` more on each side are read and painted too, as far
  as the song has them. The noise is that of the same frames in the whole song.
- `known` is `null`, or a file with the latents the song has now for all these frames, margins included
  and cut at the song's ends: float32, `[frames, 64]`. The margins are held to them all the way and end as
  they are given, so that the new sound grows out of the old. Those between `from` and `to` are not looked
  at.
- Answer: `{"Painted":{"audio_from":215,"audio_frames":290,"seed":1}}`, after two files are in `folder`,
  float32 and little-endian: `latents.f32`, `[to - from, 64]`, and `audio.f32`, 48 kHz stereo, the left
  channel and then the right. The audio is as the decoder gives it: no gain, no fade, and it may pass 1.
- For a window the audio has up to 25 frames more on each side, for crossfades: `audio_from` is its first
  frame. A frame has 1920 samples a channel, but where the painted frames end the last has 64 fewer: at the
  song's end, or at `to` plus a margin of 25 or less.
- One window of the sound tower holds about 7 minutes. More frames are refused, not cut as a replay's are.

For both:

- `abc_ids` may be added to the job: the ids of the request's score, when the model wrote it and they are
  known. Without them the text is encoded, which can give other ids, and so another song. A song's order,
  `Make`, takes them too, and the answer to a score's says them:
  `{"Planned":{"score":"X:1...","truncated":false,"abc_ids":[55,25,16]}}`. So does the `made` of a `Song`.
- A negative seed in the request is drawn, below 2^53, and told in the answer.
- `Begin`, `Progress` and `Note` come on the way, as for a song. `"Cancel"` ends the job with `"Stopped"`,
  anything that goes wrong with `{"Failed":{"why":"..."}}`. The engine stays usable, and the model open for
  the next job with the same files.
- One job at a time: send the next order after the answer. A line that is no order is answered with
  `Failed` once the engine is free.

## Working on it

```sh
blood test app lame
out/yue2-app pictures FOLDER [SCENE...]   # draws the scenes of pictures.blood as PNGs, without a window
YUE2_HOME=/tmp/try out/yue2-app rehearse FOLDER   # a whole song through a hidden window (needs a model)
```

Draw pictures after a change to the look, `narrow` and `wide` too.
