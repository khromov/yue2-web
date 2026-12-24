// The score guard (score-guard.h): the verdict, the length, the floor and the mended header.
// guard OUT SHARD SHARDS SCORES      or: guard OUT cases   (writes the reference's own test cases)
#include "shared.h"
#include "score-guard.h"

#include "score-guard-cases.h"

int main(int argc, char ** argv) {
    if (argc == 3) {
        std::ofstream out(argv[1], std::ios::binary);
        for (const Yue2GuardCase & c : YUE2_GUARD_CASES) {
            out << c.abc << '\0';
        }
        return 0;
    }
    Shard                          shard(argv);
    const std::vector<std::string> scores = read_texts(argv[4]);
    for (size_t i = 0; i < scores.size(); i++) {
        if (!shard.mine(i)) {
            continue;
        }
        std::string           warning;
        const std::string     fault  = yue2_score_broken(scores[i], &warning);
        const Yue2ScoreLength length = yue2_score_seconds(scores[i]);
        const std::string     filled = yue2_score_fill_header(scores[i]);
        shard.begin(std::to_string(i));
        fprintf(shard.out, "seconds %016llx, %d bars, bpm %016llx, floors %d %d, filled %016llx\n", ull(bits_of(length.seconds)), length.bars,
                ull(bits_of(length.bpm)), yue2_floor_for_plan(750 + (int) (i * 7 % 12000), length.seconds, 25),
                yue2_floor_for_plan(100, length.seconds, 25), ull(hash_bytes(filled)));
        shard.text("fault [" + fault + "]\nwarning [" + warning + "]\n");
    }
}
