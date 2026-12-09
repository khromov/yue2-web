# yue2 cloud backend

Makes songs for visitors whose own GPU can't: the page sends the request to the site, which hands
it to this backend; the song waits in a queue and its run is followed with the same stages a local
one shows. The backend runs the app's own pipeline and WebGPU engine (`src/lib/yue2`,
`src/lib/engines/webgpu-gguf`), the same code and kernels as the browser, with
[Dawn](https://github.com/dawn-gpu/node-webgpu) (the `webgpu` package) as `navigator.gpu`. Bun only.

It listens on no port. It runs on a GPU host that takes no incoming connections, and **connects to
the site** instead (`SITE_URL`): the site relays its visitors' requests through that connection
and the answers back (the tunnel, `src/lib/remote/tunnel.ts`).

```
page ──HTTP/SSE──▶ site (/api, relay.ts) ◀──tunnel: SSE down, POSTs up── index.ts ──IPC──▶ runner.ts
                                                          (queue, PoW, limits)      (Dawn + engine)
```

While the backend is connected, the page offers the cloud (Run on: Cloud); while it isn't, Cloud is
greyed out and songs are made on the visitor's device. A connection that drops is made again (from
1 s up to 30 s apart); jobs live on here, so a page following one picks it up again.

The GPU work runs in a child process (`runner.ts`), one job at a time: Dawn crashes Bun when used
from a Worker thread, and a process of its own lets the backend outlive a driver crash (it starts a
new one; the job running fails, the queue carries on).

## Run it on this machine

From the repository root, with the site and the backend on this computer:

```sh
bun run server:models   # download the allowed models into backend/models/ (16.7 GB), then exit
bun run dev             # the site (vite dev, http://localhost:5173)
bun run server          # this backend, connecting to it (it downloads what is missing itself, too)
```

Against the production build of the site instead (adapter-bun, as deployed):

```sh
bun run build && bun run preview          # http://localhost:4173
SITE_URL=http://localhost:4173 bun run server
```

A site on this machine and the backend agree on the key `local` by themselves (`vite dev` and
`bun run preview` take it, the backend uses it for a `SITE_URL` on this machine). `ALLOW_MOCK=1
PREFETCH=0 bun run server` with the app at `?mock` tries the whole flow on the stand-in engine
without the model files.

In `backend/`:

```sh
bun install
bun run selftest       # the engine's kernels on this GPU against the CPU: no model files needed
bun run fetch-models   # the model files, as server:models
bun run dev            # the backend, restarted when its code changes
bun run start          # the backend under its supervisor (what `bun run server` runs)
```

`fetch-models` downloads the files of `ALLOW_MODELS`, `ALLOW_DECODERS` and the tokenizer into
`MODELS_DIR`, resumes a partial one, checks the size of those already there, and exits non-zero
when one failed (run it again). It needs no GPU.

The backend logs the device it got at start: `GPU: …`, or a warning when WebGPU fell back to a
driver that runs on the CPU (no GPU visible). On a Mac, Dawn uses Metal; on Linux, Vulkan (Mesa's
RADV for AMD GPUs: `libvulkan1 mesa-vulkan-drivers`, and the user in the `render` group).

`bun test` runs the unit tests and an end-to-end test of the backend with the mock engine, behind
the site's own relay and driven by the page's own client (it downloads the 2.5 MB tokenizer once,
into `models/`).

## On the GPU host

A git checkout of this repository on `main`, run with Bun, not in a container: no GPU to pass
through, and the backend updates its own checkout (below).

```sh
git clone https://github.com/khromov/yue2-web.git && cd yue2-web
bun run server:models
SITE_URL=https://kernel.band BACKEND_TOKEN=… bun run server
```

`BACKEND_TOKEN` is the site's (its environment, in CapRover): a long random string, e.g.
`openssl rand -hex 32`. Keep it in `backend/.env` (Bun reads it) rather than on the command line.
To start it with the machine, a systemd unit:

```ini
[Unit]
Description=yue2 cloud backend
After=network-online.target
Wants=network-online.target

[Service]
User=yue2
WorkingDirectory=/home/yue2/yue2-web
# `bun run server` runs bun and git again: both must be on the service's PATH
Environment=PATH=/home/yue2/.bun/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=/home/yue2/.bun/bin/bun run server
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

### Keeping in step with the site

The site tells its commit when the backend connects (and every time it connects again, as after a
deployment, which restarts the site). When it runs a newer commit than the backend's checkout (the
backend's is its ancestor), the backend:

1. takes no new job (a visitor reads "The cloud is updating. Try again in a few minutes."),
2. lets the queue finish, the song being made and those waiting,
3. `git fetch`es, `git merge --ff-only`s to exactly the site's commit, runs `bun install`,
4. exits with code 75, and its supervisor (`src/supervise.ts`, what `bun run server` runs) starts
   it again on the new code. The supervisor itself keeps the code it started with: restart
   `bun run server` (the systemd unit) to update it.

Nothing else is ever done to the checkout: a site on an older or unrelated commit, one the
checkout can't fetch, or a fast-forward that fails (local changes) is only logged, and the backend
carries on as it is. `AUTO_UPDATE=0` turns it off; it is off by default for a site on this
machine.

## API

`src/lib/remote/protocol.ts` (shared with the page); the site serves it under `/api` and hands
each request to the backend, with who is asking (the visitor's address, which only the site sees).

| Method | Path                   | What                                                         |
| ------ | ---------------------- | ------------------------------------------------------------ |
| GET    | `/api/status`          | the site's own: server-sent events, `{"online": boolean}`    |
| GET    | `/api/info`            | the queue (`waiting`, `running`), models, decoders, GPU      |
| GET    | `/api/challenge`       | a proof-of-work puzzle                                       |
| POST   | `/api/jobs`            | queue a song or a score: `{ pow, kind, selection, request }` |
| GET    | `/api/jobs/:id/events` | server-sent events: queue place, the pipeline's events, end  |
| GET    | `/api/jobs/:id/audio`  | the finished WAV (24-bit, 48 kHz stereo)                     |
| DELETE | `/api/jobs/:id`        | cancel                                                       |

With no backend connected, the site answers `503` (`"code": "offline"`). A job's id is a random
UUID only its creator learns; it is the key to its events, audio and cancellation. An event stream
that drops can reconnect with `?after=<last id>` (or `Last-Event-ID`) and gets what it missed.

The tunnel itself (`src/lib/remote/tunnel.ts`): `GET /tunnel` (server-sent events: the site's
`hello` with its commit, then the visitors' requests), `POST /tunnel` (the frames of the event
streams the backend answers with, and a heartbeat every 15 s), `POST /tunnel/:id` (a whole answer,
a song's WAV included), all with `Authorization: Bearer <BACKEND_TOKEN>`. One backend at a time: a
second one with the same key takes the place of the first, which waits a minute before it tries
again.

## Abuse limits

- **Proof of work.** Each job needs a solved challenge: a nonce such that
  `SHA-256(challenge + ":" + nonce)` begins with `POW_BITS` zero bits (18: about a second in a
  browser, done in the background when a song is queued). Challenges are signed (HMAC), expire,
  and are accepted once. It makes every job cost CPU time; it can't prove a browser (a script
  solves it too), which is why the limits below exist.
- **One unfinished job per visitor:** per IPv4 address, per /64 for IPv6, as the site sees the
  visitor (adapter-bun's `getClientAddress()`: behind a reverse proxy, `ADDRESS_HEADER` and
  `XFF_DEPTH`, which the site's Dockerfile sets for CapRover). A visitor on the site's own machine
  has no such limit, for development, when its page is on that machine too: a visitor of the site
  sends the site's origin, and a request that came through a proxy (`X-Forwarded-For` or the like)
  only counts as local if `ADDRESS_HEADER` names the proxy's header and the address it reports is
  local (`src/lib/server/ip.ts`).
- **What one job may take of the GPU:** the song's length (`MAX_DURATION_S`, a replay's too), the
  sound steps (`MAX_STEPS`), the score's budget (`MAX_SCORE_TOKENS`) and its retries
  (`MAX_PLAN_RETRIES`). A request past them is held to them, not refused (the visitor has paid
  the proof of work already); the run's log says what changed. `JOB_TIMEOUT_S` stops the rest.
- **A bounded queue** (`MAX_QUEUE`), a 1 MB body (the site holds it there too), the app's own
  request validation, the models it runs, four event streams per job. A job's request is dropped
  once it is over; a failed or cancelled job is forgotten after a minute.
- **Nobody listening:** a queued or running job whose page has gone for `ABANDON_S` is cancelled
  (a closing page cancels at once).
- **Errors:** what a visitor reads of a failure has no internal URL or path of the backend (its
  log has the whole error).

## Settings

All from the environment (Bun reads `.env`).

| Variable           | Default                  | What                                                                                                                          |
| ------------------ | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `SITE_URL`         | `http://localhost:5173`  | the site to connect to (https, unless it is on this machine)                                                                  |
| `BACKEND_TOKEN`    | `local` for a local site | the key the site knows this backend by: the site's `BACKEND_TOKEN`; required for a site elsewhere                             |
| `AUTO_UPDATE`      | on, off for a local site | update to the site's commit when it runs a newer one (above)                                                                  |
| `ALLOW_MODELS`     | `all`                    | `model:weights` pairs the backend runs (the first of a model is its default); `all`: both models in Q6_K and Q8_0, Q6_K first |
| `ALLOW_DECODERS`   | `all`                    | decoders it runs (the first is the default); `all`: `rs-x3-v1`, then `map-vae`                                                |
| `ALLOW_MOCK`       | off                      | accept the mock engine (testing)                                                                                              |
| `MAX_QUEUE`        | `20`                     | waiting jobs at most                                                                                                          |
| `MAX_DURATION_S`   | `480`                    | longest song (a longer one is held to it)                                                                                     |
| `MAX_STEPS`        | `200`                    | most sound steps (likewise)                                                                                                   |
| `MAX_SCORE_TOKENS` | `6144`                   | longest score the model may write, in tokens (likewise)                                                                       |
| `MAX_PLAN_RETRIES` | `2`                      | times a broken score is written again, at most (likewise)                                                                     |
| `POW_BITS`         | `18`                     | proof-of-work difficulty: 2^bits hashes a job                                                                                 |
| `POW_TTL_S`        | `300`                    | how long a challenge is valid                                                                                                 |
| `POW_SECRET`       | random per start         | HMAC key of the challenges                                                                                                    |
| `MODELS_DIR`       | `./models`               | model files, as `<repo>/<path>`                                                                                               |
| `MODELS_BASE`      | Hugging Face             | download from this mirror (`<base>/<repo>/<path>`) instead                                                                    |
| `PREFETCH`         | on                       | download the allowed model files at start, not at the first job                                                               |
| `RESULTS_DIR`      | `$TMPDIR/yue2-results`   | finished WAVs                                                                                                                 |
| `RESULT_TTL_S`     | `900`                    | how long a finished song stays downloadable                                                                                   |
| `ABANDON_S`        | `60`                     | cancel a job nobody has listened to for this long                                                                             |
| `JOB_TIMEOUT_S`    | `2700`                   | stop a job running longer than this                                                                                           |
| `DAWN_FLAGS`       | none                     | Dawn toggles, comma-separated (e.g. `backend=vulkan`)                                                                         |
