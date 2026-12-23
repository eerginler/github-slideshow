import { DEG, KN, wrapPi } from './math';
import { AutoTrim, Autopilot } from './autopilot';
import { Yacht, type Environment } from './boat';
import { WaveField } from './waves';
import { WindField } from './wind';

export function calmEnvironment(tws: number, dir = 0): Environment {
  const wind = new WindField(); wind.speed = tws * KN; wind.dirDeg = dir; wind.gustiness = 0; wind.shiftDeg = 0;
  const waves = new WaveField(); waves.shelter = () => 0;
  return { wind, waves, currentX: 0, currentZ: 0, depth: () => 50, obstacles: [] };
}

export interface PolarPoint { kn: number; heel: number; leeway: number; rudder: number }

/** Sail the model to steady state at each wind speed and angle, crew trimming, flat water. */
export function computePolar(tws: number[], twa: number[], seconds = 90) {
  const out = new Map<string, PolarPoint>();
  for (const w of tws) for (const a of twa) {
    const env = calmEnvironment(w), b = new Yacht(env), ap = new Autopilot(), at = new AutoTrim();
    b.c.reef = w >= 24 ? 2 : w >= 19 && a < 80 ? 1 : 0;
    b.reset(0, 0, -a, Math.min(w * 0.45, 6));
    const dt = 1 / 60;
    let sum = 0, h = 0, l = 0, rd = 0, n = 0;
    for (let t = 0; t < seconds; t += dt) {
      ap.steer(b, wrapPi(-a * DEG), dt); at.step(b, dt); b.step(dt);
      if (t > seconds - 15) { sum += b.stw; h += Math.abs(b.heel); l += Math.abs(b.leeway); rd += b.rudder; n++; }
    }
    out.set(`${w}/${a}`, { kn: sum / n / KN, heel: h / n / DEG, leeway: l / n / DEG, rudder: rd / n / DEG });
  }
  return out;
}
