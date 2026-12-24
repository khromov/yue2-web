// WAV files as yue-synth writes them (audio-io.h).
// wav OUT SHARD SHARDS AUDIO.f32...   (planar stereo float32)
#include "shared.h"
#include "audio-io.h"

int main(int argc, char ** argv) {
    Shard             shard(argv);
    const char *      formats[] = { "wav16", "wav24", "wav32" };
    const std::string path      = std::string(argv[1]) + ".wav";
    for (int f = 4; f < argc; f++) {
        for (int k = 0; k < 3; k++) {
            if (!shard.mine((size_t) (f * 3 + k))) {
                continue;
            }
            std::string audio = read_file(argv[f]);
            bool        mp3   = false;
            WavFormat   format;
            audio_parse_format(formats[k], mp3, format);
            if (!audio_write(path.c_str(), (float *) &audio[0], (int) (audio.size() / 8), 48000, mp3, format)) {
                return 1;
            }
            const std::string wav = read_file(path.c_str());
            shard.begin(std::to_string(f - 4) + " " + formats[k]);
            fprintf(shard.out, "%zu bytes, %016llx, ", wav.size(), ull(hash_bytes(wav)));
            for (size_t i = 0; i < wav.size() && i < 80; i++) {
                fprintf(shard.out, "%02x", (unsigned char) wav[i]);
            }
            fprintf(shard.out, "\n");
        }
    }
    remove(path.c_str());
}
