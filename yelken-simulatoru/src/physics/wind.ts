import { DEG, KN, sampleNoise } from './math';

/**
 * World axes follow three.js: +x east, +y up, +z south (north is -z).
 * Compass directions are clockwise from north. Wind direction is where it blows FROM.
 */
export class WindField {
  /** Mean true wind speed at 10 m, m/s. */
  speed = 10 * KN;
  /** Mean true wind direction, degrees, FROM. */
  dirDeg = 0;
  /** 0 = steady, 0.3 = gusts of about +-30 %. */
  gustiness = 0.15;
  /** Amplitude of the slow direction shifts, degrees. */
  shiftDeg = 5;
  time = 0;
  /** Accumulated drift of the gust pattern, metres. */
  driftX = 0;
  driftZ = 0;

  static readonly TILE = 1400; // metres per noise tile

  step(dt: number) {
    this.time += dt;
    const s = this.speed * 0.8, d = this.dirDeg * DEG;
    // blowing towards (-sin, +cos) in (x, z)
    this.driftX += -Math.sin(d) * s * dt;
    this.driftZ += Math.cos(d) * s * dt;
  }

  /** Gust factor -1..1 at a position; also drives the dark patches on the water. */
  gust(x: number, z: number) {
    return sampleNoise((x - this.driftX) / WindField.TILE, (z - this.driftZ) / WindField.TILE);
  }

  /** Local 10 m wind: speed m/s and direction in radians (from). */
  at(x: number, z: number, out: { speed: number; dir: number }) {
    const g = this.gust(x, z);
    const T = WindField.TILE * 2.3;
    const shift =
      0.55 * sampleNoise((x - this.driftX) / T + 0.37, (z - this.driftZ) / T + 0.71) +
      0.45 * Math.sin((this.time * 2 * Math.PI) / 210 + 1.0) * Math.min(1, this.time / 60);
    out.speed = Math.max(0, this.speed * (1 + this.gustiness * g));
    out.dir = (this.dirDeg + this.shiftDeg * shift) * DEG;
    return out;
  }
}

/** Wind speed ratio at height z (m) relative to 10 m; coastal-water power law. */
export const windShear = (z: number) => Math.pow(Math.max(z, 0.4) / 10, 0.11);
