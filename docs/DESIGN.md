# Design: Night Session

A studio console at midnight. The page is a dark graphite desk of hardware modules, and one
acid-lime **signal** colour marks everything that is live: the LEDs, the go button, the part of a
waveform that has played, the stage being worked on. A song takes minutes to make on a laptop GPU,
so the interface should feel like an instrument doing real work, not a form waiting for a server.

There are two pages. The **studio** at `/` is an editor ([STUDIO.md](STUDIO.md)); **Quick song** at
`/quick` is the page that was at `/` before it. The Decisions below were made for Quick song and
hold for both; what the studio adds is under [The studio](#the-studio).

## Decisions

**Colour.** Near-black surfaces (`#09090b` → `#222228`) with hairline borders and a faint inner
highlight, like anodised faceplates. One signal colour, lime `#d6ff3c` (17:1 on the background),
used sparingly and flat (no glow, no gradient) so it always means "live" or "go". No second
accent: the page background is plain `--bg`, without colour washes. Colour beyond that comes from
the music: each take gets generative cover art, and in the studio each kind of stem has its
colour ([The studio's colours](#the-studios-colours)). Status colours (amber, coral) are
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
top bar takes two rows: the brand with the mode toggle, then the way back to the studio, the
language and GitHub, so Tab follows the order the eye reads in. Style tags, section tags, the examples and the scores stay in English in every language,
because the model reads them; the composer's hints and placeholders ask for tags in English.

**Motion.** Few things move, and each movement means something: the hero lines rise in once,
the mode toggle's lime thumb slides, the active stage's LED pulses and the run's bars play while
work is happening (so do the LEDs of a score being written and of an MP3 being encoded), a new
take arrives with a short rise. All of it stops under
`prefers-reduced-motion`.

## The studio

Night Session grown into a control room. The same near-black faceplates, hairlines and four
faces, but a desk rather than a page: tighter, everything in reach, and nothing on it that isn't
part of the song or a way to change it. Its parts are a kit (`src/lib/studio/ui/kit`), all of them
to be seen and tried at `/dev/kit`.

**The front page.** What is prerendered at `/` is a page about the studio, for crawlers and for
people without JavaScript: what it is, its five tabs in a row with hairlines between them, the way
to Quick song, what it needs. Everybody else never sees it. The page is held hidden until the
studio is there, and after half a second the brand's four bars breathe in the middle of the
screen: the one moment something is under way with nothing to say about it yet, not even in which
language.

**The introduction** (`src/lib/studio/ui/intro/`) lies over the studio at a first visit. The studio is seen
for a moment first, then it waits behind, dimmed and without its colours, so that the one lime key is the one
to press; the colours come back as the panel goes. Six steps, each a picture, a heading of a few words and
two short sentences: first what you can get done, then how it goes here. It speaks of what the keys and tabs
are called (stems, takes, "Make the song"), and says once that the band is an AI. The last step ends with
playing the song that is open, and calls it what it is until a band has played it: a sketch. What a person
should know before they begin (what leaves the computer, the download, the time it takes, that this browser
can't make songs) is a quieter line under the step it belongs to, and says what is true where their songs are
made. It never comes twice: the list of shortcuts opens it again.

- **One picture, not six.** The same 176 bars are the mark of the studio opening into a whole song, the tune
  over its words, the lanes of six stems, a hummed line and the finished mix. `figures.ts` says where each
  bar stands in every picture and what happens at each step, `motion.ts` takes it there from wherever it is.
  It is drawn in the studio's own language: its keys, lanes, takes, piano roll and faders.
- **What moves is what the sentence says, one thing after the other.** The song comes apart where the
  playhead has been; the rest of the lanes step back while one clip gets new takes; a stem swells as its
  fader goes up, and the finished song comes out when all are set.
- **Colours keep their meaning on the way.** A colour is an instrument, so between two of them the bars are
  white, as a song is that hasn't come apart. Chords passed without a sound are lit white, lime when heard.
- **It moves once, then rests:** from left to right, as music is read, in at most four seconds and with the
  page's own easing. Going back only puts the picture back, thin on the way: no bar is wide and high at once
  (`figures.spec.ts`). A jump over several steps fades. With reduced motion every picture stands complete.
- **Nothing jumps.** All steps' words lie in one place, so the panel is as high as the longest of them in the
  language shown; a key with two labels is as wide as the longer one.
- **No sound by itself.** The four chords can be heard with a key, and stop when the step is left.
- Under 1024 px there is none: the editor it is about doesn't open there.

### The studio's colours

A song in the editor is up to ten kinds of stems on one timeline and one desk, and telling them
apart is work the eye does all day. So the palette grew, by one rule: **a colour is an
instrument.** It is on that stem's clips, waveform, lane edge, fader cap and sign, and nowhere
else.

| Kind   | Colour           | Kind      | Colour            |
| ------ | ---------------- | --------- | ----------------- |
| Vocals | rose `#feaac7`   | Keys      | cyan `#24d8ef`    |
| Drums  | orange `#ee9800` | Strings   | plum `#a048c0`    |
| Bass   | blue `#2f6ff0`   | Lead      | magenta `#ea63da` |
| Guitar | green `#42b085`  | Other     | grey `#6f7581`    |
| Piano  | ice `#c7f3fe`    | Recording | coral `#ff5a4d`   |

- **Three strengths of each** (`kit/studio.css`): the colour itself for lines and waveforms, a dim
  fill for the ground of a clip (one step lighter when it is chosen), and a pale one for words. Put
  `data-stem="drums"` on an element, and what is inside reads `--stem`, `--stem-fill`,
  `--stem-fill-2`, `--stem-text`. Large areas stay dark: a screen full of clips is still a dark
  screen.
- **Chosen by measurement, not by eye.** Any two of the ten, and each of them against the lime, the
  amber and the error red, are at least 7 apart (OKLab × 100) for red-blind and green-blind eyes;
  the six a splitter makes, side by side in nearly every song, at least 9. That is why they are
  not equally light: evening them out makes pairs that one man in twelve can't tell apart.
  `colours.spec.ts` fails when a change breaks this, or the contrast: 3:1 for a waveform on its
  fill, 4.5:1 for words.
- **Never colour alone.** Every stem has a sign (a microphone, a drum, an F clef …) and a name, and
  one of them is always beside the colour. `Other` has no hue: it is what the splitter could not
  name.
- **Coral means recording.** The record key, an armed track, a recording's clip. An error is red
  too, so it is never told by its colour: it has its own sign (an octagon) and says in words what
  happened.
- **Lime stays what it was.** What plays, what is chosen, what to press: the playhead, the outline
  of the chosen clip or take, loop and solo when they are on, the lit part of a meter, the go
  button. A fader's slot is not filled here: beside it runs a meter, and one lit column a strip is
  enough. A muted stem's key turns light, not lime: something was taken away.
- **Hatching means out of date**: slanting lines over a clip whose section has changed since it was
  made. A texture, so that it goes over any of the ten colours, and with the words `Out of date`
  wherever there is room for them.

**On the desk.** The big readouts are Doto (the clock, the bar), figures Geist Mono (levels, tempo),
the rest Geist. Keys are 32 px, 24 px on a clip or a lane, 44 px for play and record. A drag
never makes a fader jump: it moves by as much as the pointer does, less with Shift, and a press
beside the cap sends it there. A double click always leads back to rest, and every drag has its
keys. A key that can't be used now stays where it is
and says why. Icons are drawn for this app, one weight (1.5 on a grid of 20), solid only on the
transport; the sign for making something is the brand's level bars with a plus, not a wand and
not a sparkle.

**The frame** never moves: the bar with the song and the transport, the strip of sections, one line at
most for a notice, the tab, the tabs below it. The strip is the selection for all of them, and `Whole song`
at its left is lit when nothing is selected, so that it always shows what a "make" is about. While
something is recorded the play key, the clock and the playhead are coral. Messages stand in the bottom
middle, away from the go keys at the right; news goes after 12 seconds, what went wrong stays.

**The tune.** On the sheet it has the colour of who gets it: Vocals where there are words, Lead where there
are none. A guide nobody wrote is fainter than a tune of the person's own. The piano roll is one
(`src/lib/studio/ui/shared/PianoRoll.svelte`), for a section's tune as for the notes of a recording: the
key's rows are lighter than the others, a note outside the key is hollow.

**The lanes.** A quiet stem is drawn larger than it is, up to six times, so that its shape can be seen; the
meters tell how loud it is. Arrows and counts leave a clip that is too narrow for them.

## Restraint

Every element and every string has to orient the person, show a state that changes, or save
them a step. The console is the identity, not a licence for console props. Check additions
against these:

- **Lime means live, go or chosen.** The go button, a run in progress, the part of a take that
  has played, the mode, model and engine in use, the filled part of a fader or meter, a tag the
  model knows, and focus, links and keys under the pointer. Not a section number, not a badge on
  an ordinary value, not emphasis in a table, not a decoration. Always flat: no lime glow,
  gradient or wash, and no second accent colour. A stem's colour is no accent: it says which
  instrument, never that something is on, new or important.
- **A colour is an instrument.** In the studio a stem's colour marks that stem and nothing else: no
  coloured panels, headings, tabs or buttons, no tint to liven up an empty place, no legend. Coral
  is recording. Whatever has neither an instrument nor a state is grey.
- **Status is news.** An LED, a badge or an animation is for a state that changes and matters: a
  missing GPU (the notice under the hero; a working one gets no badge, and Pro mode names its
  adapter in the Model section), a run, the stage in flight, a score being written, an MP3
  encoding, an error, a non-default state such as `edited`, `cut at the limit` or `Out of date`. A
  run's headline is its status, and nothing repeats it. Nothing pulses at rest, a lamp that never
  changes is not a lamp, and decoration (the hero's bars) never pretends to follow the work.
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
- **Simple mode names nothing it can't act on, nor does the studio** outside its settings. No
  engines, quants, decoders, tokens, towers, kernels, seeds, layer counts, licence codes or repo
  names: the models are `Better` and `Faster`, a licence is what it means (`Non-commercial use
only`), a stage is what happens to the song (`Load the music model`, `Make the sound`). What a
  person lives with stays: the download size, the time a song takes, errors and warnings, the
  licences in the footer. Pro mode shows all of it, down to a small line under a run's stages with
  the GPU kernels it gets.
- **Mono is for data** (see Type). A label in mono capitals is a costume.
- **Spacing before boxes.** A module is a panel; inside it, structure comes from spacing,
  hairline rules and type. A box needs a job: something you click (the model cards, the keys), a
  readout (the clock), a backdrop that keeps the docked go button legible over the form. Not a
  box per digit or around a single button.
- **No emoji.** Icons are single-weight line drawings, only where they name an action
  (download, new take, storage, new seed, browse tags), or stand for a stem.
- **Promise what is known.** A stem made alone may hold other sounds, a voice may leave words out:
  say so where it matters, once, and what to do about it.

## Accessibility

- Focus is a 2 px lime ring (inputs get a lime border and glow) on every control.
- The waveform is a `role="slider"` with `aria-valuetext` ("0:12 of 0:30"); arrow keys seek
  ±5 s, Page Up/Down ±30 s, Home/End jump, Space plays or pauses. The play key names its take
  ("Play “…”"). Where Web Audio is missing or a file will not decode, the browser's own
  `<audio controls>` is shown instead.
- Only the run's headline and current stage form the live region, not its ticking clock and
  counters.
- The decorative bars are `aria-hidden`; the text they stand beside carries the information.
- Layout is checked at 360 px and 1440 px wide; the studio's at 1024, 1280 and 1440 px.
- In the studio, meters and clocks are for the eye: they are named, not announced. A fader or a
  knob is a `role="slider"` that says its value in words (`−6.0 dB`, `30 % left`). Messages are a
  live region, errors at once; news goes by itself, waits while the pointer or the focus is on it,
  and what went wrong stays until it is closed.

## Files

- `src/app.css`: tokens, module, control and button styles, LEDs, segmented keys, the fader.
- `src/lib/ui/Bars.svelte`: the level-bar visualizer (hero and run).
- `src/lib/ui/WavePlayer.svelte`, `src/lib/ui/peaks.ts`: the waveform player and its peaks.
- `src/lib/ui/cover.ts`: generative cover art.
- `src/lib/studio/ui/kit/`: the studio's tokens (`studio.css`), icons and controls; `/dev/kit` shows
  them (`src/routes/dev/kit`).
- `src/lib/studio/ui/shared/`: what several tabs show, the piano roll among it.
- `src/lib/studio/ui/intro/`: the introduction, its pictures and how they move.
- `src/lib/ui/LanguageSwitch.svelte`, `src/lib/i18n/`: the language switch and the dictionaries.
