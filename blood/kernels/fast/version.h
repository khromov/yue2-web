// The version of the argument structs and kernels in this folder, which `FAST_VERSION` in
// engine/nar_fast.blood must equal: shaders are read when the program runs, and those of another build
// would give a wrong song without an error. The sound tower's fast mode, the decoder and the
// joined decode step all check it. Raise both with every change to either side.
#define FAST_VERSION 3
