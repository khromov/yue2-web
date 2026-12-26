// The networks of the C++ engine (vendor/Ruach_Studio/build) on ggml, behind the calls that the port's pipeline makes of an
// engine (`yue.Backend`, core/backend.blood): a library that `yue2` loads where its own shaders do not do. The forward
// passes, the cache and the loading are the C++ engine's, from its headers, unchanged. Here are only the names they get.
//
// One engine at a time, called from one thread. A call that can fail gives 0 then, and ygg_trouble says why.

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

// The headers tell on stderr what they do, in a line for every load and prefill. That is for whoever looks for a mistake:
// YUE2_GGML_LOG=1 shows it.
static FILE * told() {
    static FILE * to = [] {
        FILE *       real = stderr;
        const char * on   = std::getenv("YUE2_GGML_LOG");
        if (on && *on && std::strcmp(on, "0") != 0) {
            return real;
        }
#ifdef _WIN32
        FILE * nowhere = std::fopen("NUL", "w");
#else
        FILE * nowhere = std::fopen("/dev/null", "w");
#endif
        return nowhere ? nowhere : real;
    }();
    return to;
}
#undef stderr
#define stderr told()

#include "backend.h"
#include "nar.h"
#include "qwen3-lm.h"
#include "vae.h"

#ifdef _WIN32
#define CALL extern "C" __declspec(dllexport)
#else
#define CALL extern "C" __attribute__((visibility("default")))
#endif

// What the calls take and give: csrc/load.c asks for this number, so that an older library is told from a broken one.
static constexpr int32_t VERSION = 1;

// The C++ engine's own sizes of a decoder's tile (Yue2PipelineParams in its pipeline.h).
static constexpr int TILE_FRAMES = 512;
static constexpr int HALO_FRAMES = 16;

static std::string g_trouble;

// A decode, on a thread of its own: whoever asked for it can look how far it is, and stop it.
struct Decode {
    std::thread             thread;
    std::mutex              lock;
    std::condition_variable over;
    bool                    done = false;
    bool                    good = false;
    std::atomic<bool>       stop{ false };
    std::atomic<uint32_t>   tiles{ 0 };
    std::vector<float>      latents, audio;
    std::string             trouble;
};

struct Engine {
    std::string              model, decoder, device;
    Qwen3LMConfig            config{};
    float                    shift = 1.0f;
    BackendPair              pair{};
    Qw3lmKvCache             kv{};
    std::unique_ptr<Qwen3LM> lm;
    std::unique_ptr<Yue2NAR> nar;
    std::unique_ptr<VAEGGML> vae;
    std::unique_ptr<Decode>  decode;
};

// Runs `work`, whose failures are exceptions or false, with the reason the C++ engine left behind, if it did.
template <class Work>
static int32_t guarded(const char * what, Work && work) {
    g_trouble.clear();
    g_qw3lm_error.clear();
    g_qw3lm_kv_error.clear();
    g_nar_error.clear();
    g_vae_error.clear();
    std::string why;
    try {
        if (work()) {
            return 1;
        }
    } catch (const std::exception & e) {
        why = e.what();
    } catch (...) {
        why = "an unknown failure";
    }
    for (const std::string * said : { &g_trouble, &g_qw3lm_error, &g_qw3lm_kv_error, &g_nar_error, &g_vae_error }) {
        if (why.empty()) {
            why = *said;
        }
    }
    g_trouble = std::string(what) + (why.empty() ? " failed" : ": " + why);
    return 0;
}

static void drop_lm(Engine & e) {
    if (e.lm) {
        qw3lm_free(e.lm.get());
        e.lm.reset();
    }
}

static void drop_nar(Engine & e) {
    if (e.nar) {
        nar_free(e.nar.get());
        e.nar.reset();
    }
}

static void end_decode(Engine & e) {
    if (e.decode) {
        e.decode->stop = true;
        if (e.decode->thread.joinable()) {
            e.decode->thread.join();
        }
        e.decode.reset();
    }
}

static void drop_vae(Engine & e) {
    end_decode(e);
    if (e.vae) {
        vae_ggml_free(e.vae.get());
        e.vae.reset();
    }
}

CALL int32_t ygg_version() { return VERSION; }

CALL void ygg_trouble(uint8_t * out, uint64_t n) { std::snprintf((char *) out, (size_t) n, "%s", g_trouble.c_str()); }

// `decoder` may be empty, for scores and music alone. `device` is ggml's name of one, such as Vulkan1, or empty for its
// choice.
CALL void * ygg_open(const char * model, const char * decoder, const char * device) {
    auto           e  = std::make_unique<Engine>();
    const int32_t ok = guarded("The C++ engine did not open", [&] {
        yue2_pdl_default_off();
        g_engine_fail_throws = true;
        e->model             = model;
        e->decoder           = decoder;
        if (*device) {
            e->device = device;
            if (!backend_set_device(e->device.c_str())) {
                g_trouble = "ggml knows no device " + e->device;
                return false;
            }
            // the name is kept by its address
            static std::string kept;
            kept             = e->device;
            g_backend_device = kept.c_str();
        }
        GGUFModel gf;
        if (!gf_load(&gf, model)) {
            g_trouble = "cannot read " + e->model;
            return false;
        }
        e->config = qw3lm_load_config(gf);
        e->shift  = qw3lm_json_float(gf_get_str(gf, "yue2.config_json"), "timestep_shift", 1.0f);
        gf_close(&gf);
        e->pair = backend_init("KV");
        qw3lm_kv_init(&e->kv, e->config, e->pair.backend);
        return true;
    });
    return ok ? e.release() : nullptr;
}

CALL void ygg_close(void * h) {
    std::unique_ptr<Engine> e((Engine *) h);
    guarded("The C++ engine did not close", [&] {
        drop_vae(*e);
        drop_nar(*e);
        drop_lm(*e);
        qw3lm_kv_free(&e->kv);
        backend_release(e->pair.backend, e->pair.cpu_backend);
        return true;
    });
}

// What the work runs on, for people.
CALL void ygg_device(void * h, uint8_t * out, uint64_t n) {
    const Engine &     e   = *(Engine *) h;
    ggml_backend_dev_t dev = ggml_backend_get_device(e.pair.backend);
    std::snprintf((char *) out, (size_t) n, "%s", dev ? ggml_backend_dev_description(dev) : ggml_backend_name(e.pair.backend));
}

// Loads the music tower (0), the sound tower (1) or the decoder (2). The others go, as with the C++ engine's command line.
CALL int32_t ygg_load(void * h, int32_t which) {
    Engine & e = *(Engine *) h;
    return guarded(which == 0 ? "The music tower did not load" : which == 1 ? "The sound tower did not load" : "The decoder did not load", [&] {
        if (which != 0) {
            drop_lm(e);
        }
        if (which != 1) {
            drop_nar(e);
        }
        if (which != 2) {
            drop_vae(e);
        }
        if (which == 0 && !e.lm) {
            e.lm = std::make_unique<Qwen3LM>();
            if (!qw3lm_load(e.lm.get(), e.model.c_str(), {})) {
                drop_lm(e);
                return false;
            }
        }
        if (which == 1 && !e.nar) {
            e.nar = std::make_unique<Yue2NAR>();
            if (!nar_load(e.nar.get(), e.model.c_str(), {})) {
                drop_nar(e);
                return false;
            }
        }
        if (which == 2 && !e.vae) {
            e.vae = std::make_unique<VAEGGML>();
            if (!vae_ggml_load(e.vae.get(), e.decoder.c_str())) {
                drop_vae(e);
                return false;
            }
        }
        return true;
    });
}

// Sets that were there keep their rows.
CALL int32_t ygg_kv_configure(void * h, int32_t sets, int32_t rows) {
    Engine & e = *(Engine *) h;
    return guarded("The cache", [&] { return qw3lm_kv_keep(&e.kv, sets, rows); });
}

CALL int32_t ygg_kv_sets(void * h) { return ((Engine *) h)->kv.n_sets; }

CALL int32_t ygg_kv_len(void * h, int32_t set) { return ((Engine *) h)->kv.pos[set]; }

CALL void ygg_kv_trim(void * h, int32_t set, int32_t len) { qw3lm_kv_trim(&((Engine *) h)->kv, set, len); }

CALL int32_t ygg_kv_copy(void * h, int32_t from, int32_t to) {
    return guarded("The cache", [&] {
        qw3lm_kv_copy(&((Engine *) h)->kv, from, to);
        return true;
    });
}

CALL void ygg_kv_free(void * h) { qw3lm_kv_free(&((Engine *) h)->kv); }

// Appends `n` tokens to a set. `logits` gets the rows [row0, row0 + rows) of the last one's; with no rows it is not touched.
CALL int32_t ygg_forward(void * h, int32_t set, const int32_t * tokens, int32_t n, int32_t row0, int32_t rows, float * logits) {
    Engine & e = *(Engine *) h;
    return guarded("The music tower", [&] {
        std::vector<float> none(1);
        return e.lm && qw3lm_forward(e.lm.get(), &e.kv, tokens, n, set, rows ? logits : none.data(), rows ? row0 : 0, rows ? rows : 1);
    });
}

// Appends a token to each of `n` neighbouring sets, in one batch.
CALL int32_t ygg_step(void * h, const int32_t * tokens, const int32_t * sets, int32_t n, int32_t row0, int32_t rows, float * logits) {
    Engine & e = *(Engine *) h;
    return guarded("The music tower", [&] {
        std::vector<float> none((size_t) n);
        return e.lm && qw3lm_forward_batch(e.lm.get(), &e.kv, tokens, sets, n, rows ? logits : none.data(), rows ? row0 : 0, rows ? rows : 1);
    });
}

CALL float ygg_shift(void * h) { return ((Engine *) h)->shift; }

// nar_velocity (nar.h), but for the time: the pipeline has put it through the model's curve already.
static bool velocity(Yue2NAR * n, const Qw3lmKvCache * kv, const float * x, int frames, int ar_len, int set, float t, float * v) {
    if (!nar_build_graph(n, kv, frames, 1, ar_len, set)) {
        return false;
    }
    ggml_backend_sched_reset(n->sched);
    if (!ggml_backend_sched_alloc_graph(n->sched, n->graph)) {
        nar_out_of_memory(n, frames, 1);
        return false;
    }
    const size_t block = (size_t) n->latent_dim * (size_t) frames;
    n->scratch_x.assign(block + 2 * (size_t) n->latent_dim, 0.0f);
    std::memcpy(n->scratch_x.data() + n->latent_dim, x, block * sizeof(float));
    ggml_backend_tensor_set(n->in_x, n->scratch_x.data(), 0, n->scratch_x.size() * sizeof(float));
    float features[YUE2_TIME_EMBED_DIM];
    nar_time_features(t, features);
    ggml_backend_tensor_set(n->in_time, features, 0, sizeof(features));
    // as there: one evaluation can come out as no number where the next is clean
    for (int attempt = 0; attempt < 3; attempt++) {
        if (ggml_backend_sched_graph_compute(n->sched, n->graph) != GGML_STATUS_SUCCESS) {
            return false;
        }
        ggml_backend_tensor_get(n->out_v, v, 0, block * sizeof(float));
        bool finite = true;
        for (size_t i = 0; i < block; i++) {
            finite = finite && std::isfinite(v[i]);
        }
        if (finite) {
            return true;
        }
    }
    g_trouble = "its numbers are none, three times in a row";
    return false;
}

CALL int32_t ygg_velocity(void * h, const float * x, int32_t frames, int32_t ar_len, int32_t set, float t, float * v) {
    Engine & e = *(Engine *) h;
    return guarded("The sound tower", [&] { return e.nar && velocity(e.nar.get(), &e.kv, x, frames, ar_len, set, t, v); });
}

// Begins to decode [frames, 64] latents: see ygg_decode_wait.
CALL int32_t ygg_decode(void * h, const float * latents, int32_t frames) {
    Engine & e = *(Engine *) h;
    return guarded("The decoder", [&] {
        if (!e.vae || frames < 1) {
            return false;
        }
        end_decode(e);
        e.decode  = std::make_unique<Decode>();
        Decode * d = e.decode.get();
        d->latents.assign(latents, latents + (size_t) frames * 64);
        const int samples = frames * 1920 - 64;
        d->audio.resize((size_t) samples * 2);
        d->thread = std::thread([d, frames, samples, vae = e.vae.get()] {
            bool        good = false;
            std::string why;
            try {
                // it asks before every tile
                auto asked = [](void * data) {
                    Decode * mine = (Decode *) data;
                    mine->tiles++;
                    return mine->stop.load();
                };
                good = vae_ggml_decode_tiled(vae, d->latents.data(), frames, d->audio.data(), samples, TILE_FRAMES, HALO_FRAMES, asked, d) == samples;
                why  = g_vae_error;
            } catch (const std::exception & x) {
                why = x.what();
            }
            const std::lock_guard<std::mutex> held(d->lock);
            d->good    = good;
            d->trouble = why;
            d->done    = true;
            d->over.notify_all();
        });
        return true;
    });
}

// Waits up to `ms` for the decode: 0 while it goes on, 1 when it is done, 2 when it failed or was stopped. `begun` gets the
// tiles it has begun, of `tiles`.
CALL int32_t ygg_decode_wait(void * h, uint32_t ms, uint32_t * begun, uint32_t * tiles) {
    Decode * d = ((Engine *) h)->decode.get();
    if (!d) {
        g_trouble = "The decoder has nothing to do";
        return 2;
    }
    const size_t frames = d->latents.size() / 64;
    *tiles              = (uint32_t) ((frames + TILE_FRAMES - 1) / TILE_FRAMES);
    std::unique_lock<std::mutex> held(d->lock);
    d->over.wait_for(held, std::chrono::milliseconds(ms), [d] { return d->done; });
    *begun = d->tiles.load();
    if (!d->done) {
        return 0;
    }
    if (d->good) {
        return 1;
    }
    g_trouble = "The decoder" + (d->trouble.empty() ? std::string(" failed") : ": " + d->trouble);
    return 2;
}

// The decoded sound, the left channel and then the right, `n` samples in all; or with none, an end to the decode.
CALL int32_t ygg_decode_take(void * h, float * audio, uint64_t n) {
    Engine & e  = *(Engine *) h;
    bool     ok = false;
    if (n && e.decode && e.decode->good && n == e.decode->audio.size()) {
        std::memcpy(audio, e.decode->audio.data(), (size_t) n * sizeof(float));
        ok = true;
    }
    end_decode(e);
    return ok;
}
