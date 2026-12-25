/* glibc's sincosf, under a name that also links where there is none. */
#define _GNU_SOURCE
#include <math.h>
void yue_sincosf(float x, float *s, float *c) {
#ifdef __linux__
	sincosf(x, s, c);
#else
	*s = sinf(x);
	*c = cosf(x);
#endif
}
