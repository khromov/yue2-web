# YuE2 in the browser

Lyrics-to-song generation that runs entirely in your browser on WebGPU: style + lyrics in,
a 48 kHz stereo song out. No server, no account: the model weights are downloaded once from
Hugging Face and cached on your machine.

Models:

- [goldhub/YuE2-RS-FTW-4.6B](https://huggingface.co/goldhub/YuE2-RS-FTW-4.6B) (CC BY-NC-SA 4.0)
- [m-a-p/YuE2-3B](https://huggingface.co/m-a-p/YuE2-3B), the base model (CC BY-NC 4.0)

Two inference engines can be compared side by side:

- **WebGPU · GGUF**: hand-written WGSL kernels running the official GGUF quantizations.
- **ONNX Runtime Web**: onnxruntime-web (WebGPU EP) running ONNX exports of the models.

Both share one pipeline (tokenizer, prompts, sampling, guidance, ODE solver), ported from
[yue2.cpp](https://github.com/ServeurpersoCom/yue2.cpp). See [docs/ENGINE_CONTRACT.md](docs/ENGINE_CONTRACT.md).

## Requirements

A browser with WebGPU (Chrome/Edge 113+, Safari 26+, Firefox 141+ on Windows) and a GPU with
roughly 6 GB or more of free memory; several GB of disk for the cached weights.

Without one, a site built with a remote server (`VITE_REMOTE_SERVER`) can make the song there:
the same pipeline and engine run on the server's GPU, queued, with the run's stages shown as for
a local one. The server, a small Bun service, is in [backend/](backend/README.md).

## Development

[Bun](https://bun.com) 1.4 or later runs everything: installs, scripts, the dev server, the
checks and tests (`bunfig.toml` runs the tools on Bun, not Node; no Node needed).

```sh
bun install
bun run dev
bun run check && bun run lint && bun run test   # types, lint, unit and e2e tests
```

`?models=http://localhost:8090` points the app at a local mirror of the model files laid out as
`<repo>/<path>` (served with CORS and Range support) instead of Hugging Face.

`?paced=1` or `?paced=0` turns the WebGPU engine's paced mode on or off (by default it is on for
phones and tablets only): the GPU gets a layer or a few hundred rows at a time, each waited for,
so a display that shares the GPU keeps drawing. Slower, the same song.

The remote server on this machine, and the app offering it:

```sh
bun run server:models   # download the server's model files (all of them: 16.7 GB, into backend/models/)
bun run server          # backend/ on http://localhost:8787, on this machine's GPU
bun run dev:server      # the app, with "Remote server" in the Model section pointing there
```

Without `server:models` first, the server downloads the files itself when it starts, in the
background; either resumes a partial download. `ALLOW_MOCK=1 PREFETCH=0 bun run server`
with the app at `?mock` tries the whole flow on the stand-in engine without them. Any app run
takes `?remote=http://localhost:8787` (a link may only name a server on this machine).

Deployment: every push to `main` builds the static site (`@sveltejs/adapter-static`) and
publishes it to GitHub Pages. The repository variable `REMOTE_SERVER` (a URL), when set, is the
remote server the site offers.

Offline: after one visit the app loads without a network. A service worker
(`src/service-worker`) caches the app itself; the model weights stay in the browser's private
file system (OPFS). Link the app with its trailing slash (`…/yue2-web/`): the address without it
lies outside the service worker's scope, so it can't open offline (online, GitHub Pages
redirects it).

Share links: a take's **Share** button copies a link whose fragment (`#song=…`, deflated JSON,
never sent to a server) holds the take's engine, model files, whole request and seeds, its fast
mode, for a score it was given the score's exact token ids, and for a new take whose music its
own run wouldn't write again (fast mode switched, another engine or machine) the music tokens
(`src/lib/ui/share.ts`). Opening it puts the song in the form (Pro mode, seeds kept; Undo puts
the form back), and making it runs the take again. The same GPU and browser give it back bit for
bit, and so does the remote server for a take made there; another GPU may round some float math
differently, and the sampler can drift from there.

## License

The app's code is MIT. The model weights are not part of this repository and keep their own
non-commercial licenses. The MP3 export uses the LAME encoder (LGPL), loaded as a separate
module only when a take is exported; its notice, licenses and source ship with the site from
`static/licenses/`: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
