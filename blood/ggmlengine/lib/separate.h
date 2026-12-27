// A mix into its stems: everything around the network. The same steps with the same numbers as the web app's own splitter
// (src/lib/studio/separation: separate.ts, resample.ts, stft.ts, overlap.ts), so that a song split here sounds as one split
// in the browser.
//
// The network runs at 44.1 kHz. What it does not see, above about 20 kHz, and what it leaves over goes to the stem `other`,
// which is the mix without all the rest: so the stems always add up to the mix.
#pragma once

#include "fourier.h"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <functional>
#include <future>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

namespace split {

// -------------------------------------------------------------------------------------- 48 kHz to 44.1 kHz and back

// A windowed sinc, one set of weights for each place an output sample can have between two input samples.
struct Filter {
    int64_t            up, down, half;
    std::vector<float> weights;

    static double bessel0(double x) {
        double sum = 1, term = 1;
        for (int k = 1; term > sum * 1e-17; k++) {
            term *= (x / (2.0 * k)) * (x / (2.0 * k));
            sum += term;
        }
        return sum;
    }

    Filter(int64_t up_, int64_t down_, int64_t half_, double cutoff, double beta = 9) : up(up_), down(down_), half(half_), weights((size_t) (up_ * 2 * half_)) {
        std::vector<double> row((size_t) (2 * half));
        const double        edge = bessel0(beta);
        for (int64_t phase = 0; phase < up; phase++) {
            double sum = 0;
            for (int64_t i = 0; i < 2 * half; i++) {
                const double t    = (double) (i - half + 1) - (double) phase / (double) up;
                const double x    = 2 * 3.14159265358979323846 * cutoff * t;
                const double sinc = x == 0 ? 1 : std::sin(x) / x;
                const double r    = t / (double) half;
                const double w    = std::fabs(t) >= (double) half ? 0 : bessel0(beta * std::sqrt(1 - r * r)) / edge;
                row[(size_t) i]   = sinc * w;
                sum += row[(size_t) i];
            }
            for (int64_t i = 0; i < 2 * half; i++) {
                weights[(size_t) (phase * 2 * half + i)] = (float) (row[(size_t) i] / sum);
            }
        }
    }

    int64_t length(int64_t n) const { return (n * up + down - 1) / down; }

    // Fills out[0 .. count) with the output samples number `from` and on. in[0] is the input sample number `start`, of `have`;
    // what is not held counts as silence.
    void into(const float * in, int64_t start, int64_t have, float * out, int64_t from, int64_t count) const {
        const int64_t taps = 2 * half, position = from * down;
        int64_t       whole = position >= 0 ? position / up : -((-position + up - 1) / up), phase = position - whole * up;
        for (int64_t m = 0; m < count; m++) {
            const int64_t first = whole - half + 1 - start, a = std::max<int64_t>(0, -first), b = std::min(taps, have - first);
            const float * w = weights.data() + phase * taps;
            double        sum = 0;
            for (int64_t i = a; i < b; i++) {
                sum += (double) w[i] * (double) in[first + i];
            }
            out[m] = (float) sum;
            phase += down;
            while (phase >= up) {
                phase -= up;
                whole++;
            }
        }
    }
};

inline const Filter & to_net() {
    static const Filter f(147, 160, 64, 21000.0 / 48000.0);
    return f;
}
inline const Filter & from_net() {
    static const Filter f(160, 147, 32, 22050.0 / 44100.0);
    return f;
}

// One channel that comes in pieces, resampled into an array that holds the whole result.
struct Stream {
    std::vector<float> held;
    int64_t            start = 0, written = 0;
    float *            out;
    int64_t            length;

    void push(const Filter & f, const float * in, int64_t n) {
        held.insert(held.end(), in, in + n);
        const int64_t end   = start + (int64_t) held.size();
        const int64_t reach = (end - f.half) * f.up;
        write(f, reach > 0 ? (reach + f.down - 1) / f.down : 0);
        const int64_t next = written * f.down / f.up - f.half + 1;
        const int64_t drop = std::min<int64_t>((int64_t) held.size(), std::max<int64_t>(0, next - start));
        held.erase(held.begin(), held.begin() + drop);
        start += drop;
    }
    void finish(const Filter & f) { write(f, length); }

    void write(const Filter & f, int64_t until) {
        const int64_t count = std::min(until, length) - written;
        if (count > 0) {
            f.into(held.data(), start, (int64_t) held.size(), out + written, written, count);
            written += count;
        }
    }
};

// ------------------------------------------------------------------------------------------------ spectra

// Of a stereo window, laid out as the network wants it: [frame][bin][channel][re, im]. Both channels go through one complex
// transform. The sound is mirrored at its ends.
struct Spectra {
    int                 nfft, hop, bins, frames, samples;
    std::vector<double> window;
    std::vector<float>  level;  // 1 / the sum of the squared windows over each sample

    Spectra(int nfft_, int hop_, int samples_) : nfft(nfft_), hop(hop_), bins(nfft_ / 2 + 1), frames(samples_ / hop_ + 1), samples(samples_), window((size_t) nfft_), level((size_t) samples_) {
        for (int i = 0; i < nfft; i++) {
            window[(size_t) i] = 0.5 - 0.5 * std::cos(2 * 3.14159265358979323846 * i / nfft);
        }
        std::vector<double> sum((size_t) samples);
        for (int t = 0; t < frames; t++) {
            const int at = t * hop - nfft / 2;
            for (int i = std::max(0, -at); i < std::min(nfft, samples - at); i++) {
                sum[(size_t) (at + i)] += window[(size_t) i] * window[(size_t) i];
            }
        }
        for (int i = 0; i < samples; i++) {
            level[(size_t) i] = sum[(size_t) i] > 1e-8 ? (float) (1 / sum[(size_t) i]) : 0.0f;
        }
    }

    size_t width() const { return (size_t) bins * 4; }

    void forward(const float * left, const float * right, float * out) const {
        Fourier             fft((size_t) nfft);
        std::vector<double> re((size_t) nfft), im((size_t) nfft);
        const int           last = 2 * (samples - 1);
        for (int t = 0; t < frames; t++) {
            const int at = t * hop - nfft / 2;
            for (int i = 0; i < nfft; i++) {
                int s = at + i;
                s     = s < 0 ? -s : s >= samples ? last - s : s;
                re[(size_t) i] = (double) left[s] * window[(size_t) i];
                im[(size_t) i] = (double) right[s] * window[(size_t) i];
            }
            fft.forward(re.data(), im.data());
            float * o = out + (size_t) t * width();
            for (int k = 0; k < bins; k++, o += 4) {
                const size_t a = (size_t) k, m = k ? (size_t) (nfft - k) : 0;
                o[0] = (float) ((re[a] + re[m]) * 0.5);
                o[1] = (float) ((im[a] - im[m]) * 0.5);
                o[2] = (float) ((im[a] + im[m]) * 0.5);
                o[3] = (float) ((re[m] - re[a]) * 0.5);
            }
        }
    }

    // The way back, from spectra times a mask of the same layout, whose frames are `stride` apart.
    void inverse(const float * spectra, const float * mask, size_t stride, float * left, float * right) const {
        Fourier             fft((size_t) nfft);
        std::vector<double> re((size_t) nfft), im((size_t) nfft), l((size_t) samples), r((size_t) samples);
        const int           top = nfft / 2;
        for (int t = 0; t < frames; t++) {
            const float *s = spectra + (size_t) t * width(), *m = mask + (size_t) t * stride;
            for (int k = 0; k < bins; k++, s += 4, m += 4) {
                const float lr = s[0] * m[0] - s[1] * m[1], li = s[0] * m[1] + s[1] * m[0];
                const float rr = s[2] * m[2] - s[3] * m[3], ri = s[2] * m[3] + s[3] * m[2];
                if (k == 0 || k == top) {
                    // the spectrum of a real sound has no imaginary part here
                    re[(size_t) k] = lr;
                    im[(size_t) k] = rr;
                    continue;
                }
                re[(size_t) k]          = (double) lr - ri;
                im[(size_t) k]          = (double) li + rr;
                re[(size_t) (nfft - k)] = (double) lr + ri;
                im[(size_t) (nfft - k)] = (double) rr - li;
            }
            fft.inverse(re.data(), im.data());
            const int at = t * hop - nfft / 2;
            for (int i = std::max(0, -at); i < std::min(nfft, samples - at); i++) {
                l[(size_t) (at + i)] += re[(size_t) i] * window[(size_t) i];
                r[(size_t) (at + i)] += im[(size_t) i] * window[(size_t) i];
            }
        }
        for (int i = 0; i < samples; i++) {
            left[i]  = (float) (l[(size_t) i] * level[(size_t) i]);
            right[i] = (float) (r[(size_t) i] * level[(size_t) i]);
        }
    }
};

// ------------------------------------------------------------------------------------------------ windows

// Where they start: they cover the sound evenly and share at least a quarter with the next one. A sound shorter than one lies
// in its middle.
inline std::vector<int64_t> windows_of(int64_t length, int64_t segment) {
    if (length <= 0) {
        return {};
    }
    if (length <= segment) {
        return { -((segment - length) / 2) };
    }
    const int64_t        stride = segment * 3 / 4, steps = (length - segment + stride - 1) / stride;
    std::vector<int64_t> out;
    for (int64_t i = 0; i <= steps; i++) {
        out.push_back((int64_t) std::floor((double) (i * (length - segment)) / (double) steps + 0.5));
    }
    return out;
}

// Makes the masks of a window from its spectra, for all stems but `other`: as roformer_run.
using Network = std::function<bool(const float * spectra, float * masks)>;

// Below this (-100 dB) a window holds nothing to split.
static constexpr float SILENCE = 1e-5f;

// `mix`: planar stereo at 48 kHz, `n` samples a channel. It is used up: what is left of it is the stem `other`. `stems` gets
// the others, `made` of them, planar as well. False if it was stopped.
inline bool separate(const Network & network, int nfft, int hop, int64_t segment, size_t made, float * mix, int64_t n, std::vector<std::vector<float>> & stems,
                     const std::function<void(uint32_t, uint32_t)> & progress) {
    const Spectra spectra(nfft, hop, (int) segment);
    float         peak = 0;
    for (int64_t i = 0; i < 2 * n; i++) {
        peak = std::max(peak, std::fabs(mix[i]));
    }
    // raw music may go beyond full scale, which the network never met
    const double scale  = std::max(1.0, (double) peak);
    const int64_t  length = to_net().length(n);
    const auto     windows = windows_of(length, segment);
    const size_t   width = spectra.width(), all = width * (size_t) spectra.frames;

    stems.assign(made, std::vector<float>((size_t) (2 * n)));
    std::vector<Stream> streams(2 * made);
    for (size_t s = 0; s < 2 * made; s++) {
        streams[s].out    = stems[s / 2].data() + (s % 2) * (size_t) n;
        streams[s].length = n;
    }
    std::vector<std::vector<float>> sums(2 * made, std::vector<float>((size_t) segment));
    std::vector<float>              weight((size_t) segment), ramp((size_t) segment);
    for (int64_t i = 0; i < segment; i++) {
        // the middle of a window, where the network knows most, counts most
        ramp[(size_t) i] = (float) ((double) std::min(i + 1, segment - i) / std::ceil((double) segment / 2));
    }

    struct Input {
        std::vector<float> spectra;
        bool               heard = false;
    };
    auto prepare = [&](size_t w) {
        Input              in;
        std::vector<float> l((size_t) segment), r((size_t) segment);
        to_net().into(mix, 0, n, l.data(), windows[w], segment);
        to_net().into(mix + n, 0, n, r.data(), windows[w], segment);
        float most = 0;
        for (int64_t i = 0; i < segment; i++) {
            most = std::max(most, std::max(std::fabs(l[(size_t) i]), std::fabs(r[(size_t) i])));
        }
        if (most < SILENCE) {
            return in;
        }
        for (int64_t i = 0; i < segment; i++) {
            l[(size_t) i] = (float) (l[(size_t) i] / scale);
            r[(size_t) i] = (float) (r[(size_t) i] / scale);
        }
        in.heard = true;
        in.spectra.resize(all);
        spectra.forward(l.data(), r.data(), in.spectra.data());
        return in;
    };

    int64_t at       = 0;
    bool    begun    = false;
    // gives out all of the sums before `until`, where no later window reaches
    auto give_out = [&](int64_t until) {
        const int64_t done = std::min(segment, until - at), from = std::max<int64_t>(0, -at), to = std::min(done, length - at);
        std::vector<std::thread> hands;
        for (size_t s = 0; s < sums.size(); s++) {
            hands.emplace_back([&, s] {
                std::vector<float> & sum = sums[s];
                if (to > from) {
                    std::vector<float> block(sum.begin() + from, sum.begin() + to);
                    for (size_t i = 0; i < block.size(); i++) {
                        block[i] /= weight[(size_t) from + i];
                    }
                    streams[s].push(from_net(), block.data(), (int64_t) block.size());
                }
                std::copy(sum.begin() + done, sum.end(), sum.begin());
                std::fill(sum.end() - done, sum.end(), 0.0f);
            });
        }
        for (auto & h : hands) {
            h.join();
        }
        std::copy(weight.begin() + done, weight.end(), weight.begin());
        std::fill(weight.end() - done, weight.end(), 0.0f);
    };
    auto collect = [&](size_t w, const Input & in, const std::vector<float> & masks) {
        if (begun) {
            give_out(windows[w]);
        }
        begun = true;
        at    = windows[w];
        for (int64_t i = 0; i < segment; i++) {
            weight[(size_t) i] += ramp[(size_t) i];
        }
        if (!in.heard) {
            return;
        }
        std::vector<std::thread> hands;
        std::vector<char>        broken(made);
        for (size_t s = 0; s < made; s++) {
            hands.emplace_back([&, s] {
                std::vector<float> l((size_t) segment), r((size_t) segment);
                spectra.inverse(in.spectra.data(), masks.data() + s * width, width * made, l.data(), r.data());
                double sum = 0;
                for (int64_t i = 0; i < segment; i++) {
                    const float a = (float) (l[(size_t) i] * scale), b = (float) (r[(size_t) i] * scale);
                    sum += (double) a + b;
                    sums[2 * s][(size_t) i] += a * ramp[(size_t) i];
                    sums[2 * s + 1][(size_t) i] += b * ramp[(size_t) i];
                }
                broken[s] = !std::isfinite(sum);
            });
        }
        for (auto & h : hands) {
            h.join();
        }
        if (std::count(broken.begin(), broken.end(), 1)) {
            throw std::runtime_error("the splitter gave broken numbers on this GPU");
        }
    };

    const uint32_t total = (uint32_t) windows.size();
    progress(0, total);
    if (total) {
        Input              now = prepare(0), before;
        std::vector<float> masks(all * made), masks_before(all * made);
        for (size_t w = 0; w < total; w++) {
            // the GPU works on this window while the one before is put together and the next one is made ready
            std::future<Input> aside = std::async(std::launch::async, [&, w] {
                if (w) {
                    collect(w - 1, before, masks_before);
                }
                return w + 1 < total ? prepare(w + 1) : Input();
            });
            bool on = true;
            try {
                on = !now.heard || network(now.spectra.data(), masks.data());
            } catch (...) {
                aside.wait();
                throw;
            }
            Input next = aside.get();
            if (!on) {
                return false;
            }
            before = std::move(now);
            now    = std::move(next);
            std::swap(masks, masks_before);
            progress((uint32_t) w + 1, total);
        }
        collect(total - 1, before, masks_before);
        give_out(at + segment);
        for (auto & s : streams) {
            s.finish(from_net());
        }
    }
    for (const auto & stem : stems) {
        for (int64_t i = 0; i < 2 * n; i++) {
            mix[i] -= stem[(size_t) i];
        }
    }
    return true;
}

}  // namespace split
