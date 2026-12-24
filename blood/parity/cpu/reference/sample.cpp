// Guidance, distribution and draw (sampling.h) on logits made from the case's number.
// sample OUT SHARD SHARDS CASES
//
// core/sampling_tests.blood holds a few of these cases with their results.
#include "shared.h"
#include "sampling.h"

int main(int, char ** argv) {
    Shard                      shard(argv);
    const uint64_t             cases = strtoull(argv[4], nullptr, 10);
    std::vector<float>         streams[3], mixed;
    std::vector<int>           history;
    std::vector<Yue2Candidate> kept;
    for (uint64_t c = 0; c < cases; c++) {
        if (!shard.mine(c)) {
            continue;
        }
        Gen       g{ c * 1000003ull + 17 };
        Yue2Phase phase = g.below(4) == 0 ? YUE2_PHASE_ABC : YUE2_PHASE_SEMANTIC;
        int       row0, rows, lo, hi, end;
        yue2_phase_rows(phase, &row0, &rows);
        yue2_phase_range(phase, &lo, &hi, &end);
        const int n = 1 + (int) g.below(3);
        // Coarse logits tie often, fine ones rarely
        const uint32_t levels = g.below(3) == 0 ? 64u << g.below(8) : 1u << 24;
        const float    span   = (float) (1 + g.below(40));
        for (int k = 0; k < n; k++) {
            streams[k].resize((size_t) rows);
            for (int i = 0; i < rows; i++) {
                const uint32_t w = (uint32_t) (g.next() >> 32) % levels;
                streams[k][i]    = ((float) w / (float) levels) * span - span * 0.5f;
            }
        }
        const float  temperatures[] = { 0.0f, 0.7f, 0.92f, 0.98f, 1.0f, 1.7f, 5.0f, 0.05f };
        const float  top_ps[]       = { 0.95f, 0.9f, 1.0f, 0.5f, 0.99f, 0.01f };
        const int    top_ks[]       = { 30, 50, 100, 1, 2, 7, 24, 129, 500, 40000 };
        const float  penalties[]    = { 1.0f, 1.005f, 1.2f, 1.3f, 0.8f };
        const int    windows[]      = { 1, 50, 100 };
        const float  scales[]       = { 2.4f, 2.0f, 1.6f, 1.01f };
        Yue2Sampling s;
        s.temperature        = temperatures[g.below(8)];
        s.top_p              = top_ps[g.below(6)];
        s.top_k              = top_ks[g.below(10)];
        s.repetition_penalty = penalties[g.below(5)];
        s.penalty_window     = windows[g.below(3)];
        s.min_tokens         = (int) g.below(3) * 100;
        s.max_tokens         = 9000;
        const int step       = (int) g.below(300);
        history.clear();
        const uint64_t spread  = 1 + g.below(200);
        const int      written = (int) g.below(150);
        for (int i = 0; i < written; i++) {
            history.push_back(lo + (int) (g.below(spread) * 131 % (uint64_t) (hi - lo)));
        }
        const float   cfg_scale    = scales[g.below(4)];
        const float   lyrics_scale = scales[g.below(4)];
        const int64_t seed         = g.below(3) == 0 ? (int64_t) g.next() : (int64_t) g.below(1000);

        // The two mixes as generate.h writes them: the compiler fuses them the same way here
        const float * cond   = streams[0].data();
        const float * uncond = streams[1].data();
        const float * styled = streams[2].data();
        const float * logits = cond;
        mixed.resize((size_t) rows);
        if (n == 3) {
            for (int k = 0; k < rows; k++) {
                mixed[k] = uncond[k] + cfg_scale * (styled[k] - uncond[k]) + lyrics_scale * (cond[k] - styled[k]);
            }
            logits = mixed.data();
        } else if (n == 2) {
            for (int k = 0; k < rows; k++) {
                mixed[k] = uncond[k] + cfg_scale * (cond[k] - uncond[k]);
            }
            logits = mixed.data();
        }
        yue2_distribution(logits, s, history, step, phase, kept);
        const int token = yue2_draw(kept, seed, step);
        uint64_t  h     = FNV;
        int       ties  = 0;
        for (size_t i = 0; i < kept.size(); i++) {
            h = fnv(fnv(h, (uint32_t) kept[i].id), bits_of(kept[i].score));
            ties += i > 0 && kept[i].score == kept[i - 1].score;
        }
        shard.begin(std::to_string(c));
        fprintf(shard.out, "token %d of %zu candidates, %d ties, %016llx, logits %016llx\n", token, kept.size(), ties, ull(h),
                ull(hash_floats(logits, (size_t) rows)));
    }

    // Penalties whose power leaves the range of a float: the score becomes an infinity, or a NaN when the
    // logit is 0 as well
    for (uint64_t c = 0; c <= 64; c++) {
        if (!shard.mine(c)) {
            continue;
        }
        const bool         nan = c == 64;
        Gen                g{ c * 6151 + 3 };
        std::vector<float> logits(32769);
        for (float & x : logits) {
            x = (float) (uint32_t) (g.next() >> 40) * (1.0f / 16777216.0f) * 20.0f;
        }
        const float  penalties[] = { 0.3f, 0.05f, 4.0f, 30.0f };
        const int    repeats[]   = { 1, 50, 100 };
        Yue2Sampling s           = YUE2_SEMANTIC_SAMPLING;
        s.repetition_penalty     = nan ? 0.3f : penalties[g.below(4)];
        s.temperature            = g.below(2) ? 0.92f : 0.0f;
        const int              code   = nan ? 20000 : (int) (g.below(2) ? g.below(32768) : g.below(10));
        const float            raw    = nan ? 0.0f : g.below(2) ? 3.0f : -3.0f;
        const size_t           n      = nan ? 100 : (size_t) repeats[g.below(3)];
        const std::vector<int> many(n, YUE2_CODEC_OFFSET + code);
        logits[(size_t) code + 1] = raw;
        yue2_distribution(logits.data(), s, many, 800, YUE2_PHASE_SEMANTIC, kept);
        const int token = yue2_draw(kept, 42, 800);
        uint64_t  h     = FNV;
        for (const Yue2Candidate & k : kept) {
            h = fnv(fnv(h, (uint32_t) k.id), bits_of(k.score));
        }
        shard.begin(nan ? "a penalty that makes a NaN" : "penalty " + std::to_string(c));
        fprintf(shard.out, "token %d of %zu candidates, %016llx\n", token, kept.size(), ull(h));
    }
}
