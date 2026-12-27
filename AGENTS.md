# AGENTS.md

This file provides guidance to AI coding agents (Claude Code and others) when working with code in
this repository.

YuE2 lyrics-to-song generation in the browser on WebGPU: a SvelteKit 3 / Svelte 5 static site
(GitHub Pages) with two pages, the studio (a music editor, at `/`) and Quick song (style and lyrics in,
a song out, at `/quick`), plus an optional server (`backend/`, in Blood) that makes the songs with the
Blood engine (`blood/`) for visitors without a GPU, or on a person's own machine. Songs are made there or in the browser,
nowhere else.

## Commands

Bun 1.4+ runs the web app's tools; the server needs none of it. `bunfig.toml` sets `[run] bun = true`, so `bun run <script>` runs vite,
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
bun run build                                # static site into build/ (Pages: BASE_PATH=/yue2-web)
```

CI (`.github/workflows/ci.yml`) runs check, lint, unit tests, playwright (chromium and firefox) and
build, and a separate job that builds and tests `backend/` with Blood. A push to `main` deploys to GitHub Pages (`deploy.yml`).

- Some unit tests fetch the 2.5 MB tokenizer from Hugging Face once, into
  `node_modules/.cache/yue2/` (`QWEN_TIKTOKEN` points at a local copy instead).
- Playwright's `webServer` builds the production site twice and serves it on 4173 (root) and 4174
  (under `/yue2-web`, as Pages serves it), so even one e2e file costs two builds, and those ports
  must be free.
- e2e tests run the mock engine (`/?mock`, `/quick?mock`), find controls by their English names (locale
  `en-US`), and must `await started(page)` (`e2e/started.ts`) first: the page is prerendered, and its
  controls do nothing until the app sets `<html data-ready>`. The studio's are `e2e/studio-*.e2e.ts`;
  `e2e/studio.ts` has what they share (`openStudio`, `makeSong`, files to bring in, a microphone that
  hums). To try one quickly, point a config of your own without `webServer` at a running dev server.
- `SPLITTER_MODELS=/path/to/mirror bun run test:unit --run src/lib/studio/separation/real.spec.ts` runs the
  stem splitters' real files, laid out as for `?models=`; without it that spec skips itself.
- `tools/webgpu-gguf/webgpu-gguf.e2e.ts` also matches the e2e glob. It validates the real engine
  against yue2.cpp in Chrome and skips itself unless a local model mirror is up on :8090.

Backend (`backend/` is a Blood package; it needs Blood 0.0.23 and Clang on `PATH`):

```sh
cd backend && blood pkg fetch
blood check && blood lint
blood test                             # its parts, and the answers it is held to (src/goldens)
blood test src/jobs_tests.blood        # one file
blood build server.main -o out/yue2-server
bun run test:server                    # from the root: builds it, then drives it with the page's own clients (backend/test)
bunx vitest --run --config backend/vitest.config.ts site   # from the root: one of those files, without building
```

From the root: `bun run server` (http://localhost:8787), `bun run server:models` (all models,
18 GB, into `backend/models/`) and `bun run dev:server` (the app, offering that server). The server needs the engine's
program (`blood/README.md`). Its settings are environment variables, listed in `backend/README.md`. The remote flow
without models and a GPU: `backend/test/fixtures/servers.ts` starts the server on a stand-in for the engine.

URL switches for any app run:

- `?mock`: the stand-in engine (sine tones, no GPU, no models), and in the studio a stand-in splitter and
  note finder.
- `?models=http://localhost:8090`: a local model mirror laid out as `<repo>/<path>`, served with
  CORS and Range. Files are then read by Range requests and never cached in OPFS: use it instead of
  filling the browser with multi-GB downloads.
- `?remote=http://localhost:8787`: a remote server (only one on this machine).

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

The studio asks an engine for more than a whole song: `yue2/edit.ts` writes music that goes on from kept
tokens and paints a window of a song, on the same `YuE2Backend`; `yue2/edit-types.ts` is that contract.

### The studio

`docs/STUDIO.md` is its spec: what was decided and measured, how a song becomes clips, the state, the
tabs. Read it before changing anything under `src/lib/studio/`:

- `model.ts`: the project, plain data. A field added there is a type error in `store/parse.ts` until it is
  read too.
- `theory/`, `lyrics/`, `make/`, `analysis/`, `separation/`, `audio/`, `store/`, `engine/`: plain TypeScript
  with specs, no Svelte. `make/` has the recipes: from sections to jobs and from results to clips.
- `state/`: one object, `studio` (`state/studio.svelte.ts`), that the shell and the tabs talk to. Edits go
  through `studio.edits.*` (undo, autosave, one tab that writes), never into `studio.project`.
- `ui/`: `Studio.svelte` and `shell/` (the frame), a folder for each tab, `kit/` (controls and tokens, shown
  at `/dev/kit`), `shared/` (what several tabs use: names, jobs in words, the piano roll, files coming in).
- `i18n/`: its texts, one file per part with the three languages side by side (`defineTexts`).

`src/` is MIT: `vendor/` (AGPL) is read for ideas and measured facts, never copied or ported into it.

### Threads and processes

- Local run: the page's `EngineClient` (`src/lib/yue2/client.ts`) talks to a Web Worker
  (`src/lib/yue2/worker.ts`, which defines the message protocol) that owns the GPU device, the
  backend and the pipeline.
- Remote run: `src/lib/remote/client.ts` talks HTTP and SSE to `backend/`, with a proof of work per
  job. `src/lib/remote/protocol.ts` is that API. It emits the same `PipelineEvent`s, so
  the UI shows a remote run like a local one.
- `backend/src/api.blood` answers on one thread (`main.blood` starts the others); the queue is `jobs.blood`. The thread in
  `engine.blood` takes one job after the other and gives it to a child process, the Blood engine (`yue2-app engine` or
  `yue2 engine`), in JSON lines (`order.blood`). It is a process so that the server outlives a driver crash, and because the
  engine is AGPL and the server MIT: nothing of `blood/` goes into `backend/`.
- The server can't import the page's TypeScript, so three things are there twice, and specs hold the two to each other: the
  model files (`catalog.spec.ts`), the rules a job is checked by (`goldens.spec.ts`: `validateRequest`,
  `validateMusicJob`, `validateRenderJob`), and how a song is finished (`yue2/wav.ts`, `backend/src/song.blood`; `blood test`).
  Change both sides.

### App and UI

- `src/lib/ui/app.svelte.ts`: the one app state of Quick song and its actions, shared by its components
  (runs, takes, settings, local or remote).
- Both pages use one engine client and one GPU: `src/lib/ui/engine-client.ts` hands it from one to the
  other, a job at a time.
- Persistence of Quick song: settings in localStorage (`yue2.settings.v1`, `ui/settings.ts`), takes in
  IndexedDB (`ui/takes-db.ts`). Of the studio: `yue2.studio.settings`, IndexedDB `yue2-studio`, sounds in
  OPFS (`studio/store/`). Model files, for both, in OPFS (`yue2/storage.ts`: resumable downloads, a Web
  Lock per file).
- Svelte 5 runes mode is forced for every project file (`vite.config.ts`).
- `/quick` is prerendered with SSR, in English with the default settings; it hydrates, then applies the
  visitor's language and saved settings. What is prerendered at `/` is a page about the studio, for
  crawlers and for people without JavaScript; for everybody else it is held hidden until the studio, which
  is client-only, has taken its place (`src/app.html`, `src/routes/+page.svelte`). Share links from before
  the studio (`/#song=…`) go on to `/quick` (`src/routes/forward.ts`). Anything the studio imports must
  survive SSR: no `window`, `navigator` or `AudioContext` at import time. `/dev/*` pages are client-only:
  `/dev/webgpu-gguf` and `/dev/onnx` are validation and benchmark pages that do nothing unless served
  from localhost, `/dev/kit` shows the studio's controls.
- `src/service-worker/` has its own tsconfig (excluded from the root one). It caches only the
  build's own files, never model weights; its routing (`routing.ts`) is unit-tested.

### i18n

`src/lib/i18n/`: `en.ts` is the source of the keys and their parameters. `sv.ts` and `uk.ts` are
typed against it (a missing or extra key is a type error), and `dictionaries.spec.ts` checks
placeholders, markup and plural forms. Text written by modules outside the UI (model descriptions,
presets, solver names, engine descriptors, request validation, the pipeline's stage lines) stays in
English in those modules and is translated through the `EXTERNAL_TEXTS` catalog in `external.ts`,
keyed by the English text: changing such a string means updating `external.ts` and the Swedish and
Ukrainian external catalogs too (`external.spec.ts` checks the coverage). The studio's own texts are in
`src/lib/studio/i18n/` and `src/lib/studio/state/texts.ts`, loaded with it. Style tags, section tags,
examples and scores stay in English in every language, because the model reads them.

## Conventions

- Prettier: tabs, single quotes, no trailing commas, width 100. It also checks Markdown.
- UI work follows `docs/DESIGN.md` ("Night Session"), especially its Restraint section: the one
  lime colour means live, go or chosen, nothing else; in the studio a stem's colour marks that instrument
  and nothing else, and coral is recording; an LED, badge or animation only for a state
  that changes; simple mode, and the studio outside its Settings, name nothing a person can't act on (no
  engines, quants, tokens, seeds); mono type for data only; no emoji; every text colour at least 4.5:1.
- Engine performance: `docs/PERFORMANCE.md` and `PERF_IMPROVEMENT_OPPORTUNITIES.md`. A change that
  must not move a bit is proven with `tools/webgpu-gguf/run-validate.mjs --save-outputs` on the old
  commit and `--compare-outputs` on the new one. A change to float rounding goes behind fast mode
  and must meet the yue2.cpp tolerances in `docs/ENGINE_CONTRACT.md`.
- Commit subjects name the area, then what changed: `Remote server: …`, `webgpu-gguf: …`.
