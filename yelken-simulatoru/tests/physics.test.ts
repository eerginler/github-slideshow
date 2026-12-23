import { beforeAll, describe, expect, it } from 'vitest';
import { DEG, KN, wrapPi } from '../src/physics/math';
import { AutoTrim, Autopilot, JibCrew } from '../src/physics/autopilot';
import { Yacht, hullResistance, rightingArm } from '../src/physics/boat';
import { calmEnvironment, computePolar, type PolarPoint } from '../src/physics/polar';
import { WaveField } from '../src/physics/waves';

const dt = 1 / 60;
function sail(tws: number, twa: number, secs = 60, setup?: (b: Yacht) => void) {
  const env = calmEnvironment(tws), b = new Yacht(env), ap = new Autopilot(), at = new AutoTrim();
  setup?.(b);
  b.reset(0, 0, -twa, tws * 0.45);
  for (let t = 0; t < secs; t += dt) { ap.steer(b, -twa * DEG, dt); at.step(b, dt); b.step(dt); }
  return { b, env, ap, at };
}

describe('steady sailing', () => {
  let p: Map<string, PolarPoint>;
  beforeAll(() => { p = computePolar([6, 10, 16], [30, 40, 45, 52, 60, 90, 120, 150, 175]); }, 60000);
  const kn = (w: number, a: number) => p.get(`${w}/${a}`)!;

  it('is fastest on a reach, slower close-hauled and slower dead downwind', () => {
    expect(kn(10, 90).kn).toBeGreaterThan(kn(10, 45).kn);
    expect(kn(10, 90).kn).toBeGreaterThan(kn(10, 175).kn + 1);
  });
  it('stays near hull speed in a fresh breeze instead of planing away', () => {
    expect(kn(16, 90).kn).toBeGreaterThan(7);
    expect(kn(16, 90).kn).toBeLessThan(8.6);
  });
  it('makes best progress to windward between 38 and 52 degrees true', () => {
    const vmg = (a: number) => kn(10, a).kn * Math.cos(a * DEG);
    expect(Math.max(vmg(40), vmg(45), vmg(52))).toBeGreaterThan(vmg(30));
    expect(Math.max(vmg(40), vmg(45), vmg(52))).toBeGreaterThan(vmg(60));
  });
  it('makes 3-6 degrees of leeway upwind and almost none downwind', () => {
    expect(kn(10, 45).leeway).toBeGreaterThan(2); expect(kn(10, 45).leeway).toBeLessThan(6);
    expect(kn(10, 150).leeway).toBeLessThan(1);
  });
  it('heels more upwind than on a broad reach', () => {
    expect(kn(16, 45).heel).toBeGreaterThan(kn(16, 120).heel + 10);
  });
  it('carries weather helm when pressed (rudder held to leeward side)', () => {
    // wind from starboard: holding her off the wind needs port rudder, negative here
    expect(kn(16, 60).rudder).toBeLessThan(-1.5);
  });
});

describe('manoeuvres', () => {
  it('cannot sail inside the no-go zone', () => {
    const { b } = sail(12, 15, 90);
    expect(b.stw / KN).toBeLessThan(2.4);
  });
  it('tacks through the wind, loses speed and recovers', () => {
    const { b, ap, at } = sail(12, 45, 60), crew = new JibCrew(), v0 = b.stw;
    let vmin = 99, t = 0, crossed = 0;
    for (; t < 45; t += dt) {
      if (Math.abs(wrapPi(b.heading - 45 * DEG)) > 6 * DEG && t < 14) b.c.helm = 0.62; else ap.steer(b, 45 * DEG, dt);
      crew.step(b, dt); at.step(b, dt); b.step(dt);
      if (!crossed && b.heading > 0) crossed = t;
      vmin = Math.min(vmin, b.stw);
    }
    expect(crossed).toBeGreaterThan(1); expect(crossed).toBeLessThan(9);
    expect(vmin).toBeLessThan(v0 * 0.85); expect(vmin).toBeGreaterThan(v0 * 0.3);
    expect(b.stw).toBeGreaterThan(v0 * 0.85);
    expect(b.main.angle).toBeGreaterThan(0); // wind now from port, boom to starboard
  });
  it('gets stuck in irons if she tacks with no way on', () => {
    const env = calmEnvironment(10), b = new Yacht(env); b.reset(0, 0, -35, 0.6); b.c.mainsheet = 0.05; b.c.jibUnfurl = 0;
    for (let t = 0; t < 12; t += dt) { b.c.helm = 0.8; b.step(dt); }
    expect(Math.abs(b.heading / DEG)).toBeLessThan(40); expect(b.stw / KN).toBeLessThan(1.6);
  });
  it('slams the boom in an uncontrolled gybe and not in a controlled one', () => {
    const run = (sheet: number) => {
      const { b } = sail(15, 170, 40); b.events.length = 0; b.c.mainsheet = sheet;
      for (let t = 0; t < 4; t += dt) b.step(dt);
      let slam = 0;
      for (let t = 0; t < 14; t += dt) {
        b.c.helm = b.heading < 0 || b.heading > 158 * DEG ? -0.4 : 0;
        b.step(dt); for (const e of b.events) if (e.type === 'gybe') slam = Math.max(slam, e.slam); b.events.length = 0;
      }
      return slam;
    };
    const wild = run(1), tame = run(0.06);
    expect(wild).toBeGreaterThan(1); expect(tame).toBeLessThan(wild * 0.6);
  });
  it('has no steerage without way', () => {
    const env = calmEnvironment(0.1), b = new Yacht(env); b.reset(0, 0, 0, 0);
    b.c.helm = 1; for (let t = 0; t < 10; t += dt) b.step(dt);
    expect(Math.abs(b.heading / DEG)).toBeLessThan(2);
  });
  it('heaves to with the jib aback: slow, and steady on one side of the wind', () => {
    const { b } = sail(14, 45, 40, (y) => { y.c.jibUnfurl = 0.75; });
    b.c.jibSide = (b.c.jibSide * -1) as 1 | -1; b.c.jibsheet = 0; b.c.mainsheet = 0.45;
    for (let t = 0; t < 120; t += dt) { b.c.helm = clampHelm(b, 1); b.step(dt); }
    expect(b.sog / KN).toBeLessThan(2.6); expect(Math.abs(b.twa / DEG)).toBeGreaterThan(20); expect(Math.abs(b.twa / DEG)).toBeLessThan(85);
  });
});
function clampHelm(b: Yacht, h: number) { return b.twa > 0 ? h : -h; }

describe('engine and hull', () => {
  const motor = (thr: number, secs: number, helm = 0) => {
    const env = calmEnvironment(0.1), b = new Yacht(env); b.reset(0, 0, 0, 0);
    b.c.mainHoist = 0; b.c.jibUnfurl = 0; b.c.engineOn = true; b.c.throttle = thr; b.c.helm = helm;
    for (let t = 0; t < secs; t += dt) b.step(dt); return b;
  };
  it('motors at 6-7.5 kn flat out and about 4-6 kn at cruising throttle', () => {
    expect(motor(1, 90).stw / KN).toBeGreaterThan(6); expect(motor(1, 90).stw / KN).toBeLessThan(7.6);
    expect(motor(0.6, 90).stw / KN).toBeGreaterThan(3.8); expect(motor(0.6, 90).stw / KN).toBeLessThan(6);
  });
  it('walks the stern to port when going astern', () => {
    expect(motor(-0.7, 6).heading / DEG).toBeGreaterThan(2);
  });
  it('turns in a circle of 1.5 to 4.5 boat lengths', () => {
    const b = motor(0.5, 40, 1), R = b.stw / Math.abs(b.r);
    expect((2 * R) / 10.6).toBeGreaterThan(1.3); expect((2 * R) / 10.6).toBeLessThan(4.5);
  });
  it('has a resistance hump at hull speed', () => {
    expect(hullResistance(8 * KN)).toBeGreaterThan(hullResistance(6 * KN) * 2.4);
  });
  it('has positive righting arm up to about 119 degrees', () => {
    expect(rightingArm(60 * DEG)).toBeGreaterThan(0.6); expect(rightingArm(125 * DEG)).toBeLessThan(0);
  });
});

describe('waves', () => {
  it('grow with wind and match their target height', () => {
    const w = new WaveField(); w.build(10 * KN, 0); const a = w.hs; w.build(20 * KN, 0);
    expect(a).toBeGreaterThan(0.2); expect(a).toBeLessThan(0.7); expect(w.hs).toBeGreaterThan(a * 1.6);
    let s = 0, n = 0; for (let x = 0; x < 900; x += 7) for (let z = 0; z < 300; z += 11) { const h = w.height(x, z); s += h * h; n++; }
    expect(4 * Math.sqrt(s / n)).toBeGreaterThan(w.hs * 0.7); expect(4 * Math.sqrt(s / n)).toBeLessThan(w.hs * 1.3);
  });
});
