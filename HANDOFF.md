# Handoff: the Blood port of the song engine

Written on 24 December 2026, about 02:00, for the next agent. Delete this file when it has served.

## The task, in the user's words

Port the yue2.cpp fork in `vendor/Ruach_Studio` to Blood and make generation as fast as possible: a
baseline, a straight port, then Blood-specific speed work. A test suite must prove that output is the
same; anything only nearly the same goes behind a flag (`--fast-math`). Review every big change.

Decided with the user:

- Blood owns everything, the GPU too: no ggml library. Scope: what the WebGPU engine here supports.
- `blood/` is AGPL with Ruach Studio's attribution; the rest of the repo stays MIT.
- Exact mode is the default. `--fast-math` may change float rounding only, never the solver, the steps
  or anything else that changes the song. Fewer steps and caching between steps were declined.
- **Timings count only on an idle Mac, one program at a time.**
- Reviews: Gemini Helium (`agy`), Opus and Kimi (`pi`), by the `review-battery` skill.
- Commit or push only when the user asks. On 24 December they did: it is all on the branch `blood-port`. A push
  to `main` deploys the site.

## Where it stands

The port is in `blood/`, on the branch `blood-port`, with the reference as a submodule in `vendor/`.

- **All winners of the night's timing are merged:** 32 MB of scratch in the decoder; `slim+sync1` as
  `kernels/fast/flash.metal`; `join=7` as `engine/step_joined.blood`, with a self-check at load that falls
  back to ggml's kernels and says so; `ahead=2` in `engine/ar.blood`. The losing variants were left out.
- **Checked on the final code:** 60 of 60 parity cases byte-identical in exact mode, 60 of 60 within the
  limits with `--fast-math`, 142 unit tests, the CPU suite, lint.
- **Reviewed** by Kimi (no findings) and Opus (one defect in the probes, fixed). Helium's run was cut off
  twice by a file permission; its drafts named two gaps in the self-checks, which are closed and tested.
- **Not timed:** whole songs. The Mac was busy.

**Fast mode has no music kernels of its own: the user decided so on 24 December.** They saved about 3% of the
music stage over exact mode's new way, and tipped about 4 draws in 100,000. Fast mode changes the score (guessed
tokens) and the sound stage only. Their sources are in the handoff folder below (`yue2-music`). The reviews
saw the code with them; taking them out was not reviewed again.

The CPU's nap before it listens for a step's end grows by at most 0.5 ms a step, unlike in what was timed.

## Next steps

1. **Whole songs are not timed yet, and the user put that on hold on 24 December.** When they ask for it, on an
   idle Mac: `bun blood/parity/bench.ts --candidate blood/out/yue2 --save NAME`, then with `--fast-math
   --no-reference`. Then rewrite the tables of `blood/docs/PERFORMANCE.md`.
2. Smaller things: joined products for 2 and 3 streams; `generate` ignores `YUE2_TRACE_FILE`; the exact path
   copies the score's cache rows before the music and drops them; shaders are read from disk, and embedding
   them would make the binary stand alone; 3B Q8_0, 4.6B Q6_K and GPUs before the M5 are untested.
3. `blood/parity/.cache/handoff/` (git-ignored) holds the candidates' sources, the night's logs and a 2.6 GB
   `music.bin`. It has served once the timings are in; ask the user before deleting it.

## Traps

- Build: `cd blood && blood build cli2.main -o out/yue2`. Copy `kernels/` with a binary you keep. Raise
  `FAST_VERSION` in `kernels/fast/version.h` and `engine/nar_fast.blood` together.
- One `blood` command at a time in a folder: a second one cancels the first. Tests time out (30 s) on an
  overloaded Mac.
- Blood: a nil from Objective-C traps unless the result is `Option`; integers trap on overflow, floats
  converted to integers saturate; private methods are private to their file.
- `clang` fuses `a + b * c` in the C++, and turns `sinf` with `cosf` into `__sincosf_stret`: exact CPU code
  must do the same. Metal's compiler: the order of a sum in a shader decides its bytes.
- Goldens are per machine and never committed. Models: `~/Documents/GitHub/yue2-models/Serveurperso/YuE2-GGUF/`
  (3B Q6_K and its decoder) and `vendor/Ruach_Studio/build/models/` (4.6B Q8_0 and RS x3).
- The user's other sessions, browser tests and a moving wallpaper disturb timings. Don't stop them: wait, or
  ask. A loop like `while pgrep -f name` finds itself and never ends.
