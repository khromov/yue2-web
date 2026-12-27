// SwiftF0 0.3.0 (https://github.com/lars76/swift-f0, MIT, copyright (c) 2025-2026 Lars Nieradzik): how high a voice or an
// instrument sounds, sixty times a second. The network is small enough for plain loops on the processor. Its numbers come
// from the file the web app has (static/studio/swift-f0), an ONNX model built into this library; what is done with them
// follows that model's graph.
#pragma once

#include "fourier.h"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <map>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

namespace f0 {

static constexpr int HOP = 256;     // samples of 16 kHz between two frames
static constexpr int ROWS = 128;    // of the picture the network sees, from low to high
static constexpr int PITCHES = 95;  // it chooses from

// ------------------------------------------------------------------------------------------------ the file

// As much of an ONNX file (protobuf) as its named arrays take.
struct Arrays {
    std::map<std::string, std::vector<float>>   floats;
    std::map<std::string, std::vector<int32_t>> ints;
    std::map<std::string, std::vector<double>>  doubles;

    struct Field {
        uint32_t        number, kind;
        uint64_t        value;
        const uint8_t * at;
    };
    static uint64_t varint(const uint8_t *& p, const uint8_t * end) {
        uint64_t v = 0;
        for (int shift = 0; p < end && shift < 64; shift += 7) {
            const uint8_t b = *p++;
            v |= (uint64_t) (b & 127) << shift;
            if (!(b & 128)) {
                return v;
            }
        }
        throw std::runtime_error("the note finder's network is damaged");
    }
    template <class Each> static void fields(const uint8_t * p, const uint8_t * end, Each && each) {
        while (p < end) {
            const uint64_t key = varint(p, end);
            Field          f{ (uint32_t) (key >> 3), (uint32_t) (key & 7), 0, nullptr };
            const size_t   left = (size_t) (end - p);
            if (f.kind == 0) {
                f.value = varint(p, end);
            } else if (f.kind == 2) {
                f.value = varint(p, end);
                if (f.value > (size_t) (end - p)) {
                    throw std::runtime_error("the note finder's network is cut short");
                }
                f.at = p;
                p += f.value;
            } else if ((f.kind == 1 && left >= 8) || (f.kind == 5 && left >= 4)) {
                p += f.kind == 1 ? 8 : 4;
            } else {
                throw std::runtime_error("the note finder's network is damaged");
            }
            each(f);
        }
    }
    template <class T> static std::vector<T> raw(const Field & f) {
        std::vector<T> out(f.value / sizeof(T));
        std::memcpy(out.data(), f.at, out.size() * sizeof(T));
        return out;
    }

    Arrays(const uint8_t * file, size_t size) {
        fields(file, file + size, [&](const Field & model) {
            if (model.number != 7 || model.kind != 2) {  // the graph
                return;
            }
            fields(model.at, model.at + model.value, [&](const Field & graph) {
                if (graph.number != 5 || graph.kind != 2) {  // an array
                    return;
                }
                std::string name;
                uint64_t    type = 0;
                Field       data{};
                fields(graph.at, graph.at + graph.value, [&](const Field & t) {
                    if (t.number == 2 && t.kind == 0) {
                        type = t.value;
                    } else if (t.number == 8 && t.kind == 2) {
                        name.assign((const char *) t.at, t.value);
                    } else if (t.number == 9 && t.kind == 2) {
                        data = t;
                    }
                });
                if (!data.at) {
                    return;
                }
                if (type == 1) {
                    floats[name] = raw<float>(data);
                } else if (type == 6) {
                    ints[name] = raw<int32_t>(data);
                } else if (type == 11) {
                    doubles[name] = raw<double>(data);
                }
            });
        });
    }
    template <class T> static const std::vector<T> & of(const std::map<std::string, std::vector<T>> & all, const char * name, size_t size) {
        const auto it = all.find(name);
        if (it == all.end() || it->second.size() != size) {
            throw std::runtime_error(std::string("the note finder's network is another one: ") + name);
        }
        return it->second;
    }
    const std::vector<float> & get(const char * name, size_t size) const { return of(floats, name, size); }
};

// ------------------------------------------------------------------------------------------------ the network

// A picture for each channel: [channel][row][frame].
struct Picture {
    int                channels, rows, frames;
    std::vector<float> v;
    Picture(int c, int r, int f) : channels(c), rows(r), frames(f), v((size_t) c * (size_t) r * (size_t) f) {}
    float *       line(int c, int r) { return v.data() + ((size_t) c * (size_t) rows + (size_t) r) * (size_t) frames; }
    const float * line(int c, int r) const { return v.data() + ((size_t) c * (size_t) rows + (size_t) r) * (size_t) frames; }
};

struct Convolution {
    int         out, in, high, wide;  // the kernel is `high` rows by `wide` frames
    int         apart, above, below;  // rows between two of the kernel's, and empty ones around the picture
    const char *weights, *bias;
};

static Picture convolve(const Arrays & net, const Convolution & k, const Picture & x, int threads) {
    const auto & w = net.get(k.weights, (size_t) (k.out * k.in * k.high * k.wide));
    const auto & b = net.get(k.bias, (size_t) k.out);
    Picture      y(k.out, x.rows + k.above + k.below - k.apart * (k.high - 1), x.frames);
    auto         work = [&](int first) {
        for (int job = first; job < k.out * y.rows; job += threads) {
            const int o = job / y.rows, r = job % y.rows;
            float *   to = y.line(o, r);
            std::fill(to, to + y.frames, b[(size_t) o]);
            for (int i = 0; i < k.in; i++) {
                for (int h = 0; h < k.high; h++) {
                    const int row = r - k.above + h * k.apart;
                    if (row < 0 || row >= x.rows) {
                        continue;
                    }
                    const float * from = x.line(i, row);
                    for (int c = 0; c < k.wide; c++) {
                        const float f    = w[(size_t) (((o * k.in + i) * k.high + h) * k.wide + c)];
                        const int   move = c - k.wide / 2;
                        const int   a = std::max(0, -move), z = std::min(y.frames, y.frames - move);
                        for (int t = a; t < z; t++) {
                            to[t] += f * from[t + move];
                        }
                    }
                }
            }
        }
    };
    std::vector<std::thread> hands;
    for (int t = 1; t < threads; t++) {
        hands.emplace_back(work, t);
    }
    work(0);
    for (auto & h : hands) {
        h.join();
    }
    return y;
}

static void rectify(Picture & x) {
    for (float & v : x.v) {
        v = std::max(v, 0.0f);
    }
}

// Two convolutions around a rectifier, added to what they were given.
static Picture step(const Arrays & net, const Convolution & one, const Convolution & two, const Picture & x, int threads) {
    Picture y = convolve(net, one, x, threads);
    rectify(y);
    y = convolve(net, two, y, threads);
    for (size_t i = 0; i < y.v.size(); i++) {
        y.v[i] = std::max(y.v[i] + x.v[i], 0.0f);
    }
    return y;
}

// One of the three pictures: spectra of windows of `size` samples, in rows that stand for equal steps of pitch.
struct Lens {
    int         size;
    const char *window, *places, *shares;
    size_t      count;
};

static void look(const Arrays & net, const Lens & lens, const float * audio, int64_t n, Picture & into, int channel) {
    const int                 bins   = lens.size / 2 + 1;
    const auto &              window = net.get(lens.window, (size_t) lens.size);
    const auto &              places = Arrays::of(net.ints, lens.places, lens.count);
    const auto &              shares = net.get(lens.shares, lens.count);
    Fourier                   fft((size_t) lens.size);
    std::vector<double>       re((size_t) lens.size), im((size_t) lens.size);
    std::vector<double>       size((size_t) bins), rows((size_t) ROWS);
    for (int f = 0; f < into.frames; f++) {
        const int64_t at = (int64_t) f * HOP - lens.size / 2;
        for (int i = 0; i < lens.size; i++) {
            const int64_t s = at + i;
            re[(size_t) i]  = s >= 0 && s < n ? (double) audio[s] * (double) window[(size_t) i] : 0.0;
            im[(size_t) i]  = 0;
        }
        fft.forward(re.data(), im.data());
        for (int k = 0; k < bins; k++) {
            size[(size_t) k] = std::sqrt(re[(size_t) k] * re[(size_t) k] + im[(size_t) k] * im[(size_t) k]);
        }
        std::fill(rows.begin(), rows.end(), 0.0);
        for (size_t i = 0; i < places.size(); i++) {
            rows[(size_t) (places[i] % ROWS)] += size[(size_t) (places[i] / ROWS)] * (double) shares[i];
        }
        for (int r = 0; r < ROWS; r++) {
            into.line(channel, r)[f] = (float) std::log(rows[(size_t) r] + 1e-8);
        }
    }
}

// How high (Hz) and how sure (0 to 1) for every frame of `n` samples at 16 kHz: frame i is about sample i x HOP.
inline void find(const Arrays & net, const float * audio, int64_t n, float lowest, float highest, std::vector<float> & hz, std::vector<float> & sure) {
    const int  frames  = (int) std::max<int64_t>(n / HOP, 1);
    const int  threads = std::max(1, std::min(8, (int) std::thread::hardware_concurrency() / 2));
    Picture    seen(3, ROWS, frames);
    const Lens lenses[3] = { { 1024, "v41", "v123", "v124", 1032 }, { 2048, "v161", "v241", "v242", 2036 }, { 512, "v262", "v342", "v343", 539 } };
    {
        std::vector<std::thread>        hands;
        std::vector<std::exception_ptr> wrong(3);
        for (int i = 0; i < 3; i++) {
            hands.emplace_back([&, i] {
                try {
                    look(net, lenses[i], audio, n, seen, i);
                } catch (...) {
                    wrong[(size_t) i] = std::current_exception();
                }
            });
        }
        for (auto & h : hands) {
            h.join();
        }
        for (const auto & w : wrong) {
            if (w) {
                std::rethrow_exception(w);
            }
        }
    }

    Picture x = convolve(net, { 12, 3, 3, 3, 1, 1, 1, "v353", "v354" }, seen, threads);
    rectify(x);
    x = step(net, { 12, 12, 7, 3, 1, 3, 3, "v357", "v358" }, { 12, 12, 7, 3, 1, 3, 3, "v361", "v362" }, x, threads);
    x = step(net, { 12, 12, 7, 1, 17, 51, 51, "v366", "v367" }, { 12, 12, 7, 1, 17, 51, 51, "v370", "v371" }, x, threads);
    x = step(net, { 12, 12, 5, 1, 27, 54, 54, "v375", "v376" }, { 12, 12, 5, 1, 27, 54, 54, "v379", "v380" }, x, threads);
    x = step(net, { 12, 12, 3, 1, 40, 40, 40, "v384", "v385" }, { 12, 12, 3, 1, 40, 40, 40, "v388", "v389" }, x, threads);
    x = step(net, { 12, 12, 3, 1, 48, 48, 48, "v393", "v394" }, { 12, 12, 3, 1, 48, 48, 48, "v397", "v398" }, x, threads);
    x = step(net, { 12, 12, 7, 3, 2, 6, 6, "v402", "v403" }, { 12, 12, 7, 3, 2, 6, 6, "v406", "v407" }, x, threads);

    // the lower three quarters of it hold the pitches
    Picture low(12, 96, frames);
    for (int c = 0; c < 12; c++) {
        std::copy(x.line(c, 0), x.line(c, 0) + 96 * (size_t) frames, low.line(c, 0));
    }
    Picture few = convolve(net, { 4, 12, 3, 3, 1, 1, 0, "v413", "v414" }, low, threads);
    rectify(few);
    const Picture votes = convolve(net, { 1, 4, 1, 1, 1, 0, 0, "v425", "v426" }, few, threads);
    const Picture peaks = convolve(net, { 4, 4, 5, 1, 1, 2, 2, "v417", "v418" }, few, threads);

    // how sure it is comes from the strongest rows and from how loud the frame is
    Picture hints(5, 1, frames);
    for (int c = 0; c < 4; c++) {
        float * to = hints.line(c, 0);
        std::copy(peaks.line(c, 0), peaks.line(c, 0) + frames, to);
        for (int r = 1; r < peaks.rows; r++) {
            for (int f = 0; f < frames; f++) {
                to[f] = std::max(to[f], peaks.line(c, r)[f]);
            }
        }
    }
    for (int f = 0; f < frames; f++) {
        double sum = 0;
        for (int i = 0; i < 3 * ROWS; i++) {
            sum += (double) seen.line(i / ROWS, i % ROWS)[f];
        }
        hints.line(4, 0)[f] = (float) (sum / (3 * ROWS));
    }
    Picture heard = convolve(net, { 16, 5, 1, 3, 1, 0, 0, "v430", "v431" }, hints, 1);
    rectify(heard);
    const Picture trust = convolve(net, { 1, 16, 1, 1, 1, 0, 0, "v434", "v435" }, heard, 1);

    const auto & pitches = net.get("v438", PITCHES);
    const auto & logs    = Arrays::of(net.doubles, "v455", PITCHES);
    hz.assign((size_t) frames, 0.0f);
    sure.assign((size_t) frames, 0.0f);
    for (int f = 0; f < frames; f++) {
        auto inside = [&](int p) { return pitches[(size_t) p] >= lowest && pitches[(size_t) p] <= highest; };
        auto vote   = [&](int p) { return votes.line(0, p)[f]; };
        int  best = -1, any = 0;
        for (int p = 0; p < PITCHES; p++) {
            if (inside(p) && (best < 0 || vote(p) > vote(best))) {
                best = p;
            }
            if (vote(p) > vote(any)) {
                any = p;
            }
        }
        if (best < 0) {
            continue;
        }
        // between two pitches: by the votes of the neighbours
        double sum = 0, at = 0;
        for (int p = std::max(0, best - 1); p <= std::min(PITCHES - 1, best + 1); p++) {
            if (inside(p)) {
                const double e = std::exp((double) vote(p) - (double) vote(best));
                sum += e;
                at += e * logs[(size_t) p];
            }
        }
        hz[(size_t) f]   = (float) std::exp(at / sum);
        sure[(size_t) f] = inside(any) ? 1.0f / (1.0f + std::exp(-trust.line(0, 0)[f])) : 0.0f;
    }
}

}  // namespace f0
