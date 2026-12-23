import * as THREE from 'three';
import type { Seamark } from '../world/bay';
import { canvasTex } from './terrain';

const M = (c: number, r = 0.45) => new THREE.MeshStandardMaterial({ color: c, roughness: r });
/** Seamark meshes. IALA region A: port-hand red can, starboard-hand green cone. */
export function markMesh(kind: Seamark['kind']) {
  const g = new THREE.Group(), add = (geo: THREE.BufferGeometry, m: THREE.Material, y = 0) => { const o = new THREE.Mesh(geo, m); o.position.y = y; o.castShadow = true; g.add(o); return o; };
  if (kind === 'race' || kind === 'race2') {
    const pts = [[0.0, -0.4], [0.72, -0.35], [0.86, 0.1], [0.84, 1.0], [0.7, 1.75], [0.35, 2.1], [0, 2.16]].map(([x, y]) => new THREE.Vector2(x, y));
    const m = new THREE.MeshPhysicalMaterial({ color: kind === 'race' ? 0xf05a12 : 0xf2c410, roughness: 0.35, clearcoat: 0.6 }); add(new THREE.LatheGeometry(new THREE.SplineCurve(pts).getPoints(30), 36), m);
    add(new THREE.TorusGeometry(0.85, 0.03, 6, 40).rotateX(Math.PI / 2), M(0xffffff), 0.75); add(new THREE.TorusGeometry(0.8, 0.03, 6, 40).rotateX(Math.PI / 2), M(0xffffff), 1.3);
  } else if (kind === 'port' || kind === 'stbd') {
    const c = kind === 'port' ? 0xc21018 : 0x087a3e; add(new THREE.CylinderGeometry(0.85, 0.95, 1.0, 28), M(c), 0.15); add(new THREE.CylinderGeometry(0.16, 0.34, 2.0, 14), M(c), 1.5); add(kind === 'port' ? new THREE.CylinderGeometry(0.42, 0.42, 0.75, 20) : new THREE.ConeGeometry(0.48, 0.85, 20), M(c), 2.8);
  } else if (kind === 'mooring') { add(new THREE.SphereGeometry(0.48, 28, 18), M(0xe8e4d6), 0.15); add(new THREE.TorusGeometry(0.1, 0.022, 8, 18), M(0x888888), 0.68); add(new THREE.CylinderGeometry(0.485, 0.485, 0.1, 28), M(0x1a4f8a), 0.15); }
  else { add(new THREE.CylinderGeometry(0.02, 0.02, 3.2, 8), M(0xe8e8e8), 1.2); add(new THREE.SphereGeometry(0.24, 18, 12), M(0xf06a10), 0.0); const f = add(new THREE.PlaneGeometry(0.7, 0.45), new THREE.MeshStandardMaterial({ color: 0xf06a10, side: THREE.DoubleSide }), 2.55); f.position.x = 0.36; }
  return g;
}
/** Person in the water, wearing an inflated life jacket. */
export function casualty() {
  const g = new THREE.Group(), add = (geo: THREE.BufferGeometry, c: number, x: number, y: number, z: number) => { const o = new THREE.Mesh(geo, M(c, 0.6)); o.position.set(x, y, z); g.add(o); return o; };
  add(new THREE.SphereGeometry(0.115, 18, 14), 0xb98463, 0, 0.3, 0); add(new THREE.SphereGeometry(0.122, 18, 10, 0, 6.3, 0, 1.4), 0x2b2017, 0, 0.32, 0.01); add(new THREE.TorusGeometry(0.17, 0.075, 12, 24, 4.9).rotateX(Math.PI / 2).rotateY(0.9), 0xf2b30e, 0, 0.17, 0); add(new THREE.CapsuleGeometry(0.17, 0.3, 6, 12), 0xb42a22, 0, -0.1, 0); const a = add(new THREE.CapsuleGeometry(0.05, 0.42, 4, 10), 0xb42a22, 0.32, 0.32, 0); a.rotation.z = -0.7; a.name = 'arm';
  return g;
}
/** Vertical pillar of light over the active mark so it can be found from the cockpit. */
export function beacon(color = 0xffd34d) {
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { c: { value: new THREE.Color(color) } }, vertexShader: 'varying float v; void main(){ v = uv.y; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }', fragmentShader: 'varying float v; uniform vec3 c; void main(){ gl_FragColor = vec4(c, pow(1.0-v, 1.6)*0.42); }' });
  const o = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 34, 20, 1, true).translate(0, 17, 0), m); o.renderOrder = 4; return o;
}
/** Billboard label. */
export function label(text: string, bg = 'rgba(10,28,44,.82)') {
  const t = canvasTex(512, 128, (c, w, h) => { c.font = '600 54px system-ui, sans-serif'; const tw = Math.min(c.measureText(text).width + 56, w); c.fillStyle = bg; c.beginPath(); c.roundRect((w - tw) / 2, 18, tw, h - 36, 24); c.fill(); c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text, w / 2, h / 2 + 2, w - 40); });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true, sizeAttenuation: false })); s.scale.set(0.17, 0.0425, 1); s.renderOrder = 9; return s;
}
