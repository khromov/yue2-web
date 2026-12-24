/* The Objective-C runtime registers the selectors of an image only if it has this section, and
   Blood 0.0.19 does not write it: without it every message is an "unrecognized selector". */
__attribute__((used, section("__DATA,__objc_imageinfo,regular,no_dead_strip")))
static const struct {
	unsigned version, flags;
} objc_image_info = { 0, 64 };
