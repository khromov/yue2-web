/* Whether stdin has something to read and stdout takes more, without waiting for either. */
#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#else
#include <poll.h>
#endif
#include <stdint.h>

/* The end of the stream counts as something: reading it tells that nobody is there any more. */
int32_t yue_wire_has(int32_t fd) {
#ifdef _WIN32
	HANDLE h = GetStdHandle(fd == 0 ? STD_INPUT_HANDLE : STD_OUTPUT_HANDLE);
	DWORD there = 0;
	switch (GetFileType(h)) {
	case FILE_TYPE_PIPE: return !PeekNamedPipe(h, NULL, 0, NULL, &there, NULL) || there > 0;
	case FILE_TYPE_CHAR: return 0; /* a console says that keys were pressed, not that a line is there */
	default: return 1;
	}
#else
	struct pollfd p = { fd, POLLIN, 0 };
	return poll(&p, 1, 0) > 0;
#endif
}

int32_t yue_wire_takes(int32_t fd) {
#ifdef _WIN32
	(void) fd; /* a pipe does not tell: whoever starts the engine there has to keep reading */
	return 1;
#else
	struct pollfd p = { fd, POLLOUT, 0 };
	return poll(&p, 1, 0) > 0;
#endif
}
