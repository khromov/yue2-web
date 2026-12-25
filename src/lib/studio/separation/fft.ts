// Fourier transforms of 2^k complex numbers: Stockham's radix-4 steps (sorted as they go, so no
// reordering at the end) with one radix-2 step when k is odd.

export class Fft {
	private readonly cos: Float64Array;
	private readonly sin: Float64Array;
	private readonly workRe: Float64Array;
	private readonly workIm: Float64Array;

	constructor(readonly size: number) {
		if (size < 2 || (size & (size - 1)) !== 0) throw new Error(`No transform of ${size} points.`);
		this.cos = new Float64Array(size);
		this.sin = new Float64Array(size);
		for (let k = 0; k < size; k++) {
			this.cos[k] = Math.cos((2 * Math.PI * k) / size);
			this.sin[k] = -Math.sin((2 * Math.PI * k) / size);
		}
		this.workRe = new Float64Array(size);
		this.workIm = new Float64Array(size);
	}

	/** X[k] = Σ x[n] e^(-2πi kn / size), in place. */
	forward(re: Float64Array, im: Float64Array): void {
		const { size, cos, sin } = this;
		let xr = re;
		let xi = im;
		let yr = this.workRe;
		let yi = this.workIm;
		let n = size;
		let stride = 1;
		for (; n >= 4; n >>= 2, stride <<= 2) {
			const quarter = n >> 2;
			for (let p = 0; p < quarter; p++) {
				const t = p * stride;
				const c1 = cos[t];
				const s1 = sin[t];
				const c2 = cos[2 * t];
				const s2 = sin[2 * t];
				const c3 = cos[3 * t];
				const s3 = sin[3 * t];
				const from = stride * p;
				const step = stride * quarter;
				const to = 4 * from;
				for (let q = 0; q < stride; q++) {
					const a = from + q;
					const b = a + step;
					const c = b + step;
					const d = c + step;
					const pr = xr[a] + xr[c];
					const pi = xi[a] + xi[c];
					const mr = xr[a] - xr[c];
					const mi = xi[a] - xi[c];
					const qr = xr[b] + xr[d];
					const qi = xi[b] + xi[d];
					// i (b - d)
					const jr = xi[d] - xi[b];
					const ji = xr[b] - xr[d];
					const o = to + q;
					yr[o] = pr + qr;
					yi[o] = pi + qi;
					const ur = mr - jr;
					const ui = mi - ji;
					yr[o + stride] = ur * c1 - ui * s1;
					yi[o + stride] = ur * s1 + ui * c1;
					const vr = pr - qr;
					const vi = pi - qi;
					yr[o + 2 * stride] = vr * c2 - vi * s2;
					yi[o + 2 * stride] = vr * s2 + vi * c2;
					const wr = mr + jr;
					const wi = mi + ji;
					yr[o + 3 * stride] = wr * c3 - wi * s3;
					yi[o + 3 * stride] = wr * s3 + wi * c3;
				}
			}
			[xr, yr] = [yr, xr];
			[xi, yi] = [yi, xi];
		}
		if (n === 2) {
			for (let q = 0; q < stride; q++) {
				const r = xr[q + stride];
				const i = xi[q + stride];
				yr[q] = xr[q] + r;
				yi[q] = xi[q] + i;
				yr[q + stride] = xr[q] - r;
				yi[q + stride] = xi[q] - i;
			}
			xr = yr;
			xi = yi;
		}
		if (xr !== re) {
			re.set(xr);
			im.set(xi);
		}
	}

	/** x[n] = 1/size Σ X[k] e^(+2πi kn / size), in place. */
	inverse(re: Float64Array, im: Float64Array): void {
		// swapping the parts before and after turns the one transform into the other
		this.forward(im, re);
		const f = 1 / this.size;
		for (let i = 0; i < this.size; i++) {
			re[i] *= f;
			im[i] *= f;
		}
	}
}
