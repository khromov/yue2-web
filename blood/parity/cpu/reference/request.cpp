// The request's JSON (request.cpp): each one read and written back as a replay, then floats.
// request OUT SHARD SHARDS REQUESTS FLOATS
#include "shared.h"
#include "request.h"

#include <cmath>

int main(int, char ** argv) {
    Shard shard(argv);
    freopen("/dev/null", "w", stderr);
    const std::vector<std::string> requests = read_texts(argv[4]);
    for (size_t i = 0; i < requests.size(); i++) {
        if (!shard.mine(i)) {
            continue;
        }
        shard.begin(std::to_string(i));
        Yue2Request r;
        if (!request_parse_json(&r, requests[i].c_str())) {
            shard.text("MALFORMED");
            continue;
        }
        const Yue2Request replay = request_replay(r, r.abc, r.semantic_tokens, 0, 0);
        shard.text(request_to_json(&replay));
    }
    const size_t floats = strtoull(argv[5], nullptr, 10);
    for (size_t c = 0; c < floats; c++) {
        if (!shard.mine(c)) {
            continue;
        }
        Gen      g{ c * 65537 + 77 };
        uint32_t u = (uint32_t) (g.next() >> 32);
        float    f;
        memcpy(&f, &u, 4);
        if (c % 3 == 0) {
            f = (float) g.below(2000000) / 1000.0f;
        }
        Yue2Request r;
        request_init(&r);
        r.duration = f;
        shard.begin("float " + std::to_string(c));
        shard.text(request_to_json(&r));
    }
}
