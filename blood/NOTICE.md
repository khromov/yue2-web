# Notice

Based on Ruach Studio by Viktor Zhuromskyy · https://github.com/igrbible/Ruach_Studio · GNU AGPL v3 or later

This folder is a **modified version**: a port of Ruach Studio 2.2.1's song engine (`build/`, itself a
fork of yue2.cpp) from C++ to Blood, made for yue2-web in December 2026. It is not Ruach Studio, and
Viktor Zhuromskyy has neither made nor endorsed it.

Everything in `blood/` is under the GNU Affero General Public License, version 3 or later
([LICENSE](LICENSE)), with Ruach Studio's additional terms under its section 7
([LICENSE-ADDITIONAL-TERMS.md](LICENSE-ADDITIONAL-TERMS.md)). The rest of yue2-web stays under its own
MIT licence.

It includes or is derived from:

- **Ruach Studio**, Copyright 2026 Viktor Zhuromskyy, GNU AGPL v3 or later with the additional terms
  above (https://github.com/igrbible/Ruach_Studio).
- **yue2.cpp**, copyright (c) 2023-2026 The yue2.cpp authors, MIT
  (https://github.com/ServeurpersoCom/yue2.cpp).
- **ggml**, copyright (c) 2023-2026 The ggml authors, MIT: the Metal shaders in
  [kernels/ggml](kernels/ggml) and the Vulkan shaders in [kernels/vulkan/ggml](kernels/vulkan/ggml),
  unmodified, with their licences ([Metal](kernels/ggml/LICENSE), [Vulkan](kernels/vulkan/ggml/LICENSE)). The
  shaders in `kernels/fast` and `kernels/vulkan/own` follow them number for number.
- The library `yue2-ggml`, if you build it ([ggmlengine](ggmlengine)), has Ruach Studio's engine and ggml themselves inside,
  unmodified, from `vendor/Ruach_Studio`. It also has:
  - a splitter whose network ([roformer.h](ggmlengine/lib/roformer.h)) follows **BSRoformer.cpp**, copyright (c) 2026
    chenmozhijin, MIT (https://github.com/chenmozhijin/BSRoformer.cpp). Its weights, BS-RoFormer SW, are not included: their
    authors state no licence for them;
  - **SwiftF0**, copyright (c) 2025-2026 Lars Nieradzik, MIT (https://github.com/lars76/swift-f0): the network's file, unmodified,
    from [static/studio/swift-f0](../static/studio/swift-f0), with its licence there.
- **LAME** 3.100, copyright (c) 1999-2017 Mark Taylor and the others its files name, GNU Library General Public License v2 or
  later (https://lame.sourceforge.io): the encoder's source in [lame/csrc](lame/csrc), unmodified, with
  its [licence](lame/csrc/COPYING). `config.h` there is ours.
- **Unbounded**, copyright 2022 The Unbounded Project Authors, and **Doto**, copyright 2024 The Doto
  Project Authors, both SIL Open Font License 1.1: one weight of each in
  [app/assets/fonts](app/assets/fonts), with their licences.
