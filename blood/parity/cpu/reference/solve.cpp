// The noise (torch-cpu-rng.h) and, from nar.h, the solvers and the time and frame features.
// solve OUT SHARD SHARDS CASES
//
// nar_functions.h is cut out of nar.h by cpu.ts: the rest of that file needs ggml.
#include "shared.h"
#include "torch-cpu-rng.h"

#define YUE2_TIME_EMBED_DIM 256

struct Yue2NAR {
    int   latent_dim;
    float timestep_shift;
};

struct Qw3lmKvCache {};

struct DebugDumper {
    bool enabled = false;
};

struct Timer {
    double ms() { return 1.0; }
};

static void debug_dump_2d(const DebugDumper *, const char *, const float *, int, int) {}

static void nar_dump_named(const Yue2NAR *, const DebugDumper *) {}

static uint64_t g_calls = 0;

// A velocity in [-1, 1) that changes with every bit of x and t, so no error can go unseen
static bool nar_velocity(Yue2NAR * n, const Qw3lmKvCache *, const float * x, int T, int M, int, int, float raw, float * v) {
    g_calls++;
    for (size_t i = 0; i < (size_t) T * n->latent_dim * M; i++) {
        uint64_t h = fnv(fnv(fnv(fnv(FNV, bits_of(x[i])), bits_of(raw)), g_calls), i);
        h ^= h >> 29;
        h *= 0xBF58476D1CE4E5B9ull;
        v[i] = (float) (int32_t) (uint32_t) (h >> 32) * 4.656612873077393e-10f;
    }
    return true;
}

#include "nar_functions.h"

int main(int, char ** argv) {
    Shard        shard(argv);
    const size_t cases   = strtoull(argv[4], nullptr, 10);
    const char * names[] = { "multistep", "midpoint", "heun", "euler" };
    Yue2NAR      nar{ 64, 1.0f };
    Qw3lmKvCache kv;
    DebugDumper  dbg;
    freopen("/dev/null", "w", stderr);  // nar_solve says every step

    for (size_t c = 0; c < cases; c++) {
        if (!shard.mine(c)) {
            continue;
        }
        Gen                g{ c * 7919 + 99 };
        const int          T      = 1 + (int) g.below(40);
        const int          steps  = 1 + (int) g.below(70);
        const std::string  solver = names[c % 4];
        const int64_t      seed   = g.below(3) == 0 ? (int64_t) g.next() : (int64_t) g.below(5000) - 100;
        std::vector<float> x((size_t) T * 64);
        torch_cpu_randn((uint64_t) seed, x.data(), (int64_t) x.size());
        const uint64_t noise = hash_floats(x.data(), x.size());
        g_calls              = 0;
        nar_solve(&nar, &kv, x.data(), T, 1, 0, 0, steps, &dbg, nullptr, nullptr, solver);
        shard.begin("solve " + std::to_string(c));
        fprintf(shard.out, "%s, %d frames, %d steps: noise %016llx, latents %016llx, %llu calls\n", solver.c_str(), T, steps, ull(noise),
                ull(hash_floats(x.data(), x.size())), ull(g_calls));
    }
    for (size_t n = 16; n < 200; n++) {
        if (!shard.mine(n)) {
            continue;
        }
        std::vector<float> x(n);
        torch_cpu_randn(n * 7919ull * 7919ull * 7919ull, x.data(), (int64_t) n);
        shard.begin("noise " + std::to_string(n));
        fprintf(shard.out, "%016llx\n", ull(hash_floats(x.data(), n)));
    }
    for (size_t c = 0; c < 5 * cases; c++) {
        if (!shard.mine(c)) {
            continue;
        }
        Gen g{ c * 104729 + 7 };
        const float t      = (float) g.below(1000001) / 1000000.0f;
        nar.timestep_shift = c % 2 ? 1.0f : 1.0f + (float) g.below(100) * 0.03f;
        const float raw    = nar_logit_clamped(t);
        const float time   = nar_shift_t(&nar, raw);
        float       f[YUE2_TIME_EMBED_DIM];
        nar_time_features(time, f);
        shard.begin("time " + std::to_string(c));
        fprintf(shard.out, "raw %08x, time %08x, features %016llx\n", bits_of(raw), bits_of(time), ull(hash_floats(f, YUE2_TIME_EMBED_DIM)));
    }
    const int shapes[][2] = { { 3, 2048 }, { 1502, 2048 }, { 12002, 2048 }, { 77, 64 } };
    for (size_t k = 0; k < 4; k++) {
        if (!shard.mine(k)) {
            continue;
        }
        std::vector<float> f((size_t) shapes[k][0] * shapes[k][1]);
        nar_pos_features(shapes[k][0], shapes[k][1], f.data());
        shard.begin("frames " + std::to_string(shapes[k][0]) + "x" + std::to_string(shapes[k][1]));
        fprintf(shard.out, "%016llx\n", ull(hash_floats(f.data(), f.size())));
    }
}
