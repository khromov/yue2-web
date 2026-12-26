// What a thread of a subgroup of 32 holds of a 16 x 16 matrix. Vulkan leaves that to the driver, and the shaders that
// include this file take matrices apart by element. With s = the thread's number / 16 and c = its number % 16:
//
//                                     RDNA 3                        RDNA 4
//   of a sum, column c and            the rows s, s + 2 ... s + 14  the rows 8 s ... 8 s + 7
//   of a first factor, row c and      all 16 columns                the columns 8 s ... 8 s + 7
//   of a second factor, column c and  all 16 rows                   the rows 8 s ... 8 s + 7
//
// RDNA 3's was found on such a GPU. RDNA 4's was NEVER TRIED ON ONE. It is what these say: ggml for sums (cm_elem_row
// in mul_mmq_cm1.comp), Mesa (radv_nir_lower_cooperative_matrix.c) and AMD's LLPC (Gfx12BaseLayout) for all three.
//
// Each of these shaders is built twice, because AMD's compiler makes other code, and may make slower code, of the least
// change: NAME.spv is RDNA 3's and has nothing of this in it. NAME_held.spv, where HELD_ID is the number of the constant
// below, is for RDNA 4.
#ifndef HELD_ID
#define MOVE(T, E, X, s)
#else

/// 1 on RDNA 4. The rest is for tests on RDNA 3, where 2 in it first moves elements to the threads that would hold them
/// on RDNA 4, as its matrix units would: with 3 the shader has to give ggml's bits there, with 1 or 2 it cannot.
layout(constant_id = HELD_ID) const uint HELD = 1;
const bool EIGHTS = (HELD & 1) != 0, MOVED = (HELD & 2) != 0;

/// Moves the elements, numbers of type E, of the sum X in a thread of half `s`: RDNA 4's row 8 s + e is element
/// 4 s + e / 2 of the half e % 2. They travel as numbers of type T.
#define MOVE(T, E, X, s) if (MOVED) { \
	T own_[8], far_[8]; \
	[[unroll]] for (uint e_ = 0; e_ < 8; e_++) { own_[e_] = T(X[e_]); far_[e_] = subgroupShuffleXor(own_[e_], 16); } \
	[[unroll]] for (uint e_ = 0; e_ < 8; e_++) { \
		const T low_ = e_ % 2 == s ? own_[e_ / 2] : far_[e_ / 2], high_ = e_ % 2 == s ? own_[4 + e_ / 2] : far_[4 + e_ / 2]; \
		X[e_] = E(s == 0 ? low_ : high_); } }
#endif
