import { DEG, clamp, wrapPi } from './math';
import type { Yacht } from './boat';

/** Heading-hold helm; used by lessons that isolate trimming, by AI boats and by tests. */
export class Autopilot {
  private i = 0;
  reset() { this.i = 0; }
  steer(b: Yacht, targetHeading: number, dt: number) {
    const e = wrapPi(targetHeading - b.heading);
    if (Math.abs(e) < 12 * DEG) this.i = clamp(this.i + e * dt * 0.25, -0.35, 0.35);
    else this.i *= 0.99;
    // a good helmsman stays below the angle where the rudder stalls
    const lim = b.u > 1.4 ? 0.6 : 1;
    b.c.helm = clamp(e * 1.7 - b.r * 2.4 + this.i, -lim, lim);
  }
}

/** The crew: moves the sheets towards the best trim at a human pace. */
export class AutoTrim {
  private t = 0;
  private goal = { main: 0.3, jib: 0.3 };
  step(b: Yacht, dt: number, doMain = true, doJib = true, rate = 0.22) {
    if ((this.t -= dt) <= 0) {
      this.t = 0.4;
      const id = b.idealAngles();
      this.goal.main = b.sheetForMain(id.main);
      this.goal.jib = b.sheetForJib(id.jib);
    }
    const go = (x: number, g: number) => x + clamp(g - x, -rate * dt, rate * dt);
    if (doMain) b.c.mainsheet = go(b.c.mainsheet, this.goal.main);
    if (doJib) b.c.jibsheet = go(b.c.jibsheet, this.goal.jib);
  }
}

/** Passes the jib to the new leeward side once it has gone aback, after a crew delay. */
export class JibCrew {
  private t = 0;
  /** seconds the crew needs to cast off and take up */
  delay = 1.6;
  step(b: Yacht, dt: number) {
    const lee = b.awa > 0 ? -1 : 1;
    const wrong = lee !== b.c.jibSide && b.aws > 1 && Math.abs(b.awa) > 6 * DEG;
    this.t = wrong ? this.t + dt : 0;
    if (this.t > this.delay) { b.c.jibSide = lee as 1 | -1; this.t = 0; return true; }
    return false;
  }
}
