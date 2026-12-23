# AGENTS.md

This file provides guidance to AI coding agents (Claude Code and others) when working with code in
this repository.

YuE2 lyrics-to-song generation in the browser on WebGPU: a SvelteKit 3 / Svelte 5 site,
prerendered and served by Bun (adapter-bun, deployed to CapRover), plus the cloud: a Bun backend
(`backend/`) on a GPU host that runs the same pipeline for visitors without a GPU. The backend
listens on no port: it connects to the site, which relays its visitors' requests to it.

## Commands

Bun 1.4+ runs everything. `bunfig.toml` sets `[run] bun = true`, so `bun run <script>` runs vite,
vitest, eslint and playwright on Bun, not Node. Don't use npm, pnpm or yarn.

```sh
bun install
bun run dev                                  # vite dev server
bun run check                                # svelte-check, plus the service worker's own tsc project
bun run lint                                 # prettier --check . && eslint .
bun run format                               # prettier --write .
bun run test:unit --run                      # vitest: every src/**/*.spec.ts, node environment
bun run test:unit --run src/lib/yue2/sampling.spec.ts   # one file
bun run test:unit --run -t "<test name>"     # one test by name
bun run playwright test                      # e2e, as CI runs it (test:e2e also runs `playwright install`)
bun run playwright test e2e/mock-flow.e2e.ts # one e2e file
bun run build                                # the site into build/ (a Bun server: `bun ./build`)
bun run preview                              # that build on :4173, taking a local backend
```

CI (`.github/workflows/deploy.yml`) runs check, lint, unit tests, playwright (chromium and
firefox), a separate job for `backend/`, and builds and tries the site's image (`Dockerfile`). A
push to `main` also pushes the image to GHCR and deploys it to CapRover.

- Some unit tests fetch the 2.5 MB tokenizer from Hugging Face once, into
  `node_modules/.cache/yue2/` (`QWEN_TIKTOKEN` points at a local copy instead).
- Playwright's `webServer` builds the production site once and serves it twice: on 4173 with the
  cloud offline (no backend can connect), and on 4175 for `e2e/remote.e2e.ts`, whose stand-in
  backend connects to it through the real tunnel. Even one e2e file costs a build, and those ports
  must be free.
- e2e tests run the mock engine (`/?mock`), find controls by their English names (locale `en-US`),
  and must `await started(page)` (`e2e/started.ts`) first: the page is prerendered, and its
  controls do nothing until the app sets `<html data-ready>`.
- `tools/webgpu-gguf/webgpu-gguf.e2e.ts` also matches the e2e glob. It validates the real engine
  against yue2.cpp in Chrome and skips itself unless a local model mirror is up on :8090.

Backend (`backend/` is a Bun project of its own: package, lockfile, tsconfig):

```sh
cd backend && bun install
bun run typecheck            # bun check (the root eslint lints backend/ without type information)
bun test                     # unit tests, and the backend end to end through the site's relay (mock engine)
bun test test/jobs.test.ts   # one file
bun run selftest             # the engine's kernels on this GPU against the CPU, no model files
```

From the root: `bun run dev` (the site) and `bun run server` (the backend under its supervisor,
connecting to http://localhost:5173; `SITE_URL=http://localhost:4173` for `bun run preview`), and
`bun run server:models` (all models, 16.7 GB, into `backend/models/`). A site on this machine and
the backend agree on the key `local` by themselves. `ALLOW_MOCK=1 PREFETCH=0 bun run server` with
the app at `?mock` runs the whole cloud flow with no models and no GPU. Backend settings are
environment variables, listed in `backend/README.md`; the site's own are `BACKEND_TOKEN` (`src/env.ts`)
and adapter-bun's.

URL switches for any app run:

- `?mock`: the stand-in engine (sine tones, no GPU, no download).
- `?models=http://localhost:8090`: a local model mirror laid out as `<repo>/<path>`, served with
  CORS and Range. Files are then read by Range requests and never cached in OPFS: use it instead of
  filling the browser with multi-GB downloads.

## Architecture

### One pipeline, interchangeable engines

`src/lib/yue2/` holds everything that is not a forward pass, ported from yue2.cpp: tokenizer,
prompt assembly, sampling (the Philox draw), classifier-free guidance, the noise RNG, the ODE
solvers and the stage orchestration (`pipeline.ts`). An engine only implements `YuE2Backend`
(`src/lib/yue2/backend.ts`): weights, the KV cache, and the forward passes of the AR tower, the
NAR (sound) tower and the VAE decoder. So both engines run the identical algorithm, and a difference
between them is a difference of the backend. `docs/ENGINE_CONTRACT.md` is the spec, with the exact
math and pointers into yue2.cpp: read it before changing an engine or the pipeline.

Engines are registered in `src/lib/engines/index.ts`. Each has a `descriptor.ts` (static info,
available before load) that lazily `import()`s its implementation, so engines stay out of each
other's bundles:

- `webgpu-gguf` (default): hand-written WGSL kernels (`kernels.ts`) over the official GGUF files.
- `onnx-webgpu`: onnxruntime-web over ONNX exports made by `tools/onnx/` (Python, uv).
- `mock`: sine tones; for UI tests and the server's tests.

Stages: tokenizer, load AR, score (ABC), music tokens, load NAR, sound (flow matching), load VAE,
decode. The pipeline reports them as `PipelineEvent`s, which drive the run panel.

### Threads and processes

- Local run: the page's `EngineClient` (`src/lib/yue2/client.ts`) talks to a Web Worker
  (`src/lib/yue2/worker.ts`, which defines the message protocol) that owns the GPU device, the
  backend and the pipeline.
- Cloud run: `src/lib/remote/client.ts` talks HTTP and SSE to the site's own `/api`, with a proof
  of work per job. `src/lib/remote/protocol.ts` is shared by the page and the backend. It emits the
  same `PipelineEvent`s, so the UI shows a cloud run like a local one. The page follows
  `/api/status` (server-sent events) to grey out Cloud while no backend is connected.
- The site relays `/api` to the backend (`src/lib/server/relay.ts`, no SvelteKit in it; the routes
  are `src/routes/api` and `src/routes/tunnel`), adding who is asking (`src/lib/server/ip.ts`). The
  tunnel (`src/lib/remote/tunnel.ts`): the backend holds an SSE stream open to `GET /tunnel` (the
  site's `hello` with its commit, then the visitors' requests) and POSTs the answers back
  (`src/lib/remote/tunnel-client.ts`). The site keeps no job: a dropped tunnel only cuts the
  streams, which the pages reconnect.
- `backend/src/index.ts` connects out and answers with `api.ts` (queue, proof of work, per-visitor
  limits), which hands jobs to `runner-host.ts`, which runs them one at a time in a child process
  (`runner.ts`): the app's own pipeline and `webgpu-gguf` engine on Dawn (the `webgpu` package) as
  `navigator.gpu`. It is a process, not a Worker, because Dawn crashes Bun from a Worker thread, and
  so the backend outlives a driver crash. `update.ts` brings the backend's git checkout to the
  site's commit when the site runs a newer one, and `supervise.ts` starts it again.
- The backend imports `../../src/lib/...` directly. A change under `src/lib/yue2`,
  `src/lib/engines/webgpu-gguf` or `src/lib/remote` must also pass the backend's typecheck and
  tests.

### App and UI

- `src/lib/ui/app.svelte.ts`: the one app state and its actions, shared by the components (runs,
  takes, settings, local or remote).
- Persistence: settings in localStorage (`yue2.settings.v1`, `ui/settings.ts`), takes in IndexedDB
  (`ui/takes-db.ts`), model files in OPFS (`yue2/storage.ts`: resumable downloads, a Web Lock per
  file).
- Svelte 5 runes mode is forced for every project file (`vite.config.ts`).
- The main page is prerendered with SSR, in English with the default settings; it hydrates, then
  applies the visitor's language and saved settings. `/dev/*` pages are client-only:
  `/dev/webgpu-gguf` and `/dev/onnx` are validation and benchmark pages that do nothing unless
  served from localhost.
- `src/service-worker/` has its own tsconfig (excluded from the root one). It caches only the
  build's own files, never model weights; its routing (`routing.ts`) is unit-tested.

### i18n

`src/lib/i18n/`: `en.ts` is the source of the keys and their parameters. `sv.ts` and `uk.ts` are
typed against it (a missing or extra key is a type error), and `dictionaries.spec.ts` checks
placeholders, markup and plural forms. Text written by modules outside the UI (model descriptions,
presets, solver names, engine descriptors, request validation, the pipeline's stage lines) stays in
English in those modules and is translated through the `EXTERNAL_TEXTS` catalog in `external.ts`,
keyed by the English text: changing such a string means updating `external.ts` and the Swedish and
Ukrainian external catalogs too (`external.spec.ts` checks the coverage). Style tags, section tags,
examples and scores stay in English in every language, because the model reads them.

## Conventions

- Prettier: tabs, single quotes, no trailing commas, width 100. It also checks Markdown.
- UI work follows `docs/DESIGN.md` ("Night Session"), especially its Restraint section: the one
  lime colour means live, go or chosen, nothing else; an LED, badge or animation only for a state
  that changes; simple mode names nothing a person can't act on (no engines, quants, tokens,
  seeds); mono type for data only; no emoji; every text colour at least 4.5:1.
- Engine performance: `docs/PERFORMANCE.md` and `PERF_IMPROVEMENT_OPPORTUNITIES.md`. A change that
  must not move a bit is proven with `tools/webgpu-gguf/run-validate.mjs --save-outputs` on the old
  commit and `--compare-outputs` on the new one. A change to float rounding goes behind fast mode
  and must meet the yue2.cpp tolerances in `docs/ENGINE_CONTRACT.md`.
- Commit subjects name the area, then what changed: `Remote server: …`, `webgpu-gguf: …`.

## backend/AGENTS.md

`backend/AGENTS.md` holds the Bun conventions for `backend/` (Bun APIs over npm packages,
`bun test`, `bun check`). It is Bun's project template, and its Frontend section (HTML imports with
`Bun.serve()`, "don't use vite") applies only there: the app at the root is Vite and SvelteKit,
tested with vitest.

@backend/AGENTS.md
