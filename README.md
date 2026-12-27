# YuE2 in the browser + Blood

A music studio that runs entirely in your browser on WebGPU. Write chords and lyrics, let the model
play and sing them, then work on every part until the song is yours. No server, no account: the model
weights are downloaded once from Hugging Face and cached on your machine.

- **[The studio](docs/STUDIO.md)**, at `/`: an editor in five steps. _Song_: sections, chords with
  suggestions, lyrics that are counted against the bars, a tune. _Stems_: the band comes back in parts, and
  any of them can be made again, alone, or replaced by a recording, a file or MIDI; every take stays.
  _Record_: sing over it, and turn a hummed line into a sung or played stem by its notes. _Levels_: the
  mix. _Export_: WAV, MP3, stems, MIDI, lyrics, or the whole project.
- **Quick song**, at `/quick`: style and lyrics in, a 48 kHz stereo song out.

In English, Swedish and Ukrainian.

There is also a native version for Apple silicon Macs in [blood/](blood/README.md), written in
[Blood](https://github.com/anomalyco/blood): the same models on Metal, as a
[Mac app](#the-mac-app) and a command-line tool.

Models:

- [goldhub/YuE2-RS-FTW-4.6B_v2](https://huggingface.co/goldhub/YuE2-RS-FTW-4.6B_v2) (CC BY-NC-SA 4.0)
- [m-a-p/YuE2-3B](https://huggingface.co/m-a-p/YuE2-3B), the base model (CC BY-NC 4.0)

Two inference engines can be compared side by side:

- **WebGPU · GGUF**: hand-written WGSL kernels running the official GGUF quantizations.
- **ONNX Runtime Web**: onnxruntime-web (WebGPU EP) running ONNX exports of the models
  (still of the 4.6B's [v1](https://huggingface.co/goldhub/YuE2-RS-FTW-4.6B), and of the RS x3 v1 decoder).

Both share one pipeline (tokenizer, prompts, sampling, guidance, ODE solver), ported from
[yue2.cpp](https://github.com/ServeurpersoCom/yue2.cpp). See [docs/ENGINE_CONTRACT.md](docs/ENGINE_CONTRACT.md).

## Requirements

A browser with WebGPU (Chrome/Edge 113+, Safari 26+, Firefox 141+ on Windows) and a GPU with
roughly 6 GB or more of free memory; several GB of disk for the cached weights. The studio's editor
wants a window at least 1024 px wide; on a phone it plays the song, and Quick song makes one.

Without one, a site built with a remote server (`VITE_REMOTE_SERVER`) can make the song there:
the same pipeline and engine run on the server's GPU, queued, with the run's stages shown as for
a local one. The server, a small Bun service, is in [backend/](backend/README.md). It can also run on
your own machine and serve the site itself, with the Blood engine on an Apple silicon Mac, or on Linux and Windows with a GPU like AMD's RDNA 3
([how](backend/README.md#on-your-own-mac-or-pc)); the Blood engine splits the songs into stems as well, and nothing is left for the browser's WebGPU.

## The Mac app

[![The trailer: YuE2 in Blood, 34 seconds, with sound](promo/poster.jpg)](https://khromov.github.io/yue2-web/trailer.mp4)

![The Mac app: the song's style and lyrics on the left, a song being made and finished takes on the right](blood/docs/app.png)

The web app's features in a native window: style tags and lyrics, the score with its chords, every Pro
setting, the live run, and takes to play and save as WAV or MP3. It downloads the models itself, and
songs are made on the Mac's own GPU. The app is in English, and has no sheet music view, share links or
remote server.

It needs an Apple silicon Mac with macOS 15 or later, Blood 0.0.23 and Clang, and is built from source:

```sh
cd blood
blood pkg fetch
blood build app.main -o out/yue2-app
out/yue2-app
```

The engine is a port of [Ruach Studio](https://github.com/igrbible/Ruach_Studio)'s from C++. Unless its
fast mode is on, it gives the same bytes as the original on the same Mac. More in
[blood/README.md](blood/README.md) (the command line, how it is tested) and
[blood/docs/APP.md](blood/docs/APP.md) (the app).

## Development

[Bun](https://bun.com) 1.4 or later runs everything: installs, scripts, the dev server, the
checks and tests (`bunfig.toml` runs the tools on Bun, not Node; no Node needed).

```sh
bun install
bun run dev
bun run check && bun run lint && bun run test   # types, lint, unit and e2e tests
```

`?mock` runs everything on stand-ins, without a GPU or a model: test tones for the engine, the splitter
and the note finder.

`?models=http://localhost:8090` points the app at a local mirror of the model files laid out as
`<repo>/<path>` (served with CORS and Range support) instead of Hugging Face.

`?paced=1` or `?paced=0` turns the WebGPU engine's paced mode on or off (by default it is on for
phones and tablets only): the GPU gets a layer or a few hundred rows at a time, each waited for,
so a display that shares the GPU keeps drawing. Slower, the same song.

The remote server on this machine, and the app offering it:

```sh
bun run server:models   # download the server's model files (all of them: 17.5 GB, into backend/models/)
bun run server          # backend/ on http://localhost:8787, on this machine's GPU
bun run dev:server      # the app, offering it: in the studio's settings, and under Model in Quick song
```

Without `server:models` first, the server downloads the files itself when it starts, in the
background; either resumes a partial download. `ALLOW_MOCK=1 PREFETCH=0 bun run server`
with the app at `?mock` tries the whole flow on the stand-in engine without them. Any app run
takes `?remote=http://localhost:8787` (a link may only name a server on this machine).

Deployment: every push to `main` builds the static site (`@sveltejs/adapter-static`) and
publishes it to GitHub Pages. The repository variable `REMOTE_SERVER` (a URL), when set, is the
remote server the site offers.

Offline: after one visit the app loads without a network, the studio with all its tabs. A service
worker (`src/service-worker`) caches the app itself; the model weights and the studio's sounds stay in the
browser's private file system (OPFS). Link the app with its trailing slash (`…/yue2-web/`): the address without it
lies outside the service worker's scope, so it can't open offline (online, GitHub Pages
redirects it).

Share links: in Quick song, a take's **Share** button copies a link whose fragment (`#song=…`, deflated JSON,
never sent to a server) holds the take's engine, model files, whole request and seeds, its fast
mode, for a score it was given the score's exact token ids, and for a new take whose music its
own run wouldn't write again (fast mode switched, another engine or machine) the music tokens
(`src/lib/ui/share.ts`). Opening it puts the song in the form (Pro mode, seeds kept; Undo puts
the form back), and making it runs the take again. The same GPU and browser give it back bit for
bit, and so does the remote server for a take made there; another GPU may round some float math
differently, and the sampler can drift from there.

## License

The web app's code is MIT. The model weights are not part of this repository and keep their own
non-commercial licenses; the models that split a song into stems name no clear one (Settings says
which is which). The MP3 export uses the LAME encoder (LGPL), loaded as a separate
module only when a take is exported; its notice, licenses and source ship with the site from
`static/licenses/`: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

The code in `blood/` is based on Ruach Studio, so it is under the GNU AGPL v3 or later with Ruach
Studio's additional terms. [blood/NOTICE.md](blood/NOTICE.md) names what else it includes.
