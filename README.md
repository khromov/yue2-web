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

Without one, the song can be made in the cloud: the site's backend makes it on its own GPU (the
same pipeline and engine), queued, with the run's stages shown as for a local one. The backend, a
small Bun service, runs on a GPU host that takes no incoming connections: it connects to the site,
which relays its visitors' requests to it ([backend/](backend/README.md)). While it isn't
connected, the Cloud choice is greyed out.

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

The cloud on this machine: the site and its backend, which connects to it.

```sh
bun run server:models   # download the backend's model files (all of them: 16.7 GB, into backend/models/)
bun run dev             # the site, http://localhost:5173
bun run server          # backend/, connecting to it, on this machine's GPU
```

Or the production build of the site (adapter-bun, `bun ./build`), as deployed:

```sh
bun run build && bun run preview                # http://localhost:4173
SITE_URL=http://localhost:4173 bun run server
```

Without `server:models` first, the backend downloads the files itself when it starts, in the
background; either resumes a partial download. `ALLOW_MOCK=1 PREFETCH=0 bun run server` with the
app at `?mock` tries the whole flow on the stand-in engine without them.

## Deployment

The site is a Bun server (`@sveltejs/adapter-bun`): the prerendered pages, served as files, and
the cloud's relay (`src/routes/api`, `src/routes/tunnel`, `src/lib/server/relay.ts`). Every push
to `main` runs the checks, builds its image (`Dockerfile`), pushes it to GHCR
(`ghcr.io/khromov/yue2-web`) and deploys it to CapRover (`.github/workflows/deploy.yml`), which
needs:

- the secrets `CAPROVER_SERVER` (the CapRover dashboard's URL) and `CAPROVER_APP_TOKEN` (the
  app's deployment token), and the variable `CAPROVER_APP` (the app's name);
- in the CapRover app: the container HTTP port `3000`, and the environment variable
  `BACKEND_TOKEN`, the key the backend connects with (a long random string: `openssl rand -hex
32`). Without it no backend can connect;
- the image public on GHCR, or CapRover logged in to it.

The image expects one reverse proxy in front (CapRover's nginx): the visitor's address is the last
`X-Forwarded-For` entry (`ADDRESS_HEADER`, `XFF_DEPTH`; with Cloudflare in front as well,
`XFF_DEPTH=2`). The backend is not deployed from here: it runs from a git checkout on the GPU host
and updates itself to the commit the site runs ([backend/](backend/README.md#on-the-gpu-host)).

Offline: after one visit the app loads without a network. A service worker
(`src/service-worker`) caches the app itself; the model weights stay in the browser's private
file system (OPFS). The cloud needs the network, of course: offline it is greyed out.

Share links: a take's **Share** button copies a link whose fragment (`#song=…`, deflated JSON,
never sent to a server) holds the take's engine, model files, whole request and seeds, its fast
mode, for a score it was given the score's exact token ids, and for a new take whose music its
own run wouldn't write again (fast mode switched, another engine or machine) the music tokens
(`src/lib/ui/share.ts`). Opening it puts the song in the form (Pro mode, seeds kept; Undo puts
the form back), and making it runs the take again. The same GPU and browser give it back bit for
bit, and so does the cloud for a take made there; another GPU may round some float math
differently, and the sampler can drift from there.

## License

The app's code is MIT. The model weights are not part of this repository and keep their own
non-commercial licenses. The MP3 export uses the LAME encoder (LGPL), loaded as a separate
module only when a take is exported; its notice, licenses and source ship with the site from
`static/licenses/`: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
