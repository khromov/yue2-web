/* The library `yue2-ggml` (lib/engine.cpp), opened when it is needed: the program runs without it. Each call of the
   library has one here of the same name with `yue_` before it. */
#ifndef _WIN32
#define _GNU_SOURCE
#endif
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#else
#include <dlfcn.h>
#endif

#define VERSION 2

#define CALLS(X) \
	X(int32_t, version, (void)) \
	X(void, trouble, (uint8_t *, uint64_t)) \
	X(void *, open, (const char *, const char *, const char *, int32_t)) \
	X(void, close, (void *)) \
	X(void, slow, (void *, uint8_t *, uint64_t)) \
	X(int32_t, load, (void *, int32_t)) \
	X(int32_t, kv_configure, (void *, int32_t, int32_t)) \
	X(int32_t, kv_sets, (void *)) \
	X(int32_t, kv_len, (void *, int32_t)) \
	X(void, kv_trim, (void *, int32_t, int32_t)) \
	X(int32_t, kv_copy, (void *, int32_t, int32_t)) \
	X(void, kv_free, (void *)) \
	X(int32_t, forward, (void *, int32_t, const int32_t *, int32_t, int32_t, int32_t, float *)) \
	X(int32_t, step, (void *, const int32_t *, const int32_t *, int32_t, int32_t, int32_t, float *)) \
	X(float, shift, (void *)) \
	X(int32_t, velocity, (void *, const float *, int32_t, int32_t, int32_t, float, float *)) \
	X(int32_t, decode, (void *, const float *, int32_t)) \
	X(int32_t, decode_wait, (void *, uint32_t, uint32_t *, uint32_t *)) \
	X(int32_t, decode_take, (void *, float *, uint64_t)) \
	X(void *, splitter_open, (const char *, const char *, int32_t)) \
	X(void, splitter_close, (void *)) \
	X(void, splitter_slow, (void *, uint8_t *, uint64_t)) \
	X(int32_t, split, (void *, const char *, const char *)) \
	X(int32_t, split_wait, (void *, uint32_t, uint32_t *, uint32_t *)) \
	X(void, split_stop, (void *)) \
	X(int64_t, hear, (const char *, const char *, float, float))

#define FIELD(type, name, args) type (*name) args;
static struct { CALLS(FIELD) } lib;
static int ready;
static char said[512];

static void *find(void *in, const char *name) {
#ifdef _WIN32
	return (void *) (uintptr_t) GetProcAddress((HMODULE) in, name);
#else
	return dlsym(in, name);
#endif
}

static void let_go(void *in) {
#ifdef _WIN32
	FreeLibrary((HMODULE) in);
#else
	dlclose(in);
#endif
}

/* Opens the library at `path`, in UTF-8: 1 if it is there and is one this program knows. Once open it stays. The systems
   look for a name without a folder elsewhere than here, so the path is made a whole one. */
int32_t yue_ygg_library(const char *path) {
	if (ready) return 1;
#ifdef _WIN32
	int n = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, path, -1, NULL, 0);
	wchar_t *wide = n > 0 ? malloc((size_t) n * sizeof *wide) : NULL;
	void *in = NULL;
	if (wide) {
		MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, path, -1, wide, n);
		DWORD most = GetFullPathNameW(wide, 0, NULL, NULL);
		wchar_t *whole = most ? malloc(most * sizeof *whole) : NULL;
		/* what it needs may lie beside it */
		if (whole && GetFullPathNameW(wide, most, whole, NULL)) in = LoadLibraryExW(whole, NULL, LOAD_WITH_ALTERED_SEARCH_PATH);
		free(whole);
		free(wide);
	}
	if (!in) {
		snprintf(said, sizeof said, "Windows cannot load it (error %lu)", (unsigned long) GetLastError());
		return 0;
	}
#else
	char *whole = realpath(path, NULL);
	void *in = dlopen(whole ? whole : path, RTLD_NOW | RTLD_LOCAL);
	free(whole);
	if (!in) {
		const char *why = dlerror();
		snprintf(said, sizeof said, "%s", why ? why : "it cannot be loaded");
		return 0;
	}
#endif
#define LOOK(type, name, args) \
	if (!(lib.name = (type (*) args) (uintptr_t) find(in, "ygg_" #name))) { \
		snprintf(said, sizeof said, "it has no ygg_" #name ": it is not the one this program was made with"); \
		let_go(in); \
		return 0; \
	}
	CALLS(LOOK)
	if (lib.version() != VERSION) {
		snprintf(said, sizeof said, "it is of version %d, and this program wants %d: build it again", (int) lib.version(), VERSION);
		let_go(in);
		return 0;
	}
	ready = 1;
	return 1;
}

/* What was wrong with the last call: the library's word, or before it is open, the loader's. */
void yue_ygg_trouble(uint8_t *out, uint64_t n) {
	if (ready) lib.trouble(out, n);
	else snprintf((char *) out, (size_t) n, "%s", said);
}

static void *engine_of(uint64_t h) { return (void *) (uintptr_t) h; }

uint64_t yue_ygg_open(const char *model, const char *decoder, const char *gpu, int32_t index) { return (uint64_t) (uintptr_t) lib.open(model, decoder, gpu, index); }
void yue_ygg_close(uint64_t h) { lib.close(engine_of(h)); }
void yue_ygg_slow(uint64_t h, uint8_t *out, uint64_t n) { lib.slow(engine_of(h), out, n); }
int32_t yue_ygg_load(uint64_t h, int32_t which) { return lib.load(engine_of(h), which); }
int32_t yue_ygg_kv_configure(uint64_t h, int32_t sets, int32_t rows) { return lib.kv_configure(engine_of(h), sets, rows); }
int32_t yue_ygg_kv_sets(uint64_t h) { return lib.kv_sets(engine_of(h)); }
int32_t yue_ygg_kv_len(uint64_t h, int32_t set) { return lib.kv_len(engine_of(h), set); }
void yue_ygg_kv_trim(uint64_t h, int32_t set, int32_t len) { lib.kv_trim(engine_of(h), set, len); }
int32_t yue_ygg_kv_copy(uint64_t h, int32_t from, int32_t to) { return lib.kv_copy(engine_of(h), from, to); }
void yue_ygg_kv_free(uint64_t h) { lib.kv_free(engine_of(h)); }
int32_t yue_ygg_forward(uint64_t h, int32_t set, const int32_t *tokens, int32_t n, int32_t row0, int32_t rows, float *logits) {
	return lib.forward(engine_of(h), set, tokens, n, row0, rows, logits);
}
int32_t yue_ygg_step(uint64_t h, const int32_t *tokens, const int32_t *sets, int32_t n, int32_t row0, int32_t rows, float *logits) {
	return lib.step(engine_of(h), tokens, sets, n, row0, rows, logits);
}
float yue_ygg_shift(uint64_t h) { return lib.shift(engine_of(h)); }
int32_t yue_ygg_velocity(uint64_t h, const float *x, int32_t frames, int32_t ar_len, int32_t set, float t, float *v) {
	return lib.velocity(engine_of(h), x, frames, ar_len, set, t, v);
}
int32_t yue_ygg_decode(uint64_t h, const float *latents, int32_t frames) { return lib.decode(engine_of(h), latents, frames); }
int32_t yue_ygg_decode_wait(uint64_t h, uint32_t ms, uint32_t *begun, uint32_t *tiles) { return lib.decode_wait(engine_of(h), ms, begun, tiles); }
int32_t yue_ygg_decode_take(uint64_t h, float *audio, uint64_t n) { return lib.decode_take(engine_of(h), audio, n); }
uint64_t yue_ygg_splitter_open(const char *model, const char *gpu, int32_t index) { return (uint64_t) (uintptr_t) lib.splitter_open(model, gpu, index); }
void yue_ygg_splitter_close(uint64_t h) { lib.splitter_close(engine_of(h)); }
void yue_ygg_splitter_slow(uint64_t h, uint8_t *out, uint64_t n) { lib.splitter_slow(engine_of(h), out, n); }
int32_t yue_ygg_split(uint64_t h, const char *from, const char *to) { return lib.split(engine_of(h), from, to); }
int32_t yue_ygg_split_wait(uint64_t h, uint32_t ms, uint32_t *windows, uint32_t *of) { return lib.split_wait(engine_of(h), ms, windows, of); }
void yue_ygg_split_stop(uint64_t h) { lib.split_stop(engine_of(h)); }
int64_t yue_ygg_hear(const char *from, const char *to, float lowest, float highest) { return lib.hear(from, to, lowest, highest); }
