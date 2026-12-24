// The tokenizer (bpe.h, unicode.h): the ids of each text, and the text of random ids.
// tokenizer OUT SHARD SHARDS MODEL.gguf TEXTS DECODES
#include "shared.h"
#include "bpe.h"

int main(int, char ** argv) {
    Shard        shard(argv);
    BPETokenizer tok;
    if (!load_bpe_from_gguf(&tok, argv[4])) {
        return 1;
    }
    const std::vector<std::string> texts = read_texts(argv[5]);
    for (size_t i = 0; i < texts.size(); i++) {
        if (!shard.mine(i)) {
            continue;
        }
        const std::vector<int> ids = bpe_encode(&tok, texts[i]);
        shard.begin(std::to_string(i));
        for (int id : ids) {
            fprintf(shard.out, "%d ", id);
        }
        fprintf(shard.out, "\nback %016llx\n", ull(hash_bytes(bpe_decode(&tok, ids))));
    }
    const size_t decodes = strtoull(argv[6], nullptr, 10);
    for (size_t c = 0; c < decodes; c++) {
        if (!shard.mine(c)) {
            continue;
        }
        Gen              g{ c * 31337 + 5 };
        std::vector<int> ids;
        const uint64_t   n = g.below(20);
        for (uint64_t i = 0; i < n; i++) {
            ids.push_back((int) g.below(151860));  // some past the vocabulary's end
        }
        shard.begin("decode " + std::to_string(c));
        fprintf(shard.out, "%016llx\n", ull(hash_bytes(bpe_decode(&tok, ids))));
    }
}
