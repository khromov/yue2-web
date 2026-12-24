// gpu-clock SECONDS: every SECONDS a line "ACTIVE STATE" with the share of the time the GPU worked, from 0 to
// 1, and the mean number of its clock states while it did (1 is the slowest). Needs no root, but reads
// Apple's IOReport, which is not documented: whoever starts this has to do without it if it fails.
#include <CoreFoundation/CoreFoundation.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

typedef struct IOReportSubscription *Subscription;
CFDictionaryRef IOReportCopyChannelsInGroup(CFStringRef, CFStringRef, uint64_t, uint64_t, uint64_t);
Subscription IOReportCreateSubscription(void *, CFMutableDictionaryRef, CFMutableDictionaryRef *, uint64_t, CFTypeRef);
CFDictionaryRef IOReportCreateSamples(Subscription, CFMutableDictionaryRef, CFTypeRef);
CFDictionaryRef IOReportCreateSamplesDelta(CFDictionaryRef, CFDictionaryRef, CFTypeRef);
CFStringRef IOReportChannelGetChannelName(CFDictionaryRef);
int IOReportStateGetCount(CFDictionaryRef);
int64_t IOReportStateGetResidency(CFDictionaryRef, int);
CFStringRef IOReportStateGetNameForIndex(CFDictionaryRef, int);

static int is(CFStringRef s, const char *name) {
	char text[64] = "";
	if (s) CFStringGetCString(s, text, sizeof text, kCFStringEncodingUTF8);
	return !strcmp(text, name);
}

int main(int argc, char **argv) {
	const double every = argc > 1 ? atof(argv[1]) : 1;
	CFDictionaryRef channels = IOReportCopyChannelsInGroup(CFSTR("GPU Stats"), CFSTR("GPU Performance States"), 0, 0, 0);
	if (!channels || every <= 0) return 1;
	CFMutableDictionaryRef wanted = CFDictionaryCreateMutableCopy(0, 0, channels), got = 0;
	Subscription all = IOReportCreateSubscription(0, wanted, &got, 0, 0);
	if (!all) return 1;
	CFDictionaryRef before = IOReportCreateSamples(all, got, 0);
	// ends when the program that reads this does
	while (before && getppid() != 1) {
		usleep(every * 1e6);
		CFDictionaryRef now = IOReportCreateSamples(all, got, 0);
		if (!now) return 1;
		CFDictionaryRef delta = IOReportCreateSamplesDelta(before, now, 0);
		CFRelease(before);
		before = now;
		if (!delta) return 1;
		CFArrayRef list = CFDictionaryGetValue(delta, CFSTR("IOReportChannels"));
		for (CFIndex i = 0; list && i < CFArrayGetCount(list); i++) {
			CFDictionaryRef c = CFArrayGetValueAtIndex(list, i);
			if (!is(IOReportChannelGetChannelName(c), "GPUPH")) continue;
			double total = 0, active = 0, sum = 0;
			for (int s = 0, number = 0; s < IOReportStateGetCount(c); s++) {
				const double t = IOReportStateGetResidency(c, s);
				CFStringRef name = IOReportStateGetNameForIndex(c, s);
				total += t;
				if (is(name, "OFF") || is(name, "IDLE") || is(name, "DOWN")) continue;
				active += t;
				sum += t * ++number;
			}
			if (total > 0) printf("%.3f %.2f\n", active / total, active > 0 ? sum / active : 0);
		}
		CFRelease(delta);
		if (fflush(stdout)) return 0;
	}
	return 0;
}
