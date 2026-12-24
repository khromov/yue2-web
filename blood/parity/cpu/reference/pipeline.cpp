// The whole pipeline (pipeline.h, generate.h) on the stand-in networks of networks.h.
// pipeline OUT SHARD SHARDS MODEL.gguf SCRIPTS REQUESTS
//
// The model is only opened for its vocabulary. ggml's list of devices is left out of the link, and
// replaced below, because opening it starts the GPU.
#include "networks.h"

#include "audio-io.h"
#include "backend.h"
#include "ggml-cpu.h"
#include "pipeline.h"

extern "C" {
size_t             ggml_backend_dev_count(void) { return 0; }
ggml_backend_dev_t ggml_backend_dev_get(size_t) { abort(); }
ggml_backend_dev_t ggml_backend_dev_by_name(const char *) { return nullptr; }
ggml_backend_dev_t ggml_backend_dev_by_type(enum ggml_backend_dev_type) { return nullptr; }
ggml_backend_t     ggml_backend_init_by_name(const char *, const char *) { abort(); }
ggml_backend_t     ggml_backend_init_by_type(enum ggml_backend_dev_type, const char *) { abort(); }
ggml_backend_t     ggml_backend_init_best(void) { abort(); }
void               ggml_backend_load_all(void) {}
}

// The model store, holding models without weights
struct ModelStore {
    BPETokenizer tok;
    Qwen3LM      lm{};
    Yue2NAR      nar{};
    VAEGGML      vae{};
};

EvictPolicy store_policy(const ModelStore *) {
    return EVICT_STRICT;
}

BPETokenizer * store_bpe(ModelStore * s, const char *) {
    return &s->tok;
}

Qwen3LM * store_require_lm(ModelStore * s, const ModelKey &) {
    g_networks.log += "load the music tower\n";
    return &s->lm;
}

Yue2NAR * store_require_nar(ModelStore * s, const ModelKey &) {
    g_networks.log += "load the sound tower\n";
    return &s->nar;
}

VAEGGML * store_require_vae(ModelStore * s, const ModelKey &) {
    g_networks.log += "load the decoder\n";
    return &s->vae;
}

VAEEncoder * store_require_vae_enc(ModelStore *, const ModelKey &) {
    return nullptr;
}

SheetSage2 * store_require_ss2(ModelStore *, const ModelKey &) {
    return nullptr;
}

AudioTokenizer * store_require_atok(ModelStore *, const ModelKey &) {
    return nullptr;
}

void store_release(ModelStore *, void *) {}

size_t store_unload_idle(ModelStore *) {
    return 0;
}

static std::string say_tries(const std::vector<Yue2PlanTry> & tries) {
    std::string s;
    for (const Yue2PlanTry & t : tries) {
        s += "tried " + std::to_string(t.seed) + ": " + t.why + "\n";
    }
    return s;
}

// What yue-synth would leave behind for a song
static std::string say_song(const Yue2Request & r, const Yue2Song & song) {
    bool      mp3 = false;
    WavFormat format;
    audio_parse_format(r.output_format.c_str(), mp3, format);
    std::vector<float> audio = song.audio;
    if (format != WAV_F32) {
        audio_fit(audio.data(), (int) audio.size());
    }
    const std::string wav    = audio_encode_wav(audio.data(), song.T_audio, YUE2_SAMPLE_RATE, format);
    const Yue2Request replay = request_replay(r, song.score.empty() ? r.abc : song.score, pipeline_format_tokens(song.tokens), 0, 0);
    char              line[512];
    snprintf(line, sizeof line,
             "score %zu bytes %016llx\ntokens %zu %016llx\nlatents %016llx\naudio %d %016llx\nwav %016llx\nreplay %016llx\ntruncated %d, plan seed "
             "%lld, warning [%s]\n",
             song.score.size(), ull(hash_bytes(song.score)), song.tokens.size(), ull(hash_ints(song.tokens.data(), song.tokens.size())),
             ull(hash_floats(song.latents.data(), song.latents.size())), song.T_audio, ull(hash_floats(song.audio.data(), song.audio.size())),
             ull(hash_bytes(wav)), ull(hash_bytes(request_to_json(&replay))), song.truncated ? 1 : 0, (long long) song.plan_seed,
             song.score_warning.c_str());
    return line + say_tries(song.plan_retried);
}

int main(int, char ** argv) {
    Shard shard(argv);
    freopen("/dev/null", "w", stderr);

    ModelStore store;
    if (!load_bpe_from_gguf(&store.tok, argv[4])) {
        return 1;
    }
    store.lm.cfg.n_layers    = 1;
    store.nar.cfg.n_heads    = 16;
    store.nar.latent_dim     = YUE2_LATENT_DIM;
    store.nar.timestep_shift = 1.0f;
    for (const std::string & text : read_texts(argv[5])) {
        g_networks.scripts.push_back(bpe_encode(&store.tok, text));
    }

    // pipeline_configure, less the files it opens; a cache of a few bytes
    Yue2Pipeline p;
    p.store        = &store;
    p.vae_path     = "stand-in";
    Qwen3LMConfig cfg{};
    cfg.n_layers    = 1;
    cfg.head_dim    = 2;
    cfg.n_kv_heads  = 1;
    cfg.max_seq_len = YUE2_CONTEXT;
    qw3lm_kv_init(&p.kv, cfg, ggml_backend_cpu_init());
    debug_init(&p.dumper, nullptr);

    const std::vector<std::string> requests = read_texts(argv[6]);
    for (size_t i = 0; i < requests.size(); i++) {
        if (!shard.mine(i)) {
            continue;
        }
        shard.begin(std::to_string(i));
        Yue2Request           r;
        std::vector<Yue2Song> songs;
        if (!request_parse_json(&r, requests[i].c_str())) {
            shard.text("MALFORMED\n");
            continue;
        }
        g_networks.log.clear();
        p.broken_tries.clear();
        if (pipeline_generate(&p, r, &songs)) {
            shard.text(say_song(r, songs[0]));
        } else {
            shard.text("ERROR " + p.last_error + "\n" + say_tries(p.broken_tries));
        }
        shard.text(g_networks.log);
    }
}
