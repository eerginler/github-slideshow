import {
  DEG, G, KN, RHO_AIR, RHO_SEA, approach, clamp, lerp, smoothstep, table, wrap360, wrapPi,
} from './math';
import { finCoeffs, flowAngle, foilForce, sailCoeffs, stalled, type Force } from './foil';
import { windShear, type WindField } from './wind';
import type { WaveField } from './waves';

/**
 * A generic 10.6 m (35 ft) fin-keel cruising sloop. Dimensions are typical of the class,
 * not those of a particular product.
 */
export const YACHT = {
  loa: 10.6, lwl: 9.35, beam: 3.5, draft: 1.95,
  mass: 5900, izz: 41000, ixx: 12500,
  addedSurge: 300, addedSway: 3600, addedYaw: 24000, addedRoll: 3500,
  wetted: 26.5,
  // sails
  mastX: 0.9, P: 13.0, E: 4.3, boomZ: 2.25, mastTop: 15.6,
  jibTackX: 4.75, jibZ: 1.55, jibLuff: 13.6, jibFoot: 4.45,
  jibMinDeg: 11.5,
  // underwater foils
  keelArea: 2.05, keelX: 0.62, keelZ: -1.15, keelAR: 2.5,
  rudderArea: 0.78, rudderX: -4.0, rudderZ: -0.75, rudderAR: 3.0,
  rudderMaxDeg: 35,
  propArea: 0.16, bollard: 3700,
} as const;

const GZ_X = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 119, 130, 150, 170, 180];
const GZ_Y = [0, 0.195, 0.375, 0.525, 0.645, 0.72, 0.74, 0.7, 0.6, 0.46, 0.3, 0.14, 0, -0.14, -0.24, -0.12, 0];
/** Righting arm in metres. */
export const rightingArm = (phi: number) => {
  const p = wrapPi(phi);
  return Math.sign(p) * table(GZ_X, GZ_Y, Math.abs(p) / DEG);
};

const FN_X = [0, 0.1, 0.15, 0.2, 0.25, 0.3, 0.325, 0.35, 0.375, 0.4, 0.425, 0.45, 0.5, 0.55, 0.6, 0.8];
const RR_Y = [0, 0.00005, 0.0003, 0.0009, 0.0019, 0.0037, 0.0055, 0.0085, 0.0135, 0.021, 0.031, 0.042, 0.062, 0.075, 0.085, 0.11];
/** Calm-water upright resistance, N (friction ITTC-57 + residuary from Froude number). */
export function hullResistance(u: number) {
  const s = Math.abs(u);
  if (s < 1e-3) return 0;
  const Re = Math.max((s * 0.7 * YACHT.lwl) / 1.15e-6, 1e5);
  const cf = 0.075 / (Math.log10(Re) - 2) ** 2;
  const rf = 0.5 * RHO_SEA * s * s * YACHT.wetted * cf * 1.12;
  const rr = table(FN_X, RR_Y, s / Math.sqrt(G * YACHT.lwl)) * YACHT.mass * G;
  return rf + rr;
}

export interface Controls {
  /** wheel / rudder command, -1..1, + turns the bow to starboard */
  helm: number;
  /** 0 = hard in, 1 = fully eased */
  mainsheet: number;
  jibsheet: number;
  /** -1 = car fully to leeward, +1 = fully to windward */
  traveller: number;
  /** 0 = loose, 1 = hard on */
  vang: number;
  /** which jib sheet is loaded: +1 starboard, -1 port */
  jibSide: 1 | -1;
  /** 0 full main, 1 first reef, 2 second reef */
  reef: 0 | 1 | 2;
  /** 0 = furled away, 1 = fully unrolled */
  jibUnfurl: number;
  /** main hoisted 0..1 */
  mainHoist: number;
  /** -1..1 */
  throttle: number;
  engineOn: boolean;
}

export const REEF_AREA = [1, 0.78, 0.58] as const;
export const REEF_LUFF = [1, 0.86, 0.72] as const;

export interface SailState {
  /** chord angle from the centreline at the foot, rad, + to starboard */
  angle: number;
  rate: number;
  /** mid-height angle of attack, rad, signed */
  alpha: number;
  /** -1..1 signed fill, for the visible shape */
  fill: number;
  /** 0 = drawing, 1 = flogging */
  luff: number;
  /** 0 = attached, 1 = fully stalled */
  stall: number;
  twist: number;
  /** drive and side force, N, body frame */
  fx: number;
  fy: number;
  area: number;
  /** centre of effort in boat coordinates (x fwd, y stbd, z up) */
  ceX: number; ceY: number; ceZ: number;
}
const newSail = (): SailState => ({
  angle: 0, rate: 0, alpha: 0, fill: 0, luff: 1, stall: 0, twist: 0, fx: 0, fy: 0, area: 0, ceX: 0, ceY: 0, ceZ: 5,
});

export interface Obstacle {
  /** oriented box: centre, half-extents, angle (rad, rotation about y of local x toward z) */
  x: number; z: number; hx: number; hz: number; a: number; kind?: string;
}
export interface MooringLine {
  /** attachment on the boat, body coordinates */ bx: number; by: number;
  /** cleat ashore */ x: number; z: number;
  len: number;
}
export interface Environment {
  wind: WindField;
  waves: WaveField;
  /** current velocity, m/s, world axes */
  currentX: number;
  currentZ: number;
  /** water depth in metres (positive) */
  depth(x: number, z: number): number;
  obstacles: Obstacle[];
}

export type BoatEvent =
  | { type: 'gybe'; slam: number; }
  | { type: 'collision'; speed: number; kind: string; x: number; z: number }
  | { type: 'aground' }
  | { type: 'refloated' };

const STRIPS = 5;

export class Yacht {
  // pose
  x = 0; z = 0;
  heading = 0; // rad, clockwise from north
  heel = 0; // rad, + to starboard
  heave = 0; pitch = 0; // rad, + bow up
  // velocities (through the water, body axes)
  u = 0; v = 0; r = 0; p = 0;
  private heaveV = 0; private pitchV = 0;
  rudder = 0; // rad actual
  prop = 0; // -1..1 actual shaft speed
  crewY = 0; // lateral position of crew weight, m, + starboard
  main = newSail();
  jib = newSail();
  c: Controls = {
    helm: 0, mainsheet: 0.3, jibsheet: 0.3, traveller: 0, vang: 0.4, jibSide: 1, reef: 0,
    jibUnfurl: 1, mainHoist: 1, throttle: 0, engineOn: false,
  };
  lines: MooringLine[] = [];
  aground = false;
  events: BoatEvent[] = [];
  // instruments / diagnostics
  aws = 0; awa = 0; tws = 0; twa = 0; twd = 0;
  leeway = 0; rudderStall = 0; keelStall = 0; depth = 20;
  /** body-frame force breakdown for the vector overlay, N */
  F = { drive: 0, side: 0, keel: 0, rudder: 0, drag: 0, thrust: 0, heelMoment: 0, rightMoment: 0 };
  contact = 0;

  private w = { speed: 0, dir: 0 };
  private f: Force = { x: 0, y: 0 };
  private co = { cl: 0, cd: 0 };

  constructor(public env: Environment) {}

  /** Speed through the water, m/s. */
  get stw() { return Math.hypot(this.u, this.v) * (this.u < 0 ? -1 : 1); }
  get fwd() { return { x: Math.sin(this.heading), z: -Math.cos(this.heading) }; }
  get stbd() { return { x: Math.cos(this.heading), z: Math.sin(this.heading) }; }
  get velX() { return this.u * Math.sin(this.heading) + this.v * Math.cos(this.heading) + this.env.currentX; }
  get velZ() { return -this.u * Math.cos(this.heading) + this.v * Math.sin(this.heading) + this.env.currentZ; }
  get sog() { return Math.hypot(this.velX, this.velZ); }
  get cogDeg() { return wrap360(Math.atan2(this.velX, -this.velZ) / DEG); }
  get headingDeg() { return wrap360(this.heading / DEG); }
  /** World position of a body-frame point on the waterline. */
  toWorld(bx: number, by: number) {
    const s = Math.sin(this.heading), c = Math.cos(this.heading);
    return { x: this.x + bx * s + by * c, z: this.z - bx * c + by * s };
  }

  reset(x: number, z: number, headingDeg: number, speedKn = 0) {
    this.x = x; this.z = z; this.heading = headingDeg * DEG;
    this.u = speedKn * KN; this.v = this.r = this.p = this.heel = 0;
    this.heaveV = this.pitchV = this.pitch = 0; this.heave = this.env.waves.height(x, z);
    this.rudder = 0; this.prop = 0; this.lines = []; this.aground = false; this.events.length = 0;
    this.main = newSail(); this.jib = newSail(); this.c.helm = 0;
    this.updateWind();
    const lee = this.awa > 0 ? -1 : 1;
    this.c.jibSide = lee as 1 | -1;
    this.main.angle = lee * this.mainLimit(lee);
    this.jib.angle = lee * this.jibLimit();
  }

  /** Greatest boom angle the sheet, traveller and shrouds allow on side s (+1 starboard). */
  mainLimit(s: number) {
    const { mainsheet, traveller } = this.c;
    // `traveller` is relative to the wind: + windward. s is the side the boom is on = leeward.
    const deg = 1.5 + 80 * Math.pow(clamp(mainsheet, 0, 1), 1.25) - traveller * 7;
    return clamp(deg, -6, 80) * DEG;
  }
  jibLimit() { return (YACHT.jibMinDeg + 62 * Math.pow(clamp(this.c.jibsheet, 0, 1), 1.25)) * DEG; }

  updateWind() {
    const w = this.env.wind.at(this.x, this.z, this.w);
    // true wind (over ground) and apparent wind at the masthead unit
    const tx = -Math.sin(w.dir) * w.speed, tz = Math.cos(w.dir) * w.speed;
    // sailors' "true wind" is relative to the water
    const wx = tx - this.env.currentX, wz = tz - this.env.currentZ;
    this.tws = Math.hypot(wx, wz);
    this.twd = wrap360(Math.atan2(-wx, wz) / DEG);
    this.twa = wrapPi(this.twd * DEG - this.heading);
    const ax = tx - this.velX, az = tz - this.velZ;
    const s = Math.sin(this.heading), c = Math.cos(this.heading);
    const af = ax * s - az * c, as = ax * c + az * s;
    this.aws = Math.hypot(af, as);
    this.awa = Math.atan2(-as, -af);
    return w;
  }

  /** Sum sail forces over horizontal strips. Pure in (angle) apart from writing to `out`. */
  private sailForces(which: 'main' | 'jib', angle: number, windF: number, windS: number, out: SailState, write: boolean) {
    const Y = YACHT, isMain = which === 'main', c = this.c;
    const luff = isMain ? Y.P * REEF_LUFF[c.reef] * c.mainHoist : Y.jibLuff * lerp(0.55, 1, c.jibUnfurl);
    const unf = isMain ? 1 : c.jibUnfurl;
    const foot = isMain ? Y.E * lerp(1, REEF_AREA[c.reef] / REEF_LUFF[c.reef], 1) : Y.jibFoot * unf;
    const z0 = isMain ? Y.boomZ : Y.jibZ;
    let X = 0, Yf = 0, K = 0, N = 0, A = 0, T = 0, mid = 0, zs = 0;
    const cosH = Math.cos(this.heel), sinH = Math.sin(this.heel);
    const ground = { f: this.u + this.env.currentX * this.fwd.x + this.env.currentZ * this.fwd.z, s: this.v + this.env.currentX * this.stbd.x + this.env.currentZ * this.stbd.z };
    const twist = this.twistOf(which, angle);
    if (luff > 0.5 && unf > 0.03) {
      // the main shadows the jib when the wind comes from well aft
      let shadow = 1;
      if (!isMain && c.mainHoist > 0.5) {
        const aft = smoothstep(125 * DEG, 165 * DEG, Math.abs(this.awa));
        shadow = 1 - aft * (Math.sign(this.jib.angle) === Math.sign(this.main.angle) ? 0.82 : 0.1);
      }
      for (let i = 0; i < STRIPS; i++) {
        const h = (i + 0.5) / STRIPS;
        const chord = isMain ? foot * (1 - Math.pow(h, 1.25) * 0.97) : foot * (1 - h * 0.98);
        const dA = (chord * luff) / STRIPS, z = z0 + h * luff, sh = windShear(z);
        const lx = isMain ? Y.mastX : Y.jibTackX - (Y.jibTackX - Y.mastX - 0.1) * h;
        const xc = 0.4 * chord, d = angle + twist * h * Math.sign(angle || 1);
        const px = lx - xc * Math.cos(d), py = xc * Math.sin(d);
        const sailRate = write ? (isMain ? this.main.rate : this.jib.rate) : 0;
        const ax = windF * sh - ground.f + sailRate * xc * Math.sin(d) * -1;
        const ay = (windS * sh - ground.s) * cosH - this.p * z - this.r * px - sailRate * xc * Math.cos(d);
        const al = wrapPi(flowAngle(ax, ay) - d);
        const q = 0.5 * RHO_AIR * (ax * ax + ay * ay) * dA * shadow;
        sailCoeffs(al, 0.085, 1, this.co);
        foilForce(ax, ay, al, q, this.co.cl, this.co.cd, this.f);
        const fy = this.f.y * cosH, fx = this.f.x;
        X += fx; Yf += fy; K += this.f.y * z; A += dA; zs += z * dA;
        N += px * fy - fx * (z * sinH + py * cosH);
        // torque about the luff; + swings the clew to starboard
        T += this.f.y * xc * Math.cos(d) + fx * xc * Math.sin(d);
        if (i === 2) mid = al;
      }
    }
    if (write) {
      const o = out, a = Math.abs(mid) / DEG;
      o.fx = X; o.fy = Yf; o.area = A; o.alpha = mid; o.twist = twist;
      o.luff = A > 0.5 ? 1 - smoothstep(4, 10, a) : 0;
      o.stall = smoothstep(27, 40, a);
      const cd = (isMain ? 0.4 * Y.E : 0.45 * foot);
      o.ceZ = A > 0 ? zs / A : z0; o.ceX = (isMain ? Y.mastX : (Y.jibTackX + Y.mastX) / 2 + 0.6) - cd * Math.cos(angle); o.ceY = cd * Math.sin(angle);
    }
    return { X, Y: Yf, K, N, T, A };
  }

  twistOf(which: 'main' | 'jib', angle: number) {
    if (which === 'main') {
      const ease = smoothstep(4 * DEG, 32 * DEG, Math.abs(angle));
      return lerp(7, lerp(30, 9, this.c.vang), ease) * DEG;
    }
    return lerp(9, 24, smoothstep(12 * DEG, 40 * DEG, Math.abs(angle))) * DEG;
  }

  /**
   * Best chord angle for the present apparent wind: the largest drive for which the heeling
   * moment stays acceptable. Used by the trim gauge, the coach and the auto-trim crew.
   */
  idealAngles() {
    const w = this.w, s = Math.sin(this.heading), c = Math.cos(this.heading);
    const tx = -Math.sin(w.dir) * w.speed, tz = Math.cos(w.dir) * w.speed;
    const wf = tx * s - tz * c, ws = tx * c + tz * s, lee = this.awa > 0 ? -1 : 1;
    const heelLimit = 20 * DEG, over = clamp((Math.abs(this.heel) - heelLimit) / (9 * DEG), 0, 1.4);
    // side force costs induced drag on the keel and leeway; price it in
    const price = 0.1 + 0.42 * over;
    const scan = (k: 'main' | 'jib', lo: number, hi: number) => {
      let best = -1e9, bd = lo;
      for (let i = 0; i <= 24; i++) {
        const d = lo + ((hi - lo) * i) / 24;
        const r = this.sailForces(k, lee * d * DEG, wf, ws, this[k], false);
        const val = r.X - price * Math.abs(r.Y);
        if (val > best) { best = val; bd = d; }
      }
      return bd * DEG;
    };
    return { main: scan('main', 1, 80), jib: scan('jib', YACHT.jibMinDeg, 72), lee };
  }
  sheetForMain(angle: number) { return Math.pow(clamp((angle / DEG - 1.5 + this.c.traveller * 7) / 80, 0, 1), 1 / 1.25); }
  sheetForJib(angle: number) { return Math.pow(clamp((angle / DEG - YACHT.jibMinDeg) / 62, 0, 1), 1 / 1.25); }

  step(dt: number) {
    const Y = YACHT, c = this.c, env = this.env;
    const w = this.updateWind();
    const sH = Math.sin(this.heading), cH = Math.cos(this.heading);
    const tx = -Math.sin(w.dir) * w.speed, tz = Math.cos(w.dir) * w.speed;
    const wf = tx * sH - tz * cH, ws = tx * cH + tz * sH;
    const cf = env.currentX * sH - env.currentZ * cH, cs = env.currentX * cH + env.currentZ * sH;

    // --- actuators ---
    this.rudder = approach(this.rudder, clamp(c.helm, -1, 1) * Y.rudderMaxDeg * DEG, 55 * DEG * dt);
    this.prop += (clamp(c.engineOn ? c.throttle : 0, -1, 1) - this.prop) * Math.min(1, dt * 1.6);

    let X = 0, Yf = 0, K = 0, N = 0;

    // --- sails ---
    const m = this.sailForces('main', this.main.angle, wf, ws, this.main, true);
    const j = this.sailForces('jib', this.jib.angle, wf, ws, this.jib, true);
    X += m.X + j.X; Yf += m.Y + j.Y; K += m.K + j.K; N += m.N + j.N;
    this.F.drive = m.X + j.X; this.F.side = m.Y + j.Y;
    this.stepMain(dt, m.T);
    this.stepJib(dt, j.T);

    // --- windage of hull and rig ---
    const ax = wf * windShear(1.5) - this.u - cf, ay = ws * windShear(1.5) - this.v - cs;
    const va = Math.hypot(ax, ay), qa = 0.5 * RHO_AIR * va;
    const wx = qa * ax * 7.5 * 0.8, wy = qa * ay * 12.5 * 0.95;
    X += wx; Yf += wy; K += wy * 1.9 + 0.5 * RHO_AIR * va * ay * 2.6 * 7; N += wy * 0.75;

    // --- keel ---
    const kv = this.v + this.r * Y.keelX - this.p * -Y.keelZ;
    const cosH = Math.cos(this.heel);
    const ka = flowAngle(-this.u, -kv), kq = 0.5 * RHO_SEA * (this.u * this.u + kv * kv) * Y.keelArea;
    finCoeffs(ka, 2.95 * 1.4, 15, Y.keelAR * 1.5, this.co);
    foilForce(-this.u, -kv, ka, kq, this.co.cl, this.co.cd, this.f);
    const kfy = this.f.y * cosH * cosH;
    X += this.f.x; Yf += kfy; K += this.f.y * Y.keelZ; N += kfy * Y.keelX - this.f.x * (Y.keelZ * Math.sin(this.heel));
    this.F.keel = kfy; this.keelStall = this.sog > 0.3 ? stalled(ka, 15) : 0;
    this.leeway = this.u > 0.3 ? Math.atan2(this.v, this.u) : 0;

    // --- propeller ---
    const n = this.prop;
    let T = 0;
    if (Math.abs(n) > 0.02) {
      T = Y.bollard * (n * Math.abs(n) - Math.abs(n) * (this.u / 4.3) * 0.82) * (n < 0 ? 0.62 : 1);
      if (n > 0) T = Math.max(T, -300); else T = Math.min(T, 300);
      X += T;
      // prop walk of a right-handed propeller: astern pulls the stern to port
      const walk = n < 0 ? -0.17 * Math.abs(T) : 0.025 * Math.abs(T);
      Yf += walk; N += walk * -3.4;
    }
    this.F.thrust = T;

    // --- rudder, partly in the propeller race ---
    const race = n > 0 && T > 0 ? Math.sqrt(this.u * this.u + (2 * T) / (RHO_SEA * Y.propArea)) - Math.abs(this.u) : 0;
    const ru = this.u * 0.96 + race * 0.36, rv = this.v + this.r * Y.rudderX - this.p * -Y.rudderZ;
    const ra = wrapPi(flowAngle(-ru, -rv) - this.rudder);
    const lift = 1 - 0.75 * smoothstep(24 * DEG, 48 * DEG, Math.abs(this.heel)); // blade lifts out as she heels
    const rq = 0.5 * RHO_SEA * (ru * ru + rv * rv) * Y.rudderArea * lift;
    finCoeffs(ra, 3.3, 19, Y.rudderAR, this.co);
    foilForce(-ru, -rv, ra, rq, this.co.cl, this.co.cd, this.f);
    const rfy = this.f.y * cosH;
    X += this.f.x; Yf += rfy; K += this.f.y * Y.rudderZ; N += rfy * Y.rudderX;
    this.F.rudder = rfy; this.rudderStall = Math.abs(this.u) > 0.4 ? stalled(ra, 19) : 0;

    // --- hull ---
    const heelF = 1 + 0.35 * Math.pow(Math.abs(this.heel) / (30 * DEG), 2);
    const headSea = 0.5 + 0.5 * Math.cos(this.twa);
    const hs = env.waves.hs * env.waves.shelter(this.x, this.z);
    const raw = 560 * hs * hs * (0.25 + headSea) * smoothstep(0.3, 2.5, Math.abs(this.u));
    const R = (hullResistance(this.u) * heelF + raw) * Math.sign(this.u);
    X -= R + 14 * this.u; // small linear term settles her when stopped
    this.F.drag = R;
    const cross = 0.5 * RHO_SEA * 4.4 * 0.75;
    Yf -= cross * this.v * Math.abs(this.v) + 220 * this.v;
    N -= 78000 * this.r * Math.abs(this.r) + (2600 + 5200 * Math.abs(this.u)) * this.r;
    N -= 2600 * this.u * this.v; // Munk moment
    // a heeled hull is asymmetric and turns away from the low side
    N -= 330 * this.u * Math.abs(this.u) * Math.sin(this.heel);

    // --- buoyancy, waves ---
    const wave = this.waveContact(dt);
    const right = Y.mass * G * rightingArm(this.heel - wave.roll * 0.75);
    K -= right + (4600 + 2500 * Math.abs(this.u)) * this.p + 3500 * this.p * Math.abs(this.p);
    X -= Y.mass * G * Math.sin(wave.pitch) * 0.55;
    // two crew sit to windward when she heels
    this.crewY = approach(this.crewY, clamp(-this.heel / (9 * DEG), -1, 1) * 1.25, 0.8 * dt);
    K += 160 * G * this.crewY * cosH;
    this.F.rightMoment = right; this.F.heelMoment = m.K + j.K;

    // --- contact with the ground, docks and lines ---
    const ext = this.contacts(dt);
    X += ext.X; Yf += ext.Y; N += ext.N;

    // --- integrate ---
    const mx = Y.mass + Y.addedSurge, my = Y.mass + Y.addedSway;
    const du = (X + my * this.v * this.r * 0.8) / mx, dv = (Yf - mx * this.u * this.r) / my;
    this.u += du * dt; this.v += dv * dt;
    this.r += (N / (Y.izz + Y.addedYaw)) * dt;
    this.p += (K / (Y.ixx + Y.addedRoll)) * dt;
    this.heading = wrapPi(this.heading + this.r * dt);
    this.heel = wrapPi(this.heel + this.p * dt);
    this.x += this.velX * dt; this.z += this.velZ * dt;
  }

  /** How far the apparent wind has moved to the boom's side of dead aft, rad (0 = not by the lee). */
  get byTheLee() {
    return Math.abs(this.awa) > Math.PI / 2 && Math.sign(this.awa) === Math.sign(this.main.angle) && Math.abs(this.main.angle) > 0.1
      ? Math.PI - Math.abs(this.awa) : 0;
  }

  private gybeFrom = 0;
  private stepMain(dt: number, torque: number) {
    const s = this.main, inertia = 420, side = s.angle >= 0 ? 1 : -1;
    if (this.c.mainHoist < 0.05) { // boom held by topping lift and sheet
      s.angle = approach(s.angle, 0, 0.4 * dt); s.rate = 0; return;
    }
    // Sailing by the lee: a flat-plate sail would stay put until the wind is almost abeam on the
    // wrong side. A real one is cambered and twisted, so its leech is caught from ahead much sooner.
    // This closure is empirical: the vang delays it, as it does on the water.
    const by = this.byTheLee;
    if (by > 0 && Math.abs(s.angle) > 20 * DEG) {
      const crit = (14 + 9 * this.c.vang) * DEG, k = smoothstep(crit, crit + 9 * DEG, by);
      const qA = 0.5 * RHO_AIR * this.aws * this.aws * s.area;
      torque = lerp(torque, -side * qA * 1.5, k);
    }
    // sheave friction and gravity of the boom when heeled
    let a = torque / inertia + (55 * G * 2.1 * Math.sin(this.heel) * Math.cos(s.angle)) / inertia - s.rate * 0.7;
    s.rate += clamp(a, -60, 60) * dt;
    s.rate = clamp(s.rate, -4.5, 4.5);
    const before = s.angle;
    s.angle += s.rate * dt;
    if (Math.sign(before) !== Math.sign(s.angle) && before !== 0) this.gybeFrom = Math.abs(s.rate) > 0.1 ? 1 : 0;
    const lim = this.mainLimit(side), L = Math.max(lim, 0.5 * DEG);
    if (Math.abs(s.angle) > L) {
      const sg = Math.sign(s.angle), slam = s.rate * sg;
      const pulled = Math.abs(s.angle) - L;
      if (slam > 0 && this.gybeFrom && Math.abs(this.awa) > 90 * DEG) {
        this.events.push({ type: 'gybe', slam }); this.gybeFrom = 0;
      } else if (this.gybeFrom && slam > 0) this.gybeFrom = 0;
      // when the sheet is hauled in the boom follows at winch speed
      s.angle = pulled > 0.02 ? s.angle - sg * Math.min(pulled, 0.9 * dt) : sg * L;
      if (slam > 0) s.rate = -s.rate * 0.12;
    }
    const target = clamp(s.alpha / (14 * DEG), -1, 1);
    s.fill += (target - s.fill) * Math.min(1, dt * 5);
  }

  private stepJib(dt: number, torque: number) {
    const s = this.jib, side = this.c.jibSide, lim = this.jibLimit(), min = YACHT.jibMinDeg * DEG;
    s.rate += clamp(torque / 90, -80, 80) * dt - s.rate * 1.6 * dt;
    // off the wind the crew hauls the clew across with the new sheet
    if (s.angle * side < 0 && Math.abs(this.awa) > 100 * DEG) s.rate = approach(s.rate, side * 1.4, 40 * dt);
    s.rate = clamp(s.rate, -5, 5);
    s.angle += s.rate * dt;
    // the loaded sheet limits the clew on its own side, and holds it aback on the other
    const outer = lim, inner = min - (lim - min) * 1.6 - 2 * DEG;
    const pos = s.angle * side;
    if (pos > outer) { s.angle = side * Math.max(outer, pos - 1.3 * dt); if (s.rate * side > 0) s.rate *= -0.05; }
    else if (pos < inner) { s.angle = side * Math.min(inner, pos + 1.3 * dt); if (s.rate * side < 0) s.rate *= -0.05; }
    const target = clamp(s.alpha / (13 * DEG), -1, 1);
    s.fill += (target - s.fill) * Math.min(1, dt * 6);
  }
  /** True when the jib is held on the windward side. */
  get jibBacked() {
    return this.c.jibUnfurl > 0.3 && this.jib.alpha * this.c.jibSide < -8 * DEG && this.aws > 1.5;
  }

  private waveOut = { roll: 0, pitch: 0 };
  private waveTick = 0;
  private wh = [0, 0, 0, 0, 0];
  private waveContact(dt: number) {
    // sample at 30 Hz; the hull averages over its own length
    if ((this.waveTick -= dt) <= 0) {
      this.waveTick = 1 / 40;
      const wv = this.env.waves, q = (bx: number, by: number) => { const p = this.toWorld(bx, by); return wv.height(p.x, p.z); };
      this.wh[0] = q(3.4, 0); this.wh[1] = q(-3.4, 0); this.wh[2] = q(0, 1.4); this.wh[3] = q(0, -1.4); this.wh[4] = q(0, 0);
    }
    const [f, a, s, p, m] = this.wh;
    const pitch = Math.atan2(f - a, 6.8), roll = -Math.atan2(s - p, 2.8), h = (f + a + s + p + m) / 5;
    this.heaveV += ((h - this.heave) * 14 - this.heaveV * 4.6) * dt;
    this.heave += this.heaveV * dt;
    const trim = pitch - 0.012 * smoothstep(3.2, 5, this.u) * -1; // squat at hull speed: bow rises
    this.pitchV += ((trim - this.pitch) * 9 - this.pitchV * 3.4) * dt;
    this.pitch += this.pitchV * dt;
    this.waveOut.roll = roll; this.waveOut.pitch = pitch;
    return this.waveOut;
  }

  /** Waterline outline used for contact, body coordinates. */
  static readonly OUTLINE: readonly [number, number][] = (() => {
    const out: [number, number][] = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10, x = 5.2 - t * 10.4;
      const hb = 1.72 * Math.pow(Math.sin(Math.PI * Math.min(0.5, t * 0.62 + 0.02) ), 0.9) * (t > 0.8 ? 1 - (t - 0.8) * 0.35 : 1);
      out.push([x, hb], [x, -hb]);
    }
    return out;
  })();

  private contacts(dt: number) {
    let X = 0, Yy = 0, N = 0;
    const s = Math.sin(this.heading), c = Math.cos(this.heading), env = this.env;
    const add = (fx: number, fz: number, bx: number, by: number) => {
      const f = fx * s - fz * c, st = fx * c + fz * s;
      X += f; Yy += st; N += bx * st - by * f;
    };
    // seabed
    this.depth = env.depth(this.x, this.z) + this.heave;
    const effDraft = YACHT.draft * Math.cos(this.heel) + 0.05, touch = effDraft - this.depth;
    if (touch > 0) {
      if (!this.aground && touch > 0.05) { this.aground = true; this.events.push({ type: 'aground' }); }
      const mu = Math.min(1, touch / 0.35), vx = this.velX, vz = this.velZ, sp = Math.hypot(vx, vz) + 1e-3;
      const F = Math.min(26000 * mu, (sp * YACHT.mass) / dt * 0.2);
      add((-vx / sp) * F, (-vz / sp) * F, 0, 0);
      N -= 60000 * mu * this.r;
      // the slope pushes her back towards deep water
      const e = 3, gx = env.depth(this.x + e, this.z) - env.depth(this.x - e, this.z), gz = env.depth(this.x, this.z + e) - env.depth(this.x, this.z - e);
      const gl = Math.hypot(gx, gz) || 1;
      add((gx / gl) * 1500 * mu, (gz / gl) * 1500 * mu, 0, 0);
    } else if (this.aground && touch < -0.1) { this.aground = false; this.events.push({ type: 'refloated' }); }

    // docks, breakwaters, other hulls
    this.contact = Math.max(0, this.contact - dt);
    for (const o of env.obstacles) {
      const rx = o.x - this.x, rz = o.z - this.z, reach = Math.hypot(o.hx, o.hz) + 6.5;
      if (rx * rx + rz * rz > reach * reach) continue;
      const ca = Math.cos(o.a), sa = Math.sin(o.a);
      for (const [bx, by] of Yacht.OUTLINE) {
        const px = this.x + bx * s + by * c, pz = this.z - bx * c + by * s;
        const dx = px - o.x, dz = pz - o.z, lx = dx * ca + dz * sa, lz = -dx * sa + dz * ca;
        const ox = o.hx - Math.abs(lx), oz = o.hz - Math.abs(lz);
        if (ox <= 0 || oz <= 0) continue;
        // push out through the nearest face
        let nx = 0, nz = 0, pen: number;
        if (ox < oz) { nx = Math.sign(lx); pen = ox; } else { nz = Math.sign(lz); pen = oz; }
        const wx = nx * ca - nz * sa, wz = nx * sa + nz * ca;
        const vx = this.velX - this.r * (by * s + bx * -c) * 0 + this.r * (bx * c - by * s), vz = this.velZ + this.r * (bx * s + by * c);
        const vn = vx * wx + vz * wz;
        if (vn < -0.12 && this.contact <= 0) this.events.push({ type: 'collision', speed: -vn, kind: o.kind ?? 'dock', x: px, z: pz });
        this.contact = 1.2;
        pen = Math.min(pen, 0.6);
        const fn = Math.max(0, pen * 52000 - vn * 5200);
        const tx = -wz, tz = wx, vt = vx * tx + vz * tz, ft = -clamp(vt * 1500, -0.22 * fn, 0.22 * fn);
        add(wx * fn + tx * ft, wz * fn + tz * ft, bx, by);
      }
    }
    // mooring lines act only in tension
    for (const l of this.lines) {
      const px = this.x + l.bx * s + l.by * c, pz = this.z - l.bx * c + l.by * s;
      const dx = l.x - px, dz = l.z - pz, d = Math.hypot(dx, dz), st = d - l.len;
      if (st <= 0) continue;
      const nx = dx / d, nz = dz / d;
      const vx = this.velX + this.r * (l.bx * c - l.by * s), vz = this.velZ + this.r * (l.bx * s + l.by * c);
      const F = Math.max(0, st * 9000 - (vx * nx + vz * nz) * 2600);
      add(nx * F, nz * F, l.bx, l.by);
    }
    return { X, Y: Yy, N };
  }
}
