# yue2 remote server

Makes songs for visitors whose own GPU can't, and does the studio's jobs ([docs/STUDIO.md](../docs/STUDIO.md)):
the page sends the request here, waits in a queue, and follows the run with the same stages it
shows for a local one. It serves the built site too, if it is asked to. It is written in
[Blood](https://github.com/anomalyco/blood), on Blood's own `http` package, and is one program of 2 MB
that needs no JavaScript.

The songs are made by the Blood engine ([blood/](../blood/README.md)), a program of its own: on Metal on Macs with Apple
silicon, on Vulkan on GPUs like AMD's RDNA 3 under Linux and Windows, and by the C++ library on others. Songs are made
there or, with WebGPU, in the visitor's own browser: the server has no other engine.

```
page ──HTTP/SSE──▶ yue2-server (queue, PoW, CORS, site) ──JSON lines──▶ yue2-app or yue2 engine (Blood)
```

The engine runs in a child process, one job at a time, so the server outlives a driver crash: it starts a new one; the job
running fails, the queue carries on.

## Build it

Needs Blood 0.0.23 and Clang ([what else on Windows](../blood/README.md#on-windows)), and `curl`, which Windows and macOS
have. From this folder:

```sh
blood pkg fetch
blood build server.main -o out/yue2-server
```

That is the same on Windows. Then build the engine
([blood/README.md](../blood/README.md): "The app", or "On Linux" and "On Windows"), and its
[library](../blood/README.md#the-c-library) for stems, notes and other GPUs. The server looks for the engine beside itself and
in `blood/out`; `BLOOD_APP` names it elsewhere. Kept outside `blood/`, the Mac's finds its shaders with
`YUE2_BLOOD` set to that folder, and the other with `YUE2_KERNELS` set to `blood/kernels/vulkan/spirv`. On Vulkan `YUE2_GPU`
picks one of several GPUs.

## Run it

From the repository root, where Bun runs the web app's scripts:

```sh
bun run server:models   # build it, download the allowed models into backend/models/ (18 GB), then exit
bun run server          # build it and run it: http://localhost:8787 (it downloads what is missing itself, too)
bun run dev:server      # the app (vite dev), offering this server: pick it in the studio's settings
                        # ("Where songs are made"), or under Model in Quick song
```

Or in `backend/`, without Bun:

```sh
./out/yue2-server fetch-models   # the model files, as server:models
./out/yue2-server                # the server
```

`fetch-models` downloads the files of `ALLOW_MODELS`, `ALLOW_DECODERS` and the splitter into
`MODELS_DIR`, resumes a partial one, checks the size of those already there, and exits non-zero
when one failed (run it again). It needs no GPU.

Any app run takes `?remote=http://localhost:8787` as well (a link may only name a server on this
machine). A built site offers the server it was
built with: `VITE_REMOTE_SERVER=https://songs.example.com bun run build` (the deploy workflow
takes it from the repository variable `REMOTE_SERVER`).

## On your own Mac or PC

`LOCAL=1` sets the server up for the person at its machine, and `SERVE_SITE` serves the built site
beside the API. The page and the server then share an origin: no permission prompt in Chrome, no
blocked request in Safari, and the page finds the server by itself.

```sh
bun run build                                                # the site into build/ (without BASE_PATH)
cd backend
LOCAL=1 SERVE_SITE=../build ./out/yue2-server                # http://localhost:8787
```

With `LOCAL=1`:

- a page on this machine needs no proof of work, queues as many jobs as `MAX_QUEUE` takes, and may
  ask for the GPU's memory back (`POST /api/release`: a splitter in the browser needs it). A job that
  still has it, one just cancelled for example, is waited for;
- the server listens on `127.0.0.1`, unless `HOST` says otherwise;
- only pages of this machine may call it, unless `CORS_ORIGINS` says otherwise: with `*`, any site
  you visit could;
- it answers to its own names only: `localhost`, an address, this machine's `<name>.local`. Any
  site can point its own name at your machine (DNS rebinding) and would else pass for a page of this
  server. If yours goes by another name, behind a proxy for example, list its own address beside
  the pages of this machine: `CORS_ORIGINS=local,https://studio.example`. The same holds without
  `LOCAL=1` whenever `CORS_ORIGINS` has `local`.

A page on another device needs HTTPS in front of the server (a reverse proxy). Over plain `http://`
(with `HOST=0.0.0.0`) the server takes its jobs, with a proof of work and one at a time, but there
browsers withhold what the studio needs besides: the storage for its sounds, the audio worklets,
the microphone.

`SERVE_SITE` serves as GitHub Pages does: addresses without `.html`, a folder's `index.html`,
`404.html` for the rest, but no developer pages (`/dev/…`), which start by themselves on localhost. It
works for a public server as well.

### The engine

The server talks to it in JSON lines (`src/order.blood`), and downloads its model files with `curl`.

- The Mac app keeps its models in the same layout: `MODELS_DIR="$HOME/Library/Application Support/YuE2/models"`. Name the ones
  you have in `ALLOW_MODELS` and `ALLOW_DECODERS`, or set `PREFETCH=0`: else the server downloads all the others there as well.
- The page asks for selections of its WebGPU engine (`webgpu-gguf` ids): they name the files.
- In exact mode it wrote the same music tokens as the WebGPU engine for the same requests and seeds,
  in a few short tests; the sound differs by rounding.
- A style tag made stronger (`emphasis`) needs a program from December 26, 2026 or later. An older one
  can't read the order: the job fails and says so.
- The page gets the guidance, solver, steps and seeds it asked for: this server says all of them,
  as the engine's own defaults are others.
- After three minutes with nothing to do the engine gives its memory back (`ENGINE_IDLE_S`).
- It splits songs into stems and finds the notes of recordings, if its library is there
  ([blood/README.md](../blood/README.md#stems-and-notes)): the server asks the program at start (`yue2 tools`). The
  splitter's file (350 MB) is fetched with the others, or at the first split. Song and splitter take turns on the GPU, so
  one makes room for the other.
- On Linux and Windows its shaders are tested on the GPU before a model is used. Where they don't do, the C++ engine
  makes the music, if its library is there ([blood/README.md](../blood/README.md#when-the-c-engine-takes-over)): the studio
  says so in a dialog, and `/api/info` has it as `fallback`.
- The program is under the AGPL with additional terms ([blood/NOTICE.md](../blood/NOTICE.md)): read them before you
  let other people use such a server. The server itself is under the MIT licence like the web app, and has nothing of the engine
  in it.

## Docker (Linux, AMD GPU)

Build from the repository root. The image has the server, the engine and its C++ library (0.7 GB). The first build takes some
minutes and 1.5 GB of memory; `--build-arg JOBS=6` makes it faster where Docker has more than 2 GB:

```sh
git submodule update --init vendor/Ruach_Studio
docker build -f backend/Dockerfile -t yue2-server .
docker run --rm -v yue2-models:/models yue2-server fetch-models   # models into the volume
docker run --device /dev/dri --group-add "$(getent group render | cut -d: -f3)" \
  -p 8787:8787 -v yue2-models:/models \
  -e CORS_ORIGINS=https://you.github.io yue2-server
```

The image has the Vulkan loader and Mesa's drivers (RADV for AMD). `/dev/dri` gives the container
the GPU, the render group lets its user open it. Model files go to the `/models` volume
(18 GB for every model, quantization and decoder; `ALLOW_MODELS=ftw-4.6b:Q6_K` with
`ALLOW_DECODERS=rs-x3-v2` is 4.9 GB with the splitter), downloaded from Hugging Face at the first start; a folder
laid out as `<repo>/<path>` (a local mirror) can be mounted there instead.

Behind a reverse proxy, set `TRUST_PROXY=1` (the client IP is then the last `X-Forwarded-For`
entry: make the proxy set it, e.g. nginx `proxy_set_header X-Forwarded-For
$proxy_add_x_forwarded_for`), keep the server's own port off the internet (`HOST=127.0.0.1`, or
publish it only to the proxy), and let the event streams through unbuffered (nginx:
`proxy_buffering off`; the server sends `X-Accel-Buffering: no`). Use HTTPS: the site is served
over HTTPS and may not call an `http:` server.

## API

`src/lib/remote/protocol.ts` has it as the page knows it:

| Method | Path                        | What                                                                                                         |
| ------ | --------------------------- | ------------------------------------------------------------------------------------------------------------ |
| GET    | `/api/info`                 | the queue (`waiting`, `running`), models, decoders, GPU, engine, kinds of job                                |
| GET    | `/api/challenge`            | a proof-of-work puzzle                                                                                       |
| POST   | `/api/jobs`                 | queue a job: `{ pow, kind, selection, request, … }`                                                          |
| GET    | `/api/jobs/:id/events`      | server-sent events: queue place, the pipeline's events, end                                                  |
| GET    | `/api/jobs/:id/audio`       | a song's finished WAV (24-bit, 48 kHz stereo), or a render's raw sound (float32)                             |
| GET    | `/api/jobs/:id/latents`     | a render's latents (float32, 64 a frame)                                                                     |
| POST   | `/api/jobs/split`           | queue a sound to split into stems, the body: planar float32 stereo, 48 kHz (`?splitter=&challenge=&nonce=`)  |
| GET    | `/api/jobs/:id/stems/:kind` | one of its stems, laid out like the sound                                                                    |
| POST   | `/api/hear`                 | how high a sound is, the body: float32, one channel, 16 kHz (`?challenge=&nonce=`); no job: answered at once |
| DELETE | `/api/jobs/:id`             | cancel, or drop a finished one and its files                                                                 |
| POST   | `/api/release`              | free the GPU's memory until the next job (`LOCAL=1`, a page on this machine)                                 |
| GET    | `/healthz`                  | `200` while the engine's process is up (`gpu`, `error`, the queue)                                           |

`/api/jobs/split` and `/api/hear` need the engine's library (`splitters` and `hears` in `/api/info`). Without it the studio
splits songs and finds notes in the browser, whatever makes the music.

Five kinds of job:

- `plan` and `generate`, the old page's: a score, a whole song. The song is finished as the page
  finishes a take (normalised, a 10 ms fade-in).
- `music` and `render`, the studio's (`src/lib/yue2/edit-types.ts`): music tokens, after kept ones if there
  are any (`keep`, `guidance`, `emphasis`); and the sound of `tokens`, or of a `window` of them.
  The sound is as the decoder gave it, never normalised or faded: planar float32, little-endian,
  whole frames of 1920 samples, and it may pass 1. A window's known latents travel as base64 in
  its JSON, those of the margins only.
- `split`: a sound into its stems, each as long as the sound, which together add up to it. The page drops the job as soon
  as it has them: they take six times the room of the sound.

A job's id is a random UUID only its creator learns; it is the key to its events, audio and
cancellation. An event stream that drops can reconnect with `?after=<last id>` (or
`Last-Event-ID`) and gets what it missed.

## Abuse limits

- **Proof of work.** Each job needs a solved challenge: a nonce such that
  `SHA-256(challenge + ":" + nonce)` begins with `POW_BITS` zero bits (18: about a second in a
  browser, done in the background when a song is queued). Challenges are signed (HMAC), expire,
  and are accepted once. It makes every job cost CPU time; it can't prove a browser (a script
  solves it too), which is why the limits below exist.
- **One unfinished job per client:** per IPv4 address, per /64 for IPv6. `X-Forwarded-For` (with
  `TRUST_PROXY`) is believed only from a peer on this machine or a private network: a client
  that reaches the port directly can't name its own address. A client on this machine
  (127.0.0.0/8, `::1`) has no such limit, for development, when its page is on this machine too:
  a visitor of the site sends the site's origin through any proxy, and a request that came
  through a proxy (`X-Forwarded-For` or the like) only counts as local if `TRUST_PROXY` names the
  proxy and the client it reports is local.
- **What one job may take of the GPU:** the song's length (`MAX_DURATION_S`, a replay's too), the
  sound steps (`MAX_STEPS`), the score's budget (`MAX_SCORE_TOKENS`) and its retries
  (`MAX_PLAN_RETRIES`). A request past them is held to them, not refused (the visitor has paid
  the proof of work already); the run's log says what changed. `JOB_TIMEOUT_S` stops the rest.
  A studio job that would come out shorter than its tokens is refused: they are never cut.
- **A bounded queue** (`MAX_QUEUE`), a 1 MB body (`MAX_BODY_MB`; a sound as long as the longest song), the app's own request
  validation, the models it runs, four event streams per job. A job's request is dropped once it
  is over; a failed or cancelled job is forgotten after a minute.
- **Sounds that are sent** (`/api/jobs/split`, `/api/hear`): as long as the longest song and ten seconds more. A split
  has its place in the queue, and its visitor's one job, from the first byte on; four are on their way at once at most. One that
  stops arriving for 30 s, or takes longer than 15 minutes, is dropped. A client has two sounds listened to at once at most, all together eight.
- **Connections:** 64 an address at most, but for a proxy's (a peer on this machine or a private network). One on which nothing
  is asked for a minute is ended (`KEEP_ALIVE_S`).
- **Nobody listening:** a queued or running job whose page has gone for `ABANDON_S` is cancelled
  (a closing page cancels at once).
- **Errors:** what a visitor reads of a failure has no internal URL or path of the server (the
  server's log has the whole error).

## Working on it

```sh
blood check && blood test      # in backend/: its parts
bun run test:server            # from the root: the program, driven by the page's own clients (backend/test)
```

`backend/test` has a stand-in for the engine that needs no GPU and no models. `src/goldens/` holds what the server answered
when it was TypeScript: `blood test` holds the Blood one to it, and the web app's own rules are held to it as well
(`src/lib/remote/goldens.spec.ts`). `src/lib/remote/catalog.spec.ts` keeps `src/catalog.blood` the same as the page's list of models.

- One thread answers requests (`src/api.blood`), a few helpers do what takes long, one thread has the engine
  (`src/engine.blood`), and one or two download (`src/downloads.blood`). What they share is in `src/state.blood`.
- The `http` package holds a request's body in memory until it is whole. So at most four sounds are on their way to
  `/api/jobs/split` at once, whatever `MAX_QUEUE` says, and a long one is 190 MB; to `/api/hear` eight, of 31 MB. A body that is too
  long is refused before it comes, in words a page can read. One that doesn't say its length, or is more than twice as long, gets the
  package's own bare 413.
- `HOST` is an IPv4 address: the package listens on no other.
- What a job leaves to download is sent in pieces, without its length: the page knows that from the job's result.
- The page gets the ids of a score as the engine says them. One from before December 25, 2026 doesn't: the page then encodes the text.

## Settings

All from the environment, or from a file `.env` in the folder it is started in.

| Variable           | Default                | What                                                                                                                                                                                                                            |
| ------------------ | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BLOOD_APP`        | beside it, `blood/out` | the engine's program: `yue2-app` on a Mac, else `yue2`                                                                                                                                                                          |
| `LOCAL`            | off                    | a server for the person at its machine: see above                                                                                                                                                                               |
| `SERVE_SITE`       | none                   | a build of the site to serve beside the API                                                                                                                                                                                     |
| `MAX_BODY_MB`      | `1`                    | largest request                                                                                                                                                                                                                 |
| `PORT`, `HOST`     | `8787`, `0.0.0.0`      | where to listen, an IPv4 address (`127.0.0.1` with `LOCAL=1`)                                                                                                                                                                   |
| `CORS_ORIGINS`     | `*`                    | origins that may use the API, comma-separated (e.g. the site's); `local`, the default with `LOCAL=1`: the pages of this machine; list the server's own address too then, if it has a public one ([why](#on-your-own-mac-or-pc)) |
| `TRUST_PROXY`      | `0`                    | reverse proxies in front: the client IP is the `X-Forwarded-For` entry that many hops from the end (believed only from a peer on this machine or a private network)                                                             |
| `KEEP_ALIVE_S`     | `60`                   | end a connection on which nothing is asked for this long                                                                                                                                                                        |
| `ALLOW_MODELS`     | `all`                  | `model:weights` pairs the server runs (the first of a model is its default); `all`: both models in Q6_K and Q8_0, Q6_K first                                                                                                    |
| `ALLOW_DECODERS`   | `all`                  | decoders it runs (the first is the default); `all`: `rs-x3-v2`, `map-vae`, `rs-x3-v1`                                                                                                                                           |
| `MAX_QUEUE`        | `20`                   | waiting jobs at most                                                                                                                                                                                                            |
| `MAX_DURATION_S`   | `480`                  | longest song (a longer one is held to it)                                                                                                                                                                                       |
| `MAX_STEPS`        | `200`                  | most sound steps (likewise)                                                                                                                                                                                                     |
| `MAX_SCORE_TOKENS` | `6144`                 | longest score the model may write, in tokens (likewise)                                                                                                                                                                         |
| `MAX_PLAN_RETRIES` | `2`                    | times a broken score is written again, at most (likewise)                                                                                                                                                                       |
| `POW_BITS`         | `18`                   | proof-of-work difficulty: 2^bits hashes a job                                                                                                                                                                                   |
| `POW_TTL_S`        | `300`                  | how long a challenge is valid                                                                                                                                                                                                   |
| `POW_SECRET`       | random per start       | HMAC key of the challenges (set it for several replicas)                                                                                                                                                                        |
| `MODELS_DIR`       | `./models`             | model files, as `<repo>/<path>`                                                                                                                                                                                                 |
| `MODELS_BASE`      | Hugging Face           | download from this mirror (`<base>/<repo>/<path>`) instead                                                                                                                                                                      |
| `PREFETCH`         | on                     | download the allowed model files at start, not at the first job                                                                                                                                                                 |
| `RESULTS_DIR`      | `$TMPDIR/yue2-results` | finished songs and sounds, a folder a job that only the server's user can read                                                                                                                                                  |
| `RESULT_TTL_S`     | `900`                  | how long a finished song stays downloadable                                                                                                                                                                                     |
| `ABANDON_S`        | `60`                   | cancel a job nobody has listened to for this long                                                                                                                                                                               |
| `JOB_TIMEOUT_S`    | `2700`                 | stop a job running longer than this                                                                                                                                                                                             |
| `ENGINE_IDLE_S`    | `180`                  | with nothing to do for this long, the engine gives its memory back                                                                                                                                                              |
| `ENGINE_SILENT_S`  | `60`                   | an engine that says nothing about its job for this long is started again                                                                                                                                                        |
