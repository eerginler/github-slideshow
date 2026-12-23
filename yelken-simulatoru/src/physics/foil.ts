import { DEG, clamp, smoothstep, table } from './math';

export interface Force { x: number; y: number }

/**
 * Force on a lifting surface in the horizontal body plane (x forward, y starboard).
 * w = fluid velocity relative to the surface. chordAngle = angle of the trailing edge from
 * "straight aft", positive to starboard. The same convention serves sails, keel and rudder.
 * alpha > 0 means the fluid pushes the surface to starboard.
 */
export function flowAngle(wx: number, wy: number) { return Math.atan2(wy, -wx); }

export function foilForce(
  wx: number, wy: number, alpha: number, q_area: number,
  cl: number, cd: number, out: Force,
) {
  const v = Math.hypot(wx, wy) || 1e-6, fx = wx / v, fy = wy / v, s = alpha >= 0 ? 1 : -1;
  // lift direction: perpendicular to the flow, on the side the surface is pushed to
  out.x = q_area * (cl * s * fy + cd * fx);
  out.y = q_area * (cl * s * -fx + cd * fy);
  return out;
}

// ---- Sails -------------------------------------------------------------------------------
// Coefficients against angle of attack (deg) for a cambered soft sail of moderate aspect ratio.
// Shape follows published wind-tunnel data (Marchaj; Hazen/IMS): soft collapse below about 6 deg,
// maximum lift near 25 deg, then stall towards a flat plate.
const A_SAIL = [0, 3, 5, 8, 11, 15, 20, 25, 30, 35, 40, 50, 60, 70, 80, 90, 110, 135, 160, 180];
const CL_SAIL = [0, 0.07, 0.24, 0.6, 0.94, 1.25, 1.46, 1.52, 1.42, 1.26, 1.14, 0.98, 0.78, 0.52, 0.27, 0, -0.4, -0.6, -0.35, 0];
const CD_SEP = [0.12, 0.08, 0.035, 0.012, 0.004, 0, 0.012, 0.05, 0.16, 0.31, 0.44, 0.7, 0.98, 1.2, 1.34, 1.4, 1.25, 0.75, 0.25, 0.1];

export function sailCoeffs(alpha: number, kInduced: number, clScale: number, out: { cl: number; cd: number }) {
  const a = Math.abs(alpha) / DEG;
  out.cl = table(A_SAIL, CL_SAIL, a) * clScale;
  out.cd = 0.032 + table(A_SAIL, CD_SEP, a) + (0.012 + kInduced) * out.cl * out.cl;
  return out;
}

// ---- Keel and rudder -----------------------------------------------------------------------
export function finCoeffs(alpha: number, slope: number, stallDeg: number, arEff: number, out: { cl: number; cd: number }) {
  let a = Math.abs(alpha), rev = 1;
  if (a > Math.PI / 2) { a = Math.PI - a; rev = -1; }
  const st = smoothstep(stallDeg * DEG, (stallDeg + 14) * DEG, a);
  const attached = slope * a * (rev < 0 ? 0.7 : 1);
  const plate = 1.05 * Math.sin(2 * a);
  const cl = attached * (1 - st) + plate * st;
  out.cl = cl * rev;
  out.cd = 0.004 + (cl * cl * (1 - st)) / (Math.PI * arEff) + st * 1.25 * Math.sin(a) ** 2;
  return out;
}

export const stalled = (alpha: number, stallDeg: number) =>
  clamp((Math.min(Math.abs(alpha), Math.PI - Math.abs(alpha)) / DEG - stallDeg) / 10, 0, 1);
