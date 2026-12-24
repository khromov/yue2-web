// A run of draws on each of the model's own logits, with the engine's settings.
// logits OUT SHARD SHARDS DRAWS FILE...   (whole vocabulary, float32, as test-lm dumps them)
#include "shared.h"
#include "sampling.h"

int main(int argc, char ** argv) {
    Shard                      shard(argv);
    const int                  draws = atoi(argv[4]);
    std::vector<Yue2Candidate> kept;
    for (int f = 5; f < argc; f++) {
        if (!shard.mine((size_t) f)) {
            continue;
        }
        const std::string raw = read_file(argv[f]);
        const float *     all = (const float *) raw.data();
        for (int p = 0; p < 2; p++) {
            const Yue2Phase      phase = p ? YUE2_PHASE_SEMANTIC : YUE2_PHASE_ABC;
            const Yue2Sampling & s     = p ? YUE2_SEMANTIC_SAMPLING : YUE2_ABC_SAMPLING;
            int                  row0, rows, lo, hi, end;
            yue2_phase_rows(phase, &row0, &rows);
            yue2_phase_range(phase, &lo, &hi, &end);
            std::vector<int> history;
            for (int step = 0; step < draws; step++) {
                yue2_distribution(all + row0, s, history, step, phase, kept);
                const int token = yue2_draw(kept, 42 + f, step);
                uint64_t  h     = FNV;
                for (const Yue2Candidate & c : kept) {
                    h = fnv(fnv(h, (uint32_t) c.id), bits_of(c.score));
                }
                if (token != end) {
                    history.push_back(token);
                }
                shard.begin(std::to_string(f - 5) + (p ? " music " : " score ") + std::to_string(step));
                fprintf(shard.out, "token %d of %zu candidates, %016llx\n", token, kept.size(), ull(h));
            }
        }
    }
}
