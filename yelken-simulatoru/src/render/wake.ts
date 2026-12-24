import * as THREE from 'three';
import { Pass } from './fft';

const FS = /* glsl */ `
uniform sampler2D uPrev; uniform vec2 uShift; uniform float uTexel, uC2, uDt; in vec2 vUv; out vec4 o;
const int MAXB = 6;
float sq(float x){ return x*x; } // pow() of a negative number is undefined and gives NaN on some graphics cards
uniform vec4 uBoat[MAXB]; // x, z (metres from centre), sin, cos of heading
uniform vec4 uMove[MAXB]; // speed, length, beam, turbulence
uniform int uCount; uniform float uSize;
void main(){
  vec2 uv = vUv + uShift;
  vec4 c = texture(uPrev, uv);
  float l = texture(uPrev, uv + vec2(uTexel,0.)).r, r = texture(uPrev, uv - vec2(uTexel,0.)).r;
  float t = texture(uPrev, uv + vec2(0.,uTexel)).r, b = texture(uPrev, uv - vec2(0.,uTexel)).r;
  float fl = texture(uPrev, uv + vec2(uTexel*1.5,uTexel)).b + texture(uPrev, uv - vec2(uTexel*1.5,uTexel)).b;
  vec2 e = min(vUv, 1.0 - vUv); float edge = smoothstep(0.0, 0.06, min(e.x, e.y));
  float vel = (c.r - c.g) * 0.992;
  float h = c.r*0.9985 + vel + uC2*(l + r + t + b - 4.0*c.r);
  float foam = mix(c.b, fl*0.5, 0.02) * exp(-uDt*0.16) - uDt*0.006;
  float slick = c.a * exp(-uDt*0.035);
  vec2 p = (vUv - 0.5) * uSize;
  for (int i = 0; i < MAXB; i++) { if (i >= uCount) break;
    vec4 B = uBoat[i], M = uMove[i]; vec2 d = p - B.xy;
    float f = d.x*B.z - d.y*B.w, s = d.x*B.w + d.y*B.z; // forward, starboard
    float L = M.y*0.5, sp = abs(M.x), sg = M.x < 0.0 ? -1.0 : 1.0;
    float bow = exp(-(sq(f - sg*L*0.86) + s*s*1.6)*0.9), stern = exp(-(sq(f + sg*L*0.93)*0.8 + s*s*0.6)*0.8);
    float k = min(sp*sp, 18.0);
    h += (bow*0.00021 - stern*0.00021) * k * uDt*60.0;
    // foam along the waterline and in the turbulent stern wake
    float half_ = M.z*0.5*(1.0 - 0.75*pow(clamp((f/L+1.0)*0.5,0.0,1.0), 3.0));
    float side = exp(-sq((abs(s) - half_ - 0.12)*4.5)) * step(abs(f), L*0.97);
    float jag = fract(sin(dot(floor(p*5.0), vec2(12.98,78.23)) + uDt*913.0*fract(c.a*77.0+0.13)) * 43758.5);
    foam += side * smoothstep(1.3, 4.0, sp) * (0.35 + 0.65*smoothstep(-L, L, f)) * uDt * 2.6 * (0.4 + jag);
    foam += stern * (smoothstep(0.9, 4.2, sp)*3.0 + M.w*3.5) * uDt * (0.25 + 1.2*jag);
    slick = max(slick, exp(-(sq((f + L*0.8)*0.7) + sq(sq(s/M.z*1.7)))) * smoothstep(0.3, 1.5, sp));
    // hull footprint is free of foam
    float in_ = smoothstep(0.1, -0.1, abs(s) - half_ + 0.1) * step(abs(f), L*0.94);
    foam *= 1.0 - in_*0.9;
  }
  h = clamp(h, -0.45, 0.45);
  o = vec4(h*edge, c.r*edge, clamp(foam,0.0,1.4)*edge, slick*edge);
}`;

export interface WakeBoat { x: number; z: number; heading: number; speed: number; length: number; beam: number; churn: number }

/** Waves and foam trailing the boats: a wave equation in a window that follows the yacht. */
export class Wake {
  readonly size: number; readonly n: number;
  cx = 0; cz = 0;
  private a: THREE.WebGLRenderTarget; private b: THREE.WebGLRenderTarget; private pass: Pass; private acc = 0;
  constructor(n: number, size: number) {
    this.n = n; this.size = size;
    const o = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false } as const;
    this.a = new THREE.WebGLRenderTarget(n, n, o); this.b = new THREE.WebGLRenderTarget(n, n, o);
    const v = () => Array.from({ length: 6 }, () => new THREE.Vector4());
    this.pass = new Pass(FS, {
      uPrev: { value: null }, uShift: { value: new THREE.Vector2() }, uTexel: { value: 1 / n }, uC2: { value: 0 }, uDt: { value: 1 / 60 },
      uBoat: { value: v() }, uMove: { value: v() }, uCount: { value: 0 }, uSize: { value: size },
    });
  }
  get texture() { return this.a.texture; }
  clear(r: THREE.WebGLRenderer, x: number, z: number) {
    const p = r.getRenderTarget(), c = new THREE.Color(); r.getClearColor(c); const al = r.getClearAlpha();
    r.setClearColor(0, 0);
    for (const t of [this.a, this.b]) { r.setRenderTarget(t); r.clear(); }
    r.setRenderTarget(p); r.setClearColor(c, al); this.cx = x; this.cz = z;
  }
  update(r: THREE.WebGLRenderer, dt: number, fx: number, fz: number, boats: WakeBoat[]) {
    this.acc = Math.min(this.acc + dt, 3 / 60);
    const px = this.size / this.n, u = this.pass.mat.uniforms;
    while (this.acc >= 1 / 60) {
      this.acc -= 1 / 60;
      const mx = Math.round((fx - this.cx) / px), mz = Math.round((fz - this.cz) / px);
      this.cx += mx * px; this.cz += mz * px;
      (u.uShift.value as THREE.Vector2).set(mx / this.n, mz / this.n);
      const near = boats.filter((b) => Math.max(Math.abs(b.x - this.cx), Math.abs(b.z - this.cz)) < this.size / 2 + 8).slice(0, 6);
      near.forEach((b, i) => {
        u.uBoat.value[i].set(b.x - this.cx, b.z - this.cz, Math.sin(b.heading), Math.cos(b.heading));
        u.uMove.value[i].set(b.speed, b.length, b.beam, b.churn);
      });
      u.uCount.value = near.length;
      // wave speed is tied to boat speed so the wedge keeps the Kelvin angle, asin(1/3) = 19.5 deg
      const c = Math.min(Math.max(Math.abs(boats[0]?.speed ?? 1) / 3, 0.45), 2.2);
      u.uC2.value = Math.min(((c / 60) / px) ** 2, 0.45);
      u.uPrev.value = this.a.texture;
      this.pass.render(r, this.b);
      const t = this.a; this.a = this.b; this.b = t;
    }
  }
}
