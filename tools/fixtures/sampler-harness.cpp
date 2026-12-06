// Reference draws for src/lib/yue2/sampling.spec.ts, from yue2.cpp src/sampling.h.
// Build: clang++ -std=c++17 -O2 -I <yue2.cpp>/src tools/fixtures/sampler-harness.cpp -o harness
// Run:   ./harness > src/lib/yue2/fixtures/sampler-cpp.txt
// Draws tokens with yue2.cpp's sampling.h over deterministic pseudo-random logits.
#include "sampling.h"
#include <cstdio>
#include <cstdint>
#include <vector>
static uint32_t lcg(uint32_t & s) { s = s * 1664525u + 1013904223u; return s; }
int main() {
    struct Case { Yue2Phase phase; Yue2Sampling s; int64_t seed; int steps; };
    Case cases[] = {
        { YUE2_PHASE_SEMANTIC, { 0.92f, 0.95f, 100, 1.3f, 100, 5, 12000 }, 4646, 60 },
        { YUE2_PHASE_ABC,      { 0.98f, 0.95f, 50, 1.005f, 100, 3, 6144 }, 287075098, 40 },
        { YUE2_PHASE_SEMANTIC, { 1.0f, 0.95f, 100, 1.2f, 50, 0, 9000 }, 5000000000LL, 40 },
        { YUE2_PHASE_ABC,      { 0.7f, 0.9f, 30, 1.005f, 100, 0, 4096 }, 7, 40 },
    };
    for (int c = 0; c < 4; c++) {
        Case & k = cases[c];
        int row0, rows; yue2_phase_rows(k.phase, &row0, &rows);
        std::vector<float> logits(rows);
        std::vector<int> history;
        std::vector<Yue2Candidate> cand;
        uint32_t st = 12345u + c;
        printf("case %d:", c);
        for (int step = 0; step < k.steps; step++) {
            for (int i = 0; i < rows; i++) logits[i] = ((float)(lcg(st) >> 8) / 16777216.0f) * 6.0f - 3.0f;
            // make a few ids strong, some recently drawn ones too
            for (int j = 0; j < 8; j++) logits[(lcg(st) >> 8) % rows] += 6.0f;
            yue2_distribution(logits.data(), k.s, history, step, k.phase, cand);
            int tok = yue2_draw(cand, k.seed, step);
            printf(" %d", tok);
            int lo, hi, end; yue2_phase_range(k.phase, &lo, &hi, &end);
            if (tok != end) history.push_back(tok);
        }
        printf("\n");
    }
}
