import * as THREE from 'three';
import { DEG, clamp } from '../physics/math';
import type { Mark, Sim, Vessel } from '../sim';
import { beacon, casualty, label, markMesh } from './marks';
import { simpleBoat, type SunRef } from './yacht';
import type { WakeBoat } from './wake';

const std = (color: number, roughness = 0.6, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness, side: THREE.DoubleSide });
/** Triangle with camber; +x is the leeward side. a tack, b clew, c head. */
function sail(a: number[], b: number[], c: number[], camber: number) {
  const n = 14, p: number[] = [], uv: number[] = [], id: number[] = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const v = j / n, u = i / n, roach = 0.06 * Math.sin(Math.PI * v) * u; for (let k = 0; k < 3; k++) { const l = a[k] + (c[k] - a[k]) * v, r = b[k] + (c[k] - b[k]) * v; p.push(l + (r - l) * (u + roach) + (k === 0 ? camber * Math.sin(Math.PI * Math.pow(u, 0.8)) * (1 - v * 0.75) : 0)); } uv.push(u, v); }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const q = j * (n + 1) + i; id.push(q, q + 1, q + n + 1, q + 1, q + n + 2, q + n + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(id); g.computeVertexNormals(); return g;
}
/** A 62 m coaster. Bow points to -z. */
function ship() {
  const g = new THREE.Group(), hull = std(0x173b52, 0.5), red = std(0x7d2a22, 0.7), white = std(0xe9e8e2, 0.5), deck = std(0x6d3a2c, 0.9), glass = std(0x10181f, 0.15), hatch = std(0x3f6a58, 0.7);
  const S = new THREE.Shape(); S.moveTo(0, 31); S.bezierCurveTo(3.4, 27, 5.4, 21, 5.5, 14); S.lineTo(5.5, -27); S.bezierCurveTo(5.4, -30, 4, -31, 2.6, -31); S.lineTo(-2.6, -31); S.bezierCurveTo(-4, -31, -5.4, -30, -5.5, -27); S.lineTo(-5.5, 14); S.bezierCurveTo(-5.4, 21, -3.4, 27, 0, 31);
  const ex = (y0: number, d: number, m: THREE.Material, s = 1) => { const q = new THREE.Mesh(new THREE.ExtrudeGeometry(S, { depth: d, bevelEnabled: false, curveSegments: 14 }).rotateX(-Math.PI / 2).scale(s, 1, s), m); q.position.y = y0; g.add(q); return q; };
  ex(-3, 3.5, red, 0.985); ex(0.5, 2.6, hull); ex(3.1, 0.12, deck, 0.97); // hull runs +y of the shape to -z
  const bx = (x: number, y: number, z: number, w: number, h: number, d: number, m: THREE.Material) => { const q = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); q.position.set(x, y, z); g.add(q); };
  for (const z of [-15, -4, 7]) bx(0, 4, z, 7.6, 1.5, 9.4, hatch); bx(0, 4.1, -27, 3, 2, 4, hull); bx(0, 5.6, 21, 9.4, 5, 10, white); bx(0, 9.3, 20.5, 8.6, 2.6, 7.6, white); bx(0, 9.8, 16.6, 8.0, 1.1, 0.2, glass); bx(0, 5.9, 15.95, 7, 0.8, 0.1, glass); bx(0, 12.5, 23, 2.2, 4.2, 2.8, std(0xd6542a)); bx(0, 13, 18.5, 0.25, 6, 0.25, white); bx(0, 10, -27, 0.3, 10, 0.3, white); bx(0, 7.5, 1, 0.35, 9, 0.35, std(0xd9b73a));
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; }); return g;
}
interface Traffic { g: THREE.Group; rig?: THREE.Group; main?: THREE.Group; v: Vessel; heave: number }
interface MarkObj { g: THREE.Group; beam: THREE.Object3D; lab?: THREE.Sprite; m: Mark }

/** Draws everything in the exercise that is not the student's yacht. */
export class Actors {
  readonly group = new THREE.Group(); private marks: MarkObj[] = []; private traffic: Traffic[] = []; private man = casualty(); private ring = new THREE.Group(); private manLabel = label('Casualty', 'rgba(196,45,20,.92)'); private t = 0;
  constructor(private sun: SunRef) {
    const o = std(0xf2f0e8, 0.6), r = new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.085, 12, 30).rotateX(Math.PI / 2), std(0xe8490f, 0.6)); r.position.y = 0.05; const pole = markMesh('pin'); pole.position.set(0.9, 0, 0.4); this.ring.add(r, pole); void o;
    this.manLabel.position.y = 3.2; this.man.add(this.manLabel); this.group.add(this.man, this.ring); this.man.visible = this.ring.visible = false;
  }
  private syncMarks(list: Mark[]) {
    if (list.length === this.marks.length && list.every((m, i) => this.marks[i].m === m)) return;
    for (const o of this.marks) this.group.remove(o.g); this.marks = list.map((m) => { const g = markMesh(m.kind), beam = beacon(m.kind === 'race2' ? 0xffe25a : 0xff8a4a), lab = m.name ? label(m.name) : undefined; if (lab) { lab.position.y = 5; g.add(lab); } g.add(beam); this.group.add(g); return { g, beam, lab, m }; });
  }
  private build(v: Vessel): Traffic {
    if (v.kind === 'ship') { const g = ship(); this.group.add(g); return { g, v, heave: 0 }; }
    const g = simpleBoat(v.kind === 'motor' ? 1 : 0, this.sun, true) as THREE.Group; const t: Traffic = { g, v, heave: 0 };
    if (v.kind === 'sail') {
      const cloth = std(0xf1efe6, 0.75), stripe = std(0x0b7285, 0.75), main = new THREE.Group(), mm = new THREE.Mesh(sail([0, 2.35, -0.05], [0, 2.4, 4.3], [0, 15.2, 0.1], 0.42), cloth), num = new THREE.Mesh(sail([0.02, 9.2, 0], [0.02, 9.6, 2.35], [0.02, 10.2, 1.1], 0.3), stripe); void num;
      main.position.set(0, 0, -0.82); main.add(mm); const jib = new THREE.Mesh(sail([0, 1.5, -4.85], [1.25, 2.1, -0.2], [0.05, 14.1, -1.1], 0.5), stripe); const rig = new THREE.Group(); rig.add(jib); g.add(main, rig); t.main = main; t.rig = rig; for (const o of [mm, jib]) o.castShadow = true;
    }
    this.group.add(g); return t;
  }
  update(s: Sim, dt: number, at: (x: number, z: number) => number, b: { x: number; z: number }) {
    this.t += dt; this.syncMarks(s.marks);
    for (const o of this.marks) { const d = Math.hypot(o.m.x - b.x, o.m.z - b.z); o.g.position.set(o.m.x, at(o.m.x, o.m.z), o.m.z); o.g.rotation.set(0.05 * Math.sin(this.t * 1.3 + o.m.x), 0, 0.05 * Math.sin(this.t * 1.7 + o.m.z)); o.beam.visible = !!o.m.active && d > 18; if (o.lab) o.lab.visible = !!o.m.active && d > 10; }
    if (this.traffic.length !== s.vessels.length || this.traffic.some((t, i) => t.v !== s.vessels[i])) { for (const t of this.traffic) this.group.remove(t.g); this.traffic = s.vessels.map((v) => this.build(v)); }
    for (const t of this.traffic) { const v = t.v; const y = v.kind === 'ship' ? 0 : at(v.x, v.z); t.heave += (y * 0.7 - t.heave) * Math.min(1, dt * 4); t.g.position.set(v.x, t.heave, v.z); t.g.rotation.set(0, -v.heading, -v.heel, 'YXZ'); if (t.main && t.rig) { t.main.rotation.y = v.boom; const k = v.boom >= 0 ? 1 : -1; t.main.scale.x = k; t.rig.scale.x = k * clamp(0.75 + Math.abs(v.boom / DEG) / 34, 0.8, 2.4); } }
    this.poseMan(s.mob.active && !s.mob.recovered, s.mob.x, s.mob.z, at, b); this.ring.visible = s.mob.active && s.mob.ring; if (this.ring.visible) this.ring.position.set(s.mob.rx, at(s.mob.rx, s.mob.rz), s.mob.rz);
  }
  private poseMan(on: boolean, x: number, z: number, at: (x: number, z: number) => number, b: { x: number; z: number }) { this.man.visible = on; if (!on) return; this.man.position.set(x, at(x, z) - 0.02, z); this.man.rotation.y = Math.atan2(b.x - x, b.z - z); const a = this.man.getObjectByName('arm'); if (a) a.rotation.z = -0.5 + 0.5 * Math.sin(this.t * 5); this.manLabel.visible = Math.hypot(b.x - x, b.z - z) > 7; }
  /** During a replay: pose the first vessel and the casualty from the recording. */
  replay(w: { vx: number; vz: number; vh: number; v: number; mob: boolean; mx: number; mz: number }, at: (x: number, z: number) => number, b: { x: number; z: number }) {
    for (const t of this.traffic) t.g.visible = false; for (const g of this.past) if (g) g.g.visible = false;
    if (w.v > 0) { const t = (this.past[w.v] ??= this.build({ kind: (['sail', 'motor', 'ship'] as const)[w.v - 1], length: 11 } as Vessel)); t.g.visible = true; t.g.position.set(w.vx, w.v === 3 ? 0 : at(w.vx, w.vz) * 0.7, w.vz); t.g.rotation.set(0, -w.vh, 0, 'YXZ'); } this.poseMan(w.mob, w.mx, w.mz, at, b); this.ring.visible = false;
  }
  endReplay() { for (const t of this.traffic) t.g.visible = true; for (const g of this.past) if (g) g.g.visible = false; }
  private past: (Traffic | undefined)[] = [];
  wakes(): WakeBoat[] { return this.traffic.map(({ v }) => ({ x: v.x, z: v.z, heading: v.heading, speed: v.speed, length: v.length * 0.94, beam: v.kind === 'ship' ? 11 : 3.3, churn: v.kind === 'sail' ? 0 : 0.5 })); }
}
