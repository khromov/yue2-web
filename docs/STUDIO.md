# The studio

The editor at `/`: a song from chords to a finished mix, one tab after the other. The page that was
at `/` before it (words in, a whole song out) lives on at `/quick`.

Song → Stems → Record → Levels → Export, and set apart at the end Quick song and Settings.

What was decided and measured, how the parts work together, and what each tab does. How it looks is
in [DESIGN.md](DESIGN.md). Where the code and this file part, fix one of them.

## What was decided

By the person who asked for it, 25 December 2026:

- Everything works in any browser with WebGPU, the splitting of stems too. The Blood engine is a
  faster place for the same jobs, never one with more features.
- Where the Blood engine makes the songs, it also splits them and finds the notes: no network is left for the
  browser's WebGPU (27 December).
- Stems: the whole band is made and split. Any stem can then be replaced by a take of its own: the
  model playing that instrument alone, a recording, a file or MIDI.
- A recorded lead becomes an AI stem by its notes: heard, corrected by hand, performed anew.
- A full page per tab. Sections, chords, lyrics and style share the first one.
- Clips snap to bars; recordings start anywhere. Exact positions are stored all the same.
- Strength of style and lyrics for the song and for a section. After a blind listening test, for a style
  tag too: upwards only, in one step, three tags at most. Not for a line of the lyrics.
- Lyrics that keep time: syllables against the other lines and against the section's bars, in
  English, Swedish and Ukrainian.
- Add-on models may have non-commercial or unclear licences. Settings says which.
- The palette may grow. Rules in [DESIGN.md](DESIGN.md), "The studio's colours".

## What the model can and can't do

Measured on 113 short songs of the 4.6B with the Blood engine (12 bars, 100 BPM) unless it says
otherwise. Small samples: read them as indications.

- **Chords are followed.** 11 or 12 of 12 bars in most takes, 19 and 22 of 24 with two a bar.
- **A style alone gives no clean stem.** Asked for a cappella with chords in the score, the voice
  held 44 to 92 % of the energy, and the person who listened heard other instruments.
- **What helps:** the instrument's own line written in the `Ins` voice (bass, piano, less so
  guitar); no chords in the score and `cot: 'melody'` for drums (33 to 100 % drums) and for a
  voice (27 to 100 %, three of four above 90 %). So a solo take always gets several tries, and
  can be put through the splitter to keep only its own instrument.
- **Takes don't line up by themselves:** 0 to 140 ms late, and up to 2.5 % off the tempo. One
  offset and one rate bring rhythmic ones to a few ms (`Fit`).
- **Redoing a stretch:** going on from the kept tokens holds the beat within about 15 ms at the
  joins; pasting tokens of another take does not. Painted again, the rest of the song is alike but not
  the same (8 to 19 dB), so the old samples are kept outside the stretch and only the stretch is
  crossfaded in.
- **The model never hears what comes after** the stretch it writes: ends belong at a bar line,
  best in a rest of the voice.
- **Tag order and repeats do nothing,** so neither puts a take out of date, nor do capitals. `cfgLyrics` does: words understood went from 10 % at 0 to
  81 % at 1.6 and 92 % at 4, where the band starts to vanish. The studio's dial stops at 3.
- **A tag can be made stronger, for an instrument the song leaves out. Weight 1 is not enough in every song.**
  Takes with a saxophone at weights 0, 1 and 2, by a program that names instruments: 1, 6 and 7 of 8 in the
  song of the listening test; 0, 0 and 5 of 8 (7 at weight 3) in the song to begin with, "saxophone" added to
  its style; 11, 13 and 15 of 32, which can be chance, in a soul song that has one in a third of its takes
  anyway. A guitar that was there already did not get louder. The person who listened blind heard the balance of
  the band change. A stronger line of the lyrics sounded worse, or made no difference. So "More" is weight 2;
  weight 3 brought more still, but nobody has listened to it.
- The level of a take is raw. Nothing on the studio's path normalises: a splice needs both sides at
  one level.

## Parts

`src/lib/yue2/edit-types.ts` (the engine operations) and `src/lib/studio/model.ts` (the project) are
the contracts. Everything below is plain TypeScript with unit tests, apart from the state's reactive
classes (tested too) and the components.

| Part                 | What it does                                                                                                                            |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `yue2/edit.ts`       | `writeMusic` and `renderSound` on a `Session`, for every engine                                                                         |
| `studio/engine/`     | `StudioEngine` for the page's worker and for a server                                                                                   |
| `studio/theory/`     | chords, keys, progressions, what could come next, voicings, instrument lines from chords, a tune from chords and words, the ABC score   |
| `studio/lyrics/`     | syllables by language, lines against lines and against bars                                                                             |
| `studio/make/`       | recipes: from a project to jobs (the band, a section again, a stem alone) and from results to clips, their levels and how they came out |
| `studio/separation/` | a mix into stems, in a worker (onnxruntime-web on WebGPU)                                                                               |
| `studio/analysis/`   | where the beats are (`Fit`), tempo and key of a file, a sung or played line to notes, notes to the grid                                 |
| `studio/voice/`      | the words read aloud: what is said where, by which voice, and how it is laid on the notes, in a worker                                  |
| `studio/audio/`      | transport, mixer, metronome, built-in instruments, recording, mixdown, WAV, MP3, MIDI and ZIP                                           |
| `studio/store/`      | projects in IndexedDB, sounds and latents in OPFS, project files, undo                                                                  |
| `studio/i18n/`       | the studio's texts, one file per tab with all three languages, loaded with the studio                                                   |
| `studio/state/`      | one object, `studio`: the open project, every edit by name, the queue, the selection, what plays                                        |
| `studio/ui/`         | the shell, a folder for each tab, the kit of controls, and what tabs share                                                              |
| `backend/`, `blood/` | the same two operations on a server: the WebGPU engine on Dawn, or Blood                                                                |

### Engine operations

`yue2/edit.ts`, with its checks and the frames of a window in `yue2/edit-request.ts` (no engine in
it, so a server or a recipe can use them alone). Both validate the job before anything loads,
throw what is wrong in words for the person, and free the KV cache when they are done.

- `writeMusic(session, job, emit, signal)`: prompt, streams and sampler as `generate` has them, so
  without `keep` it writes the tokens `generate` writes. No sound.
  - `keep`: each stream's prompt is followed by the kept codes. The budget and the floor
    (`minTokens`) count them, and one new token at least is written. The seeded draw starts at step
    0 and the repetition penalty hears the new tokens only, as in the C++ engine's
    `semantic_keep`, so that one engine can be checked against another. Kept tokens that leave
    fewer than two of the budget are refused, naming the limits that must give way: the length asked,
    the sampling's `maxTokens`, or the room of one window of the sound stage beside the prompt.
  - `guidance`: the scales change at the span's frame. There are as many streams as the spans with
    new tokens need, within the budget that holds in the end, and each span is mixed from its own of
    them: a span with the request's guidance writes what the request alone would.
  - `emphasis`: a stream for each item with a weight, its prompt without every tag that reads so (in
    whatever capitals), or without every such line: `logits += weight * (conditional - without)`, on top of the
    guidance, in all of the new music. At most 8 streams in all (`MAX_STREAMS`), so 5 items beside dual
    guidance. Each costs a stream's time and its rows of the KV cache. The studio asks for tags only, at
    weight 2 (`make/strong-tags.ts`); lines and weights below 0 are there for tests like the one above.
- `renderSound(session, job, emit, signal)`: reads prompt and codes, solves, decodes.
  - Whole song: what a replay does today, bit for bit, minus the normalising. A song too long for
    one window of the sound stage (7 to 8 minutes) is refused, where a replay cuts its end: paint it in
    windows.
  - Window: the prompt, then the codes of the window and its margins only, read as a short song; the
    noise is the same stretch of the whole song's noise (a frame's noise depends on the seed and the
    frame, not on the song's length). Margin frames with known latents get the velocity
    `noise - known` whatever the network says, which keeps them on their own straight path under
    every solver, so they end as they were; the decoder gets the known values themselves.
  - The sound returned goes 1 s past the window on each side, less at the song's ends and where the
    margin is shorter. The decoders hear 60 frames (RS x3): with a margin of 85 frames or more
    (`WINDOW_MARGIN` is 300) and known latents, the samples are those of the whole song decoded with
    the new latents in it, bit for bit on the WebGPU engine. With less, the outermost second is
    decoded without all its surroundings: its last 8 frames or so are plainly wrong (1 to 13 dB
    against the whole decode, RS x3 v2), and it is right from 60 frames in.
- `generate` and `planScore` stay as they are, bit for bit. So does what the old page sends.
- In the page's worker each job has a signal of its own (`EngineClient.music`, `render`, `plan`): it
  stops that job, running or queued, and a queued one is answered at once. A job never gives a result
  after its signal has fired, also when the worker had just finished it. `cancel()` is the old
  page's and never touches a job with a signal.
- The mock engine makes its sound from the tokens (`engines/mock/tune.ts`), so tests can hear what
  a song was made of: its 20 s tune; the tune an interval up (3, 5, 7 or 12 semitones, by the seed)
  in what is written after kept tokens; another register for a style with "solo" or "a cappella" (the
  bass 24 semitones down). It ends 20 s into the new tokens, or at the request's floor if that is
  later: a longer mock song needs `minTokens`.

### Where it runs

`StudioEngine` has two implementations. The page's worker is shared with the old page: one
`EngineClient`, one GPU device, one queue. A server is `backend/` with `ENGINE=webgpu` (Dawn, today's)
or `ENGINE=blood`, which drives `yue2-app engine` (Metal, on a Mac) or `yue2 engine` (Vulkan, on Linux and
Windows) over JSON lines. The server on a person's own
machine serves the built site too, so that the page and it share an origin: no permission prompt in
Chrome, no mixed content in Safari.

Both take all that is above. Blood has an emphasis in an order of its own (`Emphasised`), with the prompts
the server makes for it: a program from before it can't read that, so the job fails and says so, where a field
more would have been passed over in silence. A server from before that says no `emphasis` in its info: with
one of those the job is refused before anything is downloaded or sent (`server-no-strong-tags`).

With a strong tag the two engines write the same music as far as rounding lets them: a song of 21 s, two seeds
at weights 1 and 2, exact and fast, had equal tokens in 7 of 8. In the last they part at token 44, where the
mixed logits differ by 0.002 (rms, of a spread of 3.6) and two tokens are as good as tied.

### From the band to clips

1. The project's sections become a score (chords, rests or the written tune), lyrics with `[Tags]` and
   the style line; `plan` may write the tune first when asked.
2. `music`, then `render`: a `Song` of kind `band` with its tokens, latents and raw sound.
3. The splitter makes stems, all with the song's `Fit`. There is one for all of it, but for a first
   section that was made again: that sets off by itself, so it has a beat of its own (`Song.openings`),
   and what goes on from it keeps that. `fitAt()` in `make/songs.ts` has the fit for a beat of a song.
   BS-RoFormer SW unless Settings says otherwise: six stems, against the four of HTDemucs, which is
   quicker and a quarter of the size. A server with the Blood engine splits by itself, always with
   BS-RoFormer SW ("Who splits and who listens").
4. Every section gets a clip on every track, whose take points into the stem's sound. Moving a
   section moves its clips. New takes are added; the chosen one changes only for clips that had none
   or were out of date, unless the person asked for the change.
5. A clip stays with its section when only its ends are moved, also where it reaches over the next one;
   moved or copied across a section's end it stands by itself (a pin says so). New takes for a section go
   into the clip that covers it, one that stands by itself too, which then belongs to it (`settle()` in
   `make/takes.ts`). All takes of one job for a stem go into one clip, wherever that was moved meanwhile.

A section again, on the band: `music` with `keep` up to its first bar and room for a little more than
its end; the old tokens go on from there; `render` with a window; the splitter on that window;
new takes on its clips. A stem alone: a short song of just that section with the instrument's
line, fitted to the grid, a take on that one clip.

**Tunes** (`theory/tune.ts`, `make/tunes.ts`, `state/tunes.svelte.ts`). A sung section without a tune of
its own is made with a guide tune, written from its chords and syllables: without one the model left the
words out more often than not. Nobody wrote the guide, so neither the project nor the song's record of its
sections has it; the score the song was asked with does, and it is read from there. What is on the
sheet, what the singer is played in the Record tab and what the app's own instruments play before a band
is there are the same tune. The person makes it their own with the first change to it, or "Keep this one".

**How a take came out** is measured when it is made and kept with its song (`Song.outcome`): how much of an
instrument alone is that instrument (`share`, by the splitter), how much of its written line is heard
(`heard`, by the note finder), and how far a section made again is out of time at its end (`slip`).
`make/solo.ts` has the score that chooses among several, `ui/shared/findings.ts` the words. A clip's gain
follows a part made alone: it is made as loud as what it takes the place of (`make/levels.ts`).

**A beat nobody found.** Low `Fit.confidence` is said where it matters. Set by hand it is `Timing`
(`ui/shared/Timing.svelte`): earlier or later, faster or slower, for all that was cut from the same song.
A start with a beat of its own is put right by itself, with what goes on from it. Notes found in a stem
stay on what was heard. Before a run is made again, the warning is about the beat it will be cut by
(`queue.fitFor()`).

### Storage

Projects and takes' details in IndexedDB `yue2-studio` (not the old page's database). Sounds as 24-bit
WAV and latents as float32 in OPFS under `studio/`, by asset id. A project file is a ZIP: `project.json`
and the assets it uses. A sound nothing points to any more, undo steps included, is deleted.

### The state

`studio` (`state/studio.svelte.ts`) is the one object the shell and the tabs talk to; its header lists its
parts. The rules that keep it simple:

- `studio.project` is plain data, another object after every edit. Nothing changes it in place:
  `studio.edits.*` has every edit by name, each one step to undo, those of a drag together until
  `edits.end()`.
- What a job makes, and every recording, is put into every state of the history of the project it was asked
  in, open or not, so undo never takes a take away. Only that it is heard is a step to undo, and it stands
  where it was asked for: what was edited since is undone first (`state/landing.ts`, `state/recipes.ts`).
  Notes that were found, stems split again and files taken in are undone whole.
- A job that fails keeps what it has made; a sound there was no room for waits in it, and a second try only
  stores it. One whose sections were deleted meanwhile says so, with a key that brings them back together
  with the new takes (`studio.lastWith()`, `edits.bringBack()`).
- Everything a job needs is downloaded before any of it is made (`state/downloads.ts`): one download of all
  files that are missing for the whole job, the smallest first, in a worker of its own
  (`downloads-worker.ts`), as only there a file is written in place. `setup.bring()` knows which files: with
  a server only the splitter's, and none where nothing can be split or the server splits. It is the step `fetch`, there only when
  something is missing. A mirror's files, and those of a browser that keeps none, are read by the engines as
  before, and `?mock` skips it. Whether there is room is found out by taking it for a moment
  (`checkRoomFor()` in `yue2/storage.ts`): Chrome's `storage.estimate()` names a round figure whatever its
  limit is, so what the make key says of the room is a first look only.
- One job on the GPU at a time, shared with Quick song (`ui/engine-client.ts`); one that only listens runs
  beside it.
- What is heard may differ from the project, and only there: another take listened to, the app's own band
  where nothing is made yet (`state/guide.ts`), the singer's own mix (`state/headphones.svelte.ts`), the
  levels from before. They all go through `transport.hearThrough()` or the audition; exports have none of it.
- One tab may write a project; the others show it and can take it over (`store/locks.ts`).
- A project is left in one order, whatever comes next (`library.change()`): what still comes in is kept (a
  recording, the files being read), it is stored, the next one is opened, and only then is this one let go.
  If any of that fails, this one stays open as it was, and the page says why.
- A recording that can't be stored (`intake.unstored`) stays in memory with all its rounds and its place in
  the song, whatever is edited meanwhile. A line on every tab says why and offers to try again, to save it
  as a WAV file, or to throw it away. Until it is stored or thrown away nothing else is recorded, leaving
  the project tries once more and stops if that fails, and closing the page asks first.
- What is asked to be heard last is what is heard: a take that has to be read first gives way to all that was
  asked for since. So does one that is chosen for a clip and has to be measured first.
- No page that shows the microphone, no microphone: `intake.show()` lasts as long as such a page, also for an
  input that is allowed only after it. A recording under way goes on, is kept, and takes it along.
- Files are read one after the other, in the order they came. What is asked about one (how it fits, which of
  its tracks) waits for its own song (`ui/shared/bring.svelte.ts`); what is chosen for one can be used for
  all that came with it.
- Codes, not sentences: errors, refusals and labels are codes with their words in `state/texts.ts`.

### Cuts

The live player and the mixdown play one plan (`audio/plan.ts`), in the same pieces (`audio/chunks.ts`).

- Clips of one sound that follow each other, at one gain, join bit for bit and have no fades there. Other
  sounds crossfade over the 10 ms before the bar line; 5 ms is the shortest fade.
- Where playing or a file cuts into that (a loop, a start, a section exported by itself), it cuts as if
  those clips were one: 5 ms out before the end, and 5 ms in before the start, or after it in a file, which
  has nothing before. A note struck there has its attack whole, also in a clip that began earlier: only
  what rings on from before is faded.
- A note struck before its clip begins isn't heard. So where a clip or a section is cut in two, and in the
  MIDI file of a section, one held over the cut is struck again, if at least a quarter of a beat of it is
  heard after the cut (`audio/take-notes.ts`).
- The model may not end a song before its last bar is over. If the song has died away by then, the model
  sometimes begins another one, and the bar line would cut it off. What begins in the last second
  after a second of silence is therefore silenced in the song's sound (`make/ending.ts`).
- `Take.notes` counts from the start of the fitted sound: when a file or a recording is fitted again, the
  notes found in it move with what was heard.

### The words read aloud

Where nobody sings yet, a voice can say or sing the lyrics while the song plays: the key beside the
metronome, or `v`. It is off until it is asked for, and nothing of it is loaded before. Like the chords it
is a guide: a track the player gets (`guide-voice`) and the project never has, so no take, export or
project file does either. A section is read as long as no vocals and no recording of a voice play there
(`unsungSections()` in `state/guide.ts`); a muted track doesn't play.

- **From the song to lines** (`voice/lines.ts`): each line has its words, the notes it is sung on (the
  section's own tune, that of the song that is made, or the guide's), the chords under it and the room until
  the next line. That is all its sound depends on, and it is what the sound is kept under: a chorus that
  comes again is made once, and an edit makes only the lines it touches again. How a line was spoken is kept
  too, so another note, chord or tempo only lays it anew. What is in brackets isn't read, unless all of the
  section is.
- **Two ways** (`voice/plan.ts`). _Read_: the stressed vowel of each word is on its note, the rest of the
  word is said as it is spoken, and every syllable goes to the nearest tone of the chord, by a semitone
  mostly. _Sing_: every vowel is on its note and held for as long as it lasts; the instrument that has the
  tune is quiet in the lines that are sung. Which is the usual one is `USUAL_WAY` in `state/settings.ts`.
  A section with words and no notes is read at its own pace, each line from its beat on. Where there are
  more words than time they are hurried, down to 0.6 of their length, then late, and cut off where the next
  line begins.
- **A voice** says a line and tells where its sounds are (`Speaker` in `voice/types.ts`). One that can be
  told how long and how high each sound is to be is asked for the line again, so (`shape()`); the sound of
  any other is stretched and moved. Either way `voice/stretch.ts` holds the vowels, period by period. The
  plan, the stretcher and the player know no voice. A new one is a file with its `Speaker`, an entry in
  `voice/catalog.ts` (languages, files with their sums, licence, the middle of its range) and a line in
  `voice/speakers.ts`; the key, Settings and the list of files go by the catalog. A language without one
  stays silent, and the panel says so.
- **English** is tiny-voca (21 MB, Apache-2.0) on onnxruntime-web's WebAssembly build, one thread. Its file
  is used as it is downloaded. Lengths, pauses and pitch become inputs by a few bytes that are put after
  it in memory (`voice/graph.ts`), which holds for this one file only: its sum is checked each time. Letters
  to sounds are our own (`voice/english.ts`), with CMUdict for the words it has. No code of the model's
  packages, and none under the GPL, is used.
- **Ukrainian** is liltts (79 MB, MIT; Siren for a woman, Boyd for a man), on the same runtime. It tells how
  long each sound is and is never told: what it said is stretched and moved (`moveIt()` in `voice/line.ts`).
  How high it spoke is found in its sound by SwiftF0 (`voice/own-pitch.ts`), once a line, and kept with it. It
  speaks 6 to 9 dB more softly than the English voice and is brought to its level (`LOUDER` in
  `voice/liltts.ts`). The way from letters to sounds is our own again: `voice/ukrainian-sounds.ts` has how
  neighbours change each other (просьба, пісня, сміється), `voice/ukrainian-numbers.ts` the figures, with
  gender, ordinals and years. Unstressed е and и have no signs of their own in the network; it knows them by
  the stress. The stresses are looked up in the 2.9 million forms that come with the voice, 23 MB unpacked,
  which are read where they lie (`voice/stress-book.ts`, some µs a word). A stress that is written in the
  lyrics wins (за́мок); of words that are written the same the one a song mostly means is taken, by what stands
  before it (зо́рі, до зорі́); what isn't in the dictionary is stressed like a word it ends in or begins like,
  else by its ending, which is right half the time.
- **A song in two languages** has each line said by the voice of its language, and fetches only those. While
  one is downloaded the lines of the other are made; if one can't be had the panel says so, and which lines
  stay silent until then.
- **Making** (`state/reading.ts`, one worker): what plays next first, also while nothing plays or a song is
  made. An edit is waited out for 250 ms. A line that comes too late begins at its next word. Lines are in
  memory only, 48 MB of them at the most (8 minutes without a pause); of a longer song the far end is made
  as it comes nearer. Switched off, all of it is let go after a minute.
- `?mock` has a voice too: a tone for each word (`voice/stand-in.ts`), which goes all the way through the
  stretcher.

Measured on an M5 Pro with the starter song. In headless Chromium, from pressing the key with the files
there: the first line after 0.5 to 0.6 s (the voice is made ready in that), then 0.12 s a line, all 12
after 2 s; the first time ever, 25 MB of download before that. What the speakers got lay within 6 ms of
the same lines rendered outside the browser, all through the 50 s compared. Whisper (large-v3) heard all
96 words right in both ways, and in 80 lines of other lyrics (680 words, woman and man) 12 wrong when
read and 21 when sung, figures it wrote as digits among them. The voice is about 3 dB louder than the
app's own chords and beat (LUFS); over a made band it is turned up by 6 dB, which nobody has measured
against one.

Ukrainian, on the same computer: the first line 1.8 s after it was asked for, with the files there, then 0.32 s
a line. With every answer of the worker held back to four times that, the first came after 8 s and one every
1.9 s, against 4.6 s that a line of the starter lasts, so nothing after the first was missed. In 40 lines of
other lyrics (522 words, woman and man) Whisper heard 6 words wrong as spoken, 21 when read and 32 when
sung. Stressed vowels began 15 to 17 ms from their note (nine in ten within 66 ms, by the rise in loudness, a
measure that is itself some 10 ms off), and were 8 cents from it when sung. Not tried with either voice:
Windows, phones, really slow computers, Safari itself; and no Ukrainian speaker has listened yet.

### Limits

An hour is the most that is mixed or exported at once (`audio/sound.ts`), 20 minutes the longest sound file
taken in (`state/decode.ts`), 100,000 the most notes in a MIDI file taken in (`audio/midi.ts`). More would not
fit in memory, or the page would stand still over it.

## The tabs

The shell (`ui/Studio.svelte`, `ui/shell/`) stays: the song's name and undo, the transport, the queue; the
strip of sections, whose selection is what every "make" is about (none: the whole song); one line for
notices; the tabs. News is a line beside the tabs; warnings and errors stand at the bottom in the middle, but
where the page shows a failure itself. A take that is only listened to says so in a bar above the tabs, in
Stems in the panel. Under 1024 px only the song can be heard,
and Quick song is one press away.

A first visit is met by the introduction (`ui/intro/`), loaded only then: `shell/first-visit.ts` decides, and
`yue2.studio.intro` in localStorage remembers. The list of shortcuts and Settings, About open it again. Tests
go past it with `pastIntro()` (`e2e/studio.ts`).

- **Song**: a card for each section with its chords over its tune over its words, the panel with chords
  that could come next and progressions, and the key that makes the song or what has changed in it. Once
  nothing has changed the key follows the selection. A stem the person chose themselves is left alone when
  its section is made again (`renewable()` in `make/stale.ts`), so it is asked about by itself. Beside the
  name of the style field, "Ask for more of a tag" (`StrongTags.svelte`) says which tags are asked for harder
  (`Project.strongTags`). That holds for the whole song and for sections made again. An instrument alone has
  its own words and gets none. A tag that leaves the line takes its strength along, unless it is only being
  retyped. Like the other strengths it puts nothing out of date: it makes another take, not a wrong one.
- **Stems**: a lane for each stem, a clip for each section, the takes of a clip under it, silence as the last
  of them. The panel is about the stem or the whole band in the sections selected, and the clip goes along
  with them. A stem's take can be used in the whole song at once. A take of the band that is for some of the sections says for which. Clips on the same bars are shown one below
  the other, and all of them play.
- **Record**: the words placed by the tune, the microphone, a mix for the headphones; the bar with the key
  at the foot of the page, and the takes between it and the words. Whether a recording is of a voice or of
  an instrument is asked once (`Track.on`), for Levels to go by; the track's menu in Stems changes it. A take
  becomes an AI stem on one page: its notes found, corrected in the piano roll, performed.
- **Levels**: a desk with a strip for each stem and, under the line, a section's own level. Quick starts work
  from measured loudness; "Before" is heard without changing the song.
- **Export**: the mix, the stems, chords and notes as MIDI, lyrics, the whole project; what is not in the
  file, and what the models' licences allow. The MIDI file has the notes of muted tracks too: they are for
  working on, not for hearing.
- **Settings**: where songs are made and with what, how finely, how many takes; the microphone; storage.

What several tabs use is once, in `ui/shared/`: names of sections and tracks, what a job is called and how
far it is, the piano roll, bringing files in (dropped on any tab), the findings, the question before a song
is deleted.

The voice that reads the words is switched on in the bar at the top, on every tab; Settings has its files and
its licence, and the Record tab a level of its own for it in the headphones.

Keys work everywhere but in a field, `?` lists them (`ui/shell/keys.ts`); a tab lists its own with
`showKeys()` and keeps one by `preventDefault()`.

### Who splits and who listens

`/api/info` says what a server does with sounds: `splitters` and `hears` (`setup.splitsThere`, `setup.hearsAt`). A
Blood server has both once the library `yue2-ggml` is built ([blood/README.md](../blood/README.md#stems-and-notes)).

- **Splitting** is asked for through `Splitter` either way (`separation/types.ts`): `routedSplitter()` sends each
  split to the server or to the worker in this browser. The sound goes there and the stems come back as raw
  floats. BS-RoFormer SW is the same network in both places, in 16-bit floats, and the steps around it are
  `separate.ts` again in C++ (`blood/ggmlengine/lib/separate.h`): change both. On a Radeon 760M a song of 3 minutes takes about 80 s
  there, and took about 6 minutes in WebGPU. HTDemucs is only in the browser.
- **Notes:** the worker of `analysis/` asks `POST /api/hear` for what SwiftF0 says of the sound
  (`distantFinder()`), and makes notes of it itself. It is no job: it needs no GPU and waits for none.
- **The voices that read the words aloud** stay in the browser. They run on its processor, not on WebGPU.
- Neither is used under `?mock`, nor with a server of the WebGPU engine: there the browser does both.

## Working on it

- Web app code is written from the maths and from this file. Ruach Studio (`vendor/`, AGPL) is read for
  ideas and measured facts, never copied or ported into `src/`. What `blood/` gets stays AGPL.
- Pure logic goes in `.ts` files with a `.spec.ts`: components aren't unit-tested here.
- Nothing loads before it is needed: the splitter, the note finder, the stretcher and the encoders are
  imported when first used. All of it must survive server-side rendering: no `window`, `AudioContext`
  or `navigator` at import time.
- `?mock` runs the whole studio with no GPU and no model: the stand-in engine, a stand-in splitter
  and note finder. `e2e/studio-*.e2e.ts` walks through all of it that way, with a microphone that hums.
- A component's styles: `app.css` has global classes (`.bar`, `.row`, `.notice`, `.muted`): another name for
  a scoped one.
- In a page script, import a module by the address the page itself loaded it from (Vite adds `?t=` after an
  edit), or there are two `studio`s.
- Long work reports progress and stops when its signal fires.
