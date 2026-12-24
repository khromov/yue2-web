# The trailer for YuE2 in Blood

34.4 seconds, 1080p, 30 frames a second: a film drawn with three.js, to a song about the port that the port itself sings and plays. The song is
`blood/out/songs/port-it-to-blood.wav`; the film uses its first chorus, second verse and outro.

## Render it

The film as published is `yue2-in-blood.mp4` here: 1080p at 9.6 MB, encoded from the render, which is 43 MB. The
main README shows `poster.jpg` and links to https://khromov.github.io/yue2-web/trailer.mp4, a copy that the
deploy workflow puts beside the site, because GitHub does not play video files of a repository.

Rendering needs Bun, ffmpeg, a GPU, and the song in `blood/out/songs/`. git does not have the song, but the request
it is made from (`song/port-it-to-blood.request.json`: lyrics, score, seeds). To make it, with
the engine of `blood/` built and the 4.6B model and Ruach's decoder at hand:

```sh
cd blood && mkdir -p out/songs
out/yue2 generate --model YuE2-RS-FTW-4.6B-Q8_0.gguf --vae YuE2-VAE-RS-x3_v1-F32.gguf \
  --request ../promo/song/port-it-to-blood.request.json --out out/songs/port-it-to-blood.wav
```

It comes out the same, byte for byte, on the same kind of Mac (an M5 Pro). Another GPU may round differently and
sing another take: then the lyrics have to be timed again (`tools/align.py`).

Then the film:

```sh
cd promo
bun install
bunx playwright install chromium-headless-shell   # if it isn't there yet
bun run audio                                     # out/audio.wav, and the data that drives the film
bun run render                                    # out/yue2-in-blood.mp4, 3 browsers at once
```

The small one is made from that in two passes:

```sh
opts=(-vf hqdn3d=1.5:1.5:4:4 -c:v libx264 -preset slow -b:v 2050k -profile:v high -pix_fmt yuv420p
  -color_primaries bt709 -color_trc bt709 -colorspace bt709 -passlogfile out/pass)
ffmpeg -i out/yue2-in-blood.mp4 "${opts[@]}" -pass 1 -an -f null /dev/null
ffmpeg -i out/yue2-in-blood.mp4 "${opts[@]}" -pass 2 -c:a aac -b:a 192k -movflags +faststart yue2-in-blood.mp4
```

To look at it while working:

```sh
bun run still --at 0,1.3,2.05 --size 1920 --columns 2 --out out/still.png
bun run still --from 3.1 --to 3.5 --step 0.0167 --size 480 --columns 8
bun run render --size 640 --quality 0.5 --preset veryfast --out out/preview.mp4
```

After a change to one scene, `bun run render --only 0,5` draws only those segments and copies the others out of the
film that is there, without encoding them again. They are numbered from 0 and end where the scenes do (`CUTS` in
`src/timeline.ts`). A film of another size, rate or length must be rendered whole.

`bun run flash` measures flashing in the finished film (below).

## How it works

- **Every frame is a function of its time.** Nothing is carried from one frame to the next, and random
  numbers come from a hash, so a frame can be drawn alone, in any order, in any of the browsers.
- **Motion blur, depth of field and smooth edges are one thing:** a frame is the mean of 56 to 176 pictures,
  each a little later, from another point of the lens and another place in the pixel (`src/stage.ts`). The
  shutter is open for half of a frame's time, 1/60 s. Scenes give their pictures per 1/120 s, so another frame
  rate changes the blur, not its smoothness.
- **One hue.** Shaders write one number, how hot a place is. The last pass turns it into colour, from black
  through red to nearly white, and adds the grain that keeps dark gradients from banding.
- **The clock is the song's:** 150 BPM, so a bar is 48 frames and a beat 12 (`src/timeline.ts`, which also has
  where each scene begins). Cuts and type land on beats.
- **No flashing:** the camera goes into letters, petals and the heart through the dark, never through a frame
  full of red. `tools/flash.ts` counts flashes of light and of saturated red, in the whole picture and in
  every ninth of it; WCAG 2.3.1 and ITU-R BT.1702 allow 3 in a second.
- `src/shots/` has a file for each scene and `src/models/` what stands in them. All models are made in code.

## Where its facts come from

| On screen                                                     | Source                                                                                                                                                                                       |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open-weights                                                  | The models' weights are published, under CC BY-NC 4.0: free to download, not for commercial use. So the film does not say "open-source"                                                      |
| Local-first, no cloud, no credits                             | The port computes everything on the Mac it runs on; its engine has no networking code                                                                                                        |
| No account; works offline once the model is downloaded        | `README.md` of the repository: "No server, no account: the model weights are downloaded once". The download is the condition, so it stands under the claim for as long as the claim is there |
| Suno alternative                                              | What it is for: songs from lyrics and a style. Suno is only named; the film shows nothing of it and claims nothing about it                                                                  |
| 1.6x faster, 40.9 s and 66.6 s, `--fast-math`                 | `blood/docs/PERFORMANCE.md`: 60 s song, 3B, M5 Pro. The two glasses fill in these proportions                                                                                                |
| 5x decoder, 3,493 to 696 ms, same bytes, since the first port | The port's own decoder before and after, not against C++. `blood/docs/PERFORMANCE.md` has the ratio (0.20); the milliseconds are from the timing runs behind it, for 60 s of song            |
| The organ, and the wave out of the heart                      | the song's spectrum and loudness at that moment (`data/spectrum.json`)                                                                                                                       |
| The bytes of the two strands                                  | the song file's own, from where the trailer starts (`data/bytes.json`)                                                                                                                       |

The sixty candles are the sixty of the lyric. They burn on when the line is cut.

The Metal shaders of the port's exact mode are ggml's, so the film does not say "no ggml".

## The cut in the song

The film plays the song from 28.755 s to the end of its second verse, and then the outro, sixteen bars further on, so
that every bar stays where it was. The two ends meet 25.6 s into the film, right before "Byte". Neither end is
clean by itself: the verse runs on into the "F" of "Fuse", and under the first moments of "Byte" the last chorus
is still there, a bass note and the hiss of "costs". But they lie in different parts of the spectrum, so low, middle
and high fade at times of their own (`VERSE_OUT` and `OUTRO_IN` in `src/timeline.ts`, song time):

|            | Below                                                                                                   | Above                                         |
| ---------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Verse, out | 2.5 kHz: 54.385 to 54.432 s, the ring of the last drum and guitar                                       | 54.26 to 54.37 s, the hiss before the "F"     |
| Outro, in  | 240 Hz: 80.09 to 80.16 s, when the bass note has died; to 5 kHz: 80.02 to 80.045 s, where the lips open | 80.034 to 80.055 s, after the hiss of "costs" |

The film's sound is the song's own mix, 1 dB down. From 25.51 to 25.80 s it is faded like this; everywhere else, but for the
fades at the very start and end, it is the song sample for sample. A separated voice was used to find these places, not
to make the sound.

## The subtitles' times

`tools/align.py` aligns the known lyrics to the separated voice (`data/alignment.json`). In the parts used
here the words start within 25 ms of the score's notes in the median, and 9 of 10 within 0.15 s. Two words are set by
hand in `tools/audio.ts`, where the aligner missed their beginning: "I" (verse two) and "Byte".
The words themselves come from the request file.

## Sources and licences

- **Song:** sung and played by YuE2 in Blood from `port-it-to-blood.request.json`. The lyrics were written by hand,
  and so was the outro's vocal melody; the model wrote the rest of the score, which was then cut down by hand.
- **Fonts:** [Noto Serif](https://github.com/notofonts/latin-greek-cyrillic) (cut to two fixed widths by
  `bun run fonts`) and [Chivo Mono](https://github.com/Omnibus-Type/Chivo), both under the SIL Open Font
  License 1.1, beside them in `fonts/`.
- **Rose:** the spiral petal formula is Paul Nylander's.
- **Code:** [three.js](https://threejs.org) and [opentype.js](https://opentype.js.org), MIT.
- No other footage, models, pictures or samples. The style follows the Blood intro video by Kit Langton; nothing
  of it is used. Blood's and Ruach Studio's authors have not made or endorsed this.
