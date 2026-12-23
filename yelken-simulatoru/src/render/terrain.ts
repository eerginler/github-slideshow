import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng, smoothstep, lerp, clamp } from '../physics/math';
import { MAP_HALF, MARINA, fbm, ridge, vnoise, type Bay } from '../world/bay';
import type { Quality } from './quality';

/** Shared procedural detail texture: R fine noise, G medium, B cracks. */
export const detailTexture = (() => {
  let t: THREE.DataTexture | null = null;
  return () => {
    if (t) return t; const n = 256, d = new Uint8Array(n * n * 4), r = rng(3);
    const lat = [8, 16, 32, 64, 128].map((k) => { const a = new Float32Array(k * k); for (let i = 0; i < a.length; i++) a[i] = r(); return [k, a] as const; });
    const val = (x: number, y: number, k: number, a: Float32Array) => { const fx = (x / n) * k, fy = (y / n) * k, i = fx | 0, j = fy | 0; let u = fx - i, v = fy - j; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); const g = (p: number, q: number) => a[(q % k) * k + (p % k)]; return lerp(lerp(g(i, j), g(i + 1, j), u), lerp(g(i, j + 1), g(i + 1, j + 1), u), v); };
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const v = lat.map(([k, a]) => val(x, y, k, a)), o = (y * n + x) * 4;
      d[o] = 255 * (v[2] * 0.3 + v[3] * 0.35 + v[4] * 0.35); d[o + 1] = 255 * (v[0] * 0.5 + v[1] * 0.3 + v[2] * 0.2);
      d[o + 2] = 255 * (1 - Math.abs(v[1] * 0.5 + v[2] * 0.3 + v[3] * 0.2 - 0.5) * 4 < 0 ? 0 : 1 - Math.abs(v[1] * 0.5 + v[2] * 0.3 + v[3] * 0.2 - 0.5) * 4); d[o + 3] = 255;
    }
    t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
  };
})();

function landMaterial() {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uDet = { value: detailTexture() };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp; varying vec3 vWn;').replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWp = (modelMatrix*vec4(transformed,1.0)).xyz; vWn = normalize(mat3(modelMatrix)*objectNormal);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp; varying vec3 vWn; uniform sampler2D uDet;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float dist_ = length(cameraPosition - vWp); vec3 n_ = normalize(vWn);
        vec4 big = texture2D(uDet, vWp.xz/310.0), mid = texture2D(uDet, vWp.xz/47.0), fin = texture2D(uDet, vWp.xz/5.3);
        vec3 rockX = texture2D(uDet, vWp.zy/vec2(23.0, 11.0)).rgb, rockZ = texture2D(uDet, vWp.xy/vec2(23.0, 11.0)).rgb;
        vec3 rk = mix(rockX, rockZ, step(abs(n_.x), abs(n_.z)));
        float steep = smoothstep(0.88, 0.66, n_.y + (mid.g-0.5)*0.22);
        vec3 rock = mix(vec3(0.33,0.285,0.225), vec3(0.62,0.56,0.46), rk.r*0.6 + rk.g*0.5) * (0.62 + 0.5*rk.b);
        vec3 grass = mix(vec3(0.42,0.35,0.19), vec3(0.30,0.285,0.13), smoothstep(0.35,0.65, big.g));
        vec3 maquis = mix(vec3(0.085,0.115,0.045), vec3(0.17,0.185,0.075), fin.r);
        float veg = smoothstep(0.42, 0.58, mid.g*0.55 + big.r*0.45 + (fin.r-0.5)*0.22) ;
        vec3 land = mix(grass*(0.75+0.5*fin.r), maquis, veg*0.92);
        land = mix(land, rock, max(steep, smoothstep(0.62,0.75, mid.b*0.5+big.g*0.5)*0.55));
        float shore = 1.0 - smoothstep(1.2, 5.5, vWp.y + (mid.r-0.5)*3.0);
        vec3 beach = mix(vec3(0.60,0.52,0.38), vec3(0.72,0.66,0.52), fin.r);
        land = mix(land, mix(rock*1.05, beach, smoothstep(0.80, 0.95, n_.y)), shore);
        land *= mix(0.55, 1.0, smoothstep(0.02, 0.75, vWp.y)); // wet at the waterline
        diffuseColor.rgb = land;`);
  };
  return m;
}

/** Leaf ball with spherical normals: reads as foliage at a distance. */
function blob(seed: number, sub = 2, squash = 0.75) {
  const g = new THREE.IcosahedronGeometry(1, sub), p = g.attributes.position as THREE.BufferAttribute, v = new THREE.Vector3(), n = new Float32Array(p.count * 3), c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i); const k = 1 + 0.3 * vnoise(v.x * 2.3 + seed, v.y * 2.3 + v.z * 1.9) + 0.16 * vnoise(v.x * 6 + seed, v.z * 6 + v.y * 4);
    const nn = v.clone().add(new THREE.Vector3(vnoise(v.x * 7, v.y * 7 + seed), vnoise(v.y * 7, v.z * 7 + seed), vnoise(v.z * 7, v.x * 7)).multiplyScalar(0.55)).normalize(); nn.toArray(n, i * 3);
    const sh = 0.45 + 0.55 * smoothstep(-0.9, 0.7, v.y) + 0.25 * vnoise(v.x * 9 + seed, v.z * 9 + v.y * 5); c[i * 3] = c[i * 3 + 1] = c[i * 3 + 2] = sh;
    v.multiplyScalar(k); p.setXYZ(i, v.x, v.y * squash, v.z);
  }
  g.setAttribute('normal', new THREE.BufferAttribute(n, 3)); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.deleteAttribute('uv'); return g;
}
const tint = (g: THREE.BufferGeometry, r: number, gg: number, b: number) => { const n = g.attributes.position.count, c = new Float32Array(n * 3); const o = g.attributes.color; for (let i = 0; i < n; i++) { const s = o ? o.getX(i) : 1; c[i * 3] = r * s; c[i * 3 + 1] = gg * s; c[i * 3 + 2] = b * s; } g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g; };
const prep = (g: THREE.BufferGeometry) => { const q = g.index ? g.toNonIndexed() : g; q.deleteAttribute('uv'); return q; };

export function buildTerrain(bay: Bay, q: Quality) {
  const group = new THREE.Group(), n = 512, size = 2 * MAP_HALF;
  // near land
  const pos: number[] = [], idx: number[] = [], id = new Int32Array((n + 1) * (n + 1)).fill(-1); const step = size / n;
  const H = (i: number, j: number) => bay.sample(0, -MAP_HALF + i * step, -MAP_HALF + j * step);
  const hs = new Float32Array((n + 1) * (n + 1)); for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) hs[j * (n + 1) + i] = H(i, j);
  const vert = (i: number, j: number) => { const k = j * (n + 1) + i; if (id[k] < 0) { id[k] = pos.length / 3; pos.push(-MAP_HALF + i * step, hs[k], -MAP_HALF + j * step); } return id[k]; };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = j * (n + 1) + i, m = Math.max(hs[a], hs[a + 1], hs[a + n + 1], hs[a + n + 2]); if (m < -2.5) continue;
    const x = -MAP_HALF + i * step, z = -MAP_HALF + j * step; if (x > MARINA.west - 12 && x < MARINA.east + 4 && z > MARINA.quayZ - 14 && z < MARINA.southZ) continue;
    const A = vert(i, j), B = vert(i + 1, j), C = vert(i, j + 1), D = vert(i + 1, j + 1);
    if ((i + j) & 1) idx.push(A, C, B, B, C, D); else idx.push(A, C, D, A, D, B);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  const mat = landMaterial(), near = new THREE.Mesh(g, mat); near.receiveShadow = false; group.add(near);

  // far mountains: a ring that joins the map edge
  const fp: number[] = [], fi: number[] = [], segs = 260, rows = 26;
  const farH = (x: number, z: number) => {
    const r = Math.hypot(x, z), open = smoothstep(0.35, 0.9, z / r) * (1 - smoothstep(0.55, 0.75, Math.abs(x) / r)); // gap to the open sea, south
    return (60 + 620 * Math.pow(ridge(x / 3600 + 2, z / 3600 + 5, 5), 2.2) * smoothstep(1800, 7000, r)) * (1 - open) - 60 * open;
  };
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2, cx = Math.sin(a), cz = -Math.cos(a), sq = MAP_HALF / Math.max(Math.abs(cx), Math.abs(cz)), t = j / rows, r = sq * 0.985 + Math.pow(t, 1.5) * 10500, x = cx * r, z = cz * r;
    const edge = bay.sample(0, clamp(x, -MAP_HALF, MAP_HALF), clamp(z, -MAP_HALF, MAP_HALF)), k = smoothstep(0, 0.22, t); fp.push(x, lerp(edge, farH(x, z), k) - (j === 0 ? 3 : 0), z);
  }
  for (let j = 0; j < rows; j++) for (let i = 0; i < segs; i++) { const a = j * (segs + 1) + i; fi.push(a, a + 1, a + segs + 1, a + 1, a + segs + 2, a + segs + 1); }
  const fg = new THREE.BufferGeometry(); fg.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3)); fg.setIndex(fi); fg.computeVertexNormals(); group.add(new THREE.Mesh(fg, mat));

  // plants
  const r = rng(55), foliage = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
  const olive = tint(blob(1), 0.21, 0.245, 0.13), bush = tint(blob(2, 1, 0.6), 0.115, 0.15, 0.055);
  const trunk = (h: number, w: number) => tint(prep(new THREE.CylinderGeometry(w * 0.7, w, h, 5).translate(0, -h / 2, 0)), 0.2, 0.15, 0.1);
  const oliveT = mergeGeometries([prep(olive), trunk(1.6, 0.16)])!;
  const cypress = mergeGeometries([prep(tint(blob(4, 2, 1).scale(0.3, 1.9, 0.3).translate(0, 0.6, 0), 0.06, 0.1, 0.045)), trunk(1.6, 0.09)])!;
  const pine = mergeGeometries([prep(tint(blob(5, 2, 0.5).scale(1.25, 1, 1.25), 0.09, 0.145, 0.05)), prep(tint(blob(6, 1, 0.5).scale(0.7, 0.8, 0.7).translate(0.3, 0.45, 0.1), 0.1, 0.155, 0.055)), trunk(2.6, 0.12)])!;
  const kinds: [THREE.BufferGeometry, number, (h: number, d: number, k: number) => number][] = [
    [bush, 9000, (h, d, k) => (d > 9 ? 0.5 + k * 1.4 : 0)], [oliveT, 2200, (h, d, k) => (d > 25 && h < 75 ? 1.8 + k * 1.7 : 0)],
    [cypress, 420, (h, d, k) => (d > 25 && h < 70 ? 2.0 + k * 1.6 : 0)], [pine, 1700, (h, d, k) => (d > 30 ? 2.4 + k * 2.2 : 0)],
  ];
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), C = new THREE.Color();
  for (const [geo, cnt, size_] of kinds) {
    const N = Math.round(cnt * q.plants), im = new THREE.InstancedMesh(geo, foliage, N); let k = 0;
    for (let t = 0; t < N * 40 && k < N; t++) {
      const x = (r() * 2 - 1) * 1990, z = (r() * 2 - 1) * 1990, h = bay.sample(0, x, z), d = bay.sample(2, x, z); if (h < 2.2) continue;
      if (d > 520 && r() < 0.75) continue; // crowd them where the sailor can see them
      const s = size_(h, d, r()); if (!s) continue; const grove = fbm(x / 110 + geo.id * 3, z / 110, 2); if (grove < -0.02 + r() * 0.12 && geo !== bush) continue;
      if (z < MARINA.quayZ && z > MARINA.quayZ - 46 && x > MARINA.west - 20 && x < MARINA.east + 20) continue;
      if (bay.houses.some((o) => Math.abs(o.x - x) < o.w * 0.8 && Math.abs(o.z - z) < o.d)) continue;
      Q.setFromAxisAngle(up, r() * 6.28); const lift = geo === bush ? 0.2 : geo === oliveT ? 1.25 : geo === pine ? 2.3 : 1.4;
      M.compose(new THREE.Vector3(x, h + s * lift * 0.9, z), Q, new THREE.Vector3(s, s * (0.85 + r() * 0.35), s)); im.setMatrixAt(k, M); const b = 0.8 + r() * 0.5; im.setColorAt(k, C.setRGB(b, b * (0.95 + r() * 0.1), b)); k++;
    }
    im.count = k; im.frustumCulled = false; group.add(im);
  }
  return group;
}

/** Houses with windows, doors and roofs, drawn as one instanced material per part. */
export function buildVillage(bay: Bay) {
  const g = new THREE.Group(), H = bay.houses, M = new THREE.Matrix4(), Q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), C = new THREE.Color();
  const wallMat = new THREE.MeshStandardMaterial({ roughness: 0.9 }); wallMat.onBeforeCompile = (s) => {
    s.uniforms.uDet = { value: detailTexture() };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vL; varying vec3 vLn; varying vec3 vSz; varying float vId;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSz = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)); vL = position*vSz; vLn = normal; vId = fract(instanceMatrix[3].x*0.137 + instanceMatrix[3].z*0.071);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vL; varying vec3 vLn; varying vec3 vSz; varying float vId; uniform sampler2D uDet; float win_ = 0.0;')
      .replace('#include <color_fragment>', `#include <color_fragment>
      float along = abs(vLn.x) > 0.5 ? vL.z : vL.x, wide = abs(vLn.x) > 0.5 ? vSz.z : vSz.x; float y = vL.y + vSz.y*0.5;
      if (abs(vLn.y) < 0.5) { float nW = max(1.0, floor(wide/2.7)); float c = (along/wide + 0.5)*nW, cx = (fract(c)-0.5)*wide/nW; float fl = floor(y/2.9), cy = y - fl*2.9; float id = fract(sin(dot(vec3(floor(c), fl, vId*91.0 + vLn.x*3.0 + vLn.z*7.0), vec3(12.9,78.2,37.7)))*43758.5);
        bool door = fl < 0.5 && id > 0.72; vec2 half_ = door ? vec2(0.5, 1.05) : vec2(0.42, 0.6); float cyc = door ? 1.05 : 1.55; vec2 q = abs(vec2(cx, cy - cyc));
        float fr = step(q.x, half_.x + 0.09)*step(q.y, half_.y + 0.09), in_ = step(q.x, half_.x)*step(q.y, half_.y), sh = step(q.x, half_.x + 0.52)*step(q.y, half_.y)*(1.0-fr);
        vec3 paint = vId < 0.4 ? vec3(0.05,0.17,0.36) : (vId < 0.7 ? vec3(0.10,0.24,0.20) : vec3(0.28,0.16,0.09));
        if (id < 0.86 || door) { diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8), fr); if (!door) diffuseColor.rgb = mix(diffuseColor.rgb, paint, sh); diffuseColor.rgb = mix(diffuseColor.rgb, door ? paint : vec3(0.02,0.03,0.04), in_); win_ = door ? 0.0 : in_; }
        diffuseColor.rgb *= 0.86 + 0.2*texture2D(uDet, vec2(along, y)*0.23).g; diffuseColor.rgb *= mix(0.72, 1.0, smoothstep(0.0, 0.7, y)); }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.08, win_);');
  };
  const roofMat = new THREE.MeshStandardMaterial({ roughness: 0.85, color: 0xffffff });
  const walls = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), wallMat, H.length); const roofG = new THREE.CylinderGeometry(0.001, 0.7071, 1, 4, 1).rotateY(Math.PI / 4).translate(0, 0.5, 0); roofG.computeVertexNormals();
  const roofs = new THREE.InstancedMesh(roofG.toNonIndexed(), roofMat, H.length), flat = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.9, color: 0xd9d4c8 }), H.length);
  roofs.geometry.computeVertexNormals(); let nr = 0, nf = 0;
  H.forEach((h, i) => {
    Q.setFromAxisAngle(up, h.a); const base = 3.5; // foundations reach into the slope
    M.compose(new THREE.Vector3(h.x, h.y + h.h / 2 - base / 2, h.z), Q, new THREE.Vector3(h.w, h.h + base, h.d)); walls.setMatrixAt(i, M);
    walls.setColorAt(i, h.tint < 0.72 ? C.setRGB(0.83, 0.81, 0.76) : h.tint < 0.86 ? C.setRGB(0.78, 0.66, 0.5) : C.setRGB(0.72, 0.52, 0.42));
    if (h.tint < 0.5) { M.compose(new THREE.Vector3(h.x, h.y + h.h, h.z), Q, new THREE.Vector3(h.w + 0.7, 1.5, h.d + 0.7)); roofs.setMatrixAt(nr, M); roofs.setColorAt(nr++, C.setRGB(0.42 + h.tint * 0.2, 0.17, 0.09)); }
    else { M.compose(new THREE.Vector3(h.x, h.y + h.h + 0.1, h.z), Q, new THREE.Vector3(h.w + 0.3, 0.35, h.d + 0.3)); flat.setMatrixAt(nf++, M); }
  });
  roofs.count = nr; flat.count = nf; for (const m of [walls, roofs, flat]) { m.frustumCulled = false; g.add(m); }
  return g;
}

export function buildMarina(bay: Bay) {
  const g = new THREE.Group(), concrete = new THREE.MeshStandardMaterial({ color: 0xa9a294, roughness: 0.92, map: canvasTex(256, 256, (c, w, h) => { c.fillStyle = '#d8d3c6'; c.fillRect(0, 0, w, h); const r = rng(2); for (let i = 0; i < 2600; i++) { c.fillStyle = `rgba(${r() < 0.5 ? '90,84,72' : '255,252,240'},${r() * 0.12})`; c.fillRect(r() * w, r() * h, 1 + r() * 5, 1 + r() * 5); } c.strokeStyle = 'rgba(70,65,55,.55)'; c.lineWidth = 2; c.strokeRect(0, 0, w, h); }, 0.16) });
  const wood = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, map: canvasTex(256, 256, (c, w, h) => { const r = rng(4); for (let i = 0; i < 12; i++) { const y = (i * h) / 12, v = 120 + r() * 38; c.fillStyle = `rgb(${v},${v * 0.86},${v * 0.68})`; c.fillRect(0, y, w, h / 12 - 2); for (let k = 0; k < 26; k++) { c.fillStyle = `rgba(60,45,30,${r() * 0.16})`; c.fillRect(r() * w, y + (r() * h) / 13, r() * 90, 1); } } }, 0.5) });
  const box = (hx: number, h: number, hz: number, uvScale: number) => { const b = new THREE.BoxGeometry(hx * 2, h, hz * 2), p = b.attributes.position, n = b.attributes.normal, u = b.attributes.uv; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i); if (Math.abs(n.getY(i)) > 0.5) u.setXY(i, x * uvScale, z * uvScale); else if (Math.abs(n.getX(i)) > 0.5) u.setXY(i, z * uvScale, y * uvScale); else u.setXY(i, x * uvScale, y * uvScale); } return b; };
  const r = rng(8), rocks: THREE.Matrix4[] = [], steel = new THREE.MeshStandardMaterial({ color: 0x5c6268, metalness: 0.7, roughness: 0.45 }), blk = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.8 });
  const piles: THREE.Matrix4[] = [], cleats: THREE.Matrix4[] = [], peds: THREE.Matrix4[] = [];
  for (const d of bay.docks) {
    if (d.kind === 'pontoon') {
      const m = new THREE.Mesh(box(d.hx, 0.34, d.hz, 0.5), wood); m.position.set(d.x, d.h - 0.17, d.z); m.castShadow = m.receiveShadow = true; g.add(m);
      const f = new THREE.Mesh(new THREE.BoxGeometry(d.hx * 2 + 0.16, 0.2, d.hz * 2 + 0.16), blk); f.position.set(d.x, d.h - 0.34, d.z); g.add(f);
      const fl = new THREE.Mesh(new THREE.BoxGeometry(d.hx * 1.7, 0.7, d.hz * 1.97), concrete); fl.position.set(d.x, 0, d.z); g.add(fl);
      for (let z = d.z - d.hz + 4; z < d.z + d.hz; z += 12) for (const s of [-1, 1]) piles.push(new THREE.Matrix4().makeTranslation(d.x + s * (d.hx + 0.22), 0.4, z));
      for (let z = d.z - d.hz + 2; z < d.z + d.hz; z += 5) for (const s of [-1, 1]) cleats.push(new THREE.Matrix4().makeTranslation(d.x + s * (d.hx - 0.14), d.h + 0.05, z));
      for (let z = d.z - d.hz + 8; z < d.z + d.hz; z += 15) peds.push(new THREE.Matrix4().makeTranslation(d.x, d.h + 0.55, z));
    } else {
      const m = new THREE.Mesh(box(d.hx - (d.kind === 'breakwater' ? 2.6 : 0), d.h + 5, d.hz - (d.kind === 'breakwater' ? 2.6 : 0), 0.16), concrete); m.position.set(d.x, d.h / 2 - 2.5, d.z); m.castShadow = m.receiveShadow = true; g.add(m);
      if (d.kind === 'breakwater') for (let i = 0; i < d.hx * d.hz * 1.15; i++) {
        const long = d.hx > d.hz, t = r() * 2 - 1, side = r() < 0.5 ? -1 : 1, e = 0.5 + r() * 0.5, y = lerp(d.h - 0.4, -1.4, (e - 0.5) * 2), s = 0.65 + r() * 0.85;
        const x = long ? t * d.hx : side * (d.hx * 0.45 + e * d.hx * 0.75), z = long ? side * (d.hz * 0.45 + e * d.hz * 0.75) : t * d.hz;
        rocks.push(new THREE.Matrix4().compose(new THREE.Vector3(d.x + x, y, d.z + z), new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * 6, r() * 6, r() * 6)), new THREE.Vector3(s, s * 0.75, s * 0.9)));
      }
      if (d.kind === 'quay') for (let x = d.x - d.hx + 6; x < d.x + d.hx; x += 14) cleats.push(new THREE.Matrix4().makeTranslation(x, d.h + 0.08, d.z + d.hz - 0.6).scale(new THREE.Vector3(1.8, 1.8, 1.8)));
    }
  }
  const inst = (geo: THREE.BufferGeometry, mat: THREE.Material, ms: THREE.Matrix4[], shadow = true) => { const m = new THREE.InstancedMesh(geo, mat, ms.length); ms.forEach((x, i) => m.setMatrixAt(i, x)); m.castShadow = shadow; m.receiveShadow = true; m.frustumCulled = false; g.add(m); return m; };
  const rockG = new THREE.IcosahedronGeometry(1, 1), rp = rockG.attributes.position as THREE.BufferAttribute; for (let i = 0; i < rp.count; i++) { const x = rp.getX(i), y = rp.getY(i), z = rp.getZ(i), k = 0.85 + 0.42 * vnoise(x * 1.7 + 5, y * 1.7 + z * 2.1); rp.setXYZ(i, x * k, y * k, z * k); } rockG.computeVertexNormals();
  inst(rockG, new THREE.MeshStandardMaterial({ color: 0x8b8374, roughness: 0.95 }), rocks);
  inst(new THREE.CylinderGeometry(0.13, 0.13, 5, 12).translate(0, 0, 0), steel, piles);
  const cl = mergeGeometries([prep(new THREE.CapsuleGeometry(0.028, 0.26, 3, 6).rotateX(Math.PI / 2).translate(0, 0.09, 0)), prep(new THREE.CylinderGeometry(0.022, 0.03, 0.1, 6).translate(0, 0.04, 0.05)), prep(new THREE.CylinderGeometry(0.022, 0.03, 0.1, 6).translate(0, 0.04, -0.05))])!;
  inst(cl, new THREE.MeshStandardMaterial({ color: 0xc8ccd0, metalness: 0.9, roughness: 0.3 }), cleats);
  inst(new THREE.BoxGeometry(0.24, 1.1, 0.24), new THREE.MeshStandardMaterial({ color: 0xe9eef0, roughness: 0.5 }), peds);
  // lamp posts along the quay
  const lamps: THREE.Matrix4[] = [], heads: THREE.Matrix4[] = []; for (let x = MARINA.west + 8; x < MARINA.east; x += 24) { lamps.push(new THREE.Matrix4().makeTranslation(x, 4, MARINA.quayZ - 10)); heads.push(new THREE.Matrix4().makeTranslation(x, 6.6, MARINA.quayZ - 10)); }
  inst(new THREE.CylinderGeometry(0.05, 0.08, 5, 8), blk, lamps); inst(new THREE.SphereGeometry(0.22, 12, 8), new THREE.MeshStandardMaterial({ color: 0xfff6e0, emissive: 0x332a18, roughness: 0.3 }), heads);
  // harbour lights: entering harbour, red to port (IALA A)
  const tower = (x: number, z: number, col: number) => { const t = new THREE.Group(), m = new THREE.MeshStandardMaterial({ color: col, roughness: 0.5 }), w = new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.6 }); const a = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 1.05, 5.2, 24), m); a.position.y = 2.6; const b = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.15, 0.2, 24), w); b.position.y = 5.3; const c = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 1, 16), new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.6, roughness: 0.2 })); c.position.y = 5.9; const d = new THREE.Mesh(new THREE.ConeGeometry(0.62, 0.5, 20), m); d.position.y = 6.65; t.add(a, b, c, d); t.position.set(x, 2.6, z); t.traverse((o) => { o.castShadow = true; }); g.add(t); };
  tower(562, MARINA.southZ, 0xb3121a); tower(MARINA.east + 6, -745, 0x0b6b3a);
  return g;
}

export function canvasTex(w: number, h: number, draw: (c: CanvasRenderingContext2D, w: number, h: number) => void, repeat = 1, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d')!, w, h);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; void repeat; return t;
}
