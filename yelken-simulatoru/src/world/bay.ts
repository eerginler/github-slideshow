import { clamp, lerp, rng, smoothstep, DEG } from '../physics/math';
import type { Obstacle } from '../physics/boat';

/**
 * A fictional Aegean bay, 4 km square, open to the south, with a small marina on the north shore.
 * Pure data: the physics (depth, docks, shelter) and the renderer both read it.
 */
export const MAP_HALF = 2048;
export const MAP_N = 1024;

const P = new Uint8Array(512);
{
  const r = rng(4242), a = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  for (let i = 0; i < 512; i++) P[i] = a[i & 255];
}
export function vnoise(x: number, y: number) {
  const ix = Math.floor(x), iy = Math.floor(y); let tx = x - ix, ty = y - iy;
  tx = tx * tx * tx * (tx * (tx * 6 - 15) + 10); ty = ty * ty * ty * (ty * (ty * 6 - 15) + 10);
  const h = (i: number, j: number) => P[P[i & 255] + (j & 255)] / 127.5 - 1;
  return lerp(lerp(h(ix, iy), h(ix + 1, iy), tx), lerp(h(ix, iy + 1), h(ix + 1, iy + 1), tx), ty);
}
export function fbm(x: number, y: number, oct = 4) {
  let s = 0, a = 0.5; for (let i = 0; i < oct; i++) { s += a * vnoise(x, y); x = x * 2.03 + 17.1; y = y * 2.03 + 9.7; a *= 0.5; } return s;
}
export function ridge(x: number, y: number, oct = 4) {
  let s = 0, a = 0.5; for (let i = 0; i < oct; i++) { s += a * (1 - Math.abs(vnoise(x, y))); x = x * 2.07 + 31.3; y = y * 2.07 + 11.9; a *= 0.5; } return s;
}

export const MARINA = {
  quayZ: -930, west: 226, east: 654, southZ: -740,
  /** visitors' pontoon: the training berth is on its east side, boat lying north, port side to */
  visitorX: 540, visitorHalfW: 1.5, visitorZ0: -930, visitorZ1: -826,
  berth: { x: 540 + 1.5 + 1.95, z: -876, heading: 0 },
  entrance: { x: 611, z: -738 },
};

const ISLANDS = [
  { x: -640, z: 640, r: 165, h: 48 },
  { x: 860, z: 820, r: 230, h: 85 },
  { x: -1040, z: -120, r: 70, h: 16 },
];

/** Signed distance-like value to the coast: positive on land, metres. */
export function coast(x: number, z: number) {
  const b = Math.sqrt((x / 1420) ** 2 + ((z + 40) / 1190) ** 2) - 1;
  let d = b * 1200 + 190 * fbm(x / 430 + 3, z / 430) + 40 * fbm(x / 95, z / 95 + 7, 3);
  // the bay opens to the south between two headlands
  d -= smoothstep(150, 1250, z) * 1500 * (1 - smoothstep(1150, 1700, Math.abs(x + 60 * Math.sin(z / 300))));
  for (const i of ISLANDS) d = Math.max(d, i.r - Math.hypot(x - i.x, z - i.z) + 55 * fbm(x / 120 + i.r, z / 120, 3));
  const jag = 70 * fbm(x / 110, z / 110 + 21, 4);
  const town = Math.min(x - (MARINA.west - 34) + (z < MARINA.quayZ - 12 ? jag : 0), MARINA.east + 40 - x + (z < MARINA.quayZ - 12 ? jag : 0), MARINA.quayZ - z, z + 1500);
  // smooth union, so the village headland grows out of the natural shore
  const a = Math.min(town, 260), k = 60, h = clamp(0.5 + (d - a) / (2 * k), 0, 1);
  return z > MARINA.quayZ ? Math.max(d, a) : lerp(a, d, h) + k * h * (1 - h) * smoothstep(MARINA.quayZ, MARINA.quayZ - 40, z);
}

export function elevation(x: number, z: number, d = coast(x, z)) {
  const M = MARINA;
  // harbour basin, dredged
  const inBasin = Math.min(x - M.west, M.east - x, z - M.quayZ, M.southZ + 30 - z);
  if (d <= 0) {
    const natural = -28 * (1 - Math.exp(d / 260)) - 0.25;
    return inBasin > 0 ? Math.min(natural, -4.6) : natural;
  }
  if (inBasin > 0) return -4.6;
  const isle = ISLANDS.reduce((m, i) => Math.max(m, 1 - Math.hypot(x - i.x, z - i.z) / (i.r * 1.35)), 0);
  const cliff = 3.2 * smoothstep(0, 14, d) * (0.55 + 0.45 * fbm(x / 130, z / 130 + 40));
  const big = 40 + 260 * ridge(x / 900 + 9, z / 900, 5) * smoothstep(30, 900, d);
  let h = cliff + (1 - Math.exp(-d / 420)) * big + 9 * fbm(x / 60, z / 60) * smoothstep(20, 120, d);
  if (isle > 0) h = cliff + 90 * Math.pow(isle, 1.3) * (0.7 + 0.5 * ridge(x / 160, z / 160, 3)) * 0.8;
  // level ground behind the quay, rising through the village
  const t = smoothstep(-60, 10, Math.min(x - M.west, M.east - x));
  const back = M.quayZ - z;
  const village = 1.5 + Math.max(0, back - 34) * 0.2;
  return lerp(h, Math.min(h, village) * 0.3 + village * 0.7, t * (1 - smoothstep(150, 330, back)));
}

export interface HouseSpec { x: number; y: number; z: number; w: number; d: number; h: number; a: number; tint: number }
export interface BerthedBoat { x: number; z: number; a: number; len: number; kind: 0 | 1; hue: number }
export interface Seamark { x: number; z: number; kind: 'port' | 'stbd' | 'race' | 'race2' | 'north' | 'mooring' | 'pin'; id?: string }

export class Bay {
  /** R height, G shelter, B coast distance, A spare; MAP_N x MAP_N */
  readonly map = new Float32Array(MAP_N * MAP_N * 4);
  readonly obstacles: Obstacle[] = [];
  readonly docks: (Obstacle & { h: number })[] = [];
  readonly berthed: BerthedBoat[] = [];
  readonly houses: HouseSpec[] = [];

  constructor(lazy = false) { if (!lazy) { this.rows(0, MAP_N); this.finish(); } }
  /** Build in slices, so that a page can show progress. */
  static async create(progress: (f: number) => void) {
    const b = new Bay(true); for (let j = 0; j < MAP_N; j += 32) { b.rows(j, j + 32); progress(j / MAP_N); await new Promise((r) => setTimeout(r)); } b.finish(); return b;
  }
  private rows(j0: number, j1: number) {
    const n = MAP_N, m = this.map;
    for (let j = j0; j < j1; j++) for (let i = 0; i < n; i++) {
      const x = ((i + 0.5) / n) * 2 * MAP_HALF - MAP_HALF, z = ((j + 0.5) / n) * 2 * MAP_HALF - MAP_HALF;
      const d = coast(x, z), k = (j * n + i) * 4;
      m[k] = elevation(x, z, d); m[k + 1] = 1; m[k + 2] = d; m[k + 3] = 0;
    }
  }
  private finish() { this.buildMarina(); this.buildVillage(); }

  /** Bilinear map lookup. */
  sample(ch: 0 | 1 | 2, x: number, z: number) {
    const n = MAP_N, fx = clamp(((x + MAP_HALF) / (2 * MAP_HALF)) * n - 0.5, 0, n - 1.001), fz = clamp(((z + MAP_HALF) / (2 * MAP_HALF)) * n - 0.5, 0, n - 1.001);
    const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j, m = this.map, a = (j * n + i) * 4 + ch, b = a + n * 4;
    return lerp(lerp(m[a], m[a + 4], tx), lerp(m[b], m[b + 4], tx), tz);
  }
  depth = (x: number, z: number) => {
    if (Math.abs(x) > MAP_HALF || Math.abs(z) > MAP_HALF) return 40;
    return -this.sample(0, x, z);
  };
  shelter = (x: number, z: number) => (Math.abs(x) > MAP_HALF || Math.abs(z) > MAP_HALF ? 1 : this.sample(1, x, z));

  /** Wave height ratio from the open-water distance to windward; call after a change of wind. */
  updateShelter(windFromDeg: number) {
    const n = MAP_N, step = 8, c = n / step, sx = Math.sin(windFromDeg * DEG), sz = -Math.cos(windFromDeg * DEG);
    const lo = new Float32Array((c + 1) * (c + 1));
    const M = MARINA;
    const FAN = [-28, -14, 0, 14, 28].map((a, i) => [Math.cos(a * DEG), Math.sin(a * DEG), [0.12, 0.23, 0.3, 0.23, 0.12][i]] as const);
    for (let j = 0; j <= c; j++) for (let i = 0; i <= c; i++) {
      const x = (i / c) * 2 * MAP_HALF - MAP_HALF, z = (j / c) * 2 * MAP_HALF - MAP_HALF;
      let sum = 0;
      for (const [ca, sa, wt] of FAN) {
        const ux = sx * ca - sz * sa, uz = sx * sa + sz * ca;
        let f = 2600;
        for (let s = 20; s < 2600; s *= 1.25) {
          const px = x + ux * s, pz = z + uz * s;
          if (Math.abs(px) < MAP_HALF && Math.abs(pz) < MAP_HALF && this.sample(0, px, pz) > 0) { f = s; break; }
        }
        sum += wt * Math.pow(f / 2600, 0.42);
      }
      lo[j * (c + 1) + i] = clamp(sum, 0.16, 1);
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / step, v = (j + 0.5) / step, a = Math.min(Math.floor(u), c - 1), b = Math.min(Math.floor(v), c - 1), tu = u - a, tv = v - b, w = c + 1;
      let s = lerp(lerp(lo[b * w + a], lo[b * w + a + 1], tu), lerp(lo[(b + 1) * w + a], lo[(b + 1) * w + a + 1], tu), tv);
      const k = (j * n + i) * 4, h = this.map[k];
      s *= lerp(0.25, 1, smoothstep(0.3, 5, -h));
      const x = ((i + 0.5) / n) * 2 * MAP_HALF - MAP_HALF, z = ((j + 0.5) / n) * 2 * MAP_HALF - MAP_HALF;
      const inside = Math.min(x - M.west + 10, M.east + 10 - x, z - M.quayZ + 20, M.southZ + 6 - z);
      s = lerp(s, 0.07, smoothstep(-14, 6, inside));
      this.map[k + 1] = s;
    }
  }

  private dock(x: number, z: number, hx: number, hz: number, h: number, kind: string, a = 0) {
    const o = { x, z, hx, hz, a, kind, h }; this.docks.push(o); this.obstacles.push(o);
  }

  private buildMarina() {
    const M = MARINA, r = rng(9), cx = (M.west + M.east) / 2;
    this.dock(cx, M.quayZ - 6, (M.east - M.west) / 2 + 6, 7, 1.5, 'quay');
    this.dock(M.visitorX, (M.visitorZ0 + M.visitorZ1) / 2, M.visitorHalfW, (M.visitorZ1 - M.visitorZ0) / 2, 0.62, 'pontoon');
    for (const px of [300, 372, 444]) this.dock(px, -882, 1.3, 47, 0.62, 'pontoon');
    // rubble breakwaters: west arm, south arm, east arm
    this.dock(M.west - 8, -834, 6, 98, 2.6, 'breakwater');
    this.dock((M.west + 566) / 2 - 4, M.southZ, (566 - M.west) / 2 + 6, 6, 2.6, 'breakwater');
    this.dock(M.east + 6, -838, 6, 98, 2.6, 'breakwater');
    // boats lying to the pontoons
    for (const px of [300, 372, 444]) for (const side of [-1, 1]) for (let z = -916; z < -838; z += 5.1) {
      if (r() < 0.16) continue;
      const len = 9 + r() * 4.5, x = px + side * (1.3 + 0.8 + len / 2);
      this.berthed.push({ x, z, a: side > 0 ? 90 : 270, len, kind: r() < 0.72 ? 0 : 1, hue: r() });
    }
    // two boats on the visitors' pontoon leave a gap for the student
    this.berthed.push({ x: M.visitorX + 3.6, z: -910, a: 0, len: 11, kind: 0, hue: 0.3 });
    this.berthed.push({ x: M.visitorX - 3.6, z: -905, a: 0, len: 12, kind: 0, hue: 0.7 });
    this.berthed.push({ x: M.visitorX - 3.6, z: -888, a: 180, len: 10, kind: 1, hue: 0.1 });
    for (const b of this.berthed) this.obstacles.push({ x: b.x, z: b.z, hx: b.a % 180 === 0 ? b.len * 0.155 : b.len / 2, hz: b.a % 180 === 0 ? b.len / 2 : b.len * 0.155, a: 0, kind: 'boat' });
  }

  private buildVillage() {
    const M = MARINA, r = rng(31), H = this.houses;
    const tryAdd = (x: number, z: number, big: boolean, a: number) => {
      const w = big ? 9 + r() * 6 : 6 + r() * 5, d = 6 + r() * 4, h = r() < 0.55 ? 6.2 : 3.4;
      for (const o of H) if (Math.hypot(o.x - x, o.z - z) < (o.w + w) * 0.56) return;
      const y = this.sample(0, x, z); if (y < 1.2 || y > 95) return;
      H.push({ x, y, z, w, d, h, a, tint: r() });
    };
    for (let x = M.west - 10; x < M.east + 20; x += 13) tryAdd(x + r() * 3, M.quayZ - 38 - r() * 4, true, (r() - 0.5) * 0.1);
    for (let i = 0; i < 520; i++) {
      const back = 58 + Math.pow(r(), 1.4) * 290, x = lerp(M.west - 60, M.east + 80, r()) + (r() - 0.5) * back * 0.4;
      tryAdd(x, M.quayZ - back, false, (r() - 0.5) * 0.7);
    }
    // a few farmhouses around the bay
    for (let i = 0; i < 900 && H.length < 210; i++) {
      const x = (r() * 2 - 1) * 1900, z = (r() * 2 - 1) * 1700, d = this.sample(2, x, z);
      if (d > 25 && d < 190 && this.sample(0, x, z) < 45) tryAdd(x, z, false, r() * 6);
    }
  }
}
