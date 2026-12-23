import { DEG, G, rng } from './math';

export const WAVE_COUNT = 24;

/**
 * Wind sea as a sum of Gerstner waves drawn from a fetch-limited JONSWAP spectrum.
 * The vertex shader evaluates exactly the same components, so hull motion and visible water agree.
 */
export class WaveField {
  /** per wave: kx, kz, amplitude, omega */
  readonly k = new Float32Array(WAVE_COUNT * 4);
  readonly phase = new Float32Array(WAVE_COUNT);
  hs = 0;
  tp = 0;
  time = 0;
  /** Horizontal displacement factor. */
  chop = 0.85;
  /** Position-dependent amplitude (harbour shelter). Replaced by the world. */
  shelter: (x: number, z: number) => number = () => 1;

  /** @param windSpeed m/s @param windFromDeg compass @param fetch metres @param swell significant height of a separate swell, m */
  build(windSpeed: number, windFromDeg: number, fetch = 15000, swell = 0, swellFromDeg = windFromDeg + 25) {
    const U = Math.max(windSpeed, 0.5), r = rng(77);
    const xf = Math.min((G * fetch) / (U * U), 22000);
    const fp = (3.5 * G) / U / Math.pow(xf, 0.33);
    const wp = 2 * Math.PI * fp, alpha = 0.076 * Math.pow(xf, -0.22);
    const nSwell = swell > 0.01 ? 4 : 0, n = WAVE_COUNT - nSwell;
    const S = (w: number) => {
      const sg = w <= wp ? 0.07 : 0.09;
      const peak = Math.exp(-((w - wp) ** 2) / (2 * sg * sg * wp * wp));
      return ((alpha * G * G) / w ** 5) * Math.exp(-1.25 * (wp / w) ** 4) * 3.3 ** peak;
    };
    // cover 0.7 wp .. 2.6 wp; shorter waves are handled as surface detail
    const w0 = 0.7 * wp, w1 = Math.max(2.6 * wp, 0.9), ratio = Math.pow(w1 / w0, 1 / n);
    let w = w0, m0 = 0;
    for (let i = 0; i < n; i++) {
      const wn = w * ratio, wc = w + (wn - w) * (0.25 + 0.5 * r()), dw = wn - w;
      const spread = (r() + r() + r() - 1.5) / 1.5; // roughly bell-shaped
      const th = (windFromDeg + 180) * DEG + spread * 62 * DEG;
      const amp = Math.sqrt(2 * S(wc) * dw), kk = (wc * wc) / G;
      this.set(i, th, kk, amp, wc, r() * Math.PI * 2);
      m0 += (amp * amp) / 2;
      w = wn;
    }
    for (let i = 0; i < nSwell; i++) {
      const T = 7.2 - i * 0.7, wc = (2 * Math.PI) / T, th = (swellFromDeg + 180 + (i - 1.5) * 7) * DEG;
      const amp = (swell / 4) * Math.SQRT2 * [0.62, 0.55, 0.45, 0.33][i];
      this.set(n + i, th, (wc * wc) / G, amp, wc, r() * Math.PI * 2);
      m0 += (amp * amp) / 2;
    }
    this.hs = 4 * Math.sqrt(m0);
    this.tp = 1 / fp;
  }

  private set(i: number, th: number, k: number, amp: number, w: number, ph: number) {
    // limit steepness of any single component
    amp = Math.min(amp, 0.16 / k);
    this.k[i * 4] = Math.sin(th) * k;
    this.k[i * 4 + 1] = -Math.cos(th) * k;
    this.k[i * 4 + 2] = amp;
    this.k[i * 4 + 3] = w;
    this.phase[i] = ph;
  }

  step(dt: number) { this.time += dt; }

  /** Displacement of the surface particle whose rest position is (x, z). */
  displace(x: number, z: number, out: { x: number; y: number; z: number }) {
    let dx = 0, dy = 0, dz = 0;
    const k = this.k, t = this.time;
    for (let i = 0; i < WAVE_COUNT; i++) {
      const j = i * 4, kx = k[j], kz = k[j + 1], a = k[j + 2];
      if (a < 1e-4) continue;
      const th = kx * x + kz * z - k[j + 3] * t + this.phase[i];
      const kl = Math.hypot(kx, kz), s = Math.sin(th) * a * this.chop;
      dx -= (kx / kl) * s; dz -= (kz / kl) * s;
      dy += a * Math.cos(th);
    }
    out.x = dx; out.y = dy; out.z = dz;
    return out;
  }

  private tmp = { x: 0, y: 0, z: 0 };
  /** Surface height at a world position (inverts the horizontal displacement). */
  height(x: number, z: number): number {
    const sh = this.shelter(x, z), d = this.tmp;
    if (sh < 0.01) return 0;
    let px = x, pz = z;
    for (let i = 0; i < 3; i++) {
      this.displace(px, pz, d);
      px = x - d.x * sh; pz = z - d.z * sh;
    }
    this.displace(px, pz, d);
    return d.y * sh;
  }
}
