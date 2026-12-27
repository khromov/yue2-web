# YuE2 in Blood

Lyrics to song on Apple GPUs, in a window or from the command line, and on Linux and Windows with Vulkan from the command line. A port of Ruach Studio's song engine from C++
to Blood, which drives Metal and Vulkan directly.

> Based on Ruach Studio by Viktor Zhuromskyy · https://github.com/igrbible/Ruach_Studio · GNU AGPL
> v3 or later

This is a modified version and not Ruach Studio itself: see [NOTICE.md](NOTICE.md).

## Use

Needs an Apple silicon Mac with macOS 15 or later, Blood 0.0.23 and Clang.

```sh
cd blood
blood pkg fetch
blood build cli2.main -o out/yue2
out/yue2 generate --model YuE2-3B-Q6_K.gguf --vae YuE2-Vae-F32.gguf --request song.json --out song.wav
out/yue2 plan     --model YuE2-3B-Q6_K.gguf --request song.json        # the score alone
```

- **Request:** the JSON Ruach Studio's `yue-synth` reads; there is an example in
  [tools/webgpu-gguf/e2e-request.json](../tools/webgpu-gguf/e2e-request.json). A `song.json` with
  everything needed to make the song again is written beside the WAV.
- **Models:** YuE2-3B and YuE2-RS-FTW-4.6B in Q8_0 or Q6_K, with m-a-p's decoder or Ruach's RS x3.
- **Shaders** are compiled when the program runs and looked for in `kernels/ggml` beside the
  executable, then in the current folder. `YUE2_KERNELS` names another place.

## On Linux

Needs a GPU like AMD's RDNA 3 with Mesa's driver, Blood 0.0.23, Clang, Bun, and the Vulkan headers, loader and
shader compiler (Debian and Ubuntu: `apt install libvulkan-dev glslc`; the `glslc` of Ubuntu 24.04 is too old, that of 26.04 will do).

```sh
cd blood
bun kernels/vulkan/build.ts
blood pkg fetch
blood build vkcli.main -o out/yue2
```

The command line is the same. The shaders are looked for in `kernels/vulkan/spirv` beside the executable or its
folder, then under the current folder; `YUE2_KERNELS` names another place.

Of several GPUs the engine opens the first that Vulkan lists, software renderers left out. `YUE2_GPU=1` opens
the second, and so on: `vulkaninfo --summary` shows the order. Mesa's `MESA_VK_DEVICE_SELECT=vendor:device`
changes which one is first.
[docs/VULKAN.md](docs/VULKAN.md) says what "exact" means there and how the engine works.

## On Windows

Needs 64-bit Windows 10 or 11, and a GPU with what the [Linux engine](#on-linux) needs: `yue2` names what is
missing if it is not one. Integrated Intel GPUs without matrix units do not do. To build:

- [Blood](https://github.com/anomalyco/blood/blob/HEAD/docs/windows-bootstrap.md) 0.0.23, and LLVM (`clang.exe` and
  `lld-link.exe` on `PATH`)
- Visual Studio's Build Tools with the C++ workload and a Windows SDK
- the [Vulkan SDK](https://vulkan.lunarg.com/sdk/home), with `VULKAN_SDK` naming its folder, and Bun

```powershell
cd blood
bun kernels/vulkan/build.ts
blood pkg fetch
blood build vkcli.main -o out/yue2.exe
```

`build.ts` also copies the SDK's headers and import library to `vulkan/sdk`, where the build looks for them. The
rest is as on Linux. [docs/VULKAN.md](docs/VULKAN.md#windows) says what was tested there.

## When the C++ engine takes over

On Linux and Windows `yue2` has shaders of its own for GPUs like AMD's RDNA 3 and 4. When it opens a model it tests them:
on the GPU at hand they must give the same bits as ggml's. Where they do not, or where the GPU lacks what they need, the
C++ engine that `yue2` was ported from does the work, and `yue2` says so: with a warning in the terminal, and in the studio
with a dialog. That is so on NVIDIA's and Intel's GPUs and AMD's older ones. It takes longer.

The C++ engine is in [a library of its own](#the-c-library).

- Songs, scores, and all that the studio asks for work on it: the networks are the C++ engine's, and the rest is the
  same code as ever.
- **Without it** a GPU that lacks something is refused. Where only the self-test failed, `yue2` goes on by itself, with
  a warning as well: ggml's shaders do the parts that differ, but for the decoder's snakes, which have no other shader and
  then round otherwise.
- `YUE2_ENGINE=ggml` has the C++ engine do everything, `own` never asks it and skips the test, and `auto` is the default.
- `YUE2_GPU` picks its GPU too, by the same number. Left out, ggml takes the one it thinks best. If it can use none, it
  works on the processor, and `yue2` warns of that. `YUE2_GGML_LOG=1` shows what it says.
- It has no fast mode: `--fast-math` changes nothing there.
- To see what happens when the test fails: `YUE2_SELF_TEST=fail`.

## Stems and notes

With the library `yue2-ggml` ([how to build it](#the-c-library)) the programs also listen to sounds:

```sh
yue2 split --model bs_roformer_sw_6stem-F16.gguf --audio song.f32 --out stems
yue2 hear  --audio voice.f32 --out pitch.f32
yue2 tools                                     # what this program can do, as JSON
```

- **`split`** takes a song apart into `vocals`, `drums`, `bass`, `guitar`, `piano` and `other`, which add up to it, with
  BS-RoFormer SW on the GPU. Sounds are plain 32-bit floats, planar stereo at 48 kHz. The network's file is
  [BSRoformer-SW-6Stem-GGUF](https://huggingface.co/studio409/BSRoformer-SW-6Stem-GGUF) (350 MB). On a Radeon 760M a song of
  3 minutes takes about 80 s.
- **`hear`** says how high a voice or an instrument is, one channel at 16 kHz: a value in Hz for every 256 samples, then
  as many for how sure each is. That is SwiftF0, which is in the library, on the processor: 30 s of sound take 0.4 s.
- `yue2-app` has the same three on a Mac, on Metal. That is written but **was never run there**.

## The C++ library

It is `yue2-ggml`, with ggml inside, for [stems and notes](#stems-and-notes) and for GPUs where Blood's own shaders
[do not do](#when-the-c-engine-takes-over). To build it, from the root of the repository, with CMake, a C++ compiler and
what the program itself needs:

```sh
git submodule update --init vendor/Ruach_Studio
bun blood/ggmlengine/build.ts
```

This puts it into `blood/out`, beside the program, where it is looked for; `YUE2_GGML` names another place. `--cuda` builds
it for NVIDIA's CUDA in place of Vulkan. On Debian and Ubuntu that is `apt install cmake g++ spirv-headers` besides, on a Mac
`brew install cmake`. It takes some minutes, and is needed once.

## For other programs

`yue2 engine` stays open and takes orders on stdin, a JSON value a line, and reports on stdout: whole songs, scores, music
alone and sound alone, and the stems of a sound, with the model kept open between them (`worker/protocol.blood`). The server of the web app uses it
([backend/README.md](../backend/README.md), `ENGINE=blood`), as it uses `yue2-app engine` on a Mac.

## The app

```sh
cd blood
blood pkg fetch
blood build app.main -o out/yue2-app
out/yue2-app
```

A window with the web app's features: write a song, watch it being made, and keep, play and export the
takes. It downloads the models it needs. [docs/APP.md](docs/APP.md) has the rest. `blood pkg fetch`
gets Blood's packages from GitHub, and is needed once.

## Two modes

By default a song has the same bytes as the C++ engine's on the same Mac. `--fast-math` allows other
float rounding, and nothing else: the same algorithm, solver and steps. It changes two stages:

- **Score:** the model checks up to 7 guessed tokens in one pass, on any GPU. Every token is still drawn
  by the seeded draw from the model's own numbers, so the score is the exact one unless rounding tips a
  draw.
- **Sound:** other kernels, on GPUs with matrix units (M5 on). They take 3 to 4 GB more memory. Other
  GPUs keep the exact ones.

## Tests

```sh
blood test                                   # in blood/
bun blood/parity/cpu.ts                      # the CPU side against the C++, from the repo root
bun blood/parity/parity.ts [--fast-math]     # the whole engine against the C++ (needs the models)
bun blood/parity/bench.ts --compare NAME     # timings, on an idle Mac
```

The design, the limits of fast mode and the rules for working on it are in
[docs/PORT.md](docs/PORT.md), and the suite in [parity/README.md](parity/README.md).
