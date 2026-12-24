# Performance

Measured on 23 December 2026 on an M5 Pro (20 GPU cores, 64 GB, macOS 27.3.1), one program at a time,
with the suite's idle check on. Seconds are medians. Take new numbers only on an idle Mac
(`bun blood/parity/bench.ts`): timings on a shared GPU are not valid.

## Whole songs

| Song                   | C++  | Blood, exact | Blood, `--fast-math` |
| ---------------------- | ---- | ------------ | -------------------- |
| 60 s, 3B               | 66.6 | 63.4 (1.05x) | 40.9 (1.63x)         |
| 60 s, 4.6B             | 91.5 | 87.7 (1.04x) | 58.5 (1.56x)         |
| 180 s, 3B, projected   | 376  | 327 (1.15x)  | 149 (2.52x)          |
| 180 s, 4.6B, projected | 396  | 379 (1.05x)  | 211 (1.88x)          |
| 10 s, 3B, busier Mac   | 14.0 | 12.0 (1.16x) | 8.3 (1.68x)          |
| 10 s, 4.6B, busier Mac | 21.7 | 17.6 (1.23x) | 11.9 (1.82x)         |

The 180 s songs time a few solver steps and project the rest; the 3B row is one run each.

## The 60 s song by stage, in seconds (C++ / exact / fast)

| Stage  | 3B                    | 4.6B                  |
| ------ | --------------------- | --------------------- |
| load   | 0.60 / 0.16 / 0.17    | 0.95 / 0.24 / 0.26    |
| score  | 12.71 / 12.53 / 7.10  | 14.69 / 14.60 / 8.75  |
| music  | 10.85 / 10.88 / 10.96 | 16.14 / 16.20 / 16.47 |
| sound  | 37.96 / 36.20 / 18.94 | 50.63 / 49.03 / 25.32 |
| decode | 4.24 / 3.49 / 3.55    | 8.85 / 7.41 / 7.53    |

## What the parts cost

- **Several rows in one music forward:** 2 rows cost 1.20 times one (3B), 8 rows 1.36 times. That is why
  checking guessed score tokens pays.
- **Attention of the sound stage**, one layer: at 60 s, 4.0 ms with `kernels/fast/flash.metal`, 11.2 with
  the kernel ggml uses for most songs, 5.8 with its matrix-unit kernel. At 180 s: 38.3, 81.5 and 40.2, so
  most of the advantage over the matrix-unit kernel is gone there.
- **Weight products:** 30 to 32 TFLOPS with half operands, 7.9 with float32 activations.
- **Decoder scratch:** 48 and 200 MB are equally fast, 1,000 MB is 2% slower.

## Where a fast song's time goes now

| Song        | score | music | sound | decode |
| ----------- | ----- | ----- | ----- | ------ |
| 60 s, 3B    | 17%   | 27%   | 46%   | 9%     |
| 60 s, 4.6B  | 15%   | 28%   | 43%   | 13%    |
| 180 s, 3B   | 5%    | 25%   | 63%   | 7%     |
| 180 s, 4.6B | 4%    | 26%   | 59%   | 11%    |

## Since those tables (24 December)

The tables above are from before these changes. Whole songs have not been timed with them yet. The ratios
are of single parts against the code of the tables, both run in turns; except for the decoder's, the Mac was
in use, so take them as good to a few hundredths.

| Part                                                 | Mode | Time against before                 |
| ---------------------------------------------------- | ---- | ----------------------------------- |
| decoder without im2col, 32 MB of scratch             | both | 0.20 (m-a-p's), 0.19 (RS x3)        |
| music: joined kernels, next step encoded ahead       | both | 0.90 to 0.95                        |
| sound: 64 keys at a time, in step, queries in memory | fast | 0.88 to 0.91 at 60 s, 0.83 at 180 s |

- **Kernels of fast mode's own for the music** were tried and taken out: about 3% of the music stage (-2 to 6%)
  over what exact mode does now, for a draw that tips now and then ([PORT.md](PORT.md)).
- **Several streams** still make two dispatches of each product and its sum: the joined products take one row.
- **The chip slows down** under steady load. `bench.ts` prints the GPU's clock state with the times.
