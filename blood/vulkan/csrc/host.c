/* What the port asks of the system beside Vulkan, which Windows has under other names: files read at an
   offset, a short sleep, and a fill with words of 4 bytes (`wmemset` fills 2 at a time there). */
#ifndef _WIN32
#define _GNU_SOURCE
#endif
#include <stdint.h>
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <fcntl.h>
#include <io.h>
#include <stdlib.h>
#include <sys/stat.h>
#else
#include <fcntl.h>
#include <unistd.h>
#endif

/* Opens a file for reading, by its path in UTF-8. Programs it starts do not get it. -1 if it cannot. */
int32_t yue_open(const char *path) {
#ifdef _WIN32
	int n = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, path, -1, NULL, 0);
	wchar_t *wide = n > 0 ? malloc((size_t) n * sizeof *wide) : NULL;
	if (!wide) return -1;
	MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, path, -1, wide, n);
	int fd = _wopen(wide, _O_RDONLY | _O_BINARY | _O_NOINHERIT);
	free(wide);
	return fd;
#else
	return open(path, O_RDONLY | O_CLOEXEC);
#endif
}

int32_t yue_close(int32_t fd) {
#ifdef _WIN32
	return _close(fd);
#else
	return close(fd);
#endif
}

/* Reads up to `n` bytes at `offset`: how many it got, 0 at the end of the file, or less if it failed. */
int64_t yue_pread(int32_t fd, uint8_t *dst, uint64_t n, int64_t offset) {
#ifdef _WIN32
	OVERLAPPED at = { 0 };
	at.Offset = (DWORD) offset;
	at.OffsetHigh = (DWORD) ((uint64_t) offset >> 32);
	DWORD got = 0;
	/* one call takes 32 bits of length: callers ask again for the rest */
	DWORD ask = n > (1u << 30) ? 1u << 30 : (DWORD) n;
	if (!ReadFile((HANDLE) _get_osfhandle(fd), dst, ask, &got, &at)) return GetLastError() == ERROR_HANDLE_EOF ? 0 : -1;
	return got;
#else
	return pread(fd, dst, n, offset);
#endif
}

void yue_sleep_us(uint32_t us) {
#ifdef _WIN32
	/* Sleep() wakes up to 16 ms late; this timer, of Windows 10 1803 and later, does not */
	static __thread HANDLE timer;
	if (!timer) timer = CreateWaitableTimerExW(NULL, NULL, CREATE_WAITABLE_TIMER_HIGH_RESOLUTION, TIMER_ALL_ACCESS);
	LARGE_INTEGER due;
	due.QuadPart = -(LONGLONG) us * 10;
	if (timer && SetWaitableTimer(timer, &due, 0, NULL, NULL, FALSE)) WaitForSingleObject(timer, INFINITE);
	else Sleep((us + 999) / 1000);
#else
	usleep(us);
#endif
}

void yue_fill_words(uint32_t *dst, uint32_t word, uint64_t n) {
	for (uint64_t i = 0; i < n; i++) dst[i] = word;
}
