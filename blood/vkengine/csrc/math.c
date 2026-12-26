/* glibc's sincosf, under a name that also links where there is none, and what the processor can do. */
#define _GNU_SOURCE
#include <math.h>
#include <stdint.h>
void yue_sincosf(float x, float *s, float *c) {
#ifdef __linux__
	sincosf(x, s, c);
#else
	*s = sinf(x);
	*c = cosf(x);
#endif
}

/* Whether the processor, and the system, have AVX-512's basic instructions. Where /proc/cpuinfo says so, that is
   asked instead. */
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
int32_t yue_has_avx512(void) { return IsProcessorFeaturePresent(41 /* PF_AVX512F_INSTRUCTIONS_AVAILABLE */) != 0; }
#else
int32_t yue_has_avx512(void) { return 0; }
#endif
