import * as THREE from 'three';
import { DEG, KN, clamp } from '../physics/math';
import type { Yacht } from '../physics/boat';
import { label } from './marks';

class Arrow {
  readonly g = new THREE.Group(); private shaft: THREE.Mesh; private head: THREE.Mesh; private l: THREE.Sprite; private static y = new THREE.Vector3(0, 1, 0);
  constructor(color: number, name: string) {
    const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.92, depthTest: false }); this.shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 1, 12).translate(0, 0.5, 0), m); this.head = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.6, 18).translate(0, 0.3, 0), m); this.l = label(name); this.l.scale.multiplyScalar(0.72); this.g.add(this.shaft, this.head, this.l); this.g.traverse((o) => (o.renderOrder = 8));
  }
  /** from a to a + d */
  set(a: THREE.Vector3, d: THREE.Vector3, tail = false) { const n = d.length(); this.g.visible = n > 0.25; if (!this.g.visible) return; const L = Math.max(n - 0.6, 0.05), u = d.clone().divideScalar(n), q = new THREE.Quaternion().setFromUnitVectors(Arrow.y, u); this.shaft.position.copy(a); this.shaft.scale.set(1, L, 1); this.shaft.quaternion.copy(q); this.head.position.copy(a).addScaledVector(u, L); this.head.quaternion.copy(q); this.l.position.copy(a).addScaledVector(u, tail ? -0.6 : n + 0.7); }
}
/** Wind triangle and force arrows for the "show physics" view. */
export class VectorOverlay {
  readonly group = new THREE.Group();
  private tw = new Arrow(0x4aa3ff, 'True wind'); private bw = new Arrow(0xb9c4cf, 'Boat speed wind'); private aw = new Arrow(0xffc02e, 'Apparent wind');
  private drive = new Arrow(0x35d07f, 'Drive'); private side = new Arrow(0xff6b4a, 'Side force'); private keel = new Arrow(0xc08bff, 'Keel lift'); private drag = new Arrow(0xff4d6d, 'Drag');
  wind = false; forces = false;
  constructor() { this.group.add(this.tw.g, this.bw.g, this.aw.g, this.drive.g, this.side.g, this.keel.g, this.drag.g); }
  update(b: Yacht, model: THREE.Object3D) {
    for (const a of [this.tw, this.bw, this.aw]) a.g.visible = this.wind; for (const a of [this.drive, this.side, this.keel, this.drag]) a.g.visible = this.forces;
    const W = (f: number, s: number, h: number) => model.localToWorld(new THREE.Vector3(s, h, -f));
    if (this.wind) { // drawn as a triangle: true wind + wind of motion = apparent wind
      const k = 0.55 / KN * 0.62, tip = W(4.2, 0, 5.2), d = b.twd * DEG, T = new THREE.Vector3(-Math.sin(d), 0, Math.cos(d)).multiplyScalar(b.tws * k), f = b.fwd, st = b.stbd, B = new THREE.Vector3(-(f.x * b.u + st.x * b.v), 0, -(f.z * b.u + st.z * b.v)).multiplyScalar(k), A = T.clone().add(B), a0 = tip.clone().sub(A);
      this.tw.set(a0, T, true); this.bw.set(a0.clone().add(T), B); this.aw.set(a0, A);
    }
    if (this.forces) {
      const k = 1 / 420, F = b.F, dir = (f: number, s: number) => { const a = b.fwd, c = b.stbd; return new THREE.Vector3(a.x * f + c.x * s, 0, a.z * f + c.z * s); }, cap = (x: number) => clamp(x * k, -9, 9); const ce = W((b.main.ceX + b.jib.ceX) / 2, (b.main.ceY + b.jib.ceY) / 2, 6);
      this.drive.set(ce, dir(cap(F.drive), 0)); this.side.set(ce, dir(0, cap(F.side))); const kl = W(0.3, 0, 0.4); this.keel.set(kl, dir(0, cap(F.keel + F.rudder))); this.drag.set(W(-5.4, 0, 0.8), dir(-cap(F.drag), 0));
    }
  }
}
