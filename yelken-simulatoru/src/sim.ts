import { DEG, G, KN, clamp, wrap360, wrapPi } from './physics/math';
import { AutoTrim, Autopilot, JibCrew } from './physics/autopilot';
import { Yacht, type Environment, type Obstacle } from './physics/boat';
import { WaveField } from './physics/waves';
import { WindField } from './physics/wind';
import { MARINA, type Bay, type Seamark } from './world/bay';
import { MistakeWatch } from './lessons/mistakes';

export interface Conditions {
  wind: number; dir: number; gust: number; shift: number;
  /** metres of open water to windward; sets wave height */ fetch: number; swell: number;
  sky: string; current?: number; currentTo?: number;
}
export const FAIR: Conditions = { wind: 10, dir: 0, gust: 0.12, shift: 4, fetch: 4000, swell: 0, sky: 'afternoon' };

export interface Vessel {
  id: number; kind: 'sail' | 'motor' | 'ship'; x: number; z: number; heading: number; speed: number; length: number;
  /** rad; the vessel turns towards this */ target: number; heel: number; box: Obstacle; boom: number;
  /** seconds to the next free change of course, for background traffic */ roam?: number;
}
export interface Mark extends Seamark { name?: string; active?: boolean }
export interface Frame { t: number; d: Float32Array }
const FIELDS = 33;

export class Sim {
  readonly wind = new WindField(); readonly waves = new WaveField(); readonly env: Environment; readonly boat: Yacht;
  readonly pilot = new Autopilot(); readonly trim = new AutoTrim(); readonly crew = new JibCrew(); readonly watch: MistakeWatch;
  cond: Conditions = { ...FAIR }; time = 0;
  /** helpers */
  autoMain = false; autoJib = false; jibCrew = true; holdHeading: number | null = null; selfCentre = true;
  helmInput = 0; // -1..1 from keys
  marks: Mark[] = []; vessels: Vessel[] = [];
  mob = { active: false, recovered: false, x: 0, z: 0, t0: 0, ring: false, rx: 0, rz: 0 };
  frames: Frame[] = []; stats = { tacks: 0, gybes: 0, maxHeel: 0, dist: 0, effSum: 0, effN: 0 };
  ideal = { main: 0.3, jib: 0.3, lee: 1 }; heaveTo = false; private idealT = 0; private recT = 0; private baseObs: Obstacle[];
  /** reef in progress */ reefing: { to: 0 | 1 | 2; t: number } | null = null; hoisting: { to: 0 | 1; t: number } | null = null;
  onConditions: () => void = () => {}; onSay: (text: string) => void = () => {};
  windRamp: { to: number; rate: number } | null = null;
  fenders = false;

  constructor(readonly bay: Bay) {
    this.waves.shelter = bay.shelter; this.baseObs = bay.obstacles.slice();
    this.env = { wind: this.wind, waves: this.waves, currentX: 0, currentZ: 0, depth: bay.depth, obstacles: bay.obstacles.slice() };
    this.boat = new Yacht(this.env); this.watch = new MistakeWatch(this);
  }

  setConditions(c: Conditions) {
    this.cond = { ...c }; this.wind.speed = c.wind * KN; this.wind.dirDeg = c.dir; this.wind.gustiness = c.gust; this.wind.shiftDeg = c.shift; this.windRamp = null;
    this.waves.build(this.wind.speed, c.dir, c.fetch, c.swell); const k = (c.current ?? 0) * KN, a = (c.currentTo ?? 0) * DEG; this.env.currentX = Math.sin(a) * k; this.env.currentZ = -Math.cos(a) * k; this.onConditions();
  }
  /** New exercise: clear marks, traffic, helpers and records. */
  clear() {
    this.marks = []; this.vessels = []; this.env.obstacles = this.baseObs.slice(); this.mob = { active: false, recovered: false, x: 0, z: 0, t0: 0, ring: false, rx: 0, rz: 0 };
    this.autoMain = this.autoJib = false; this.jibCrew = true; this.holdHeading = null; this.helmInput = 0; this.reefing = this.hoisting = null; this.heaveTo = false; this.fenders = false; this.windRamp = null; this.watch.reset(); this.pilot.reset(); this.restartClock();
    Object.assign(this.boat.c, { helm: 0, mainsheet: 0.3, jibsheet: 0.3, traveller: 0, vang: 0.5, reef: 0, jibUnfurl: 1, mainHoist: 1, throttle: 0, engineOn: false });
  }
  restartClock() { this.time = 0; this.frames = []; this.recT = 0; this.stats = { tacks: 0, gybes: 0, maxHeel: 0, dist: 0, effSum: 0, effN: 0 }; }

  /** Put the yacht on a course relative to the wind, sails trimmed and moving. */
  place(x: number, z: number, headingDeg: number, speedKn: number) {
    this.boat.reset(x, z, headingDeg, speedKn); this.boat.updateWind(); this.ideal = this.boat.idealAngles(); this.boat.c.mainsheet = this.boat.sheetForMain(this.ideal.main); this.boat.c.jibsheet = this.boat.sheetForJib(this.ideal.jib);
    this.boat.main.angle = this.ideal.lee * this.ideal.main; this.boat.jib.angle = this.ideal.lee * this.ideal.jib;
  }

  get lines() { return this.boat.lines.length > 0; }
  get mooredOrHoveTo() { return this.lines || this.heaveTo; }
  get inHarbour() { const M = MARINA, b = this.boat; return b.x > M.west - 10 && b.x < M.east + 10 && b.z < M.southZ + 25 && b.z > M.quayZ - 5; }
  dockDistance() { let m = 1e9; for (const o of this.env.obstacles) { if (o.kind === 'vessel') continue; const dx = Math.max(Math.abs(this.boat.x - o.x) - o.hx, 0), dz = Math.max(Math.abs(this.boat.z - o.z) - o.hz, 0); m = Math.min(m, Math.hypot(dx, dz)); } return m; }
  /** Measured speed as a share of what good trim would give now. */
  efficiency() {
    const b = this.boat; return clamp(1 - (Math.abs(Math.abs(b.main.angle) - this.ideal.main) * (b.c.mainHoist > 0.5 ? 0.55 : 0) + Math.abs(Math.abs(b.jib.angle) - this.ideal.jib) * (b.c.jibUnfurl > 0.4 ? 0.45 : 0)) / (32 * DEG), 0, 1);
  }

  // ---- crew actions ----
  tackJib() { this.boat.c.jibSide = (this.boat.c.jibSide * -1) as 1 | -1; }
  reef(to: 0 | 1 | 2) {
    const b = this.boat; if (this.reefing || b.c.reef === to || b.c.mainHoist < 0.9) return false;
    if (b.main.luff < 0.45 && b.aws > 5) { this.watch.report('reefload'); this.onSay('The main will not move while it is full. Ease the mainsheet until it shakes.'); return false; }
    this.reefing = { to, t: 0 }; this.onSay(to > b.c.reef ? 'Reefing: halyard down, tack and clew made fast.' : 'Shaking out the reef.'); return true;
  }
  hoist(up: boolean) {
    const b = this.boat; if (this.hoisting) return false; if (up === b.c.mainHoist > 0.5) return false;
    if (Math.abs(b.awa) > 55 * DEG && b.aws > 4) { this.watch.report('hoistload'); this.onSay('Point her into the wind first.'); return false; }
    this.hoisting = { to: up ? 1 : 0, t: 0 }; this.onSay(up ? 'Hoisting the main.' : 'Lowering the main.'); return true;
  }
  throwRing() { const b = this.boat; if (!this.mob.active || this.mob.ring) return; this.mob.ring = true; const p = b.toWorld(-6, 0); this.mob.rx = p.x; this.mob.rz = p.z; this.onSay('Lifebuoy and danbuoy away.'); }
  overboard() { const p = this.boat.toWorld(-1, this.boat.heel >= 0 ? 1.9 : -1.9); Object.assign(this.mob, { active: true, recovered: false, x: p.x, z: p.z, t0: this.time, ring: false }); }
  /** Make fast if she lies quietly alongside the visitors' pontoon. */
  makeFast(): string | null {
    const b = this.boat, M = MARINA, gap = b.x - 1.72 - (M.visitorX + M.visitorHalfW), ang = Math.abs(wrapPi(b.heading)) / DEG;
    if (this.lines) return null; if (b.z > M.visitorZ1 - 3 || b.z < M.quayZ + 8 || Math.abs(gap) > 14) return 'You are not at the berth yet.';
    if (gap > 1.6) return `Still ${gap.toFixed(1)} m off: the crew cannot step ashore.`; if (ang > 14) return 'Bring her parallel to the pontoon first.'; if (b.sog > 0.45 * KN * 1.6) return 'Still moving too fast to take the lines.';
    const cx = M.visitorX + M.visitorHalfW - 0.14, L = (bx: number, dz: number) => { const p = b.toWorld(bx, -1.55); b.lines.push({ bx, by: -1.55, x: cx, z: p.z + dz, len: Math.max(1.0, Math.hypot(p.x - cx, dz) * 0.97) }); };
    L(4.4, -2.2); L(-4.6, 2.2); L(0.2, 3.4); L(0.0, -3.4); b.c.throttle = 0; this.onSay('Bow, stern and spring lines are fast.'); return null;
  }
  castOff() { this.boat.lines.length = 0; }

  addVessel(kind: Vessel['kind'], x: number, z: number, headingDeg: number, speedKn: number, length = kind === 'ship' ? 62 : 11) {
    const box: Obstacle = { x, z, hx: length * 0.15, hz: length / 2, a: 0, kind: 'vessel' }, h = headingDeg * DEG, v: Vessel = { id: this.vessels.length + 1, kind, x, z, heading: h, target: h, speed: speedKn * KN, length, heel: 0, box, boom: 0 };
    this.vessels.push(v); this.env.obstacles.push(box); return v;
  }

  // ---- time step ----
  step(dt: number) {
    const b = this.boat, c = b.c; this.time += dt; this.wind.step(dt); this.waves.step(dt);
    if (this.windRamp) { const d = this.windRamp.to * KN - this.wind.speed, s = this.windRamp.rate * KN * dt; this.wind.speed += clamp(d, -s, s); if (Math.abs(d) < 0.01) this.windRamp = null; }
    // helm: keys move the wheel; let go and it returns, as a loaded wheel does
    if (this.holdHeading !== null && this.helmInput === 0) this.pilot.steer(b, this.holdHeading, dt);
    else if (this.helmInput !== 0) { this.holdHeading = null; c.helm = clamp(c.helm + this.helmInput * dt * (Math.sign(c.helm) === -Math.sign(this.helmInput) ? 2.6 : 1.15), -1, 1); }
    else if (this.selfCentre) c.helm -= clamp(c.helm, -0.9 * dt, 0.9 * dt);
    if (this.autoMain || this.autoJib) this.trim.step(b, dt, this.autoMain && !this.reefing, this.autoJib); if (this.jibCrew && !this.heaveTo && c.jibUnfurl > 0.1) this.crew.step(b, dt);
    if (this.reefing) { const r = this.reefing; r.t += dt; const T = 9; c.mainHoist = r.t < T * 0.4 ? 1 - 0.28 * (r.t / (T * 0.4)) : 0.72 + 0.28 * clamp((r.t - T * 0.4) / (T * 0.6), 0, 1); if (r.t > T * 0.4) c.reef = r.to; if (r.t >= T) { c.mainHoist = 1; this.reefing = null; this.onSay(r.to ? `Reef ${r.to} is in. Trim the main again.` : 'Full main. Trim it again.'); } }
    if (this.hoisting) { const h = this.hoisting; h.t += dt / 8; c.mainHoist = h.to ? clamp(h.t, 0, 1) : clamp(1 - h.t, 0, 1); if (h.t >= 1) { this.hoisting = null; } }
    if ((this.idealT -= dt) <= 0) { this.idealT = 0.25; this.ideal = b.idealAngles(); }
    for (const v of this.vessels) if (v.roam !== undefined && (v.roam -= dt) <= 0) {
      // background traffic: keep to deep water, off the wind if sailing, and turn away from the student early
      v.roam = 2; const b = this.boat, dx = v.x - b.x, dz = v.z - b.z, near = Math.hypot(dx, dz), ok = (h: number) => { for (const d of [60, 140, 240]) if (this.env.depth(v.x + Math.sin(h) * d, v.z - Math.cos(h) * d) < 6) return false; return v.kind !== 'sail' || Math.abs(wrapPi(this.wind.dirDeg * DEG - h)) > 46 * DEG; };
      const threat = near < 130 && Math.sin(v.heading) * -dx + Math.cos(v.heading) * dz > 0; if (threat || !ok(v.target)) { let best = v.target, bs = -1e9; for (let i = 0; i < 24; i++) { const h = v.heading + (i * Math.PI) / 12; if (!ok(h)) continue; const away = near < 160 ? (Math.sin(h) * dx - Math.cos(h) * dz) / near : 0, sc = away * 2 - Math.abs(wrapPi(h - v.heading)) * 0.5; if (sc > bs) { bs = sc; best = h; } } v.target = best; }
    }
    for (const v of this.vessels) { const e = wrapPi(v.target - v.heading); v.heading += clamp(e, -9 * DEG * dt, 9 * DEG * dt); v.x += Math.sin(v.heading) * v.speed * dt; v.z -= Math.cos(v.heading) * v.speed * dt; v.box.x = v.x; v.box.z = v.z; v.box.a = v.heading;
      const wa = wrapPi(this.wind.dirDeg * DEG - v.heading), up = Math.abs(wa); v.boom = -Math.sign(wa) * clamp((up / DEG - 35) * 0.72 + 6, 5, 78) * DEG; v.heel += (-Math.sign(wa) * (v.kind === 'sail' ? 17 * DEG * Math.sin(Math.min(up, 2.2)) * clamp(this.wind.speed / 6, 0, 1.4) : 0) - v.heel) * dt; }
    if (this.mob.active && !this.mob.recovered) { const d = this.wind.dirDeg * DEG, k = 0.012 * this.wind.speed; this.mob.x += (-Math.sin(d) * k + this.env.currentX) * dt; this.mob.z += (Math.cos(d) * k + this.env.currentZ) * dt; }
    b.step(dt); this.watch.step(dt);
    const st = this.stats; st.maxHeel = Math.max(st.maxHeel, Math.abs(b.heel)); st.dist += b.sog * dt; if (c.mainHoist > 0.6 && Math.abs(b.twa) > 38 * DEG) { st.effSum += this.efficiency() * dt; st.effN += dt; }
    if ((this.recT -= dt) <= 0) { this.recT = 0.1; this.record(); }
  }

  // ---- recording and replay ----
  private record() { const b = this.boat, c = b.c, d = new Float32Array(FIELDS); d.set([b.x, b.z, b.heading, b.heel, b.heave, b.pitch, b.u, b.v, b.rudder, b.main.angle, b.jib.angle, b.main.fill, b.jib.fill, b.main.luff, b.jib.luff, b.twa, b.tws, c.jibSide, c.mainHoist, c.jibUnfurl, c.reef, b.crewY, b.jib.alpha, this.waves.time, this.vessels[0]?.x ?? 0, this.vessels[0]?.z ?? 0, this.vessels[0]?.heading ?? 0, this.vessels[0] ? { sail: 1, motor: 2, ship: 3 }[this.vessels[0].kind] : 0, this.mob.active ? 1 : 0, this.mob.x, this.mob.z, b.aws, b.awa]); this.frames.push({ t: this.time, d }); if (this.frames.length > 24000) this.frames.splice(0, 4000); }
  /** Everything besides the yacht at time t: sea time, first vessel, casualty. */
  replayWorld(t: number) { const F = this.frames; let lo = 0, hi = F.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (F[m].t <= t) lo = m; else hi = m; } const a = F[lo], b = F[hi], k = clamp((t - a.t) / (b.t - a.t || 1), 0, 1), L = (i: number) => a.d[i] + (b.d[i] - a.d[i]) * k; return { wave: L(23), vx: L(24), vz: L(25), vh: a.d[26], v: a.d[27], mob: a.d[28] > 0.5, mx: L(29), mz: L(30) }; }
  /** Pose `out` as the yacht was at time t. */
  replayInto(out: Yacht, t: number) {
    const F = this.frames; if (F.length < 2) return false; let lo = 0, hi = F.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (F[m].t <= t) lo = m; else hi = m; }
    const a = F[lo], b = F[hi], k = clamp((t - a.t) / (b.t - a.t || 1), 0, 1), L = (i: number) => a.d[i] + (b.d[i] - a.d[i]) * k, A = (i: number) => a.d[i] + wrapPi(b.d[i] - a.d[i]) * k;
    out.x = L(0); out.z = L(1); out.heading = A(2); out.heel = A(3); out.heave = L(4); out.pitch = L(5); out.u = L(6); out.v = L(7); out.rudder = L(8); out.main.angle = L(9); out.jib.angle = L(10); out.main.fill = L(11); out.jib.fill = L(12); out.main.luff = L(13); out.jib.luff = L(14); out.twa = A(15); out.tws = L(16); out.crewY = L(21); out.jib.alpha = L(22); out.aws = L(31); out.awa = A(32); out.depth = this.env.depth(out.x, out.z); out.twd = wrap360((out.heading + out.twa) / DEG);
    Object.assign(out.c, { ...this.boat.c, jibSide: a.d[17] >= 0 ? 1 : -1, mainHoist: L(18), jibUnfurl: L(19), reef: a.d[20] }); out.main.twist = out.twistOf('main', out.main.angle); out.jib.twist = out.twistOf('jib', out.jib.angle); return true;
  }
}
void G;
