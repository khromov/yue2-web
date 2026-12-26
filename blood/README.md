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

## On other GPUs

The Linux and Windows engine has shaders for GPUs like AMD's RDNA 3. On any other, `yue2` hands the song to the C++ engine
it was ported from, if that is there, and says so: NVIDIA's, Intel's and AMD's older ones run where ggml runs. The C++
engine is a program of its own, with the same models and
requests. To build it, with CMake, Ninja and what the port needs:

```sh
git submodule update --init vendor/Ruach_Studio
cmake -S vendor/Ruach_Studio/build -B ../yue2-ggml -G Ninja -DCMAKE_BUILD_TYPE=Release -DGGML_VULKAN=ON
cmake --build ../yue2-ggml --target yue-synth yue-plan
```

On Windows run these in Visual Studio's x64 Native Tools prompt. `-DGGML_CUDA=ON` in place of Vulkan is for NVIDIA's
CUDA. Then copy `yue-synth`, `yue-plan` and the `ggml` libraries beside them to a folder `ggml` beside `yue2`, or have
`YUE2_GGML` name their folder.

- `YUE2_ENGINE=ggml` has the C++ engine do everything, `own` never asks it, and `auto` is the default.
- It picks the GPU itself: `YUE2_GPU` does not reach it, but ggml's own variables do, such as `GGML_VK_VISIBLE_DEVICES`.
- It writes no `--timings`, and knows no `--fast-math`.

## For other programs

`yue2 engine` stays open and takes orders on stdin, a JSON value a line, and reports on stdout: whole songs, scores, music
alone and sound alone, with the model kept open between them (`worker/protocol.blood`). The server of the web app uses it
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
