import * as THREE from 'three';
import { DEG, rng } from '../physics/math';
import { Pass } from './fft';

/** Direction <-> dome texture mapping. Rows are concentrated near the horizon, where clouds matter. */
export const SKY_GLSL = /* glsl */ `
vec2 skyUV(vec3 d){ float e = clamp(d.y, 0.0, 1.0); return vec2(atan(d.x, -d.z)*0.15915494 + 0.5, sqrt(asin(e)*0.63661977)); }
`;

const ATMOS = /* glsl */ `
const float Re = 6360e3, Ra = 6420e3;
const vec3 bR = vec3(5.8e-6, 13.5e-6, 33.1e-6); 
uniform vec3 uSun; uniform float uHaze;
float raySphere(vec3 o, vec3 d, float R){ float b = dot(o,d), c = dot(o,o) - R*R, h = b*b - c; return h < 0.0 ? -1.0 : -b + sqrt(h); }
vec2 dens(vec3 p){ float h = max(length(p) - Re, 0.0); return vec2(exp(-h/8000.0), exp(-h/1300.0)); }
vec3 sunTrans(vec3 p){
  float t = raySphere(p, uSun, Ra), s = t/6.0; vec2 D = vec2(0.0);
  for (int i=0;i<6;i++) D += dens(p + uSun*(float(i)+0.5)*s)*s;
  float bM = 5e-6*uHaze; return exp(-(bR*D.x + bM*1.1*D.y));
}
vec3 atmosphere(vec3 d){
  vec3 o = vec3(0.0, Re + 20.0, 0.0); d.y = max(d.y, 0.0025); d = normalize(d);
  float t = raySphere(o, d, Ra), s = t/18.0, mu = dot(d, uSun), bM = 5e-6*uHaze;
  vec2 D = vec2(0.0); vec3 R = vec3(0.0), M = vec3(0.0);
  float u0 = 0.0;
  for (int i=0;i<18;i++){
    // denser steps near the ground
    float u1 = t*pow((float(i)+1.0)/18.0, 2.2), ds = u1-u0; vec3 p = o + d*(u0+0.5*ds); u0 = u1;
    vec2 q = dens(p)*ds; D += q;
    vec3 T = exp(-(bR*D.x + bM*1.1*D.y)) * sunTrans(p);
    float sh = smoothstep(-0.12, 0.02, dot(normalize(p), uSun)); 
    R += q.x*T*sh; M += q.y*T*sh;
  }
  float g = 0.76, pr = 0.0597*(1.0+mu*mu), pm = 0.1194*(1.0-g*g)*(1.0+mu*mu)/((2.0+g*g)*pow(1.0+g*g-2.0*g*mu, 1.5));
  // small ambient term stands in for multiple scattering
  vec3 ms = (R*bR*0.055 + M*bM*0.05) * 1.6;
  return 20.0*(R*bR*pr + M*bM*pm + ms);
}`;

const BAKE = ATMOS + /* glsl */ `
uniform sampler3D uNoise; uniform float uCover, uDark, uSteps; uniform vec3 uSunCol; in vec2 vUv; out vec4 o;
const float H0 = 900.0, H1 = 2300.0;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float cloud(vec3 p, bool fine){
  float h = (p.y - H0)/(H1 - H0); if (h < 0.0 || h > 1.0) return 0.0;
  vec3 q = p/6200.0;
  float w = textureLod(uNoise, vec3(q.xz*0.42 + 0.13, 0.37), 0.0).r;            // weather
  float base = textureLod(uNoise, q*1.35, 0.0).r*0.62 + textureLod(uNoise, q*3.1 + 0.3, 0.0).r*0.38;
  float cov = mix(0.72, 0.28, uCover) - (w-0.5)*0.55;
  float prof = smoothstep(0.0, 0.07, h)*(1.0 - smoothstep(0.25, 1.0, h));
  float d = base*prof - cov*mix(0.62, 1.0, h);
  if (d <= 0.0 || !fine) return max(d, 0.0)*5.0;
  float e = textureLod(uNoise, q*9.7, 0.0).r*0.6 + textureLod(uNoise, q*23.0, 0.0).r*0.4;
  return max(d - (1.0-e)*0.13*(1.0 - 0.4*h), 0.0)*7.0;
}
float hg(float m, float g){ return 0.0796*(1.0-g*g)/pow(1.0+g*g-2.0*g*m, 1.5); }
void main(){
  float az = (vUv.x - 0.5)*6.28318531, sy = sin(vUv.y*vUv.y*1.57079633), cy = sqrt(max(1.0 - sy*sy, 0.0));
  vec3 d = vec3(sin(az)*cy, sy, -cos(az)*cy);
  vec3 sky = atmosphere(d), col = vec3(0.0); float T = 1.0;
  // thin high cirrus
  if (d.y > 0.02) {
    vec2 c = d.xz/d.y*0.11; float ci = texture(uNoise, vec3(c.x*0.5 + c.y*0.2, c.y*1.6, 0.71)).r*0.6 + texture(uNoise, vec3(c*vec2(1.7,4.1), 0.2)).r*0.4;
    ci = smoothstep(0.52, 0.95, ci)*0.4*smoothstep(0.02, 0.2, d.y);
    sky = mix(sky, uSunCol*0.32 + sky*0.6, ci);
  }
  float dy = max(d.y, 0.012), t0 = H0/dy, t1 = H1/dy; 
  if (d.y > 0.006 && uCover > 0.01) {
    // earth curvature keeps the horizon clouds finite
    t0 = min(t0, 60000.0); t1 = min(t1, 85000.0);
    float n = uSteps, dt = (t1 - t0)/n, t = t0 + dt*hash(gl_FragCoord.xy);
    float mu = dot(d, uSun), ph = mix(hg(mu, 0.75), hg(mu, -0.2), 0.45) + 0.03;
    vec3 amb = atmosphere(vec3(0.0,1.0,0.0))*2.6 + atmosphere(normalize(vec3(-uSun.x, 0.25, -uSun.z)))*0.55;
    float dist = 0.0;
    for (float i = 0.0; i < n; i++) {
      vec3 p = d*t; p.y = p.y - t*t/12.8e6*0.0; float c = cloud(p, true);
      if (c > 0.0) {
        float od = 0.0; vec3 q = p; float sl = 55.0;
        for (int j = 0; j < 5; j++) { q += uSun*sl; od += cloud(q, false)*sl; sl *= 1.75; }
        od *= 0.0062;
        float sun = exp(-od) + 0.28*exp(-od*0.22);
        float powder = 1.0 - exp(-c*2.4);
        float h = (p.y-H0)/(H1-H0);
        vec3 S = uSunCol*sun*ph*mix(0.55, 1.0, powder)*7.0 + amb*mix(0.32, 0.95, h)*(1.0-uDark*0.55);
        float a = 1.0 - exp(-c*dt*0.0085);
        col += T*a*S; dist += T*a*t; T *= 1.0 - a; if (T < 0.01) break;
      }
      t += dt;
    }
    float A = 1.0 - T;
    if (A > 0.001) {
      // aerial perspective
      float f = exp(-(dist/A)/ (26000.0/(0.6+uHaze*0.25)));
      col = mix(sky*A, col, f);
    }
  }
  o = vec4(max(sky*T + col, 0.0), 1.0);
}`;

function noise3D() {
  const N = 64, d = new Uint8Array(N ** 3), r = rng(5), f = new Float32Array(N ** 3);
  // tileable mix of value and inverted Worley noise
  const lat = (n: number) => { const a = new Float32Array(n ** 3); for (let i = 0; i < a.length; i++) a[i] = r(); return a; };
  const V = [4, 8, 16].map((n) => [n, lat(n)] as const), W = [4, 8, 16].map((n) => [n, lat(n), lat(n), lat(n)] as const);
  const s5 = (t: number) => t * t * (3 - 2 * t);
  let mn = 9, mx = -9;
  for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let v = 0, a = 0.5;
    for (const [n, L] of V) {
      const fx = (x / N) * n, fy = (y / N) * n, fz = (z / N) * n, ix = fx | 0, iy = fy | 0, iz = fz | 0, tx = s5(fx - ix), ty = s5(fy - iy), tz = s5(fz - iz);
      let s = 0; for (let c = 0; c < 8; c++) {
        const i = c & 1, j = (c >> 1) & 1, k = c >> 2;
        s += L[((iz + k) % n) * n * n + ((iy + j) % n) * n + ((ix + i) % n)] * (i ? tx : 1 - tx) * (j ? ty : 1 - ty) * (k ? tz : 1 - tz);
      }
      v += a * s; a *= 0.5;
    }
    let w = 0; a = 0.6;
    for (const [n, A, B, C] of W) {
      const fx = (x / N) * n, fy = (y / N) * n, fz = (z / N) * n, ix = fx | 0, iy = fy | 0, iz = fz | 0; let m = 9;
      for (let k = -1; k < 2; k++) for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) {
        const q = ((iz + k + n) % n) * n * n + ((iy + j + n) % n) * n + ((ix + i + n) % n);
        const dx = ix + i + A[q] - fx, dy = iy + j + B[q] - fy, dz = iz + k + C[q] - fz; m = Math.min(m, dx * dx + dy * dy + dz * dz);
      }
      w += a * (1 - Math.min(1, Math.sqrt(m))); a *= 0.45;
    }
    const q = v * 0.45 + w * 0.75; f[z * N * N + y * N + x] = q; mn = Math.min(mn, q); mx = Math.max(mx, q);
  }
  for (let i = 0; i < f.length; i++) d[i] = ((f[i] - mn) / (mx - mn)) * 255;
  const t = new THREE.Data3DTexture(d, N, N, N);
  t.format = THREE.RedFormat; t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
}

export interface SkyPreset { name: string; sunEl: number; sunAz: number; cover: number; haze: number; exposure: number; dark: number }
export const SKIES: Record<string, SkyPreset> = {
  morning: { name: 'Morning', sunEl: 24, sunAz: 108, cover: 0.45, haze: 1.2, exposure: 0.78, dark: 0.1 },
  midday: { name: 'Midday', sunEl: 56, sunAz: 195, cover: 0.38, haze: 0.8, exposure: 0.62, dark: 0 },
  afternoon: { name: 'Afternoon', sunEl: 32, sunAz: 243, cover: 0.52, haze: 1.1, exposure: 0.72, dark: 0.1 },
  evening: { name: 'Golden hour', sunEl: 9, sunAz: 268, cover: 0.56, haze: 1.7, exposure: 1.0, dark: 0.15 },
  squally: { name: 'Squally', sunEl: 38, sunAz: 225, cover: 0.95, haze: 2.6, exposure: 0.85, dark: 0.75 },
};

export class Sky {
  readonly sunDir = new THREE.Vector3();
  readonly sunColor = new THREE.Color();
  readonly horizon = new THREE.Color();
  readonly zenith = new THREE.Color();
  readonly target: THREE.WebGLRenderTarget;
  readonly dome: THREE.Mesh;
  private noise = noise3D();
  private pass: Pass;
  private tile = -1;
  private readonly tiles: number;
  env: THREE.Texture | null = null;
  private pm: THREE.PMREMGenerator; private envRT: THREE.WebGLRenderTarget | null = null;

  constructor(private r: THREE.WebGLRenderer, width: number, steps: number) {
    this.tiles = Math.max(8, Math.round((width * steps) / 6000));
    this.target = new THREE.WebGLRenderTarget(width, width / 4, {
      type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      generateMipmaps: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping,
    });
    this.pass = new Pass(BAKE, {
      uSun: { value: this.sunDir }, uHaze: { value: 1 }, uNoise: { value: this.noise }, uCover: { value: 0.4 }, uDark: { value: 0 }, uSteps: { value: steps }, uSunCol: { value: this.sunColor },
    });
    this.pm = new THREE.PMREMGenerator(r);
    const mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, side: THREE.BackSide, depthWrite: false,
      uniforms: { uSky: { value: this.target.texture }, uSun: { value: this.sunDir }, uSunCol: { value: this.sunColor }, uDisc: { value: 1 } },
      vertexShader: 'out vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }',
      fragmentShader: 'precision highp float; uniform sampler2D uSky; uniform vec3 uSun, uSunCol; uniform float uDisc; in vec3 vD; out vec4 o;' + SKY_GLSL +
        `void main(){ vec3 d = normalize(vD); vec2 uv = skyUV(d); vec2 px = 0.9/vec2(textureSize(uSky, 0)); vec3 c = (textureLod(uSky, uv, 0.0).rgb*2.0 + textureLod(uSky, uv + px*vec2(1.0,0.5), 0.0).rgb + textureLod(uSky, uv + px*vec2(-0.5,1.0), 0.0).rgb + textureLod(uSky, uv - px*vec2(1.0,0.5), 0.0).rgb + textureLod(uSky, uv + px*vec2(0.5,-1.0), 0.0).rgb)/6.0;
          float m = dot(d, uSun); vec3 s = uSunCol*(smoothstep(0.99994, 0.99998, m)*90.0 + pow(max(m,0.0), 1800.0)*1.1 + pow(max(m,0.0), 90.0)*0.05);
          float lum = dot(c, vec3(0.3)); float clear = 1.0 - smoothstep(0.7, 1.6, lum/(dot(uSunCol, vec3(0.3))*0.42+0.05));
          o = vec4(c + s*uDisc*mix(0.12, 1.0, clear), 1.0); }`,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), mat);
    this.dome.frustumCulled = false; this.dome.renderOrder = -10;
  }

  set(p: SkyPreset) {
    const el = p.sunEl * DEG, az = p.sunAz * DEG;
    this.sunDir.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    const u = this.pass.mat.uniforms;
    u.uHaze.value = p.haze; u.uCover.value = p.cover; u.uDark.value = p.dark;
    // direct sunlight after the atmosphere
    const am = 1 / (Math.sin(el) + 0.15 * Math.pow(p.sunEl + 3.885, -1.253)), t = (b: number, m: number) => Math.exp(-(b * 8000 + 5e-6 * p.haze * 1.1 * 1300 * m) * am);
    this.sunColor.setRGB(t(5.8e-6, 1), t(13.5e-6, 1.1), t(33.1e-6, 1.25)).multiplyScalar(4.4 * (1 - p.dark * 0.62));
    this.tile = 0;
  }
  get ready() { return this.tile < 0; }

  /** Bake a few tiles per frame, so a slow GPU is never blocked for long. Returns progress 0..1. */
  bake(count = 1): number {
    if (this.tile < 0) return 1;
    const { width: w, height: h } = this.target, rt = this.target;
    for (let i = 0; i < count && this.tile < this.tiles; i++, this.tile++) {
      const y0 = Math.floor((this.tile * h) / this.tiles), y1 = Math.floor(((this.tile + 1) * h) / this.tiles);
      rt.scissorTest = true; rt.scissor.set(0, y0, w, y1 - y0); this.pass.render(this.r, rt);
    }
    if (this.tile >= this.tiles) { this.finish(); return 1; }
    return this.tile / this.tiles;
  }

  private finish() {
    this.tile = -1; const rt = this.target, r = this.r;
    rt.scissorTest = false;
    // make mip levels once, for rough reflections
    rt.texture.generateMipmaps = true; const gl = r.getContext() as WebGL2RenderingContext;
    const props = r.properties.get(rt.texture) as any;
    r.state.bindTexture(gl.TEXTURE_2D, props.__webglTexture); gl.generateMipmap(gl.TEXTURE_2D); r.state.unbindTexture();
    rt.texture.generateMipmaps = false;
    // probe average colours for haze and ambient light
    const read = (x: number, y: number, rw: number, rh: number, out: THREE.Color) => {
      const buf = new Uint16Array(rw * rh * 4); r.readRenderTargetPixels(rt, x, y, rw, rh, buf);
      let a = 0, b = 0, c = 0; for (let i = 0; i < buf.length; i += 4) { a += THREE.DataUtils.fromHalfFloat(buf[i]); b += THREE.DataUtils.fromHalfFloat(buf[i + 1]); c += THREE.DataUtils.fromHalfFloat(buf[i + 2]); }
      const n = rw * rh; out.setRGB(a / n, b / n, c / n);
    };
    read(0, Math.floor(rt.height * 0.1), rt.width, 4, this.horizon);
    read(0, Math.floor(rt.height * 0.8), rt.width, 4, this.zenith);
    // image-based light for the PBR materials: sky above, water colour below
    const s = new THREE.Scene(), d = this.dome.clone(); (d.material as THREE.ShaderMaterial).uniforms.uDisc.value = 0; s.add(d);
    const sea = new THREE.Mesh(new THREE.SphereGeometry(9, 32, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), new THREE.MeshBasicMaterial({ side: THREE.BackSide, color: this.zenith.clone().multiplyScalar(0.45).add(new THREE.Color(0.01, 0.04, 0.055)) }));
    s.add(sea);
    this.envRT?.dispose(); this.envRT = this.pm.fromScene(s, 0, 0.1, 100); this.env = this.envRT.texture; sea.geometry.dispose(); sea.material.dispose();
    (this.dome.material as THREE.ShaderMaterial).uniforms.uDisc.value = 1;
  }
}
