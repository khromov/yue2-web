# Design: Night Session

A studio console at midnight. The page is a dark graphite desk of hardware modules, and one
acid-lime **signal** colour marks everything that is live: the LEDs, the go button, the part of a
waveform that has played, the stage being worked on. A song takes minutes to make on a laptop GPU,
so the interface should feel like an instrument doing real work, not a form waiting for a server.

## Decisions

**Colour.** Near-black surfaces (`#09090b` → `#222228`) with hairline borders and a faint inner
highlight, like anodised faceplates. One signal colour, lime `#d6ff3c` (17:1 on the background),
used sparingly and flat (no glow, no gradient) so it always means "live" or "go". No second
accent: the page background is plain `--bg`, without colour washes. Colour beyond that comes from
the takes themselves: each one gets generative cover art. Status colours (amber, coral) are
reserved for warnings and errors. Every text colour is at least 4.5:1 on every surface
(`--faint #8a8994` is the darkest, 5.0:1 on `--panel-2`).
Inspired by the lime GENERATE key and black stage of
[Higgsfield Audio](https://mobbin.com/screens/87ab0bf5-731d-474b-8084-c7943c407b8e?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp)
and the dark, single-accent create page of
[Suno](https://mobbin.com/screens/70399a73-5e51-4a54-9165-9494ab7cdfa3?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp).

**Type.** Four self-hosted faces (`@fontsource-variable/*`, latin subsets of about 116 KB in
all, no font CDN), each with one job:

- **Unbounded** (wide, heavy geometric) for the display voice: the hero, module titles, the go
  button, the model readouts (`4.6B` in pro mode, `Better` in simple mode). Poster-like, the way
  [Suno's landing](https://mobbin.com/screens/062d091b-e4d3-4120-ab23-1e71401317f5?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp)
  sets one huge line over the prompt.
- **Geist** for everything you read, labels and headings included, in sentence case.
- **Geist Mono** for data only: seeds, counts and rates, times, the ABC score, the section tags
  and lyrics the model reads, file names, the GPU adapter. Never for a label or a heading, and
  never uppercase and tracked: an engraved-looking label adds a costume, not information.
- **Doto** (dot matrix) only for big LCD readouts: the run clock, the length fader, a take's
  duration. Taken from the dot-matrix voice names of
  [Higgsfield's voice picker](https://mobbin.com/screens/4a2d7c88-37f0-4bf7-b53c-6df66b836311?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp).

**Layout.** A hero band, then two columns: the composer on the left (the modules `Your song`,
`Score & chords`, `Generation`, `Model`, then the go button and its caption; the modules are not
numbered, the page's order is the order) and the **stage** on the right (the run, then the
takes). On wide screens the run panel sticks to the top while a song is being made, so progress
stays in view from anywhere in the form; on one column it scrolls itself into view when a song
starts. In pro mode the form is long, so the go button docks to the bottom of the window on a
blurred backdrop; in simple mode it sits in the column without a box of its own. The song comes
first and the model section (model, engine, weights) sits right above the button, the "what,
then how, then go" order of Suno's stacked Lyrics / Styles / Create column. Module titles say
what is in them in plain words: `Model`, not a studio nickname like "Rig".
[Leonardo's settings column](https://mobbin.com/screens/93080b42-e2bc-4673-9141-502174ef84cc?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp)
and [Krea's model cards](https://mobbin.com/screens/44f570d6-8df3-47a8-9808-08507687d42d?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp)
shaped the model section: two model cartridges with a big parameter readout and an LED, a keyed
engine selector, then the two file pickers and the download size. In simple mode the cartridges
read `Better` and `Faster` instead of `4.6B` and `3.6B`, each with one plain line and
`Non-commercial use only`, and the section ends with the download size: the engine, the files,
the GPU and their notes are pro mode's, and their defaults apply.

**The hero and the composer.** "Lyrics in. / A whole song out." in Unbounded, the second line
lit, over a skyline of level bars, the equalizer backdrop of
[Higgsfield](https://mobbin.com/screens/e0a255e4-3c79-4f44-b31d-acaf0d082a8d?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp).
The bars stay still, even while a run is live: the run panel is where a run shows. In the
composer, section tags are drum-machine **pads**, chords are keys you press (each shows its use
count), the length is a lit **fader** with an LCD readout, and the style box keeps its
training-data autocomplete with counts as lime badges, the way
[Craft](https://mobbin.com/screens/8290c826-4173-4376-8172-a42f229d9824?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp)
counts tags and
[Contra](https://mobbin.com/screens/2cacff9c-4861-4e75-aaed-22f6c327336f?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp)
drops suggestions under the field.
The score is printed on cream **paper** lying on the dark desk: real notation reads best
black on white, and it makes the score a physical object you are editing.

**A running generation.** A cinematic panel, not a list: the task in display type, which is the
status (`Making the song…`, then `Done`, `Stopped` or `Something went wrong`; no status badge
repeats it), the current stage (`5/9 Write the music tokens`; `5/9 Write the music` in simple
mode), a large LCD clock, and a
row of 72 level bars that light up left to right with the run's progress, the bars at the
front edge jumping like a meter. Below it the stages form a **signal chain**: nodes joined by
a wire that lights up as each stage finishes, the active one with its own thin meter and live
numbers. From the step lists of
[Chronicle](https://mobbin.com/screens/a86b7eff-7210-4fb7-8ae5-5a2caaa3b954?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp)
(dark, one live step) and
[Elicit](https://mobbin.com/screens/232b3136-ccbb-42e7-a45c-412ea436f330?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp)
(steps with elapsed time). When the run is done the panel settles: the bars dim and shrink and
the chain folds into "All 9 stages".

**On the remote server.** A site built with a server (`backend/`) offers it in the Model section:
`Run on` keys, `Remote server` first and the default (it works for any visitor; `This device`, once
picked, is remembered). While it is picked, a neutral box under the keys says what it
is (made on the server, not with this device's resources, best effort); under that is the
server's queue as a number, 0 included (`Remote server queue: 2 waiting, one
song being made`), in bold and a soft yellow (the full amber stays the warnings'), Pro mode adds
what the server runs (engine, weights, decoder, its GPU) in mono, and the
download size goes: nothing downloads here, and the server has every model, so nothing is said
about either. A remote run is the same panel and the same chain of stages, with one line above the
headline: an LED and `On the remote server`. The server's address is never shown, anywhere: it
is "the remote server". Until the server's GPU takes the song,
the stage line is its place (`2 songs ahead of yours`, `Yours is next`). Its take carries a
`Remote server` chip.

**A finished take.** A track card: generative cover art, the title (the first sung line),
the style line, a big round play key and a real **waveform**. The WAV is decoded with Web Audio
(`OfflineAudioContext.decodeAudioData`, only when the card scrolls near the viewport, cached per
take) and drawn on a canvas as mirrored bars; the played part is lime, hovering previews the
seek point with a time tip, and clicking or dragging seeks. Follows the waveform rows of
[SoundCloud](https://mobbin.com/screens/4eec3157-ac54-4f5c-92c6-6e9f815c8991?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp),
the played-in-colour waveform of
[SoundCloud's player](https://mobbin.com/screens/a8a13024-ecf7-493d-af07-7970ee15978b?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp)
and the generation history cards of
[ElevenLabs Music](https://mobbin.com/screens/81aa82cd-2491-42c0-881a-8341c4b98cd1?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp).
The cover art is generated from the take: its palette from the style and the music seed, its
light and angle from the sound seed, so new takes of the same music are siblings with the same
colours but never the same cover. A grain layer and faint record grooves finish it. From the
gradient-orb covers of
[ElevenLabs](https://mobbin.com/sites/sections/cd4ee36b-fbef-4a93-a2f9-e860f77039bb?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp)
and the duration-on-artwork thumbnails of
[Suno](https://mobbin.com/screens/2a5abfaf-8e98-4110-8796-b034b13f1983?utm_source=claude-code&utm_medium=ai-assistant&utm_source_platform=mcp).
The colour stays on the cover: the card itself is the same dark panel as the rest.

**Languages.** The interface speaks English, Swedish and Ukrainian (`src/lib/i18n/`). The
language switch is a pill in the top bar next to the mode toggle, a globe and the language's own
name (`EN` / `SV` / `УКР` on narrow screens) over a native select, so the keyboard, screen
readers and a phone's picker all work as usual. "Automatic" follows the browser. Below 1024 px the
top bar takes two rows: the brand with the mode toggle, then the language and GitHub, so Tab
follows the order the eye reads in. Style tags, section tags, the examples and the scores stay in English in every language,
because the model reads them; the composer's hints and placeholders ask for tags in English.

**Motion.** Few things move, and each movement means something: the hero lines rise in once,
the mode toggle's lime thumb slides, the active stage's LED pulses and the run's bars play while
work is happening (so do the LEDs of a score being written and of an MP3 being encoded), a new
take arrives with a short rise. All of it stops under
`prefers-reduced-motion`.

## Restraint

Every element and every string has to orient the person, show a state that changes, or save
them a step. The console is the identity, not a licence for console props. Check additions
against these:

- **Lime means live, go or chosen.** The go button, a run in progress, the part of a take that
  has played, the mode, model and engine in use, the filled part of a fader or meter, a tag the
  model knows, and focus, links and keys under the pointer. Not a section number, not a badge on
  an ordinary value, not emphasis in a table, not a decoration. Always flat: no lime glow,
  gradient or wash, and no second accent colour.
- **Status is news.** An LED, a badge or an animation is for a state that changes and matters:
  a missing GPU (the notice under the hero; a working one gets no badge, and Pro mode names its
  adapter in the Model section), a run, the stage in flight, a score being written, an MP3
  encoding, an error, a
  non-default state such as `edited` or `cut at the limit`. A run's headline is its status, and
  nothing repeats it. Nothing pulses at rest, a lamp that never changes is not a lamp, and
  decoration (the hero's bars) never pretends to follow the work.
- **Say it once.** A heading that says what a section is needs no eyebrow or number above it. A
  hint that states a value needs no pill beside the heading repeating it. "Runs on your GPU,
  nothing you write leaves this machine" lives in the lede (and in the footer, beside the
  licences), not in a tag next to the logo.
- **The person's words, not the build's.** Copy covers what a person sees and decides: why a
  multi-GB download, that a WebGPU GPU is needed, which model and engine and their licences, why
  a run takes minutes, what each pro setting does. It does not describe the machinery (latents,
  flow matching, OPFS) unless a control needs it. Pro mode's help text uses the words its run
  panel shows: score, music tokens, music tower, sound tower, decoder. Module titles are plain
  nouns.
- **Simple mode names nothing it can't act on.** No engines, quants, decoders, tokens, towers,
  kernels, seeds, layer counts, licence codes or repo names: the models are `Better` and
  `Faster`, a licence is what it means (`Non-commercial use only`), a stage is what happens to
  the song (`Load the music model`, `Make the sound`). What a person lives with stays: the
  download size, the time a song takes, errors and warnings, the licences in the footer. Pro
  mode shows all of it, down to a small line under a run's stages with the GPU kernels it gets.
- **Mono is for data** (see Type). A label in mono capitals is a costume.
- **Spacing before boxes.** A module is a panel; inside it, structure comes from spacing,
  hairline rules and type. A box needs a job: something you click (the model cards, the keys), a
  readout (the clock), a backdrop that keeps the docked go button legible over the form. Not a
  box per digit or around a single button.
- **No emoji.** Icons are single-weight line drawings, only where they name an action
  (download, new take, storage, new seed, browse tags).

## Accessibility

- Focus is a 2 px lime ring (inputs get a lime border and glow) on every control.
- The waveform is a `role="slider"` with `aria-valuetext` ("0:12 of 0:30"); arrow keys seek
  ±5 s, Page Up/Down ±30 s, Home/End jump, Space plays or pauses. The play key names its take
  ("Play “…”"). Where Web Audio is missing or a file will not decode, the browser's own
  `<audio controls>` is shown instead.
- Only the run's headline and current stage form the live region, not its ticking clock and
  counters.
- The decorative bars are `aria-hidden`; the text they stand beside carries the information.
- Layout is checked at 360 px and 1440 px wide.

## Files

- `src/app.css`: tokens, module, control and button styles, LEDs, segmented keys, the fader.
- `src/lib/ui/Bars.svelte`: the level-bar visualizer (hero and run).
- `src/lib/ui/WavePlayer.svelte`, `src/lib/ui/peaks.ts`: the waveform player and its peaks.
- `src/lib/ui/cover.ts`: generative cover art.
- `src/lib/ui/LanguageSwitch.svelte`, `src/lib/i18n/`: the language switch and the dictionaries.
