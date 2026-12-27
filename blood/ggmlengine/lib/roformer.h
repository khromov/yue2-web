// BS-RoFormer, the network that splits a song into stems, on ggml: from the spectra of a window to a mask for each stem.
// The graph follows BSRoformer.cpp (https://github.com/chenmozhijin/BSRoformer.cpp, MIT, copyright (c) 2026 chenmozhijin),
// whose GGUF files it reads. What is around the network is in separate.h.
#pragma once

#include "backend.h"
#include "gguf-weights.h"

#include <algorithm>
#include <cmath>
#include <functional>
#include <stdexcept>
#include <string>
#include <vector>

struct Roformer {
    BackendPair           pair{};
    ggml_backend_sched_t  sched   = nullptr;
    ggml_context *        weights = nullptr;
    ggml_backend_buffer_t buffer  = nullptr;
    ggml_context *        inputs  = nullptr;  // on the GPU from the start: the scheduler would keep them on the processor's side
    ggml_backend_buffer_t given   = nullptr;
    ggml_context *        work    = nullptr;
    ggml_cgraph *         graph   = nullptr;
    ggml_tensor *         in = nullptr, *over_time = nullptr, *over_bands = nullptr, *out = nullptr;

    int bands = 0, dim = 0, depth = 0, heads = 0, head = 0, stems = 0, layers = 0;
    int nfft = 0, hop = 0;
    /** Values of one frame that go in, and of one frame and stem that come out: bins x channels x (re, im). */
    int              width  = 0;
    int              frames = 0;
    std::vector<int> bins_of;  // of each band
    /** The stems whose masks are made, by their number in the file. */
    std::vector<int> wanted;

    /** Asked now and then while the GPU works; false ends the run. */
    std::function<bool()> go_on;

    ggml_tensor * weight(const std::string & name) const {
        ggml_tensor * t = ggml_get_tensor(weights, name.c_str());
        if (!t) {
            throw std::runtime_error("the splitter's file has no " + name);
        }
        return t;
    }
};

static void roformer_free(Roformer * m) {
    if (m->sched) {
        ggml_backend_sched_free(m->sched);
    }
    if (m->work) {
        ggml_free(m->work);
    }
    if (m->given) {
        ggml_backend_buffer_free(m->given);
    }
    if (m->inputs) {
        ggml_free(m->inputs);
    }
    if (m->buffer) {
        ggml_backend_buffer_free(m->buffer);
    }
    if (m->weights) {
        ggml_free(m->weights);
    }
    if (m->pair.backend) {
        backend_release(m->pair.backend, m->pair.cpu_backend);
    }
    *m = {};
}

// ------------------------------------------------------------------------------------------------ the file

static void roformer_read(Roformer * m, const char * path) {
    GGUFModel gf;
    if (!gf_load(&gf, path)) {
        throw std::runtime_error(std::string("cannot read the splitter ") + path);
    }
    struct Closed {
        GGUFModel * gf;
        ~Closed() { gf_close(gf); }
    } closed{ &gf };
    auto number = [&](const char * key) {
        const int64_t at = gguf_find_key(gf.gguf, (std::string("bs_roformer.") + key).c_str());
        if (at < 0 || gguf_get_kv_type(gf.gguf, at) != GGUF_TYPE_UINT32) {
            throw std::runtime_error(std::string("this is no BS-RoFormer: it does not say its ") + key);
        }
        return (int) gguf_get_val_u32(gf.gguf, at);
    };
    m->bands = number("num_bands");
    m->dim   = number("dim");
    m->depth = number("depth");
    m->stems = number("num_stems");
    m->nfft  = number("stft_n_fft");
    m->hop   = number("stft_hop_length");

    m->pair                         = backend_init("Splitter");
    const int64_t          n        = gguf_get_n_tensors(gf.gguf);
    const ggml_init_params no_alloc = { ggml_tensor_overhead() * (size_t) (n + 1), nullptr, true };
    m->weights                      = ggml_init(no_alloc);
    for (int64_t i = 0; i < n; i++) {
        const char * name = gguf_get_tensor_name(gf.gguf, i);
        ggml_set_name(ggml_dup_tensor(m->weights, ggml_get_tensor(gf.meta, name)), name);
    }
    m->buffer = ggml_backend_alloc_ctx_tensors(m->weights, m->pair.backend);
    if (!m->buffer) {
        throw std::runtime_error(engine_no_room_words(m->pair.backend, "the splitter"));
    }
    ggml_backend_buffer_set_usage(m->buffer, GGML_BACKEND_BUFFER_USAGE_WEIGHTS);
    for (int64_t i = 0; i < n; i++) {
        ggml_tensor * t  = ggml_get_tensor(m->weights, gguf_get_tensor_name(gf.gguf, i));
        const size_t  at = gf.data_offset + gguf_get_tensor_offset(gf.gguf, i);
        if (at + ggml_nbytes(t) > gf.file_size) {
            throw std::runtime_error("the splitter's file is cut short");
        }
        ggml_backend_tensor_set(t, gf.mapping + at, 0, ggml_nbytes(t));
    }

    // every bin belongs to one band, in order, both channels side by side: what separate.h lays out
    ggml_tensor *        per_band = m->weight("buffer_num_freqs_per_band");
    std::vector<int32_t> bins((size_t) ggml_nelements(per_band));
    if (per_band->type != GGML_TYPE_I32 || (int) bins.size() != m->bands) {
        throw std::runtime_error("the splitter's bands are not what they should be");
    }
    ggml_backend_tensor_get(per_band, bins.data(), 0, ggml_nbytes(per_band));
    m->bins_of.assign(bins.begin(), bins.end());
    for (int b : m->bins_of) {
        m->width += 4 * b;
    }
    ggml_tensor *        order = m->weight("buffer_freq_indices");
    std::vector<int32_t> place((size_t) ggml_nelements(order));
    bool plain = order->type == GGML_TYPE_I32 && m->width == 4 * (m->nfft / 2 + 1) && (int) place.size() == m->width / 2;
    if (plain) {
        ggml_backend_tensor_get(order, place.data(), 0, ggml_nbytes(order));
    }
    for (size_t i = 0; plain && i < place.size(); i++) {
        plain = place[i] == (int32_t) i;
    }
    if (!plain) {
        throw std::runtime_error("the splitter's bands overlap: that kind is not known here");
    }

    // the gates have a value for each head
    m->heads = std::max(1, (int) m->weight("blk.0.time_attn_gate.weight")->ne[1]);
    m->head  = (int) m->weight("blk.0.time_attn_qkv.weight")->ne[1] / 3 / m->heads;
    while (ggml_get_tensor(m->weights, ("mask_est.0.freq.0.mlp." + std::to_string(2 * m->layers) + ".weight").c_str())) {
        m->layers++;
    }
    if (m->layers < 1 || m->head < 1) {
        throw std::runtime_error("the splitter's file is not complete");
    }
}

// ------------------------------------------------------------------------------------------------ the graph

struct RoformerPen {
    Roformer *     m;
    ggml_context * c;

    ggml_tensor * linear(const std::string & name, ggml_tensor * x, bool bias) {
        ggml_tensor * y = ggml_mul_mat(c, m->weight(name + ".weight"), x);
        return bias ? ggml_add(c, y, m->weight(name + ".bias")) : y;
    }

    ggml_tensor * norm(const std::string & name, ggml_tensor * x) {
        return ggml_mul(c, ggml_rms_norm(c, x, 1e-12f), m->weight(name + ".weight"));
    }

    /** Along `n` places, for each of `rows` sequences: x is [dim, n, rows]. */
    ggml_tensor * attend(const std::string & name, ggml_tensor * x, ggml_tensor * places) {
        const int64_t n = x->ne[1], rows = x->ne[2], inner = m->heads * m->head;
        ggml_tensor * y   = norm(name + "_norm", x);
        ggml_tensor * w   = m->weight(name + "_qkv.weight");
        ggml_tensor * qkv = ggml_mul_mat(c, w, y);
        const size_t  f   = sizeof(float);
        auto          part = [&](int which) {
            return ggml_view_4d(c, qkv, m->head, m->heads, n, rows, m->head * f, qkv->nb[1], qkv->nb[2], (size_t) which * (size_t) inner * f);
        };
        auto turned = [&](int which) {
            return ggml_rope_ext(c, part(which), places, nullptr, m->head, GGML_ROPE_TYPE_NORMAL, 0, 10000.0f, 1.0f, 0.0f, 1.0f, 0.0f, 0.0f);
        };
        ggml_tensor * q = ggml_permute(c, turned(0), 0, 2, 1, 3);
        ggml_tensor * k = ggml_permute(c, turned(1), 0, 2, 1, 3);
        ggml_tensor * v = ggml_cont(c, ggml_permute(c, part(2), 0, 2, 1, 3));
        ggml_tensor * a    = ggml_flash_attn_ext(c, q, k, v, nullptr, 1.0f / std::sqrt((float) m->head), 0.0f, 0.0f);
        ggml_tensor * gate = ggml_sigmoid(c, linear(name + "_gate", y, true));
        a                  = ggml_mul(c, a, ggml_reshape_4d(c, gate, 1, m->heads, n, rows));
        return ggml_add(c, x, linear(name + "_out", ggml_reshape_3d(c, a, inner, n, rows), false));
    }

    ggml_tensor * think(const std::string & name, ggml_tensor * x) {
        ggml_tensor * y = ggml_gelu_erf(c, linear(name + "_in", norm(name + "_norm", x), true));
        return ggml_add(c, x, linear(name + "_out", y, true));
    }

    ggml_tensor * joined(const std::vector<ggml_tensor *> & all, int along, size_t from, size_t to) {
        if (to - from == 1) {
            return all[from];
        }
        const size_t half = from + (to - from) / 2;
        return ggml_concat(c, joined(all, along, from, half), joined(all, along, half, to), along);
    }
};

static void roformer_build(Roformer * m, int frames, const std::vector<int> & wanted) {
    m->frames = frames;
    m->wanted = wanted;
    // a few thousand nodes, most of them the small networks at the end: one for each band and stem
    const size_t           nodes  = 16384;
    const ggml_init_params params = { ggml_tensor_overhead() * nodes + ggml_graph_overhead_custom(nodes, false), nullptr, true };
    m->work                       = ggml_init(params);
    ggml_context * c              = m->work;
    m->graph                      = ggml_new_graph_custom(c, nodes, false);
    RoformerPen   pen{ m, c };
    const int64_t D = m->dim, B = m->bands, T = frames;
    const size_t  f = sizeof(float);

    m->inputs     = ggml_init({ ggml_tensor_overhead() * 4, nullptr, true });
    m->in         = ggml_new_tensor_2d(m->inputs, GGML_TYPE_F32, m->width, T);
    m->over_time  = ggml_new_tensor_1d(m->inputs, GGML_TYPE_I32, T);
    m->over_bands = ggml_new_tensor_1d(m->inputs, GGML_TYPE_I32, B);
    m->given      = ggml_backend_alloc_ctx_tensors(m->inputs, m->pair.backend);
    if (!m->given) {
        throw std::runtime_error(engine_no_room_words(m->pair.backend, "the splitter"));
    }

    // each band of the spectrum becomes one place
    std::vector<ggml_tensor *> parts;
    size_t                     at = 0;
    for (int b = 0; b < m->bands; b++) {
        const std::string name  = "band_split." + std::to_string(b);
        const int64_t     n     = 4 * m->bins_of[(size_t) b];
        ggml_tensor *     piece = pen.norm(name + ".norm", ggml_view_2d(c, m->in, n, T, m->in->nb[1], at * f));
        parts.push_back(ggml_reshape_3d(c, pen.linear(name + ".linear", piece, true), D, 1, T));
        at += (size_t) n;
    }
    ggml_tensor * x = pen.joined(parts, 1, 0, parts.size());  // [dim, bands, frames]

    for (int l = 0; l < m->depth; l++) {
        const std::string name = "blk." + std::to_string(l) + ".";
        x                      = ggml_cont(c, ggml_permute(c, x, 0, 2, 1, 3));  // [dim, frames, bands]
        x                      = pen.think(name + "time_ff", pen.attend(name + "time_attn", x, m->over_time));
        x                      = ggml_cont(c, ggml_permute(c, x, 0, 2, 1, 3));
        x                      = pen.think(name + "freq_ff", pen.attend(name + "freq_attn", x, m->over_bands));
        // where a run can be stopped
        ggml_format_name(x, "layer.%d", l);
    }
    x = pen.norm("final_norm", x);

    std::vector<ggml_tensor *> masks;
    for (int s : wanted) {
        std::vector<ggml_tensor *> pieces;
        for (int b = 0; b < m->bands; b++) {
            const std::string name = "mask_est." + std::to_string(s) + ".freq." + std::to_string(b) + ".mlp.";
            ggml_tensor *     y    = ggml_view_2d(c, x, D, T, x->nb[2], (size_t) b * x->nb[1]);
            for (int i = 0; i < m->layers; i++) {
                y = pen.linear(name + std::to_string(2 * i), i ? ggml_tanh(c, y) : y, true);
            }
            // half of it says how much of the other half counts
            const int64_t n    = y->ne[0] / 2;
            ggml_tensor * much = ggml_sigmoid(c, ggml_cont(c, ggml_view_2d(c, y, n, T, y->nb[1], (size_t) n * f)));
            pieces.push_back(ggml_reshape_3d(c, ggml_mul(c, ggml_view_2d(c, y, n, T, y->nb[1], 0), much), n, 1, T));
        }
        masks.push_back(pen.joined(pieces, 0, 0, pieces.size()));
        ggml_format_name(masks.back(), "layer.mask%d", s);
    }
    m->out = pen.joined(masks, 1, 0, masks.size());  // [width, stems, frames]
    ggml_set_output(m->out);
    ggml_build_forward_expand(m->graph, m->out);
    if (m->out->ne[0] != m->width) {
        throw std::runtime_error("the splitter's masks do not fit its spectra");
    }

    m->sched = backend_sched_new(m->pair, (int) nodes);
    ggml_backend_sched_set_eval_callback(
        m->sched,
        [](ggml_tensor * t, bool ask, void * data) {
            if (ask) {
                return !std::strncmp(t->name, "layer.", 6);
            }
            const Roformer * mine = (const Roformer *) data;
            return !mine->go_on || mine->go_on();
        },
        m);
    // once for all runs: a graph that was placed keeps its places, and must not be placed again
    if (!ggml_backend_sched_alloc_graph(m->sched, m->graph)) {
        throw std::runtime_error(engine_no_room_words(m->pair.backend, "the splitter"));
    }
}

// The masks of a window: `spectra` is [frames][bin][channel][re, im], and `masks` the same for each wanted stem of a frame,
// one after the other. False if `go_on` said so.
static bool roformer_run(Roformer * m, const float * spectra, float * masks) {
    std::vector<int32_t> places((size_t) std::max(m->frames, m->bands));
    for (size_t i = 0; i < places.size(); i++) {
        places[i] = (int32_t) i;
    }
    ggml_backend_tensor_set(m->in, spectra, 0, ggml_nbytes(m->in));
    ggml_backend_tensor_set(m->over_time, places.data(), 0, ggml_nbytes(m->over_time));
    ggml_backend_tensor_set(m->over_bands, places.data(), 0, ggml_nbytes(m->over_bands));
    const ggml_status status = ggml_backend_sched_graph_compute(m->sched, m->graph);
    if (status != GGML_STATUS_SUCCESS) {
        throw std::runtime_error("the splitter failed on the GPU");
    }
    if (m->go_on && !m->go_on()) {
        return false;
    }
    ggml_backend_tensor_get(m->out, masks, 0, ggml_nbytes(m->out));
    return true;
}
