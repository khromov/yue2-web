// What the reference programs share: the generator and the hash that the Blood side has too
// (exact/shared.blood), and the output format.
//
// Every program is called as PROGRAM OUT SHARD SHARDS ... and does the cases whose number leaves SHARD
// when divided by SHARDS. A case is written as a byte 0x1e, its name, a line feed and its result.
#pragma once
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iterator>
#include <string>
#include <vector>

// splitmix64
struct Gen {
    uint64_t s;

    uint64_t next() {
        uint64_t z = (s += 0x9E3779B97F4A7C15ull);
        z          = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
        z          = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
        return z ^ (z >> 31);
    }

    uint64_t below(uint64_t n) { return next() % n; }
};

static const uint64_t FNV = 0xcbf29ce484222325ull;

static uint64_t fnv(uint64_t h, uint64_t x) {
    return (h ^ x) * 0x100000001B3ull;
}

static uint32_t bits_of(float f) {
    uint32_t u;
    memcpy(&u, &f, 4);
    return u;
}

static uint64_t bits_of(double f) {
    uint64_t u;
    memcpy(&u, &f, 8);
    return u;
}

static uint64_t hash_floats(const float * x, size_t n) {
    uint64_t h = FNV;
    for (size_t i = 0; i < n; i++) {
        h = fnv(h, bits_of(x[i]));
    }
    return h;
}

static uint64_t hash_ints(const int * x, size_t n) {
    uint64_t h = FNV;
    for (size_t i = 0; i < n; i++) {
        h = fnv(h, (uint32_t) x[i]);
    }
    return h;
}

static uint64_t hash_bytes(const std::string & s) {
    uint64_t h = FNV;
    for (unsigned char c : s) {
        h = fnv(h, c);
    }
    return h;
}

static unsigned long long ull(uint64_t x) {
    return (unsigned long long) x;
}

static std::string read_file(const char * path) {
    std::ifstream f(path, std::ios::binary);
    if (!f) {
        fprintf(stderr, "cannot read %s\n", path);
        exit(1);
    }
    return std::string((std::istreambuf_iterator<char>(f)), {});
}

// The texts of a file, each ended by a NUL
static std::vector<std::string> read_texts(const char * path) {
    const std::string        all = read_file(path);
    std::vector<std::string> out;
    for (size_t at = 0; at < all.size();) {
        size_t end = all.find('\0', at);
        out.push_back(all.substr(at, end - at));
        at = end + 1;
    }
    return out;
}

struct Shard {
    FILE * out;
    size_t index, count;

    Shard(char ** argv) : out(fopen(argv[1], "wb")), index((size_t) atoi(argv[2])), count((size_t) atoi(argv[3])) {
        if (!out) {
            fprintf(stderr, "cannot write %s\n", argv[1]);
            exit(1);
        }
    }

    ~Shard() { fclose(out); }

    bool mine(size_t i) const { return i % count == index; }

    void begin(const std::string & name) { fprintf(out, "\x1e%s\n", name.c_str()); }

    void text(const std::string & s) { fwrite(s.data(), 1, s.size(), out); }
};
