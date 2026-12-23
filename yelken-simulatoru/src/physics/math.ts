export const DEG = Math.PI / 180;
export const KN = 0.514444;
export const G = 9.81;
export const RHO_AIR = 1.21;
export const RHO_SEA = 1026;

export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Wrap an angle to (-PI, PI]. */
export const wrapPi = (a: number) => {
  a = (a + Math.PI) % (2 * Math.PI);
  if (a <= 0) a += 2 * Math.PI;
  return a - Math.PI;
};
export const wrap360 = (d: number) => ((d % 360) + 360) % 360;
/** Move x toward target by at most maxStep. */
export const approach = (x: number, target: number, maxStep: number) =>
  x < target ? Math.min(x + maxStep, target) : Math.max(x - maxStep, target);

/** Piecewise linear lookup; xs ascending. */
export function table(xs: readonly number[], ys: readonly number[], x: number): number {
  if (x <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) {
    if (x <= xs[i]) return ys[i - 1] + ((ys[i] - ys[i - 1]) * (x - xs[i - 1])) / (xs[i] - xs[i - 1]);
  }
  return ys[ys.length - 1];
}

/** Small deterministic PRNG (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Tileable smooth noise lattice. The same array is uploaded to the GPU, so the gusts you see
 * on the water are the gusts that hit the sails.
 */
export const NOISE_SIZE = 128;
export const NOISE: Float32Array = (() => {
  const n = NOISE_SIZE, r = rng(20260412), src = new Float32Array(n * n), out = new Float32Array(n * n);
  for (let i = 0; i < src.length; i++) src[i] = r() * 2 - 1;
  // three octaves of wrapped value noise
  const at = (x: number, y: number, s: number) => src[(((y % s) + s) % s) * n + (((x % s) + s) % s)];
  const oct = (x: number, y: number, cell: number) => {
    const s = n / cell, fx = x / cell, fy = y / cell, ix = Math.floor(fx), iy = Math.floor(fy);
    let tx = fx - ix, ty = fy - iy;
    tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
    return lerp(lerp(at(ix, iy, s), at(ix + 1, iy, s), tx), lerp(at(ix, iy + 1, s), at(ix + 1, iy + 1, s), tx), ty);
  };
  let max = 0;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const v = oct(x, y, 16) * 0.6 + oct(x + 5, y + 9, 8) * 0.3 + oct(x + 3, y + 1, 4) * 0.14;
    out[y * n + x] = v; max = Math.max(max, Math.abs(v));
  }
  for (let i = 0; i < out.length; i++) out[i] /= max;
  return out;
})();

/** Bilinear, repeating sample; u,v in tile units (1 = one full tile). Matches GL texel centres. */
export function sampleNoise(u: number, v: number): number {
  const n = NOISE_SIZE, x = u * n - 0.5, y = v * n - 0.5, ix = Math.floor(x), iy = Math.floor(y);
  const tx = x - ix, ty = y - iy, w = (k: number) => ((k % n) + n) % n;
  const a = NOISE[w(iy) * n + w(ix)], b = NOISE[w(iy) * n + w(ix + 1)];
  const c = NOISE[w(iy + 1) * n + w(ix)], d = NOISE[w(iy + 1) * n + w(ix + 1)];
  return lerp(lerp(a, b, tx), lerp(c, d, tx), ty);
}
