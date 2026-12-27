// Fourier transforms of 2^k complex numbers, as src/lib/studio/separation/fft.ts has them: Stockham's radix-4 steps with one
// radix-2 step where k is odd. Sorted as they go.
#pragma once

#include <cmath>
#include <cstring>
#include <utility>
#include <vector>

struct Fourier {
    size_t              size;
    std::vector<double> cosines, sines, work_re, work_im;

    explicit Fourier(size_t n) : size(n), cosines(n), sines(n), work_re(n), work_im(n) {
        const double turn = 2 * 3.14159265358979323846 / (double) n;
        for (size_t k = 0; k < n; k++) {
            cosines[k] = std::cos(turn * (double) k);
            sines[k]   = -std::sin(turn * (double) k);
        }
    }

    // X[k] = sum of x[n] e^(-2 pi i k n / size), in place
    void forward(double * re, double * im) {
        double *xr = re, *xi = im, *yr = work_re.data(), *yi = work_im.data();
        size_t  n = size, stride = 1;
        for (; n >= 4; n >>= 2, stride <<= 2) {
            const size_t quarter = n >> 2, step = stride * quarter;
            for (size_t p = 0; p < quarter; p++) {
                const size_t t  = p * stride;
                const double c1 = cosines[t], s1 = sines[t], c2 = cosines[2 * t], s2 = sines[2 * t], c3 = cosines[3 * t], s3 = sines[3 * t];
                const double *ar = xr + t, *ai = xi + t, *br = ar + step, *bi = ai + step, *cr = br + step, *ci = bi + step, *dr = cr + step, *di = ci + step;
                double *      or_ = yr + 4 * t, *oi = yi + 4 * t;
                for (size_t q = 0; q < stride; q++) {
                    const double pr = ar[q] + cr[q], pi = ai[q] + ci[q], mr = ar[q] - cr[q], mi = ai[q] - ci[q];
                    const double qr = br[q] + dr[q], qi = bi[q] + di[q], jr = di[q] - bi[q], ji = br[q] - dr[q];
                    or_[q]                = pr + qr;
                    oi[q]                 = pi + qi;
                    const double ur = mr - jr, ui = mi - ji, vr = pr - qr, vi = pi - qi, wr = mr + jr, wi = mi + ji;
                    or_[q + stride]       = ur * c1 - ui * s1;
                    oi[q + stride]        = ur * s1 + ui * c1;
                    or_[q + 2 * stride]   = vr * c2 - vi * s2;
                    oi[q + 2 * stride]    = vr * s2 + vi * c2;
                    or_[q + 3 * stride]   = wr * c3 - wi * s3;
                    oi[q + 3 * stride]    = wr * s3 + wi * c3;
                }
            }
            std::swap(xr, yr);
            std::swap(xi, yi);
        }
        if (n == 2) {
            for (size_t q = 0; q < stride; q++) {
                const double r = xr[q + stride], i = xi[q + stride];
                yr[q]          = xr[q] + r;
                yi[q]          = xi[q] + i;
                yr[q + stride] = xr[q] - r;
                yi[q + stride] = xi[q] - i;
            }
            std::swap(xr, yr);
            std::swap(xi, yi);
        }
        if (xr != re) {
            std::memcpy(re, xr, size * sizeof(double));
            std::memcpy(im, xi, size * sizeof(double));
        }
    }

    // x[n] = 1/size sum of X[k] e^(2 pi i k n / size), in place
    void inverse(double * re, double * im) {
        forward(im, re);
        const double f = 1.0 / (double) size;
        for (size_t i = 0; i < size; i++) {
            re[i] *= f;
            im[i] *= f;
        }
    }
};
