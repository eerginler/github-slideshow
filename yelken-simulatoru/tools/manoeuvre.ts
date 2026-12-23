// Prints a tack, a gybe and a docking-speed turn as time series, for eyeballing.
import { DEG, KN, wrapPi } from '../src/physics/math';
import { AutoTrim, Autopilot, JibCrew } from '../src/physics/autopilot';
import { Yacht } from '../src/physics/boat';
import { calmEnvironment } from '../src/physics/polar';
const dt = 1 / 60;
function go(name: string, tws: number, from: number, helm: number, to: number, sheet?: number) {
  const b = new Yacht(calmEnvironment(tws)), ap = new Autopilot(), at = new AutoTrim(), crew = new JibCrew();
  b.reset(0, 0, from, tws * 0.45);
  for (let t = 0; t < 60; t += dt) { ap.steer(b, from * DEG, dt); at.step(b, dt); b.step(dt); }
  if (sheet !== undefined) b.c.mainsheet = sheet;
  console.log(`\n${name}`); let near = false; b.events.length = 0;
  for (let i = 0; i < 24 * 60; i++) {
    if (!near && Math.abs(wrapPi(b.heading - to * DEG)) < 7 * DEG) near = true;
    if (near) ap.steer(b, to * DEG, dt); else b.c.helm = helm;
    crew.step(b, dt); if (sheet === undefined) at.step(b, dt); b.step(dt);
    for (const e of b.events) console.log('   event', JSON.stringify(e)); b.events.length = 0;
    if (i % 90 === 0) console.log(`t=${(i / 60).toFixed(1)} hdg=${(b.heading / DEG).toFixed(0)} v=${(b.stw / KN).toFixed(2)} r=${(b.r / DEG).toFixed(1)} heel=${(b.heel / DEG).toFixed(0)} boom=${(b.main.angle / DEG).toFixed(0)} jib=${(b.jib.angle / DEG).toFixed(0)} jibside=${b.c.jibSide} lee=${(b.leeway / DEG).toFixed(0)}`);
  }
}
go('TACK 12 kn, helm 60%', 12, -43, 0.6, 43);
go('GYBE 15 kn, main eased', 15, -170, -0.4, 155, 1);
go('GYBE 15 kn, main hauled in', 15, -170, -0.4, 155, 0.06);
