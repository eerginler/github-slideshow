import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DEG, clamp, lerp, rng, smoothstep } from '../physics/math';
import { REEF_LUFF, YACHT, type Yacht } from '../physics/boat';
import { canvasTex } from './terrain';

/** Boat axes (forward, starboard, up) to three.js model axes. */
export const V = (f: number, s: number, h: number) => new THREE.Vector3(s, h, -f);

// ---------------------------------------------------------------- hull lines
const BOW = 5.35, STERN = -5.25;
const tOf = (f: number) => (f - STERN) / (BOW - STERN);
export const halfBeam = (f: number) => {
  const t = clamp(tOf(f), 0, 1);
  const aft = lerp(1.4, 1.75, smoothstep(-0.25, 0.42, t));
  return t < 0.42 ? aft : 1.75 * Math.pow(Math.max(1 - Math.pow((t - 0.42) / 0.58, 2.05), 0), 0.82) + 0.03;
};
export const sheer = (f: number) => { const t = clamp(tOf(f), 0, 1); return 1.07 + 0.36 * Math.pow(Math.max(t - 0.25, 0) / 0.75, 1.9) + 0.03 * Math.pow(Math.max(0.25 - t, 0) * 4, 2); };
const keelLine = (f: number) => { const t = clamp(tOf(f), 0, 1); return -0.5 * Math.pow(Math.sin(Math.PI * clamp(t * 0.93 + 0.055, 0, 1)), 0.62) + 0.12 * smoothstep(0.12, 0, t) + (t > 0.97 ? (t - 0.97) * 8 : 0); };

function hullGeometry(nx = 72, ny = 26) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i <= nx; i++) {
    const t = i / nx, f = lerp(STERN, BOW, t < 0.9 ? t : 0.9 + (1 - Math.pow(1 - (t - 0.9) / 0.1, 1.6)) * 0.1), B = halfBeam(f), S = sheer(f), K = keelLine(f);
    const n = lerp(3.4, 1.45, smoothstep(0.45, 1, t)), m = lerp(2.3, 1.7, smoothstep(0.4, 1, t));
    for (let j = 0; j <= ny * 2; j++) {
      const q = Math.abs(j / ny - 1), side = j < ny ? -1 : 1; // q: 1 at the sheer, 0 on the keel line
      const a = q * (Math.PI / 2), hb = B * Math.pow(Math.sin(a), 2 / m), dep = Math.pow(Math.cos(a), 2 / n);
      const flare = 1 - 0.03 * dep, y = S - (S - K) * dep;
      // plumb bow with a slight rake below the water
      const rake = t > 0.8 ? -(1 - q) * 0.35 * smoothstep(0.8, 1, t) : 0;
      const v = V(f + rake, side * hb * flare, y); pos.push(v.x, v.y, v.z); uv.push(t, (y + 0.6) / 2.2);
    }
  }
  const w = ny * 2 + 1; for (let i = 0; i < nx; i++) for (let j = 0; j < ny * 2; j++) { const a = i * w + j; idx.push(a, a + w, a + 1, a + 1, a + w, a + w + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
function transomGeometry() {
  const ny = 26, f = STERN, B = halfBeam(f), S = sheer(f), K = keelLine(f), sh = new THREE.Shape(); const pts: THREE.Vector2[] = [];
  for (let j = 0; j <= ny * 2; j++) { const q = Math.abs(j / ny - 1), s = j < ny ? -1 : 1, a = q * Math.PI / 2, dep = Math.pow(Math.cos(a), 2 / 3.4); pts.push(new THREE.Vector2(s * B * Math.pow(Math.sin(a), 2 / 2.3) * (1 - 0.03 * dep), S - (S - K) * dep)); }
  sh.setFromPoints(pts); const g = new THREE.ShapeGeometry(sh); g.translate(0, 0, -STERN); const u = g.attributes.uv, p = g.attributes.position; for (let i = 0; i < u.count; i++) u.setXY(i, 0.004, (p.getY(i) + 0.6) / 2.2); return g;
}

const COCKPIT = { aft: -4.55, fwd: -1.55, hw: 0.98 };
const camber = (s: number, B: number) => 0.07 * (1 - (s / Math.max(B, 0.2)) ** 2);
function deckGeometry() {
  const fs: number[] = [], ss = [-1, -0.98, -0.86, -0.72, -0.58, -0.4, -0.2, 0, 0.2, 0.4, 0.58, 0.72, 0.86, 0.98, 1];
  for (let i = 0; i <= 70; i++) fs.push(lerp(STERN, BOW, i / 70)); fs.push(COCKPIT.aft, COCKPIT.fwd); fs.sort((a, b) => a - b);
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const cols = fs.map((f) => { const B = halfBeam(f) - 0.02; return ss.map((s) => { let y = s * B; const c = COCKPIT.hw; if (f >= COCKPIT.aft && f <= COCKPIT.fwd) { const a = Math.abs(s); y = Math.sign(s) * (a < 0.58 ? c * (a / 0.58) : lerp(c, B, (a - 0.58) / 0.42)); } return y; }); });
  fs.forEach((f, i) => cols[i].forEach((y) => { const v = V(f, y, sheer(f) + camber(y, halfBeam(f)) + 0.0); pos.push(v.x, v.y, v.z); uv.push(f * 0.5, y * 0.5); }));
  const w = ss.length; for (let i = 0; i < fs.length - 1; i++) for (let j = 0; j < w - 1; j++) {
    const inC = fs[i] >= COCKPIT.aft - 1e-6 && fs[i + 1] <= COCKPIT.fwd + 1e-6 && j >= 4 && j < w - 5; if (inC) continue;
    const a = i * w + j; idx.push(a, a + 1, a + w, a + 1, a + w + 1, a + w);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
/** Loft closed sections: section(f) returns half profile from outboard low to centre high. */
function loft(fs: number[], sec: (f: number) => [number, number][], cap = true) {
  const pos: number[] = [], idx: number[] = [], uv: number[] = []; let w = 0;
  fs.forEach((f) => { const h = sec(f), full = [...h.map(([y, z]) => [-y, z] as const), ...h.slice(0, -1).reverse().map(([y, z]) => [y, z] as const)]; w = full.length; full.forEach(([y, z], j) => { const v = V(f, y, z); pos.push(v.x, v.y, v.z); uv.push(f * 0.4, j / (w - 1)); }); });
  for (let i = 0; i < fs.length - 1; i++) for (let j = 0; j < w - 1; j++) { const a = i * w + j; idx.push(a, a + 1, a + w, a + 1, a + w + 1, a + w); }
  if (cap) for (const e of [0, fs.length - 1]) { const b = e * w; for (let j = 1; j < w - 1; j++) e === 0 ? idx.push(b, b + j + 1, b + j) : idx.push(b, b + j, b + j + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); const n = g.toNonIndexed(); n.computeVertexNormals(); g.computeVertexNormals(); return g;
}
export const tube = (pts: THREE.Vector3[], r: number, seg = 24, rad = 8, closed = false) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, closed, 'centripetal'), seg, r, rad, closed);
export function rod(a: THREE.Vector3, b: THREE.Vector3, r: number, rad = 6) { const d = b.clone().sub(a), g = new THREE.CylinderGeometry(r, r, d.length(), rad); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())); g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2); return g; }
const box = (f: number, s: number, h: number, lf: number, ls: number, lh: number) => { const g = new THREE.BoxGeometry(ls, lh, lf); g.translate(s, h, -f); return g; };
const mg = (gs: THREE.BufferGeometry[]) => mergeGeometries(gs.map((g) => { const q = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(q.attributes)) if (!['position', 'normal', 'uv'].includes(k)) q.deleteAttribute(k); return q; }))!;

/** Stretch a unit cylinder between two points every frame: running rigging. */
class Rope {
  readonly mesh: THREE.Mesh; private static g = new THREE.CylinderGeometry(1, 1, 1, 6).translate(0, 0.5, 0); private d = new THREE.Vector3(); private static up = new THREE.Vector3(0, 1, 0);
  constructor(mat: THREE.Material, private r: number) { this.mesh = new THREE.Mesh(Rope.g, mat); this.mesh.castShadow = true; }
  set(a: THREE.Vector3, b: THREE.Vector3) { this.d.subVectors(b, a); const l = this.d.length(); this.mesh.position.copy(a); this.mesh.scale.set(this.r, l, this.r); this.mesh.quaternion.setFromUnitVectors(Rope.up, this.d.divideScalar(l || 1)); }
}

// ---------------------------------------------------------------- sail cloth
const NU = 16, NV = 30;
class SailMesh {
  readonly mesh: THREE.Mesh; readonly g = new THREE.BufferGeometry(); private p: Float32Array; clew = new THREE.Vector3(); leech: THREE.Vector3[] = []; tell: THREE.Vector3[] = [];
  constructor(mat: THREE.Material, private isMain: boolean) {
    const n = (NU + 1) * (NV + 1); this.p = new Float32Array(n * 3); const uv = new Float32Array(n * 2), idx: number[] = [];
    for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) { const k = j * (NU + 1) + i; uv[k * 2] = i / NU; uv[k * 2 + 1] = j / NV; if (i < NU && j < NV) { const a = k, b = k + 1, c = k + NU + 1, d = c + 1; idx.push(a, b, c, b, d, c); } }
    this.g.setAttribute('position', new THREE.BufferAttribute(this.p, 3)); this.g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); this.g.setIndex(idx);
    this.mesh = new THREE.Mesh(this.g, mat); this.mesh.castShadow = this.mesh.receiveShadow = true; this.mesh.frustumCulled = false; this.leech = Array.from({ length: 4 }, () => new THREE.Vector3()); this.tell = Array.from({ length: 6 }, () => new THREE.Vector3());
  }
  /** Shape: chord rotated by the boom angle plus twist, cambered by pressure, shaken when luffing. */
  update(b: Yacht, t: number) {
    const Y = YACHT, s = this.isMain ? b.main : b.jib, c = b.c, p = this.p, aws = b.aws;
    const luff = this.isMain ? Y.P * REEF_LUFF[c.reef] * Math.max(c.mainHoist, 0.02) : Y.jibLuff, un = this.isMain ? 1 : c.jibUnfurl;
    const foot = this.isMain ? Y.E * 0.985 : Y.jibFoot * un, sg = Math.abs(s.fill) < 0.02 ? 1 : Math.sign(s.fill), f = Math.min(1, Math.abs(s.fill) * 1.5);
    const depth = (this.isMain ? 0.105 : 0.125) * sg * f, shake = (this.isMain ? 0.075 : 0.1) * s.luff * clamp(aws / 6, 0.05, 1.5), z0 = this.isMain ? Y.boomZ + 0.12 : Y.jibZ;
    let k = 0;
    for (let j = 0; j <= NV; j++) {
      const v = j / NV; let lx: number, lz: number, ch: number;
      if (this.isMain) { lz = z0 + v * luff; lx = Y.mastX - 0.13 - 0.05 * Math.sin(Math.PI * v); const h = v * REEF_LUFF[c.reef]; ch = foot * (1 - 0.955 * Math.pow(Math.min(v * lerp(1, 1, h), 1), 1.32)) + 0.0; }
      else { lx = lerp(Y.jibTackX, Y.mastX + 0.16, v); lz = lerp(z0, z0 + luff, v); ch = foot * (1 - 0.985 * v) * (1 - 0.03 * Math.sin(Math.PI * v)); lx -= 0.02; }
      const tw = s.twist * Math.pow(v, 0.9), d = s.angle + tw * (s.angle >= 0 ? 1 : -1), cd = Math.cos(d), sd = Math.sin(d), droop = this.isMain ? 0 : 0.42 * (1 - v) * 1;
      const dv = depth * (1 - 0.35 * v) * (this.isMain ? 0.35 + 0.65 * smoothstep(0, 0.14, v) : 1);
      for (let i = 0; i <= NU; i++) {
        const u = i / NU, prof = u <= 0 ? 0 : 6.6 * Math.pow(u, 0.86) * Math.pow(1 - u, 1.28) * 0.62; // draft about 42 % aft
        const wave = shake * u * (Math.sin(u * 9 - t * 17 + v * 7) * 0.7 + Math.sin(u * 15 - t * 27 - v * 12 + 1.7) * 0.4) * (this.isMain ? 0.3 + 0.7 * Math.sin(Math.PI * Math.min(v * 0.8 + 0.1, 1)) : 1);
        const live = 0.004 * Math.sin(t * 5 + u * 6 + v * 9) * u, off = (dv * prof + wave + live) * ch, x = lx - cd * u * ch + sd * off, y = sd * u * ch + cd * off;
        const z = lz + (this.isMain ? 0 : droop * u * un - 0.0);
        p[k++] = y; p[k++] = z; p[k++] = -x;
        if (i === NU) { if (j === 0) this.clew.set(y, z, -x); if (j === 7 || j === 14 || j === 21) this.leech[j / 7 - 1].set(y, z, -x); }
        if (!this.isMain && i === 3 && (j === 6 || j === 13 || j === 20)) { const q = (j - 6) / 7; this.tell[q * 2].set(y, z, -x); }
      }
    }
    this.g.attributes.position.needsUpdate = true; this.g.computeVertexNormals(); this.mesh.visible = this.isMain ? c.mainHoist > 0.04 : un > 0.04;
  }
}

function sailMaterial(main: boolean, sun: { dir: THREE.Vector3; color: THREE.Color }) {
  const tex = canvasTex(1024, 2048, (c, w, h) => {
    c.fillStyle = '#f3f1ea'; c.fillRect(0, 0, w, h); const r = rng(main ? 5 : 6);
    // cross-cut panels: seams square to the leech
    for (let i = 0; i < 24; i++) { const y = (i * h) / 23; c.fillStyle = `rgba(${r() < 0.5 ? '255,255,250' : '214,210,198'},.28)`; c.fillRect(0, y, w, h / 23); c.strokeStyle = 'rgba(120,115,100,.5)'; c.lineWidth = 2; for (const o of [0, 5]) { c.beginPath(); c.moveTo(0, y + o + 26); c.quadraticCurveTo(w * 0.5, y + o + 4, w, y + o); c.stroke(); } }
    // reinforcement patches in the corners
    c.strokeStyle = 'rgba(125,120,105,.45)'; for (const [cx, cy] of [[0, h], [w, h], [0, 0]]) for (let i = 1; i < 6; i++) { c.beginPath(); c.arc(cx, cy, i * 34, 0, 7); c.stroke(); }
    c.fillStyle = 'rgba(200,196,184,.5)'; c.fillRect(w - 16, 0, 16, h); c.fillRect(0, 0, 14, h);
    if (main) {
      for (const v of [0.14, 0.32, 0.5, 0.68, 0.85]) { const y = h * (1 - v); c.fillStyle = 'rgba(165,162,150,.55)'; c.fillRect(0, y - 9, w, 18); c.strokeStyle = 'rgba(95,90,80,.6)'; c.strokeRect(0, y - 9, w, 18); }
      for (const v of [0.14, 0.28]) for (let i = 1; i < 6; i++) { c.fillStyle = '#7e2a22'; c.beginPath(); c.arc((i * w) / 6, h * (1 - v) + 26, 8, 0, 7); c.fill(); }
      // draft stripes used to judge sail shape
      for (const v of [0.4, 0.62]) { c.fillStyle = 'rgba(25,45,70,.75)'; c.fillRect(0, h * (1 - v) - 60, w, 10); }
    } else { c.fillStyle = '#1b3b5c'; c.fillRect(w - 74, 0, 58, h); c.fillRect(0, h - 74, w, 74); for (const v of [0.4, 0.62]) { c.fillStyle = 'rgba(25,45,70,.65)'; c.fillRect(0, h * (1 - v), w - 80, 9); } }
  });
  const m = new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.72, metalness: 0 });
  // the sail number is drawn separately so that it reads the right way round on both sides
  const num = canvasTex(512, 160, (c, w, h) => { c.clearRect(0, 0, w, h); c.fillStyle = '#17324d'; c.font = '600 128px Arial, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('TR 351', w / 2, h / 2); });
  m.customProgramCacheKey = () => (main ? 'main' : 'genoa');
  m.onBeforeCompile = (s) => {
    if (main) { s.uniforms.uNum = { value: num }; }
    s.uniforms.uSunD = { value: sun.dir }; s.uniforms.uSunC = { value: sun.color };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWn2;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWn2 = mat3(modelMatrix)*objectNormal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uSunD, uSunC; varying vec3 vWn2;' + (main ? '\nuniform sampler2D uNum;' : ''))
      .replace('#include <map_fragment>', main ? `#include <map_fragment>
        { vec2 q_ = (vMapUv - vec2(0.2, 0.545))/vec2(0.52, 0.075); if (!gl_FrontFacing) q_.x = 1.0 - q_.x; if (NUM_FLIP) q_.x = 1.0 - q_.x; if (all(greaterThan(q_, vec2(0.0))) && all(lessThan(q_, vec2(1.0)))) { vec4 n_ = texture2D(uNum, q_); diffuseColor.rgb = mix(diffuseColor.rgb, n_.rgb/max(n_.a, 0.01), n_.a); } }`.replace('NUM_FLIP', 'false') : '#include <map_fragment>')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        vec3 wn_ = normalize(vWn2); vec3 vd_ = normalize(vViewPosition); float eye_ = dot(normalize(mat3(viewMatrix)*wn_), vd_); float ls_ = dot(wn_, uSunD);
        // cloth glows when the sun is on the far side
        if (ls_*eye_ < 0.0) totalEmissiveRadiance += diffuseColor.rgb*vec3(1.0,0.95,0.84)*uSunC*abs(ls_)*0.115;`);
  };
  return m;
}

// ---------------------------------------------------------------- crew
function person(jacket: number, seated: boolean) {
  const g = new THREE.Group(), m = (c: number, r = 0.85) => new THREE.MeshStandardMaterial({ color: c, roughness: r }), J = m(jacket, 0.6), T = m(0x20262e), S = m(0xb98463, 0.7), L = m(0x16181b), W = m(0xf0efe9), R = m(0xc8281d, 0.55);
  const cap = (r: number, l: number, mat: THREE.Material, p: [number, number, number], rot: [number, number, number] = [0, 0, 0]) => { const o = new THREE.Mesh(new THREE.CapsuleGeometry(r, l, 6, 14), mat); o.position.set(...p); o.rotation.set(...rot); o.castShadow = true; g.add(o); return o; };
  const hip = seated ? 0.12 : 0.92;
  const torso = cap(0.165, 0.34, J, [0, hip + 0.3, 0]); torso.scale.set(1.18, 1, 0.82); cap(0.15, 0.08, T, [0, hip, 0]).scale.set(1.15, 1, 0.9);
  // life jacket
  for (const s of [-1, 1]) cap(0.055, 0.3, R, [s * 0.1, hip + 0.36, -0.13]); cap(0.05, 0.16, R, [0, hip + 0.56, 0.1], [0, 0, Math.PI / 2]);
  cap(0.055, 0.05, S, [0, hip + 0.62, 0]); const head = new THREE.Mesh(new THREE.SphereGeometry(0.108, 20, 16), S); head.scale.set(0.9, 1.12, 1); head.position.set(0, hip + 0.76, -0.01); head.castShadow = true; g.add(head);
  const hat = new THREE.Mesh(new THREE.SphereGeometry(0.116, 20, 10, 0, 6.3, 0, 1.45), W); hat.position.set(0, hip + 0.79, 0); g.add(hat); const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 0.014, 18), W); brim.position.set(0, hip + 0.8, -0.13); brim.scale.set(1, 1, 0.85); g.add(brim);
  const gl = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.035, 0.03), L); gl.position.set(0, hip + 0.775, -0.1); g.add(gl);
  for (const s of [-1, 1]) {
    if (seated) { cap(0.078, 0.34, T, [s * 0.1, hip, -0.22], [Math.PI / 2, 0, 0]); cap(0.062, 0.34, T, [s * 0.1, hip - 0.24, -0.45]); cap(0.055, 0.14, L, [s * 0.1, hip - 0.46, -0.5], [Math.PI / 2, 0, 0]); cap(0.052, 0.24, J, [s * 0.24, hip + 0.36, -0.06], [0.5, 0, s * 0.22]); cap(0.045, 0.2, J, [s * 0.2, hip + 0.17, -0.24], [1.25, 0, 0]); }
    else { cap(0.08, 0.34, T, [s * 0.11, 0.7, 0]); cap(0.062, 0.34, T, [s * 0.12, 0.3, 0]); cap(0.055, 0.14, L, [s * 0.12, 0.06, -0.05], [Math.PI / 2, 0, 0]); cap(0.052, 0.24, J, [s * 0.25, hip + 0.34, -0.1], [0.75, 0, s * 0.18]); cap(0.045, 0.24, J, [s * 0.24, hip + 0.2, -0.36], [1.42, 0, -s * 0.12]); const h = new THREE.Mesh(new THREE.SphereGeometry(0.046, 10, 8), S); h.position.set(s * 0.22, hip + 0.18, -0.54); g.add(h); }
  } return g;
}

// ---------------------------------------------------------------- the yacht
export interface SunRef { dir: THREE.Vector3; color: THREE.Color }
export class YachtModel {
  readonly group = new THREE.Group();
  /** parts removed from view when the camera is at the wheel */
  readonly helmsman: THREE.Group; readonly crew: THREE.Group;
  private mainSail: SailMesh; private jibSail: SailMesh; private boom = new THREE.Group(); private wheel = new THREE.Group(); private rudder = new THREE.Group(); private vane = new THREE.Group();
  private bag: THREE.Mesh; private furled: THREE.Mesh; private ropes: Record<string, Rope> = {}; private tells: { m: THREE.Mesh; side: number; j: number }[] = []; private ribbons: THREE.Mesh[] = []; private fenders = new THREE.Group(); private ghost: THREE.Line;
  private car: THREE.Mesh; fendersOut = false;

  constructor(sun: SunRef, opts: { hull?: number; detail?: boolean } = {}) {
    const g = this.group, add = (geo: THREE.BufferGeometry, mat: THREE.Material, shadow = true) => { const m = new THREE.Mesh(geo, mat); m.castShadow = shadow; m.receiveShadow = true; g.add(m); return m; };
    const navy = '#14304c';
    const hullTex = canvasTex(2048, 512, (c, w, h) => {
      const y = (z: number) => h - ((z + 0.6) / 2.2) * h; c.fillStyle = '#eceeed'; c.fillRect(0, 0, w, h);
      c.fillStyle = navy; c.beginPath(); c.moveTo(0, y(0.93)); c.quadraticCurveTo(w * 0.6, y(0.9), w, y(1.26)); c.lineTo(w, y(1.2)); c.quadraticCurveTo(w * 0.6, y(0.855), 0, y(0.885)); c.fill();
      c.fillStyle = '#7b1f1c'; c.fillRect(0, y(0.06), w, h); c.fillStyle = navy; c.fillRect(0, y(0.17), w, y(0.07) - y(0.17)); c.fillStyle = '#f4f4f2'; c.fillRect(0, y(0.072), w, 4);
      const r = rng(1); for (let i = 0; i < 160; i++) { c.fillStyle = `rgba(80,90,80,${r() * 0.05})`; c.fillRect(r() * w, y(0.5) + r() * 90, 2, 30 + r() * 60); }
      // portlights in the topsides
      c.fillStyle = '#10161c'; for (const [a, b] of [[0.44, 0.52], [0.56, 0.62]]) { const q = y(0.78); c.beginPath(); c.roundRect(w * a, q, w * (b - a), 26, 12); c.fill(); }
    });
    hullTex.wrapS = hullTex.wrapT = THREE.ClampToEdgeWrapping;
    const gel = new THREE.MeshPhysicalMaterial({ map: hullTex, roughness: 0.32, clearcoat: 0.9, clearcoatRoughness: 0.06, side: THREE.DoubleSide }), white = new THREE.MeshPhysicalMaterial({ color: 0xe9eae7, roughness: 0.4, clearcoat: 0.35, clearcoatRoughness: 0.25, side: THREE.DoubleSide });
    const grip = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, side: THREE.DoubleSide, map: canvasTex(256, 256, (c, w, h) => { c.fillStyle = '#d9dbd7'; c.fillRect(0, 0, w, h); for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) { c.fillStyle = (x + y) & 1 ? '#c6c9c5' : '#e4e6e2'; c.fillRect(x * 8 + 2, y * 8 + 2, 4, 4); } }) }); grip.map!.repeat.set(4, 4);
    const teak = new THREE.MeshStandardMaterial({ roughness: 0.75, map: canvasTex(512, 512, (c, w, h) => { const r = rng(12); for (let i = 0; i < 10; i++) { const x = (i * w) / 10, v = 0.86 + r() * 0.2; c.fillStyle = `rgb(${178 * v},${128 * v},${80 * v})`; c.fillRect(x, 0, w / 10, h); for (let k = 0; k < 60; k++) { c.fillStyle = `rgba(80,45,20,${r() * 0.14})`; c.fillRect(x + r() * 48, r() * h, 1.5, 40 + r() * 160); } c.fillStyle = '#1b1713'; c.fillRect(x, 0, 4, h); } }) });
    const alu = new THREE.MeshStandardMaterial({ color: 0xc9cdd1, metalness: 0.85, roughness: 0.38 }), steel = new THREE.MeshStandardMaterial({ color: 0xe6e9ec, metalness: 1, roughness: 0.16 }), black = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.6 }), glass = new THREE.MeshPhysicalMaterial({ color: 0x0b1219, roughness: 0.05, clearcoat: 1 }), canvas = new THREE.MeshStandardMaterial({ color: 0x1a3550, roughness: 0.95, side: THREE.DoubleSide });

    // hull, deck, foils
    add(hullGeometry(), gel); add(transomGeometry(), gel); add(deckGeometry(), grip);
    const rail = (s: number) => { const p: THREE.Vector3[] = []; for (let i = 0; i <= 40; i++) { const f = lerp(STERN + 0.02, BOW - 0.05, i / 40); p.push(V(f, s * (halfBeam(f) - 0.02), sheer(f) + 0.03)); } return tube(p, 0.022, 80, 6); }; add(mg([rail(1), rail(-1)]), teak);
    const antif = new THREE.MeshStandardMaterial({ color: 0x5e1a17, roughness: 0.8 });
    const fin = (cf: number, top: number, bot: number, chT: number, chB: number, th: number) => { const rows = 6, n = 14, pos: number[] = [], idx: number[] = []; for (let r = 0; r <= rows; r++) { const k = r / rows, ch = lerp(chT, chB, k), z = lerp(top, bot, k), f0 = cf + ch * 0.5 - k * 0.25; for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI * 2, x = (1 - Math.cos(a)) / 2, yt = th * ch * 2.6 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.35 * x * x + 0.28 * x ** 3 - 0.1 * x ** 4) * (a > Math.PI ? -1 : 1); const v = V(f0 - x * ch, yt, z); pos.push(v.x, v.y, v.z); } } for (let r = 0; r < rows; r++) for (let i = 0; i < n; i++) { const a = r * (n + 1) + i; idx.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2); } const q = new THREE.BufferGeometry(); q.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); q.setIndex(idx); q.computeVertexNormals(); return q; };
    const km = add(fin(0.15, -0.3, -1.75, 1.5, 1.05, 0.12), antif); km.material = antif; const bulb = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 1.2, 6, 14).rotateX(Math.PI / 2), antif); bulb.position.copy(V(0, 0, -1.8)); g.add(bulb);
    const rb = new THREE.Mesh(fin(0, 0, -1.4, 0.55, 0.36, 0.13), antif); this.rudder.add(rb); this.rudder.position.copy(V(-4.05, 0, -0.12)); g.add(this.rudder);

    // cockpit
    const C = COCKPIT, sole = 0.42, seat = 0.86, coam = (f: number) => sheer(f) + 0.24;
    const st = add(box((C.aft + C.fwd) / 2, 0, sole, C.fwd - C.aft, C.hw * 2, 0.04), teak); const uvs = st.geometry.attributes.uv; for (let i = 0; i < uvs.count; i++) uvs.setXY(i, uvs.getX(i) * 3.2, uvs.getY(i) * 1);
    for (const s of [-1, 1]) {
      const b = add(box(-2.5, s * (C.hw - 0.22), seat, 1.9, 0.46, 0.05), teak); const u = b.geometry.attributes.uv; for (let i = 0; i < u.count; i++) u.setXY(i, u.getX(i) * 0.8, u.getY(i));
      add(box(-2.5, s * (C.hw - 0.22), (seat + sole) / 2, 1.9, 0.44, seat - sole), white);
      add(box((C.aft + C.fwd) / 2, s * (C.hw + 0.02), (sole + coam(-3)) / 2, C.fwd - C.aft, 0.05, coam(-3) - sole), white);
      // coaming with a rounded top
      const cp: THREE.Vector3[] = []; for (let i = 0; i <= 10; i++) { const f = lerp(C.aft - 0.05, C.fwd + 0.25, i / 10); cp.push(V(f, s * (C.hw + 0.13), coam(f) - 0.05 - 0.08 * smoothstep(-3.6, -4.6, f))); } const cg = tube(cp, 0.13, 24, 12); cg.scale(1, 1, 1); add(cg, white);
    }
    add(box(C.aft + 0.02, 0, (sole + sheer(C.aft)) / 2, 0.05, C.hw * 2, sheer(C.aft) - sole), white); add(box(C.fwd - 0.02, 0, (sole + 1.5) / 2, 0.06, C.hw * 2, 1.55 - sole), white);
    add(box(C.fwd - 0.06, 0, 1.02, 0.03, 0.62, 0.95), glass); // companionway

    // coachroof with wraparound windows
    const roofS = (f: number): [number, number][] => { const k = smoothstep(3.1, 1.6, f), hw = lerp(0.42, 1.06, smoothstep(3.2, 0.6, f)), h = 0.5 * Math.pow(k, 0.7) * lerp(1, 0.94, smoothstep(0, -1.5, f)), b = sheer(f) + 0.0, p: [number, number][] = []; for (let i = 0; i <= 10; i++) { const a = (i / 10) * Math.PI / 2; p.push([hw * Math.pow(Math.cos(a), 0.42) * (1 - 0.1 * (i / 10)), b + h * Math.pow(Math.sin(a), 0.55) + 0.03 * Math.sin(a)]); } p[10][0] = 0; return p; };
    const rf: number[] = []; for (let i = 0; i <= 26; i++) rf.push(lerp(-1.6, 3.12, i / 26)); add(loft(rf, roofS), white);
    for (const s of [-1, 1]) { const wp: number[] = [], wi: number[] = []; for (let i = 0; i <= 20; i++) { const f = lerp(-1.1, 2.15, i / 20), sc = roofS(f), hh = lerp(0.5, 0.2, i / 20); for (const q of [0.14, 0.14 + hh]) { const base = sc[0][1], top = sc[10][1], z = lerp(base, top, q); let y = sc[0][0]; for (let k = 0; k < 10; k++) if (sc[k + 1][1] >= z) { y = lerp(sc[k][0], sc[k + 1][0], (z - sc[k][1]) / (sc[k + 1][1] - sc[k][1])); break; } const v = V(f, s * (y + 0.012), z); wp.push(v.x, v.y, v.z); } } for (let i = 0; i < 20; i++) { const a = i * 2; wi.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3)); wg.setIndex(wi); wg.computeVertexNormals(); const gm = glass.clone(); gm.side = THREE.DoubleSide; add(wg, gm, false); }
    const topOf = (f: number) => roofS(f)[10][1];
    for (const [f, w] of [[2.0, 0.46], [0.2, 0.4], [3.75, 0.52]] as const) { const z = f > 3.2 ? sheer(f) + 0.08 : topOf(f) + 0.012; add(box(f, 0, z, w, w, 0.045), glass); add(box(f, 0, z - 0.02, w + 0.07, w + 0.07, 0.03), alu); }
    for (const s of [-1, 1]) { const h: THREE.Vector3[] = []; for (let i = 0; i <= 6; i++) { const f = lerp(-0.9, 1.7, i / 6); h.push(V(f, s * 0.62, topOf(f) + 0.055 - (i % 2 ? 0 : 0.01))); } add(tube(h, 0.017, 30, 6), teak); }

    // sprayhood
    const hood: number[] = [], hi: number[] = [], hr = 7, hs = 16; for (let i = 0; i <= hr; i++) for (let j = 0; j <= hs; j++) { const k = i / hr, a = (j / hs) * Math.PI, f = lerp(-0.55, -1.75, k), h = 0.62 * Math.pow(Math.sin((k * 0.82 + 0.02) * Math.PI / 2), 0.7), v = V(f - 0.0, Math.cos(a) * -1.0 * Math.pow(Math.abs(Math.cos(a)), -0.35 + 0.0) * Math.abs(Math.cos(a)) ** 0.0 * 1.0, topOf(-0.6) - 0.12 + h * Math.pow(Math.sin(a), 0.45)); hood.push(clamp(v.x, -1.06, 1.06), v.y, v.z); if (i < hr && j < hs) { const q = i * (hs + 1) + j; hi.push(q, q + 1, q + hs + 1, q + 1, q + hs + 2, q + hs + 1); } }
    const hg = new THREE.BufferGeometry(); hg.setAttribute('position', new THREE.Float32BufferAttribute(hood, 3)); hg.setIndex(hi); hg.computeVertexNormals(); add(hg, canvas);

    // wheel, pedestal, compass
    const ped = add(mg([new THREE.CylinderGeometry(0.075, 0.11, 0.85, 16).translate(0, sole + 0.42, 3.42), box(-3.42, 0, sole + 0.92, 0.16, 0.34, 0.2)]), white); ped.name = 'pedestal';
    const comp = add(new THREE.SphereGeometry(0.085, 20, 14, 0, 6.3, 0, 1.6).translate(0, sole + 1.02, 3.4), glass); comp.name = 'compass';
    const rim = new THREE.TorusGeometry(0.52, 0.017, 10, 56), sp: THREE.BufferGeometry[] = [rim]; for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; sp.push(rod(new THREE.Vector3(0, 0, 0), new THREE.Vector3(Math.cos(a) * 0.52, Math.sin(a) * 0.52, 0), 0.009)); } sp.push(new THREE.CylinderGeometry(0.045, 0.045, 0.08, 16).rotateX(Math.PI / 2)); const wm = new THREE.Mesh(mg(sp), steel); wm.castShadow = true; this.wheel.add(wm); const grips = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.021, 8, 20, 0.5).rotateZ(Math.PI / 2 - 0.25), new THREE.MeshStandardMaterial({ color: 0x7a2b1d, roughness: 0.8 })); this.wheel.add(grips); this.wheel.position.copy(V(-3.62, 0, sole + 0.72)); g.add(this.wheel);

    // winches, cleats, tracks
    const winch = (f: number, s: number, z: number, k = 1) => mg([new THREE.CylinderGeometry(0.052 * k, 0.075 * k, 0.05 * k, 20).translate(s, z + 0.025 * k, -f), new THREE.CylinderGeometry(0.045 * k, 0.045 * k, 0.09 * k, 20).translate(s, z + 0.09 * k, -f), new THREE.CylinderGeometry(0.066 * k, 0.05 * k, 0.045 * k, 20).translate(s, z + 0.155 * k, -f)]);
    add(mg([winch(-2.85, 1.12, coam(-2.85) + 0.05, 1.35), winch(-2.85, -1.12, coam(-2.85) + 0.05, 1.35), winch(-1.35, 0.78, topOf(-1.3)), winch(-1.35, -0.78, topOf(-1.3))]), steel);
    const hw: THREE.BufferGeometry[] = []; for (const s of [-1, 1]) { hw.push(box(-0.35, s * 1.28, sheer(-0.3) + 0.065, 2.3, 0.03, 0.025)); for (const f of [-4.95, 0.3, 4.55]) { const y = s * (halfBeam(f) - 0.12); hw.push(new THREE.CapsuleGeometry(0.016, 0.2, 3, 6).rotateX(Math.PI / 2).translate(y, sheer(f) + 0.1, -f), new THREE.CylinderGeometry(0.02, 0.026, 0.08, 8).translate(y, sheer(f) + 0.06, -f)); } } hw.push(box(-0.95, 0, topOf(-0.95) + 0.03, 0.04, 1.5, 0.03)); add(mg(hw), alu);
    this.car = add(new THREE.BoxGeometry(0.1, 0.06, 0.08), black);

    // stanchions, lifelines, pulpit, pushpit
    const stn: THREE.BufferGeometry[] = [], wire: THREE.BufferGeometry[] = [], tops: Record<string, THREE.Vector3[]> = { '1': [], '-1': [] };
    for (const s of [-1, 1]) { const T = tops[s]; for (const f of [-4.2, -2.6, -0.9, 0.9, 2.5, 3.8]) { const y = s * (halfBeam(f) - 0.07), z = sheer(f); if (f > -4) stn.push(rod(V(f, y, z), V(f, y, z + 0.62), 0.0125)); T.push(V(f, y, z + 0.61)); } }
    for (const s of [-1, 1]) { const T = tops[s]; for (let i = 0; i < T.length - 1; i++) { wire.push(rod(T[i], T[i + 1], 0.0035, 4)); const d = new THREE.Vector3(0, -0.3, 0); wire.push(rod(T[i].clone().add(d), T[i + 1].clone().add(d), 0.003, 4)); }
      const f1 = 3.8, B = halfBeam; stn.push(tube([V(f1, s * (B(f1) - 0.07), sheer(f1)), V(f1 + 0.05, s * (B(f1) - 0.07), sheer(f1) + 0.6), V(4.6, s * 0.36, sheer(4.6) + 0.65), V(5.2, s * 0.16, sheer(5.2) + 0.64)], 0.0135, 26), rod(V(4.7, s * 0.33, sheer(4.7)), V(4.75, s * 0.31, sheer(4.7) + 0.63), 0.0125));
      stn.push(tube([V(-4.2, s * (B(-4.2) - 0.07), sheer(-4.2)), V(-4.2, s * (B(-4.2) - 0.07), sheer(-4.2) + 0.61), V(-5.0, s * (B(-5) - 0.08), sheer(-5) + 0.62), V(-5.14, s * 0.9, sheer(-5) + 0.62), V(-5.14, s * 0.55, sheer(-5) + 0.62), V(-5.14, s * 0.52, sheer(-5))], 0.0135, 40), rod(V(-5.05, s * (B(-5) - 0.12), sheer(-5)), V(-5.05, s * (B(-5) - 0.12), sheer(-5) + 0.62), 0.0125)); }
    stn.push(tube([V(5.2, 0.16, sheer(5.2) + 0.64), V(5.3, 0, sheer(5.2) + 0.64), V(5.2, -0.16, sheer(5.2) + 0.64)], 0.0135, 10)); add(mg(stn), steel); add(mg(wire), steel, false);
    // anchor on the bow roller
    add(mg([box(5.35, 0, sheer(5.2) + 0.05, 0.5, 0.1, 0.05), rod(V(4.95, 0, sheer(5) + 0.1), V(5.52, 0, sheer(5) + 0.02), 0.02), new THREE.ConeGeometry(0.16, 0.36, 4, 1).rotateX(-0.5).translate(0, sheer(5) - 0.13, -5.52)]), steel);

    // mast, boom, standing rigging
    const Y = YACHT, mb = topOf(0.9) - 0.02, mastG = new THREE.CylinderGeometry(0.062, 0.078, Y.mastTop - mb, 20, 12); mastG.scale(1, 1, 1.55); mastG.translate(0, (Y.mastTop + mb) / 2, -Y.mastX); add(mastG, alu);
    const sprd: THREE.BufferGeometry[] = [], stay: THREE.BufferGeometry[] = []; const top = V(Y.mastX - 0.02, 0, Y.mastTop - 0.45), forT = V(Y.mastX + 0.1, 0, Y.jibZ + Y.jibLuff + 0.12);
    for (const s of [-1, 1]) { const a = 5.9, b = 10.3, t1 = V(Y.mastX - 0.32, s * 1.02, a + 0.06), t2 = V(Y.mastX - 0.24, s * 0.78, b + 0.05), cp = V(Y.mastX - 0.42, s * (halfBeam(0.5) - 0.1), sheer(0.5)); sprd.push(rod(V(Y.mastX, s * 0.05, a), t1, 0.024, 8), rod(V(Y.mastX, s * 0.05, b), t2, 0.02, 8)); stay.push(rod(cp, t1, 0.0055), rod(t1, t2, 0.0055), rod(t2, top, 0.005), rod(cp, V(Y.mastX, s * 0.05, a - 0.1), 0.005), rod(t1, V(Y.mastX, s * 0.05, b - 0.1), 0.004)); for (const o of [cp]) sprd.push(rod(o, o.clone().lerp(t1, 0.045), 0.013, 8)); }
    const bk = V(-3.6, 0, 3.6); stay.push(rod(V(Y.mastX - 0.1, 0, Y.mastTop), bk, 0.004), rod(bk, V(-5.1, 1.1, sheer(-5) + 0.03), 0.004), rod(bk, V(-5.1, -1.1, sheer(-5) + 0.03), 0.004)); add(mg(sprd), alu); add(mg(stay), steel);
    const tack = V(Y.jibTackX + 0.05, 0, sheer(4.8) + 0.05); { const fa = tack.clone().lerp(forT, 0.03), fd = forT.clone().sub(fa), fg_ = new THREE.CylinderGeometry(0.8, 1, fd.length(), 12); this.furled = add(fg_, new THREE.MeshStandardMaterial({ color: 0x1b3b5c, roughness: 0.9 })); this.furled.position.copy(fa).addScaledVector(fd, 0.5); this.furled.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), fd.normalize()); } add(rod(tack, forT, 0.014, 8), alu); add(new THREE.CylinderGeometry(0.1, 0.1, 0.12, 20).translate(tack.x, tack.y + 0.14, tack.z), black);
    // boom, pivoting at the gooseneck
    const bg = new THREE.CapsuleGeometry(0.065, Y.E + 0.1, 6, 14).rotateX(Math.PI / 2).translate(0, 0, (Y.E + 0.1) / 2 + 0.1); bg.scale(0.85, 1.25, 1); const bm = new THREE.Mesh(bg, alu); bm.castShadow = true; this.boom.add(bm); this.boom.position.copy(V(Y.mastX - 0.1, 0, Y.boomZ)); g.add(this.boom);
    this.bag = new THREE.Mesh(new THREE.CapsuleGeometry(0.19, Y.E - 0.5, 8, 16).rotateX(Math.PI / 2).translate(0, 0.2, Y.E / 2 + 0.05), canvas); this.bag.castShadow = true; this.boom.add(this.bag);

    // masthead unit and burgee
    const wv = new THREE.Mesh(mg([rod(new THREE.Vector3(0, 0, -0.3), new THREE.Vector3(0, 0, 0.24), 0.007), new THREE.ConeGeometry(0.028, 0.12, 8).rotateX(-Math.PI / 2).translate(0, 0, -0.34), new THREE.BoxGeometry(0.004, 0.09, 0.17).translate(0, 0, 0.26)]), new THREE.MeshStandardMaterial({ color: 0xd1261c, emissive: 0x300503, roughness: 0.5 })); this.vane.add(wv); this.vane.position.copy(V(Y.mastX, 0, Y.mastTop + 0.36)); g.add(this.vane); add(mg([rod(V(Y.mastX, 0, Y.mastTop), V(Y.mastX, 0, Y.mastTop + 0.36), 0.006), rod(V(Y.mastX - 0.05, 0.05, Y.mastTop), V(Y.mastX - 0.05, 0.05, Y.mastTop + 1.0), 0.003)]), black);

    // safety gear
    const orange = new THREE.MeshStandardMaterial({ color: 0xe0561b, roughness: 0.65 }); const hs_ = new THREE.TorusGeometry(0.24, 0.07, 12, 28, 4.6).rotateZ(-0.74 + Math.PI / 2); hs_.rotateY(0.15).translate(0.92, sheer(-5) + 0.4, 5.24); add(hs_, orange);
    add(rod(V(-5.18, -0.98, sheer(-5) + 0.1), V(-5.14, -0.98, sheer(-5) + 1.7), 0.018), orange); 

    // sails
    this.mainSail = new SailMesh(sailMaterial(true, sun), true); this.jibSail = new SailMesh(sailMaterial(false, sun), false); g.add(this.mainSail.mesh, this.jibSail.mesh);
    const line = (n: string, c: number, r: number) => { const R = new Rope(new THREE.MeshStandardMaterial({ color: c, roughness: 0.9 }), r); this.ropes[n] = R; g.add(R.mesh); };
    line('ms1', 0xf0f0ea, 0.009); line('ms2', 0xf0f0ea, 0.009); line('vang', 0x39424c, 0.012); line('jibA', 0x2f7f4d, 0.0085); line('jibB', 0x2f7f4d, 0.0085); line('lazy', 0xb23a30, 0.007); line('lazy2', 0xb23a30, 0.007); line('top', 0xdedfd8, 0.004);
    // telltales: red to port, green to starboard
    for (let j = 0; j < 3; j++) for (const s of [-1, 1]) { const t = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.034, 8, 1).translate(0.21, 0, 0), new THREE.MeshBasicMaterial({ color: s < 0 ? 0xd01818 : 0x0b8a3c, side: THREE.DoubleSide })); g.add(t); this.tells.push({ m: t, side: s, j }); }
    for (let j = 0; j < 3; j++) { const t = new THREE.Mesh(new THREE.PlaneGeometry(0.45, 0.03, 8, 1).translate(0.225, 0, 0), new THREE.MeshBasicMaterial({ color: 0x1b3b5c, side: THREE.DoubleSide })); g.add(t); this.ribbons.push(t); }
    // fenders
    for (const s of [-1, 1]) for (const f of [-2.6, 0, 2.3]) { const y = s * (halfBeam(f) + 0.1), m = new THREE.Mesh(mg([new THREE.CapsuleGeometry(0.11, 0.42, 6, 14).translate(y, 0.48, -f), rod(V(f, y, 0.75), V(f, s * (halfBeam(f) - 0.07), sheer(f) + 0.6), 0.006)]), canvas); m.castShadow = true; this.fenders.add(m); } g.add(this.fenders);
    // ideal boom position, shown by the coach
    this.ghost = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0.1), new THREE.Vector3(0, 0, Y.E + 0.2)]), new THREE.LineDashedMaterial({ color: 0x33ff88, dashSize: 0.22, gapSize: 0.12, transparent: true, depthTest: false })); this.ghost.computeLineDistances(); this.ghost.position.copy(this.boom.position); this.ghost.visible = false; this.ghost.renderOrder = 5; g.add(this.ghost);

    this.helmsman = person(0xd8b21c, false); this.helmsman.position.copy(V(-4.12, 0, sole)); g.add(this.helmsman);
    this.crew = person(0xb42a22, true); this.crew.position.copy(V(-2.4, 0.78, seat)); g.add(this.crew);
    g.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.receiveShadow = true; });
  }

  /** Boat-frame position of a genoa telltale pair (0 = lowest). */
  tellPoint(j: number) { return this.jibSail.tell[j * 2]; }
  private crewSide = 1; private t1 = new THREE.Vector3(); private t2 = new THREE.Vector3();
  update(b: Yacht, t: number, dt: number, ideal?: number) {
    const g = this.group, Y = YACHT; g.position.set(b.x, b.heave, b.z); g.rotation.set(b.pitch, -b.heading, -b.heel, 'YXZ');
    this.mainSail.update(b, t); this.jibSail.update(b, t);
    // boom angle: + to starboard; model +x is starboard and the boom points aft (+z)
    this.boom.rotation.y = b.main.angle; this.boom.rotation.x = b.c.mainHoist > 0.05 ? -0.0 - 0.03 * (1 - b.c.vang) * smoothstep(0.1, 0.8, Math.abs(b.main.angle)) : 0.02;
    this.bag.visible = b.c.mainHoist < 0.5 || b.c.reef > 0; const bs = b.c.mainHoist < 0.5 ? 1 : b.c.reef * 0.32 + 0.12; this.bag.scale.set(bs, bs, 1);
    const fr = lerp(0.075, 0.017, Math.sqrt(b.c.jibUnfurl)); this.furled.scale.set(fr, 1, fr); this.furled.visible = b.c.jibUnfurl < 0.98;
    this.wheel.rotation.z = -b.rudder * 5.2; this.rudder.rotation.y = b.rudder; this.vane.rotation.y = -b.awa;
    // sheets
    const be = this.t1.set(0, -0.08, Y.E * 0.62).applyEuler(this.boom.rotation).add(this.boom.position), side = b.main.angle >= 0 ? 1 : -1, cy = -b.c.traveller * side * 0.6;
    this.car.position.copy(V(-0.95, cy, 1.67)); const c1 = this.t2.copy(this.car.position); this.ropes.ms1.set(c1, be); this.ropes.ms2.set(c1.clone().add(new THREE.Vector3(0.04, 0, 0)), be.clone().add(new THREE.Vector3(0.0, 0, 0.35)));
    this.ropes.vang.set(V(Y.mastX - 0.12, 0, 1.66), new THREE.Vector3(0, -0.06, 1.15).applyEuler(this.boom.rotation).add(this.boom.position));
    this.ropes.top.set(V(Y.mastX - 0.1, 0, Y.mastTop - 0.05), new THREE.Vector3(0, 0.05, Y.E + 0.12).applyEuler(this.boom.rotation).add(this.boom.position)); this.ropes.top.mesh.visible = b.c.mainHoist < 0.5;
    const js = b.c.jibSide, cl = this.jibSail.clew, vis = b.c.jibUnfurl > 0.05, lead = V(-0.4, js * 1.28, 1.2), lead2 = V(-0.4, -js * 1.28, 1.2); for (const k of ['jibA', 'jibB', 'lazy', 'lazy2']) this.ropes[k].mesh.visible = vis;
    if (vis) { this.ropes.jibA.set(cl, lead); this.ropes.jibB.set(lead, V(-2.85, js * 1.12, 1.42)); const mid = V(Y.mastX + 0.35, 0.0, 1.85); this.ropes.lazy.set(cl, mid); this.ropes.lazy2.set(mid, lead2); }
    // telltales: stream aft when the flow is attached, flutter and droop when it is not
    const al = b.jib.alpha / DEG, lee = Math.sign(b.jib.angle || 1);
    for (const q of this.tells) { q.m.visible = vis; if (!vis) continue; const p = this.jibSail.tell[q.j * 2], lw = q.side === lee, a = Math.abs(al) - (q.j - 1) * -2; const bad = lw ? smoothstep(23, 32, a) : 1 - smoothstep(9, 14.5, a), sgn = Math.sign(al || 1);
      void sgn; q.m.position.copy(p).add(this.t1.set(q.side * 0.03, 0, 0)); const d = b.jib.angle, w = bad * (0.9 * Math.sin(t * 19 + q.j * 2 + q.side) + 0.5 * Math.sin(t * 31 + q.j)); q.m.rotation.set(0, -Math.PI / 2 + d * 1 + w * 0.5, bad * (-0.55 + w * 0.7) + 0.04 * Math.sin(t * 12 + q.j), 'YXZ'); }
    this.ribbons.forEach((m, j) => { const vis2 = b.c.mainHoist > 0.5; m.visible = vis2; if (!vis2) return; const bad = Math.max(b.main.stall, b.main.luff * 0.6); m.position.copy(this.mainSail.leech[j]); const w = Math.sin(t * 15 + j * 2) * (0.12 + bad); m.rotation.set(0, -Math.PI / 2 + b.main.angle + w * 0.5, bad * -0.6 + w * 0.25, 'YXZ'); });
    // crew moves to the high side
    const want = b.crewY < -0.25 ? -1 : b.crewY > 0.25 ? 1 : this.crewSide; this.crewSide += (want - this.crewSide) * Math.min(1, dt * 1.8); const cs = this.crewSide; this.crew.position.copy(V(-2.4, cs * 0.76, 0.86 + 0.12 * (1 - Math.abs(cs)))); this.crew.rotation.y = cs * (Math.PI / 2) + 0; this.helmsman.position.x = clamp(b.crewY, -1, 1) * 0.35; this.helmsman.rotation.z = b.heel * 0.75;
    this.fenders.visible = this.fendersOut;
    this.ghost.visible = ideal !== undefined && Math.abs(Math.abs(b.main.angle) - Math.abs(ideal)) > 5 * DEG; if (ideal !== undefined) this.ghost.rotation.y = ideal;
  }
}

/** Light-weight boats for the marina and for traffic. */
export function simpleBoat(kind: 0 | 1, sun: SunRef, sails = false) {
  const g = new THREE.Group(), hull = new THREE.MeshPhysicalMaterial({ color: 0xe8e9e6, roughness: 0.35, clearcoat: 0.6, side: THREE.DoubleSide }), dark = new THREE.MeshStandardMaterial({ color: 0x0d141b, roughness: 0.15 }), deck = new THREE.MeshStandardMaterial({ color: 0xc9b58f, roughness: 0.85, side: THREE.DoubleSide }), alu = new THREE.MeshStandardMaterial({ color: 0xbfc4c8, metalness: 0.8, roughness: 0.4 });
  const h = new THREE.Mesh(mg([hullGeometry(26, 9), transomGeometry()]), hull); g.add(h);
  if (kind === 0) {
    const rf: number[] = []; for (let i = 0; i <= 8; i++) rf.push(lerp(-1.6, 3.0, i / 8)); const roof = (f: number): [number, number][] => { const k = 0.45 * Math.sqrt(smoothstep(3.05, 1.4, f)), w = lerp(0.45, 1.05, smoothstep(3.2, 0.6, f)); return [[w, sheer(f)], [w * 0.97, sheer(f) + k * 0.6], [w * 0.8, sheer(f) + k], [0, sheer(f) + k * 1.06]]; };
    g.add(new THREE.Mesh(deckGeometry(), deck), new THREE.Mesh(loft(rf, roof), hull)); for (const s of [-1, 1]) g.add(new THREE.Mesh(box(0.4, s * 1.0, 1.33, 2.2, 0.06, 0.14), dark)); g.add(new THREE.Mesh(box(-3, 0, 0.75, 3, 1.9, 0.05), deck));
    const rig: THREE.BufferGeometry[] = [rod(V(0.9, 0, 1.5), V(0.9, 0, 15.6), 0.075, 8), rod(V(0.8, 0, 2.2), V(-3.5, 0, 2.25), 0.07, 8), rod(V(0.9, -1, 6), V(0.9, 1, 6), 0.022), rod(V(0.9, -0.8, 10.3), V(0.9, 0.8, 10.3), 0.02), rod(V(4.9, 0, 1.4), V(0.9, 0, 15.2), 0.045), rod(V(-5.1, 0, 1.2), V(0.9, 0, 15.6), 0.012)]; for (const s of [-1, 1]) rig.push(rod(V(0.5, s * 1.55, 1.1), V(0.9, s, 6), 0.012), rod(V(0.9, s, 6), V(0.9, s * 0.8, 10.3), 0.012), rod(V(0.9, s * 0.8, 10.3), V(0.9, 0, 15.2), 0.012)); g.add(new THREE.Mesh(mg(rig), alu));
    if (!sails) g.add(new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 3.7, 4, 8).rotateX(Math.PI / 2).translate(0, 2.42, 1.3), new THREE.MeshStandardMaterial({ color: 0x1c3a59, roughness: 0.95 })));
  } else {
    // motor yacht: raised superstructure, raked windscreen
    const rf: number[] = []; for (let i = 0; i <= 12; i++) rf.push(lerp(-3.4, 2.7, i / 12)); const roof = (f: number): [number, number][] => { const k = 1.25 * smoothstep(2.75, 0.9, f) * lerp(1, 0.96, smoothstep(-2, -3.4, f)) + 0.02, w = lerp(0.55, 1.28, smoothstep(3, 0.6, f)); return [[w, sheer(f)], [w, sheer(f) + k * 0.5], [w * 0.9, sheer(f) + k * 0.93], [w * 0.7, sheer(f) + k], [0, sheer(f) + k * 1.03]]; };
    g.add(new THREE.Mesh(deckGeometry(), deck), new THREE.Mesh(loft(rf, roof), hull)); const win = (f: number): [number, number][] => { const r = roof(f); return [[r[1][0] + 0.015, lerp(r[0][1], r[3][1], 0.5)], [r[2][0] + 0.03, lerp(r[0][1], r[3][1], 0.88)]]; }; for (const s of [-1, 1]) { const p: number[] = [], id: number[] = []; for (let i = 0; i <= 10; i++) { const f = lerp(-2.7, 1.75, i / 10); for (const [y, z] of win(f)) { const v = V(f, s * y, z); p.push(v.x, v.y, v.z); } if (i < 10) { const a = i * 2; id.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } } const w = new THREE.BufferGeometry(); w.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); w.setIndex(id); w.computeVertexNormals(); const dm = dark.clone(); dm.side = THREE.DoubleSide; g.add(new THREE.Mesh(w, dm)); }
    g.add(new THREE.Mesh(mg([rod(V(-2.6, -0.9, 2.3), V(-2.9, -0.7, 3.2), 0.05), rod(V(-2.6, 0.9, 2.3), V(-2.9, 0.7, 3.2), 0.05), rod(V(-2.9, -0.75, 3.2), V(-2.9, 0.75, 3.2), 0.06), new THREE.SphereGeometry(0.22, 12, 8).translate(0, 3.4, 2.9)]), hull));
  }
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; } }); void sun; return g;
}
