// The calls for what listens to sound rather than making it: the splitter and the note finder. Sounds go through files of
// plain 32-bit floats, as the engine's process has them for all else. Part of engine.cpp.
#pragma once

#include "roformer.h"
#include "separate.h"
#include "swift_f0.h"
#include "swift_f0_file.h"  // made by CMakeLists.txt

#include <memory>

static std::vector<float> floats_in(const char * path) {
    std::unique_ptr<FILE, int (*)(FILE *)> f(std::fopen(path, "rb"), std::fclose);
    if (!f) {
        throw std::runtime_error(std::string("cannot read ") + path);
    }
    std::vector<float> all;
    std::vector<float> part(1 << 20);
    size_t             bytes = 0;
    for (size_t n; (n = std::fread(part.data(), 1, part.size() * sizeof(float), f.get())) > 0; bytes += n) {
        all.insert(all.end(), part.begin(), part.begin() + (std::ptrdiff_t) (n / sizeof(float)));
    }
    if (std::ferror(f.get())) {
        throw std::runtime_error(std::string("cannot read ") + path);
    }
    if (bytes % sizeof(float)) {
        throw std::runtime_error(std::string("there are no 32-bit floats in ") + path);
    }
    return all;
}

static void floats_out(const std::string & path, const std::vector<const std::vector<float> *> & parts) {
    FILE * f  = std::fopen(path.c_str(), "wb");
    bool   ok = f != nullptr;
    for (const auto * p : parts) {
        ok = ok && std::fwrite(p->data(), sizeof(float), p->size(), f) == p->size();
    }
    if (f && std::fclose(f)) {
        ok = false;
    }
    if (!ok) {
        throw std::runtime_error("cannot write " + path);
    }
}

// ------------------------------------------------------------------------------------------------ the splitter

// The stems' names, which their files have, and their numbers in the network's file. `other` is what the rest leaves over.
static constexpr struct {
    const char * name;
    int          number;
} STEMS[] = { { "vocals", 3 }, { "drums", 1 }, { "bass", 0 }, { "guitar", 4 }, { "piano", 5 } };

// Frames of a window, 13.4 s. The network was trained with one less; a length of whole blocks of 64 is 8% faster on a GPU.
static constexpr int WINDOW = 1152;

struct Splitter {
    Roformer                net;
    std::thread             thread;
    std::mutex              lock;
    std::condition_variable over;
    bool                    done = true, good = false;
    std::atomic<bool>       stop{ false };
    std::atomic<uint32_t>   windows{ 0 }, of{ 0 };
    std::string             trouble;

    void end() {
        stop = true;
        if (thread.joinable()) {
            thread.join();
        }
        stop = false;
    }
    ~Splitter() {
        end();
        roformer_free(&net);
    }
};

// `gpu` and `index` are as for ygg_open.
CALL void * ygg_splitter_open(const char * model, const char * gpu, int32_t index) {
    auto          s  = std::make_unique<Splitter>();
    const int32_t ok = guarded("The splitter did not open", nullptr, [&] {
        g_engine_fail_throws = true;
        if (!choose_gpu(gpu, index)) {
            return false;
        }
        roformer_read(&s->net, model);
        if (s->net.stems != 6) {
            g_trouble = "it is one for other stems";
            return false;
        }
        std::vector<int> wanted;
        for (const auto & stem : STEMS) {
            wanted.push_back(stem.number);
        }
        roformer_build(&s->net, WINDOW, wanted);
        s->net.go_on = [mine = s.get()] { return !mine->stop.load(); };
        return true;
    });
    return ok ? s.release() : nullptr;
}

CALL void ygg_splitter_close(void * h) { delete (Splitter *) h; }

CALL void ygg_splitter_slow(void * h, uint8_t * out, uint64_t n) { why_slow(((Splitter *) h)->net.pair, out, n); }

// Begins to split the sound in the file `from`, planar stereo at 48 kHz, into a file for each stem in the folder `to`, as
// long as it and laid out alike: vocals.f32 and so on, and other.f32. See ygg_split_wait.
CALL int32_t ygg_split(void * h, const char * from, const char * to) {
    Splitter & s = *(Splitter *) h;
    return guarded("The splitter", nullptr, [&] {
        s.end();
        s.done = s.good = false;
        s.windows = s.of = 0;
        s.trouble.clear();
        s.thread = std::thread([&s, from = std::string(from), folder = std::string(to)] {
            bool        good = false;
            std::string why;
            try {
                std::vector<float> mix = floats_in(from.c_str());
                if (mix.empty() || mix.size() % 2) {
                    throw std::runtime_error("the sound to split is not in stereo");
                }
                if (!std::all_of(mix.begin(), mix.end(), [](float x) { return std::isfinite(x); })) {
                    throw std::runtime_error("the sound to split has broken numbers in it");
                }
                std::vector<std::vector<float>> stems;
                good = split::separate([&](const float * spectra, float * masks) { return roformer_run(&s.net, spectra, masks); }, s.net.nfft, s.net.hop,
                                       (int64_t) (WINDOW - 1) * s.net.hop, std::size(STEMS), mix.data(), (int64_t) mix.size() / 2, stems, [&](uint32_t done, uint32_t of) {
                                           s.of      = of;
                                           s.windows = done;
                                       });
                for (size_t i = 0; good && i < stems.size(); i++) {
                    floats_out(folder + "/" + STEMS[i].name + ".f32", { &stems[i] });
                }
                if (good) {
                    floats_out(folder + "/other.f32", { &mix });
                }
            } catch (const std::bad_alloc &) {
                good = false;
                why  = "the computer's memory is too small for so long a sound";
            } catch (const std::exception & x) {
                good = false;
                why  = x.what();
            }
            const std::lock_guard<std::mutex> held(s.lock);
            s.good    = good;
            s.trouble = why;
            s.done    = true;
            s.over.notify_all();
        });
        return true;
    });
}

// Waits up to `ms`: 0 while it goes on, 1 when it is done, 2 when it failed or was stopped. `windows` gets those done, `of`
// how many there are, 0 before that is known.
CALL int32_t ygg_split_wait(void * h, uint32_t ms, uint32_t * windows, uint32_t * of) {
    Splitter &                   s = *(Splitter *) h;
    std::unique_lock<std::mutex> held(s.lock);
    s.over.wait_for(held, std::chrono::milliseconds(ms), [&] { return s.done; });
    *of      = s.of;
    *windows = std::min(s.windows.load(), *of);
    if (!s.done) {
        return 0;
    }
    if (!s.good) {
        g_trouble = "The splitter" + (s.trouble.empty() ? std::string(" was stopped") : ": " + s.trouble);
    }
    return s.good ? 1 : 2;
}

// Ends it within a layer of the network.
CALL void ygg_split_stop(void * h) { ((Splitter *) h)->end(); }

// ------------------------------------------------------------------------------------------------ the note finder

// How high the sound in the file `from` is, one channel at 16 kHz, between `lowest` and `highest` Hz: the file `to` gets a
// value for every 256 samples, in Hz, and then as many again for how sure each is. Their number, or 0.
CALL int64_t ygg_hear(const char * from, const char * to, float lowest, float highest) {
    int64_t frames = 0;
    guarded("The note finder", nullptr, [&] {
        static const f0::Arrays net(SWIFT_F0, sizeof SWIFT_F0);
        const auto              sound = floats_in(from);
        if (sound.empty()) {
            g_trouble = "there is no sound to hear";
            return false;
        }
        std::vector<float> hz, sure;
        f0::find(net, sound.data(), (int64_t) sound.size(), lowest, highest, hz, sure);
        floats_out(to, { &hz, &sure });
        frames = (int64_t) hz.size();
        return true;
    });
    return frames;
}
