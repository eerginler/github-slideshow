// Render bench: poses the yacht from URL parameters. Not part of the shipped page.
import { DEG, KN, wrapPi } from './physics/math';
import { Yacht } from './physics/boat';
import { WaveField } from './physics/waves';
import { WindField } from './physics/wind';
import { AutoTrim, Autopilot } from './physics/autopilot';
import { Bay } from './world/bay';
import { Stage } from './render/scene';
import { SKIES } from './render/sky';
const P = new URLSearchParams(location.search), num = (k: string, d: number) => Number(P.get(k) ?? d);
const bay = new Bay(), wind = new WindField(), waves = new WaveField();
wind.speed = num('w', 13) * KN; wind.dirDeg = num('wd', 0); wind.gustiness = 0.25; waves.build(wind.speed, wind.dirDeg, 15000, num('swell', 0)); waves.shelter = bay.shelter;
const env = { wind, waves, currentX: 0, currentZ: 0, depth: bay.depth, obstacles: bay.obstacles }, b = new Yacht(env);
const st = new Stage(document.getElementById('c') as HTMLCanvasElement, bay, (P.get('q') as any) ?? 'low'); st.autoScale = false; st.resize(innerWidth, innerHeight);
st.setConditions(SKIES[P.get('sky') ?? 'afternoon'], waves, wind.dirDeg);
if (P.has('reef')) b.c.reef = num('reef', 0) as any; b.reset(num('x', 0), num('z', 0), num('h', -45), 5);
if (P.has('motor')) { b.c.mainHoist = 0; b.c.jibUnfurl = 0; }
const ap = new Autopilot(), at = new AutoTrim(), h0 = b.heading, dt = 1 / 60;
st.rig.set((P.get('cam') as any) ?? 'chase'); st.rig.yaw += num('yaw', 0); st.rig.tilt += num('tilt', 0); st.rig.zoom = num('zoom', 1); st.vectors.wind = P.has('vec'); st.vectors.forces = P.has('force'); st.yacht.fendersOut = P.has('fend');
let t = 0; const sim = () => { ap.steer(b, h0, dt); if (!P.has('motor')) at.step(b, dt); wind.step(dt); waves.step(dt); b.step(dt); t += dt; };
const pre = num('pre', 25); for (let i = 0; i < pre * 60; i++) sim(); if (P.has('hold')) { b.x = num('x', 0); b.z = num('z', 0); }
st.recentre(b.x, b.z);
const boat = () => [{ x: b.x, z: b.z, heading: b.heading, speed: b.u, length: 10.4, beam: 3.3, churn: Math.max(0, b.prop) }];
while (!st.bakeStep(4)) { /* bench only */ }
// lay down a wake without drawing the scene
for (let i = 0; i < num('wake', 420); i++) { sim(); st.wake.update(st.renderer, dt, b.x, b.z, boat()); }
let n = 0; const loop = () => { sim(); sim(); const t0 = performance.now(); st.frame(1 / 30, t, b, waves, wind, boat()); st.renderer.getContext().finish(); (window as any).__ms = performance.now() - t0; if (++n >= num('frames', 3)) { (window as any).__done = true; document.title = 'done'; return; } requestAnimationFrame(loop); }; loop();
void wrapPi; void DEG;
