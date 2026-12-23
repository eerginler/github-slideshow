import { computePolar } from '../src/physics/polar';
const tws = [6, 8, 10, 12, 16, 20], angles = [30, 35, 40, 45, 52, 60, 75, 90, 110, 120, 135, 150, 165, 175];
const t0 = Date.now();
const p = computePolar(tws, angles);
console.log('TWA   ' + tws.map((t) => `${t}kn`.padStart(14)).join(''));
for (const a of angles) console.log(String(a).padStart(4) + '  ' + tws.map((t) => {
  const r = p.get(`${t}/${a}`)!; return `${r.kn.toFixed(2)} h${r.heel.toFixed(0)} l${r.leeway.toFixed(0)} r${r.rudder.toFixed(0)}`.padStart(14);
}).join(''));
for (const t of tws) {
  let up = { v: 0, a: 0 }, dn = { v: 0, a: 0 };
  for (const a of angles) { const k = p.get(`${t}/${a}`)!.kn, c = k * Math.cos((a * Math.PI) / 180); if (c > up.v) up = { v: c, a }; if (-c > dn.v) dn = { v: -c, a }; }
  console.log(`TWS ${t}: best upwind VMG ${up.v.toFixed(2)} @${up.a}, downwind ${dn.v.toFixed(2)} @${dn.a}`);
}
console.log(`${Date.now() - t0} ms`);
