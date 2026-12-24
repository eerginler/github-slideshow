import * as THREE from 'three';
import { NOISE, NOISE_SIZE, KN } from '../physics/math';
import { WAVE_COUNT, type WaveField } from '../physics/waves';
import { WindField } from '../physics/wind';
import { MAP_HALF, MAP_N, type Bay } from '../world/bay';
import { FFTCascade } from './fft';
import { SKY_GLSL, type Sky } from './sky';
import type { Wake } from './wake';
import type { Quality } from './quality';

const WAVES = /* glsl */ `
uniform vec4 uWave[${WAVE_COUNT}]; uniform float uPhase[${WAVE_COUNT}]; uniform float uTime, uChop;
uniform sampler2D uMap; uniform vec2 uWakeC; uniform float uWakeS; uniform sampler2D uWake;
vec4 mapAt(vec2 p){ vec2 uv = (p + ${MAP_HALF.toFixed(1)})/${(2 * MAP_HALF).toFixed(1)}; vec4 m = texture(uMap, uv);
  vec2 q = abs(p) - ${(MAP_HALF - 40).toFixed(1)}; float o = smoothstep(0.0, 40.0, max(q.x, q.y)); return mix(m, vec4(-40.0, 1.0, -900.0, 0.0), o); }
`;

const VS = /* glsl */ `
precision highp float; precision highp sampler2D;
` + WAVES + /* glsl */ `
uniform sampler2D uD0, uD1; uniform float uL0, uAmp0; uniform vec3 uCenter; uniform mat4 uMirror;
out vec2 vRest; out vec3 vPos; out float vDist; out float vCrest;
void main(){
  vec2 p = position.xz + uCenter.xz; vRest = p; float dist = length(position.xz); vDist = dist;
  float sh = mapAt(p).g; vec3 D = vec3(0.0);
  float grid = max(0.25, dist*0.022);
  for (int i=0;i<${WAVE_COUNT};i++){ vec4 w = uWave[i]; float k = length(w.xy); 
    float th = dot(w.xy, p) - w.w*uTime + uPhase[i];
    float fade = 1.0 - smoothstep(0.7, 1.6, grid*k); float a = w.z*fade; float s = sin(th)*a*uChop;
    D += vec3(-w.x/k*s, a*cos(th), -w.y/k*s); }
  D *= sh; vCrest = D.y;
  float f0 = 1.0 - smoothstep(12.0, 60.0, dist);
  if (f0 > 0.0) { vec4 a = textureLod(uD0, p/uL0, 1.0), b = textureLod(uD1, p/uL0, 1.0); D += vec3(b.x, a.z, b.y)*uAmp0*f0*mix(0.35,1.0,sh); }
  vec2 wu = (p - uWakeC)/uWakeS + 0.5; vec2 e = min(wu, 1.0-wu);
  if (min(e.x,e.y) > 0.0) D.y += textureLod(uWake, wu, 0.0).r * (1.0 - smoothstep(25.0, 60.0, dist));
  vPos = vec3(p.x, 0.0, p.y) + D;
  gl_Position = projectionMatrix * viewMatrix * vec4(vPos, 1.0);
}`;

const FS = /* glsl */ `
precision highp float; precision highp sampler2D;
` + WAVES + SKY_GLSL + /* glsl */ `
uniform sampler2D uA0, uB0, uA1, uB1, uSky, uGust, uFoam, uRefl; uniform float uL0, uL1, uAmp0, uAmp1, uHasRefl, uFar;
uniform vec3 uSun, uSunCol, uHorizon, uZenith; uniform vec4 uGustP; uniform float uWindKn, uGustiness, uTile, uFoamAmt, uOverlay;
uniform vec2 uRes; uniform vec3 uFogP; uniform vec2 uBoatP; uniform vec4 uZone; 
in vec2 vRest; in vec3 vPos; in float vDist; in float vCrest; out vec4 o;
float ggx(float nh, float a2){ float d = nh*nh*(a2-1.0)+1.0; return a2/(3.14159*d*d); }
void main(){
  vec3 V = normalize(cameraPosition - vPos); float dist = length(cameraPosition - vPos);
  vec4 m = mapAt(vRest); float sh = m.g, depth = -m.r;
  // gust field: same data the sails feel
  float g = texture(uGust, (vPos.xz - uGustP.xy)/uTile).r; float U = max(uWindKn*(1.0 + uGustiness*g*1.15), 0.0);
  float lee = mix(0.42, 1.0, smoothstep(0.1, 0.6, sh)); // flatter ripples under the shore
  float mss = (0.0016 + 0.00262*U)*lee; // Cox-Munk, U in knots
  float s0 = sqrt(mss*0.42)*uAmp0, s1 = sqrt(mss*0.46)*uAmp1;
  // long waves, exact slopes
  vec2 S = vec2(0.0); float J = 0.0; float px = dist*0.0011/max(abs(V.y), 0.03);
  for (int i=0;i<${WAVE_COUNT};i++){ vec4 w = uWave[i]; float k = length(w.xy); float f = 1.0 - smoothstep(0.6, 2.2, px*k); if (f <= 0.0) continue;
    float th = dot(w.xy, vRest) - w.w*uTime + uPhase[i], a = w.z*f; S -= w.xy*a*sin(th); J -= k*a*cos(th)*uChop; }
  S *= sh; J *= sh;
  // short waves from the two FFT cascades
  vec2 u0 = vRest/uL0, u1 = vRest/uL1 + S*0.03; 
  vec4 a0 = texture(uA0, u0), b0 = texture(uB0, u0), a1 = texture(uA1, u1), b1 = texture(uB1, u1);
  float lod0 = log2(max(length(dFdx(u0)), length(dFdy(u0)))*float(textureSize(uA0,0).x) + 1.0), lod1 = log2(max(length(dFdx(u1)), length(dFdy(u1)))*float(textureSize(uA1,0).x) + 1.0);
  vec2 d0 = a0.xy*s0, d1 = a1.xy*s1; J += (b0.z + b0.w)*s0*0.9;
  vec2 W = vec2(0.0); vec4 wk = vec4(0.0); vec2 wu = (vPos.xz - uWakeC)/uWakeS + 0.5; vec2 e = min(wu, 1.0-wu);
  if (min(e.x,e.y) > 0.002) { wk = texture(uWake, wu); float t = 1.0/float(textureSize(uWake,0).x);
    W = vec2(texture(uWake, wu+vec2(t,0.)).r - texture(uWake, wu-vec2(t,0.)).r, texture(uWake, wu+vec2(0.,t)).r - texture(uWake, wu-vec2(0.,t)).r)/(2.0*t*uWakeS);
    W = clamp(W*1.3, -0.5, 0.5); }
  float calm = 1.0 - 0.72*wk.a; // the wake slick damps ripples
  vec2 sl = S + (d0 + d1)*calm + W;
  vec3 N = normalize(vec3(-sl.x, 1.0, -sl.y));
  // slope variance lost to filtering becomes roughness
  float lost = mss*calm*(0.42*smoothstep(0.5, 6.0, lod0) + 0.46*smoothstep(0.3, 6.0, lod1)) + 0.0011;
  float far = smoothstep(60.0, 1800.0, dist);
  // from far away only facets that face the viewer are seen
  N = normalize(mix(N, normalize(N + V*vec3(1.0,0.0,1.0)*0.17*sqrt(mss)*4.0), far));
  float nv = max(dot(N, V), 0.02);
  float F = 0.02 + 0.98*pow(max(1.0 - nv, 0.0), 5.0)/(1.0 + 14.0*lost*far + 2.0*sqrt(lost));
  vec3 R = reflect(-V, N); R.y = abs(R.y) + 0.004 + sqrt(lost)*0.6*far; R = normalize(R);
  vec3 refl = textureLod(uSky, skyUV(R), clamp(1.0 + 22.0*sqrt(lost), 0.0, 5.5)).rgb;
  if (uHasRefl > 0.5) { vec2 ru = gl_FragCoord.xy/uRes; ru.y = 1.0 - ru.y;
    vec2 off = ((viewMatrix*vec4(N, 0.0)).xy - (viewMatrix*vec4(0.0,1.0,0.0,0.0)).xy)*vec2(0.16, -0.30)/(1.0 + dist*0.01);
    vec4 q = texture(uRefl, clamp(ru + off, 0.001, 0.999)); refl = mix(refl, q.rgb/max(q.a, 0.001), clamp(q.a, 0.0, 1.0)*0.96*mix(1.0, 0.22, smoothstep(15.0, 170.0, dist)*smoothstep(0.004, 0.022, mss))); }
  // light coming back out of the water
  vec3 sunIr = uSunCol*max(uSun.y, 0.0), skyIr = uZenith*2.2 + uHorizon*0.5, ir = sunIr*0.32 + skyIr*0.55;
  vec3 absorb = vec3(0.42, 0.068, 0.045); 
  vec3 deep = vec3(0.0035, 0.034, 0.062)*ir;
  vec3 T = exp(-absorb*max(depth, 0.0)*2.1);
  float caust = 1.0 + 0.55*smoothstep(7.0, 1.0, depth)*(a0.x*b0.y*0.5 + a0.w*0.6);
  float bedN = texture(uGust, vRest/61.0).r*0.5 + 0.5;
  vec3 bed = mix(vec3(0.46,0.41,0.30), vec3(0.09,0.12,0.07), smoothstep(0.55, 0.75, bedN)*smoothstep(1.0, 4.0, depth)*0.85)*caust;
  vec3 scatter = vec3(0.010, 0.095, 0.105)*ir*(1.0 - exp(-max(depth,0.0)*0.16))*exp(-max(depth,0.0)*0.09);
  vec3 body = deep*(1.0 - T) + bed*ir*T*0.9 + scatter;
  // sunlight glowing through crests seen against the light
  float back = pow(max(dot(-V.xz, uSun.xz), 0.0), 2.0), hgt = max(vCrest + a0.z*s0*0.6, 0.0);
  body += vec3(0.012, 0.115, 0.10)*uSunCol*(back*0.9 + 0.12)*clamp(hgt*1.2, 0.0, 1.4)*(1.0 - nv*0.5)*0.5;
  vec3 col = mix(body, refl, F);
  // sun glitter
  vec3 H = normalize(V + uSun); float nh = max(dot(N,H), 0.0), a2 = clamp(lost*2.0 + 0.00025, 0.00025, 0.2);
  float fr = 0.02 + 0.98*pow(clamp(1.0 - dot(V,H), 0.0, 1.0), 5.0);
  col += uSunCol*min(ggx(nh, a2)*fr*0.25/max(nv, 0.12), 55.0)*max(N.y*uSun.y+0.1, 0.0)*smoothstep(-0.02, 0.05, uSun.y);
  // foam: whitecaps where the surface folds, wake, and surf on the shore
  float tx = texture(uFoam, vRest*0.21).r, tx2 = texture(uFoam, vRest*0.067 + 0.3).r;
  float whit = smoothstep(9.0, 26.0, U)*uFoamAmt;
  float cap = smoothstep(0.30 - 0.12*whit, 0.62, -J*mix(0.85, 1.25, tx2))*whit*smoothstep(0.35, 0.8, sh);
  float streak = smoothstep(0.62, 0.95, tx2)*smoothstep(17.0, 34.0, U)*0.22*sh;
  float surfW = max(uWaveRms(), 0.05);
  float shore = smoothstep(2.6, 0.0, depth)*smoothstep(0.35, 0.75, 0.5 + 0.5*sin(depth*3.2 + uTime*0.85 + tx2*4.0))*0.75*sh + smoothstep(0.55, 0.0, depth)*0.8*(0.3+sh);
  float fo = clamp(cap + streak + shore, 0.0, 1.0); fo = max(fo, 0.0) + wk.b;
  float lace = smoothstep(1.0 - clamp(fo,0.0,1.0)*0.98, 1.12 - clamp(fo,0.0,1.0)*0.55, tx*0.75 + tx2*0.25 + 0.12);
  lace = mix(lace, clamp(fo, 0.0, 1.0), smoothstep(40.0, 260.0, dist));
  vec3 fcol = vec3(0.78, 0.82, 0.84)*(sunIr*0.30 + skyIr*0.42);
  col = mix(col, fcol, clamp(lace*min(fo*1.6, 1.0), 0.0, 0.93));
  col = mix(col, col*1.08 + body*0.35 + fcol*0.03, clamp(wk.a*0.35, 0.0, 1.0)); // aerated water behind the boat
  // teaching overlay: the no-go zone drawn on the water
  if (uZone.w > 0.0) { vec2 q = vPos.xz - uBoatP; float r = length(q); vec2 dn = q/max(r, 0.01); float c = dot(dn, uZone.xy);
    float half_ = uZone.z, in_ = smoothstep(half_ - 0.004, half_ + 0.004, c)*smoothstep(7.0, 9.0, r)*(1.0 - smoothstep(38.0, 60.0, r));
    float line = (1.0 - smoothstep(0.0, 0.35, abs(c - half_)*r*0.9))*smoothstep(7.0, 9.0, r)*(1.0 - smoothstep(50.0, 60.0, r));
    float hatch = smoothstep(0.35, 0.5, abs(fract((q.x + q.y)*0.33) - 0.5)*2.0*0.6);
    col = mix(col, vec3(0.85, 0.10, 0.06), (in_*(0.16 + 0.16*hatch) + line*0.55)*uZone.w); }
  // haze towards the horizon
  float fog = 1.0 - exp(-pow(dist*uFogP.x, 1.15)); vec3 hz = textureLod(uSky, vec2(atan(-V.x, V.z)*0.15915494 + 0.5, 0.075), 3.0).rgb;
  col = mix(col, hz, clamp(fog, 0.0, 1.0)*0.96);
  o = vec4(min(max(col, vec3(0.0)), vec3(400.0)), 1.0); // max() also turns an invalid number into 0
}`.replace('float surfW = max(uWaveRms(), 0.05);\n', '');

/** Lacy foam pattern, tileable. */
function foamTexture() {
  const n = 512, c = new Uint8Array(n * n * 4), pts: number[][] = [];
  let s = 12345; const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const cells = 26; for (let i = 0; i < cells * cells; i++) pts.push([((i % cells) + r()) / cells, (Math.floor(i / cells) + r()) / cells]);
  const c2 = 61, p2: number[][] = []; for (let i = 0; i < c2 * c2; i++) p2.push([((i % c2) + r()) / c2, (Math.floor(i / c2) + r()) / c2]);
  const wor = (x: number, y: number, k: number, P: number[][]) => {
    const cx = Math.floor(x * k), cy = Math.floor(y * k); let a = 9, b = 9;
    for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) {
      const q = P[((cy + j + k) % k) * k + ((cx + i + k) % k)], dx = q[0] + Math.floor((cx + i) / k) - x, dy = q[1] + Math.floor((cy + j) / k) - y, d = Math.hypot(dx, dy) * k;
      if (d < a) { b = a; a = d; } else if (d < b) b = d;
    } return b - a;
  };
  const N = NOISE_SIZE;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const w = NOISE[(((y * 2) / 8) | 0) % N * N + ((((x * 2) / 8) | 0) % N)];
    const u = (x / n + w * 0.012 + 1) % 1, v = (y / n + w * 0.01 + 1) % 1;
    const e1 = 1 - Math.min(1, wor(u, v, cells, pts) * 2.4), e2 = 1 - Math.min(1, wor(u, v, c2, p2) * 2.1);
    const val = Math.max(e1 * 0.95, e2 * 0.75) * 0.85 + w * 0.15 + 0.08, k = (y * n + x) * 4;
    c[k] = c[k + 1] = c[k + 2] = Math.max(0, Math.min(255, val * 255)); c[k + 3] = 255;
  }
  const t = new THREE.DataTexture(c, n, n, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

function radialGrid(rings: number, segs: number, rMax: number) {
  const pos = new Float32Array((rings * segs + 1) * 3), idx: number[] = [];
  const r0 = 0.35, g = Math.pow(rMax / r0, 1 / (rings - 1));
  for (let i = 0; i < rings; i++) {
    // near-linear spacing close in, geometric further out
    const geo = r0 * Math.pow(g, i), lin = 0.32 * (i + 1), r = Math.max(geo, Math.min(lin, 60));
    for (let j = 0; j < segs; j++) { const a = ((j + (i & 1) * 0.5) / segs) * Math.PI * 2, k = (1 + i * segs + j) * 3; pos[k] = Math.sin(a) * r; pos[k + 2] = Math.cos(a) * r; }
  }
  for (let j = 0; j < segs; j++) idx.push(0, 1 + j, 1 + ((j + 1) % segs));
  for (let i = 0; i < rings - 1; i++) for (let j = 0; j < segs; j++) {
    const a = 1 + i * segs + j, b = 1 + i * segs + ((j + 1) % segs), c = a + segs, d = b + segs;
    if (i & 1) idx.push(a, c, d, a, d, b); else idx.push(a, c, b, b, c, d);
  }
  const G = new THREE.BufferGeometry(); G.setAttribute('position', new THREE.BufferAttribute(pos, 3)); G.setIndex(idx);
  G.boundingSphere = new THREE.Sphere(new THREE.Vector3(), rMax); return G;
}

export class Ocean {
  readonly mesh: THREE.Mesh;
  readonly mat: THREE.ShaderMaterial;
  private c0: FFTCascade; private c1: FFTCascade;
  private map: THREE.DataTexture;
  reflRT: THREE.WebGLRenderTarget | null = null;
  private mirrorCam = new THREE.PerspectiveCamera();
  private half: Uint16Array;
  static readonly L0 = 41; static readonly L1 = 6.7;

  constructor(private r: THREE.WebGLRenderer, private bay: Bay, sky: Sky, wake: Wake, q: Quality) {
    const floatOK = !!r.extensions.get('EXT_color_buffer_float') && !q.mobile;
    const an = Math.min(q.name === 'basic' ? 2 : q.name === 'low' ? 4 : 8, r.capabilities.getMaxAnisotropy());
    this.c0 = new FFTCascade(q.fft, Ocean.L0, floatOK, an); this.c1 = new FFTCascade(q.fft, Ocean.L1, floatOK, an);
    this.half = new Uint16Array(bay.map.length);
    this.map = new THREE.DataTexture(this.half, MAP_N, MAP_N, THREE.RGBAFormat, THREE.HalfFloatType);
    this.map.minFilter = this.map.magFilter = THREE.LinearFilter;
    const gust = new THREE.DataTexture(NOISE.slice(), NOISE_SIZE, NOISE_SIZE, THREE.RedFormat, THREE.FloatType);
    const gh = new Uint16Array(NOISE.length); for (let i = 0; i < gh.length; i++) gh[i] = THREE.DataUtils.toHalfFloat(NOISE[i]);
    const gustH = new THREE.DataTexture(gh, NOISE_SIZE, NOISE_SIZE, THREE.RedFormat, THREE.HalfFloatType);
    gust.dispose(); gustH.wrapS = gustH.wrapT = THREE.RepeatWrapping; gustH.minFilter = gustH.magFilter = THREE.LinearFilter; gustH.needsUpdate = true;
    if (q.reflection > 0) this.reflRT = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType });
    this.mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: FS,
      uniforms: {
        uWave: { value: Array.from({ length: WAVE_COUNT }, () => new THREE.Vector4(0.01, 0, 0, 0)) }, uPhase: { value: new Float32Array(WAVE_COUNT) }, uTime: { value: 0 }, uChop: { value: 0.85 },
        uMap: { value: this.map }, uWake: { value: null }, uWakeC: { value: new THREE.Vector2() }, uWakeS: { value: wake.size }, uCenter: { value: new THREE.Vector3() }, uMirror: { value: new THREE.Matrix4() },
        uD0: { value: this.c0.out.textures[0] }, uD1: { value: this.c0.out.textures[1] },
        uA0: { value: this.c0.out.textures[0] }, uB0: { value: this.c0.out.textures[1] }, uA1: { value: this.c1.out.textures[0] }, uB1: { value: this.c1.out.textures[1] },
        uL0: { value: Ocean.L0 }, uL1: { value: Ocean.L1 }, uAmp0: { value: 1 }, uAmp1: { value: 1 }, uSky: { value: sky.target.texture }, uGust: { value: gustH }, uFoam: { value: foamTexture() },
        uRefl: { value: this.reflRT?.texture ?? null }, uHasRefl: { value: this.reflRT ? 1 : 0 }, uFar: { value: 12000 }, uSun: { value: sky.sunDir }, uSunCol: { value: sky.sunColor }, uHorizon: { value: sky.horizon }, uZenith: { value: sky.zenith },
        uGustP: { value: new THREE.Vector4() }, uWindKn: { value: 10 }, uGustiness: { value: 0.15 }, uTile: { value: WindField.TILE }, uFoamAmt: { value: 1 }, uOverlay: { value: 0 },
        uRes: { value: new THREE.Vector2(1, 1) }, uFogP: { value: new THREE.Vector3(1 / 9000, 0, 0) }, uBoatP: { value: new THREE.Vector2() }, uZone: { value: new THREE.Vector4(0, -1, 0.74, 0) },
      },
    });
    this.mesh = new THREE.Mesh(radialGrid(q.oceanRings, q.oceanSegs, 14000), this.mat); this.mesh.frustumCulled = false;
  }

  /** Upload depth and shelter; call after Bay.updateShelter. */
  uploadMap() { const s = this.bay.map, h = this.half, f = THREE.DataUtils.toHalfFloat; for (let i = 0; i < s.length; i++) h[i] = f(s[i]); this.map.needsUpdate = true; }

  setSea(w: WaveField, windFromDeg: number) {
    let kmax = 0.5; for (let i = 0; i < WAVE_COUNT; i++) if (w.k[i * 4 + 2] > 0) kmax = Math.max(kmax, Math.hypot(w.k[i * 4], w.k[i * 4 + 1]));
    const lam = Math.min(Math.max((2 * Math.PI) / kmax, 1.4) * 1.5, 9);
    this.c0.build(windFromDeg, 0.62, lam, 11); this.c1.build(windFromDeg, 0.075, 0.66, 12, 1.0);
    const u = this.mat.uniforms;
    for (let i = 0; i < WAVE_COUNT; i++) { (u.uWave.value[i] as THREE.Vector4).fromArray(w.k, i * 4); u.uPhase.value[i] = w.phase[i]; }
    u.uChop.value = w.chop;
  }

  update(w: WaveField, wind: WindField, wake: Wake, cam: THREE.Camera) {
    const u = this.mat.uniforms;
    this.c0.update(this.r, w.time); this.c1.update(this.r, w.time);
    u.uTime.value = w.time; u.uCenter.value.set(cam.position.x, 0, cam.position.z);
    u.uWake.value = wake.texture; u.uWakeC.value.set(wake.cx, wake.cz);
    u.uGustP.value.set(wind.driftX, wind.driftZ, 0, 0); u.uWindKn.value = wind.speed / KN; u.uGustiness.value = wind.gustiness;
    const mss = 0.0016 + 0.00262 * (wind.speed / KN); (this as any)._amp = Math.sqrt(mss * 0.42);
    u.uAmp0.value = 1;
  }

  /** Render the scene mirrored in the sea surface. */
  renderReflection(scene: THREE.Scene, cam: THREE.PerspectiveCamera, hide: THREE.Object3D[], w: number, h: number, scale: number) {
    const rt = this.reflRT; if (!rt) return;
    const rw = Math.max(16, Math.round(w * scale)), rh = Math.max(16, Math.round(h * scale)); if (rt.width !== rw || rt.height !== rh) rt.setSize(rw, rh);
    const m = this.mirrorCam; m.copy(cam, false);
    // reflect the camera in y = 0 and flip x in clip space to keep the winding order
    const M = new THREE.Matrix4().makeScale(1, -1, 1);
    m.matrixAutoUpdate = false; m.matrixWorldAutoUpdate = false;
    m.matrixWorld.copy(M).multiply(cam.matrixWorld).multiply(new THREE.Matrix4().makeScale(1, -1, 1));
    m.matrixWorldInverse.copy(m.matrixWorld).invert();
    m.projectionMatrix.copy(cam.projectionMatrix); m.projectionMatrix.elements[9] *= -1; // the image is flipped, so an off-centre view flips too
    // cut away everything below the water with an oblique near plane
    const pl = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.02).applyMatrix4(m.matrixWorldInverse), c = new THREE.Vector4(pl.normal.x, pl.normal.y, pl.normal.z, pl.constant), P = m.projectionMatrix.elements;
    const qx = (Math.sign(c.x) + P[8]) / P[0], qy = (Math.sign(c.y) + P[9]) / P[5], qw = (1 + P[10]) / P[14];
    c.multiplyScalar(2 / (c.x * qx + c.y * qy - c.z + c.w * qw));
    P[2] = c.x; P[6] = c.y; P[10] = c.z + 1; P[14] = c.w; m.projectionMatrixInverse.copy(m.projectionMatrix).invert();
    const vis = hide.map((o) => o.visible); hide.forEach((o) => (o.visible = false));
    const r = this.r, pt = r.getRenderTarget(), pc = new THREE.Color(); r.getClearColor(pc); const pa = r.getClearAlpha(), sa = r.shadowMap.autoUpdate, bg = scene.background;
    r.shadowMap.autoUpdate = false; scene.background = null; r.setClearColor(0, 0);
    r.setRenderTarget(rt); r.clear(); r.render(scene, m); r.setRenderTarget(pt);
    r.setClearColor(pc, pa); r.shadowMap.autoUpdate = sa; scene.background = bg; hide.forEach((o, i) => (o.visible = vis[i]));
  }
}
