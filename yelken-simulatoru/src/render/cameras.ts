import * as THREE from 'three';
import { DEG, clamp } from '../physics/math';
import type { Yacht } from '../physics/boat';

export type CamId = 'chase' | 'helm' | 'drone' | 'masthead' | 'bow' | 'trim' | 'water' | 'top';
export const CAMERAS: { id: CamId; name: string; hint: string }[] = [
  { id: 'chase', name: 'Chase', hint: 'Orbits the yacht. Drag to look around, scroll to zoom.' },
  { id: 'helm', name: 'Helm', hint: 'Through the helmsman\'s eyes.' },
  { id: 'trim', name: 'Sail trim', hint: 'Looking up the genoa luff at the telltales.' },
  { id: 'bow', name: 'Bow', hint: 'From the pulpit, looking aft at the sails.' },
  { id: 'masthead', name: 'Masthead', hint: 'Down from the top of the mast.' },
  { id: 'water', name: 'Waterline', hint: 'Low alongside, for heel and wake.' },
  { id: 'drone', name: 'Drone', hint: 'Slow aerial orbit.' },
  { id: 'top', name: 'Overhead', hint: 'North up: angles to the wind and to other boats.' },
];

/** Positions one camera; several rigs can be alive at once (main view and inset). */
export class CameraRig {
  id: CamId = 'chase';
  yaw = 0; tilt = 0; zoom = 1;
  /** boat-frame point the trim camera watches */
  tell: THREE.Vector3 | null = null;
  private pos = new THREE.Vector3(); private look = new THREE.Vector3(); private hdg = 0; private fresh = true; private t = 0;
  constructor(readonly cam: THREE.PerspectiveCamera) {}
  set(id: CamId) { this.id = id; this.yaw = id === 'chase' ? 0.72 : 0; this.tilt = 0; this.zoom = 1; this.fresh = true; }
  /** Jump to the target instead of gliding, after the yacht has been moved. */
  snap() { this.fresh = true; }
  drag(dx: number, dy: number) { this.yaw -= dx * 0.005; this.tilt = clamp(this.tilt + dy * 0.004, -1.2, 1.2); }
  wheel(d: number) { this.zoom = clamp(this.zoom * Math.exp(d * 0.0011), 0.35, 6); }
  /** Camera is close enough to the wheel that the helmsman would block the view. */
  get aboardAft() { return this.id === 'helm'; }

  update(b: Yacht, model: THREE.Object3D, dt: number, waterAt: (x: number, z: number) => number) {
    const c = this.cam, k = (r: number) => (this.fresh ? 1 : 1 - Math.exp(-dt * r)); this.t += dt;
    let d = b.heading - this.hdg; d = Math.atan2(Math.sin(d), Math.cos(d)); this.hdg += d * k(1.6);
    const local = (f: number, s: number, h: number) => model.localToWorld(new THREE.Vector3(s, h, -f));
    let near = 0.4, fov = 50; const up = new THREE.Vector3(0, 1, 0), P = new THREE.Vector3(), L = new THREE.Vector3();
    model.updateMatrixWorld();
    const wide = clamp(1.05 / c.aspect, 1, 2.3); // stand further back on a narrow screen so the whole yacht fits
    const orbit = (az: number, el: number, r: number, h: number) => { P.set(b.x + Math.sin(az) * Math.cos(el) * r, h + Math.sin(el) * r, b.z - Math.cos(az) * Math.cos(el) * r); L.set(b.x, h, b.z); };
    const boatLook = (pf: number, ps: number, ph: number, az: number, el: number) => { // rigid to the boat, horizon partly kept level
      P.copy(local(pf, ps, ph)); const a = b.heading + az; L.set(P.x + Math.sin(a) * Math.cos(el), P.y + Math.sin(el) + b.pitch * 0.35, P.z - Math.cos(a) * Math.cos(el)); up.set(0, 1, 0).applyQuaternion(model.quaternion).lerp(new THREE.Vector3(0, 1, 0), 0.45).normalize(); near = 0.12;
    };
    switch (this.id) {
      case 'chase': orbit(this.hdg + Math.PI + this.yaw, clamp(0.17 + this.tilt, -0.03, 1.45), 24 * wide * this.zoom, 5.6); near = 0.6; break;
      case 'helm': boatLook(-4.35, clamp(b.crewY, -1, 1) * 0.42, 2.12, this.yaw, -0.07 - this.tilt); fov = 64 * clamp(this.zoom, 0.5, 1.25); break;
      case 'trim': { // stand by the windward shrouds and look at the telltales
        const w = b.jib.angle > 0 ? -1 : 1, T = this.tell; boatLook(1.6, w * 1.35, 2.15, 0, 0); if (T) { L.copy(model.localToWorld(T.clone())); const v = L.clone().sub(P), q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -this.yaw); v.applyQuaternion(q); v.y -= this.tilt * v.length(); L.copy(P).add(v); }
        fov = 60 * clamp(this.zoom, 0.4, 1.4); break; }
      case 'bow': boatLook(5.25, 0, 2.6, Math.PI + this.yaw, 0.17 - this.tilt); fov = 68 * clamp(this.zoom, 0.5, 1.2); break;
      case 'masthead': { P.copy(local(-1.9, 0, 19.6)); const a = b.heading + this.yaw, e = clamp(-1.3 - this.tilt, -1.5, 0.3); L.set(P.x + Math.sin(a) * Math.cos(e), P.y + Math.sin(e), P.z - Math.cos(a) * Math.cos(e)); up.set(Math.sin(a), 0.6, -Math.cos(a)).normalize(); fov = 58 * clamp(this.zoom, 0.5, 1.2); break; }
      case 'water': { const side = b.heel >= 0 ? 1 : -1, a = b.heading + side * 1.9 + this.yaw; orbit(a, 0.03 + Math.max(this.tilt, 0), 12.5 * wide * this.zoom, 1.0); P.y = Math.max(P.y, waterAt(P.x, P.z) + 0.75); L.y = 3.0; fov = 52; break; }
      case 'drone': orbit(this.t * 0.02 + this.yaw, clamp(0.42 + this.tilt, 0.04, 1.5), 48 * wide * this.zoom, 3); near = 1; fov = 42; break;
      case 'top': P.set(b.x, 78 * Math.min(wide, 1.3) * this.zoom, b.z + 0.01); L.set(b.x, 0, b.z); up.set(0, 0, -1); near = 5; fov = 42; break;
    }
    if (this.id === 'chase' || this.id === 'drone') P.y = Math.max(P.y, waterAt(P.x, P.z) + 0.6);
    const rigid = near < 0.2 || this.id === 'masthead' || this.id === 'top', s = rigid ? 1 : k(6);
    this.pos.lerp(P, s); this.look.lerp(L, s); if (this.fresh || rigid) { this.pos.copy(P); this.look.copy(L); }
    this.fresh = false; c.position.copy(this.pos); c.up.copy(up); c.lookAt(this.look);
    if (c.near !== near || c.fov !== fov) { c.near = near; c.far = 20000; c.fov = fov; c.updateProjectionMatrix(); }
    c.updateMatrixWorld();
  }
}
