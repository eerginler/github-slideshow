import * as THREE from 'three';
import { DEG, G, rng } from '../physics/math';

const quadVS = /* glsl */ `out vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/** One full-screen pass helper shared by the simulation passes. */
export class Pass {
  private scene = new THREE.Scene();
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  readonly mat: THREE.ShaderMaterial;
  constructor(fragmentShader: string, uniforms: Record<string, THREE.IUniform>, defines: Record<string, any> = {}) {
    this.mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: quadVS, fragmentShader: 'precision highp float; precision highp sampler2D; precision highp sampler3D;\n' + fragmentShader,
      uniforms, defines, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    const m = new THREE.Mesh(g, this.mat); m.frustumCulled = false; this.scene.add(m);
  }
  render(r: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null) {
    const prev = r.getRenderTarget();
    r.setRenderTarget(target); r.render(this.scene, this.cam); r.setRenderTarget(prev);
  }
}

const EVOLVE = /* glsl */ `
uniform sampler2D uH0; uniform float uT, uL; uniform int uN; in vec2 vUv;
layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
vec2 cmul(vec2 a, vec2 b){ return vec2(a.x*b.x-a.y*b.y, a.x*b.y+a.y*b.x); }
vec2 I(vec2 a){ return vec2(-a.y, a.x); }
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy); vec2 n = vec2(p);
  n = mix(n, n - float(uN), step(float(uN)*0.5, n));
  vec2 k = 6.28318530718 * n / uL; float kl = length(k);
  if (kl < 1e-5) { o0 = vec4(0.0); o1 = vec4(0.0); return; }
  // gravity-capillary dispersion
  float w = sqrt(9.81*kl + 7.4e-5*kl*kl*kl), th = w*uT;
  vec4 h0 = texelFetch(uH0, p, 0);
  vec2 e = vec2(cos(th), -sin(th));
  vec2 h = cmul(h0.xy, e) + cmul(h0.zw, vec2(e.x, -e.y));
  vec2 ih = I(h), u = k/kl;
  vec2 hx = ih*k.x, hz = ih*k.y, dx = ih*u.x, dz = ih*u.y;
  vec2 jxx = -h*k.x*u.x, jzz = -h*k.y*u.y, jxz = -h*k.x*u.y;
  o0 = vec4(hx + I(hz), h + I(jxz));
  o1 = vec4(dx + I(dz), jxx + I(jzz));
}`;

const BUTTERFLY = /* glsl */ `
uniform sampler2D uA, uB; uniform float uSub, uN; uniform bool uHoriz;
layout(location=0) out vec4 o0; layout(location=1) out vec4 o1;
vec2 cmul(vec2 a, vec2 b){ return vec2(a.x*b.x-a.y*b.y, a.x*b.y+a.y*b.x); }
void main(){
  vec2 q = floor(gl_FragCoord.xy); float idx = uHoriz ? q.x : q.y;
  float ev = floor(idx/uSub)*(uSub*0.5) + mod(idx, uSub*0.5);
  ivec2 e = uHoriz ? ivec2(ev, q.y) : ivec2(q.x, ev);
  ivec2 o = uHoriz ? ivec2(ev + uN*0.5, q.y) : ivec2(q.x, ev + uN*0.5);
  float a = 6.28318530718*idx/uSub; vec2 t = vec2(cos(a), sin(a));
  vec4 a0 = texelFetch(uA, e, 0), a1 = texelFetch(uA, o, 0), b0 = texelFetch(uB, e, 0), b1 = texelFetch(uB, o, 0);
  o0 = vec4(a0.xy + cmul(t, a1.xy), a0.zw + cmul(t, a1.zw));
  o1 = vec4(b0.xy + cmul(t, b1.xy), b0.zw + cmul(t, b1.zw));
}`;

/** One cascade of short waves, simulated by inverse FFT on the GPU. */
export class FFTCascade {
  readonly N: number; readonly L: number;
  private h0: THREE.DataTexture;
  private a: THREE.WebGLRenderTarget; private b: THREE.WebGLRenderTarget;
  /** textures[0]: slopeX, slopeZ, height, Jxz; textures[1]: dispX, dispZ, Jxx, Jzz */
  readonly out: THREE.WebGLRenderTarget;
  private evolve: Pass; private fly: Pass;
  constructor(N: number, L: number, floatOK: boolean, aniso: number) {
    this.N = N; this.L = L;
    this.h0 = new THREE.DataTexture(new Float32Array(N * N * 4), N, N, THREE.RGBAFormat, THREE.FloatType);
    const opt = { count: 2, type: floatOK ? THREE.FloatType : THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, generateMipmaps: false } as const;
    this.a = new THREE.WebGLRenderTarget(N, N, opt); this.b = new THREE.WebGLRenderTarget(N, N, opt);
    this.out = new THREE.WebGLRenderTarget(N, N, {
      ...opt, type: THREE.HalfFloatType, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, generateMipmaps: true, anisotropy: aniso,
    });
    this.evolve = new Pass(EVOLVE, { uH0: { value: this.h0 }, uT: { value: 0 }, uL: { value: L }, uN: { value: N } });
    this.fly = new Pass(BUTTERFLY, { uA: { value: null }, uB: { value: null }, uSub: { value: 2 }, uN: { value: N }, uHoriz: { value: true } });
  }

  /** Equilibrium-range spectrum between two wavelengths, scaled so the total slope variance is 1. */
  build(windFromDeg: number, lambdaMin: number, lambdaMax: number, seed: number, spreadPow = 1.6) {
    const { N, L } = this, d = this.h0.image.data as Float32Array, r = rng(seed);
    const kmin = (2 * Math.PI) / lambdaMax, kmax = (2 * Math.PI) / lambdaMin;
    const wx = -Math.sin(windFromDeg * DEG), wz = Math.cos(windFromDeg * DEG);
    const re = new Float32Array(N * N), im = new Float32Array(N * N);
    let mss = 0;
    const gauss = () => { const a = Math.max(r(), 1e-9), b = r() * 2 * Math.PI, m = Math.sqrt(-2 * Math.log(a)); return [m * Math.cos(b), m * Math.sin(b)]; };
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const [g1, g2] = gauss();
      const nx = i < N / 2 ? i : i - N, nz = j < N / 2 ? j : j - N, kx = (2 * Math.PI * nx) / L, kz = (2 * Math.PI * nz) / L, k = Math.hypot(kx, kz);
      if (k < 1e-6 || k > kmax * 1.3 || k < kmin * 0.75 || Math.abs(nx) === N / 2 || Math.abs(nz) === N / 2) continue;
      const c = (kx * wx + kz * wz) / k;
      const dir = c > 0 ? Math.pow(c, spreadPow) + 0.06 : 0.06 * Math.exp(c * 2);
      const edge = Math.min(1, Math.max(0, (k / kmin - 0.75) / 0.5)) * Math.min(1, Math.max(0, (1.3 - k / kmax) / 0.5));
      const S = Math.pow(k, -4) * dir * edge, amp = Math.sqrt(S / 2);
      re[j * N + i] = g1 * amp; im[j * N + i] = g2 * amp;
      mss += 2 * (re[j * N + i] ** 2 + im[j * N + i] ** 2) * k * k;
    }
    const s = 1 / Math.sqrt(mss || 1);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const a = j * N + i, b = ((N - j) % N) * N + ((N - i) % N);
      d[a * 4] = re[a] * s; d[a * 4 + 1] = im[a] * s; d[a * 4 + 2] = re[b] * s; d[a * 4 + 3] = -im[b] * s;
    }
    this.h0.needsUpdate = true;
  }

  update(r: THREE.WebGLRenderer, t: number) {
    this.evolve.mat.uniforms.uT.value = t;
    this.evolve.render(r, this.a);
    let src = this.a, dst = this.b; const u = this.fly.mat.uniforms, P = Math.log2(this.N);
    for (let pass = 0; pass < 2 * P; pass++) {
      const last = pass === 2 * P - 1;
      u.uHoriz.value = pass < P; u.uSub.value = 2 ** ((pass % P) + 1);
      u.uA.value = src.textures[0]; u.uB.value = src.textures[1];
      this.fly.render(r, last ? this.out : dst);
      const t2 = src; src = dst; dst = t2;
    }
  }
  dispose() { this.a.dispose(); this.b.dispose(); this.out.dispose(); this.h0.dispose(); }
}
