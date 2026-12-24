// Stand-ins for the networks, so that the reference's whole pipeline runs without a GPU or weights.
// exact/networks.blood has the same ones.
//
// cpu.ts makes the forward passes of a copy of the source return these (STAND_INS there). Every answer
// is made from the tokens the cache holds, so a token fed late, twice or to the wrong set gives another
// song. Every call is also logged.
#pragma once
#include "shared.h"

#include "ggml-backend.h"

struct Networks {
    std::vector<std::vector<int>> sets = std::vector<std::vector<int>>(16);
    std::vector<std::vector<int>> scripts;  // scores the model can write, told apart by their first token
    std::string                   log;
};

inline Networks g_networks;

static uint64_t scramble(uint64_t z) {
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
    return z ^ (z >> 31);
}

// A number in [-1, 1) from the high half of h
static float signed_unit(uint64_t h) {
    return (float) (int32_t) (uint32_t) (h >> 32) * 4.656612873077393e-10f;
}

// The last script is a bag of tokens instead: the two before favour one of them, all tokens together four
// others, and the draw decides. Such a score repeats itself, but never for sure. It ends after some 150.
static void deal(const std::vector<int> & bag, const std::vector<int> & t, uint64_t h, float * out) {
    const size_t n = t.size();
    out[bag[1 + (size_t) (t[n - 1] * 31 + t[n - 2]) % (bag.size() - 1)]] += 63.0f;
    for (uint64_t j = 0; j < 4; j++) {
        out[bag[1 + scramble(h + j) % (bag.size() - 1)]] += 60.0f;
    }
    out[151848] += h % 150 == 0 ? 90.0f : 0.0f;  // </abc>
}

// Noise, and above it what makes a run end: a score follows the script it began with, and the music's
// end token rises about once in a hundred tokens.
static void stand_in_logits(const std::vector<int> & t, float * out, int row0, int rows) {
    const uint64_t h = hash_ints(t.data(), t.size());
    for (int k = 0; k < rows; k++) {
        const uint32_t w = (uint32_t) (scramble(h + (uint64_t) k * 0x9E3779B97F4A7C15ull) >> 40);
        out[k]           = (float) w * (1.0f / 16777216.0f) * 12.0f;
    }
    if (row0 != 0) {
        out[0] += h % 97 == 0 ? 30.0f : 0.0f;
        return;
    }
    size_t from = t.size();
    while (from > 0 && t[from - 1] != 151847) {  // <abc>
        from--;
    }
    const size_t at = t.size() - from;
    for (const std::vector<int> & script : g_networks.scripts) {
        if (at == 0) {
            out[script[0]] += 40.0f;
        } else if (script[0] == t[from]) {
            if (&script == &g_networks.scripts.back()) {
                deal(script, t, h, out);
            } else {
                out[at < script.size() ? script[at] : 151848] += 60.0f;  // </abc>
            }
            break;
        }
    }
}

template <class Cache>
static bool stand_in_forward(Cache * kv, const int * ids, int n, int set, float * logits, int row0, int rows) {
    std::vector<int> & t = g_networks.sets[(size_t) set];
    t.resize((size_t) kv->pos[set]);
    char line[128];
    snprintf(line, sizeof line, "forward set %d at %d: %d tokens %016llx\n", set, kv->pos[set], n, ull(hash_ints(ids, (size_t) n)));
    g_networks.log += line;
    t.insert(t.end(), ids, ids + n);
    kv->pos[set] += n;
    stand_in_logits(t, logits, row0, rows);
    return true;
}

template <class Cache>
static bool stand_in_batch(Cache * kv, const int * ids, const int * sets, int n, float * logits, int row0, int rows) {
    g_networks.log += "step";
    for (int i = 0; i < n; i++) {
        std::vector<int> & t = g_networks.sets[(size_t) sets[i]];
        t.resize((size_t) kv->pos[sets[i]]);
        g_networks.log += " " + std::to_string(sets[i]) + "@" + std::to_string(kv->pos[sets[i]]) + "=" + std::to_string(ids[i]);
        t.push_back(ids[i]);
        kv->pos[sets[i]]++;
        stand_in_logits(t, logits + (size_t) i * rows, row0, rows);
    }
    g_networks.log += "\n";
    return true;
}

static void stand_in_copy(int from, int to) {
    g_networks.sets[(size_t) to] = g_networks.sets[(size_t) from];
}

template <class Cache>
static bool stand_in_velocity(const Cache * kv, const float * x, int T, int M, int ar_len, int set, float t, float * v) {
    uint64_t h = hash_ints(g_networks.sets[(size_t) set].data(), (size_t) ar_len);
    char     line[128];
    snprintf(line, sizeof line, "velocity of %d frames over %d of %d rows, t %08x, %016llx\n", T, ar_len, kv->pos[set], bits_of(t), ull(h));
    g_networks.log += line;
    h = fnv(h, bits_of(t));
    for (size_t i = 0; i < (size_t) T * 64 * M; i++) {
        v[i] = signed_unit(scramble(fnv(fnv(h, bits_of(x[i])), i)));
    }
    return true;
}

static int stand_in_decode(const float * latents, int T, float * out) {
    const int n = T * 1920 - 64;
    for (int c = 0; c < 2; c++) {
        for (int i = 0; i < n; i++) {
            const uint64_t x           = bits_of(latents[(size_t) (i / 1920) * 64 + i % 64]);
            out[(size_t) c * n + i] = signed_unit(scramble(fnv(fnv(x, (uint64_t) i), (uint64_t) c))) * 1.3f;
        }
    }
    return n;
}
