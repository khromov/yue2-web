# yue2 remote server

Makes songs for visitors whose own GPU can't: the page sends the request here, waits in a queue,
and follows the run with the same stages it shows for a local one. The server runs the app's own
pipeline and WebGPU engine (`src/lib/yue2`, `src/lib/engines/webgpu-gguf`), the same code and
kernels as the browser, with [Dawn](https://github.com/dawn-gpu/node-webgpu) (the `webgpu`
package) as `navigator.gpu`. Bun only.

```
page ──HTTP/SSE──▶ index.ts (Bun.serve: queue, PoW, CORS) ──IPC──▶ runner.ts (Dawn + engine)
```

The GPU work runs in a child process (`runner.ts`), one job at a time: Dawn crashes Bun when used
from a Worker thread, and a process of its own lets the server outlive a driver crash (it starts a
new one; the job running fails, the queue carries on).

## Run it

From the repository root:

```sh
bun run server:models   # download the allowed models into backend/models/ (16.7 GB), then exit
bun run server          # http://localhost:8787 (it downloads what is missing itself, too)
bun run dev:server      # the app (vite dev), offering this server: pick "Remote server" under Model
```

Or in `backend/`:

```sh
bun install
bun run selftest       # the engine's kernels on this GPU against the CPU: no model files needed
bun run fetch-models   # the model files, as server:models
bun run dev            # the server, restarted when its code changes
```

`fetch-models` downloads the files of `ALLOW_MODELS`, `ALLOW_DECODERS` and the tokenizer into
`MODELS_DIR`, resumes a partial one, checks the size of those already there, and exits non-zero
when one failed (run it again). It needs no GPU.

Any app run takes `?remote=http://localhost:8787` as well (a link may only name a server on this
machine). `ALLOW_MOCK=1 PREFETCH=0` runs the server for the mock engine (the app at `?mock`)
without the model files. A built site offers the server it was
built with: `VITE_REMOTE_SERVER=https://songs.example.com bun run build` (the deploy workflow
takes it from the repository variable `REMOTE_SERVER`).

The server logs the device it got at start: `GPU: …`, or a warning when WebGPU fell back to a
driver that runs on the CPU (no GPU visible: Docker on a Mac, or a container without
`--device /dev/dri`). `/healthz` says the same (`"cpu": true`). On a Mac, run it natively: Dawn
uses Metal there.

`bun run build` bundles `src/index.ts`, `src/runner.ts`, `src/selftest.ts` and
`src/fetch-models.ts` with the app's shared code into `dist/` (`Bun.build`, see `build.ts`);
`bun run start` runs the bundle. `webgpu`
stays a runtime dependency (a native addon).

`bun test` runs the unit tests and an end-to-end test of the server with the mock engine, driven
by the page's own client (it downloads the 2.5 MB tokenizer once, into `models/`).

## Docker (Linux, AMD GPU)

Build from the repository root (the server bundles `src/lib`):

```sh
docker build -f backend/Dockerfile -t yue2-server .
docker run --rm -v yue2-models:/models yue2-server bun dist/fetch-models.js   # models into the volume
docker run --device /dev/dri --group-add "$(getent group render | cut -d: -f3)" \
  -p 8787:8787 -v yue2-models:/models \
  -e CORS_ORIGINS=https://you.github.io yue2-server
docker run --device /dev/dri --group-add "$(getent group render | cut -d: -f3)" \
  yue2-server bun dist/selftest.js   # check the GPU first
```

The image has the Vulkan loader and Mesa's drivers (RADV for AMD). `/dev/dri` gives the container
the GPU, the render group lets its `bun` user open it. Model files go to the `/models` volume
(16.7 GB for every model, quantization and decoder; `ALLOW_MODELS=ftw-4.6b:Q6_K` with
`ALLOW_DECODERS=rs-x3-v1` is 4.6 GB), downloaded from Hugging Face at the first start; a folder
laid out as `<repo>/<path>` (a local mirror) can be mounted there instead.

Behind a reverse proxy, set `TRUST_PROXY=1` (the client IP is then the last `X-Forwarded-For`
entry: make the proxy set it, e.g. nginx `proxy_set_header X-Forwarded-For
$proxy_add_x_forwarded_for`), keep the server's own port off the internet (`HOST=127.0.0.1`, or
publish it only to the proxy), and let the event streams through unbuffered (nginx:
`proxy_buffering off`; the server sends `X-Accel-Buffering: no`). Use HTTPS: the site is served
over HTTPS and may not call an `http:` server.

## API

`src/lib/remote/protocol.ts` (shared with the page):

| Method | Path                   | What                                                         |
| ------ | ---------------------- | ------------------------------------------------------------ |
| GET    | `/api/info`            | the queue (`waiting`, `running`), models, decoders, GPU      |
| GET    | `/api/challenge`       | a proof-of-work puzzle                                       |
| POST   | `/api/jobs`            | queue a song or a score: `{ pow, kind, selection, request }` |
| GET    | `/api/jobs/:id/events` | server-sent events: queue place, the pipeline's events, end  |
| GET    | `/api/jobs/:id/audio`  | the finished WAV (24-bit, 48 kHz stereo)                     |
| DELETE | `/api/jobs/:id`        | cancel                                                       |
| GET    | `/healthz`             | `200` once the GPU process is up (`gpu`, `cpu`, the queue)   |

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
- **A bounded queue** (`MAX_QUEUE`), a 1 MB body, the app's own request validation, the models
  it runs, four event streams per job. A job's request is dropped once it is over; a failed or
  cancelled job is forgotten after a minute.
- **Nobody listening:** a queued or running job whose page has gone for `ABANDON_S` is cancelled
  (a closing page cancels at once).
- **Errors:** what a visitor reads of a failure has no internal URL or path of the server (the
  server's log has the whole error).

## Settings

All from the environment (Bun reads `.env`).

| Variable           | Default                | What                                                                                                                                                                |
| ------------------ | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`, `HOST`     | `8787`, `0.0.0.0`      | where to listen                                                                                                                                                     |
| `CORS_ORIGINS`     | `*`                    | origins that may use the API, comma-separated (e.g. the site's)                                                                                                     |
| `TRUST_PROXY`      | `0`                    | reverse proxies in front: the client IP is the `X-Forwarded-For` entry that many hops from the end (believed only from a peer on this machine or a private network) |
| `ALLOW_MODELS`     | `all`                  | `model:weights` pairs the server runs (the first of a model is its default); `all`: both models in Q6_K and Q8_0, Q6_K first                                        |
| `ALLOW_DECODERS`   | `all`                  | decoders it runs (the first is the default); `all`: `rs-x3-v1`, then `map-vae`                                                                                      |
| `ALLOW_MOCK`       | off                    | accept the mock engine (testing)                                                                                                                                    |
| `MAX_QUEUE`        | `20`                   | waiting jobs at most                                                                                                                                                |
| `MAX_DURATION_S`   | `480`                  | longest song (a longer one is held to it)                                                                                                                           |
| `MAX_STEPS`        | `200`                  | most sound steps (likewise)                                                                                                                                         |
| `MAX_SCORE_TOKENS` | `6144`                 | longest score the model may write, in tokens (likewise)                                                                                                             |
| `MAX_PLAN_RETRIES` | `2`                    | times a broken score is written again, at most (likewise)                                                                                                           |
| `POW_BITS`         | `18`                   | proof-of-work difficulty: 2^bits hashes a job                                                                                                                       |
| `POW_TTL_S`        | `300`                  | how long a challenge is valid                                                                                                                                       |
| `POW_SECRET`       | random per start       | HMAC key of the challenges (set it for several replicas)                                                                                                            |
| `MODELS_DIR`       | `./models`             | model files, as `<repo>/<path>`                                                                                                                                     |
| `MODELS_BASE`      | Hugging Face           | download from this mirror (`<base>/<repo>/<path>`) instead                                                                                                          |
| `PREFETCH`         | on                     | download the allowed model files at start, not at the first job                                                                                                     |
| `RESULTS_DIR`      | `$TMPDIR/yue2-results` | finished WAVs                                                                                                                                                       |
| `RESULT_TTL_S`     | `900`                  | how long a finished song stays downloadable                                                                                                                         |
| `ABANDON_S`        | `60`                   | cancel a job nobody has listened to for this long                                                                                                                   |
| `JOB_TIMEOUT_S`    | `2700`                 | stop a job running longer than this                                                                                                                                 |
| `DAWN_FLAGS`       | none                   | Dawn toggles, comma-separated (e.g. `backend=vulkan`)                                                                                                               |
