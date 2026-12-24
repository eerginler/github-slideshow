import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { DEG } from '../physics/math';
import type { Yacht } from '../physics/boat';
import type { WaveField } from '../physics/waves';
import type { WindField } from '../physics/wind';
import { type Bay } from '../world/bay';
import { CameraRig } from './cameras';
import { Ocean } from './ocean';
import { QUALITIES, guessQuality, type Quality } from './quality';
import { SKIES, Sky, type SkyPreset } from './sky';
import { buildMarina, buildTerrain, buildVillage } from './terrain';
import { VectorOverlay } from './vectors';
import { Wake, type WakeBoat } from './wake';
import { YachtModel, simpleBoat } from './yacht';
import { Actors } from './actors';

export class Stage {
  readonly renderer: THREE.WebGLRenderer; readonly scene = new THREE.Scene(); readonly q: Quality;
  readonly rig: CameraRig; readonly inset: CameraRig; insetOn = false;
  readonly sky: Sky; readonly ocean: Ocean; readonly wake: Wake; readonly yacht: YachtModel; readonly vectors = new VectorOverlay(); readonly actors: Actors;
  private sun = new THREE.DirectionalLight(0xffffff, 3); private composer: EffectComposer; private bloom: UnrealBloomPass | null = null; private renderPass: RenderPass;
  private insetRT: THREE.WebGLRenderTarget; private insetOut = new OutputPass(); private ox = 0; private oy = 0; private wx = 0; private wy = 0; private w = 1; private h = 1; private scale = 1; private times: number[] = [];
  private preset: SkyPreset = SKIES.afternoon; private wasBaking = false; private windFrom = NaN; private dressed = false; autoScale = true; /** consecutive checks that stayed too slow even at the smallest picture size */ slow = 0;
  /** The graphics driver dropped the picture, or the picture has gone black. */
  onFail: (why: 'lost' | 'black') => void = () => {}; private dead = false;
  get gpu() { const gl = this.renderer.getContext(), e = gl.getExtension('WEBGL_debug_renderer_info'); return String(gl.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? 'unknown'); }
  onProgress: (f: number, what: string) => void = () => {};

  constructor(canvas: HTMLCanvasElement, private bay: Bay, quality?: Quality['name']) {
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false }));
    const name = quality ?? guessQuality(r.getContext() as WebGL2RenderingContext); this.q = { ...QUALITIES[name], mobile: matchMedia('(pointer: coarse)').matches };
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap; r.toneMapping = THREE.ACESFilmicToneMapping; r.info.autoReset = true;
    this.rig = new CameraRig(new THREE.PerspectiveCamera(50, 1, 0.4, 20000)); this.inset = new CameraRig(new THREE.PerspectiveCamera(50, 1.5, 0.4, 20000)); this.inset.set('top'); this.rig.set('chase');
    this.sky = new Sky(r, this.q.sky, this.q.skySteps); this.wake = new Wake(this.q.wake, 128); this.ocean = new Ocean(r, bay, this.sky, this.wake, this.q); this.wake.clear(r, 0, 0);
    this.scene.add(this.sky.dome, this.ocean.mesh, buildTerrain(bay, this.q), buildVillage(bay), buildMarina(bay));
    const ref = { dir: this.sky.sunDir, color: this.sky.sunColor }; this.yacht = new YachtModel(ref); this.actors = new Actors(ref); this.scene.add(this.yacht.group, this.vectors.group, this.actors.group);
    const s = this.sun; s.castShadow = true; s.shadow.mapSize.set(this.q.shadow, this.q.shadow); s.shadow.bias = -0.0004; s.shadow.normalBias = 0.035; const c = s.shadow.camera; c.left = c.bottom = -15; c.right = c.top = 15; c.near = 10; c.far = 130; this.scene.add(s, s.target);
    this.scene.fog = new THREE.FogExp2(0xffffff, 0.0001);
    this.berthed();
    const rt = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, samples: this.q.msaa }); this.composer = new EffectComposer(r, rt); this.renderPass = new RenderPass(this.scene, this.rig.cam); this.composer.addPass(this.renderPass);
    if (this.q.bloom) { this.bloom = new UnrealBloomPass(new THREE.Vector2(16, 16), 0.16, 0.55, 1.35); this.composer.addPass(this.bloom); } this.composer.addPass(new OutputPass());
    if (this.bloom) { const m = this.bloom.materialHighPassFilter, a = 'texture2D( tDiffuse, vUv )'; if (!m.fragmentShader.includes(a)) console.warn('bloom guard not applied'); m.fragmentShader = m.fragmentShader.replace(a, `min( max( ${a}, vec4( 0.0 ) ), vec4( 60.0 ) )`); } // one invalid pixel would otherwise be smeared over the whole picture
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); if (!this.dead) this.onFail('lost'); });
    this.insetRT = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType, samples: this.q.msaa ? 2 : 0 }); this.insetOut.renderToScreen = true;
  }

  private berthed() {
    const ref = { dir: this.sky.sunDir, color: this.sky.sunColor };
    for (const kind of [0, 1] as const) {
      const proto = simpleBoat(kind, ref), list = this.bay.berthed.filter((b) => b.kind === kind); proto.updateMatrixWorld(true);
      proto.traverse((o) => { const m = o as THREE.Mesh; if (!m.isMesh) return; const im = new THREE.InstancedMesh(m.geometry, m.material, list.length), X = new THREE.Matrix4(), C = new THREE.Color(); im.castShadow = im.receiveShadow = true; im.frustumCulled = false;
        list.forEach((b, i) => { const s = b.len / 10.6; X.compose(new THREE.Vector3(b.x, 0, b.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -b.a * DEG), new THREE.Vector3(s, s, s)); im.setMatrixAt(i, X.multiply(m.matrixWorld)); const mat = m.material as THREE.MeshPhysicalMaterial; if (mat.clearcoat) im.setColorAt(i, b.hue < 0.12 ? C.setRGB(0.05, 0.09, 0.17) : b.hue < 0.2 ? C.setRGB(0.3, 0.05, 0.05) : C.setRGB(1, 1, 1)); }); this.scene.add(im); });
    }
  }

  setConditions(sky: SkyPreset, waves: WaveField, windFrom: number) {
    if (windFrom !== this.windFrom) { this.windFrom = windFrom; this.bay.updateShelter(windFrom); this.ocean.uploadMap(); } this.ocean.setSea(waves, windFrom); if (sky === this.preset && this.dressed) return;
    this.dressed = true; this.preset = sky; this.sky.set(sky); this.wasBaking = true;
    const s = this.sky; this.sun.color.copy(s.sunColor).multiplyScalar(1 / Math.max(s.sunColor.r, 1e-3)); this.sun.intensity = s.sunColor.r * 0.95; this.renderer.toneMappingExposure = sky.exposure;
  }

  resize(w: number, h: number) {
    this.w = w; this.h = h; const pr = Math.min(window.devicePixelRatio || 1, this.q.pixelRatio) * this.scale; this.renderer.setPixelRatio(pr); this.renderer.setSize(w, h, false); this.composer.setPixelRatio(pr); this.composer.setSize(w, h); this.rig.cam.aspect = w / h; this.rig.cam.updateProjectionMatrix();
  }
  /** Lower the internal resolution when frames take too long, raise it again when there is room. */
  private govern(dt: number) {
    if (!this.autoScale || dt > 0.5) return; this.times.push(dt); if (this.times.length < 70) return;
    const s = [...this.times].sort((a, b) => a - b), p = s[Math.floor(s.length * 0.7)]; this.times.length = 0; let k = this.scale; if (k <= 0.51 && p > 1 / 28) this.slow++; else this.slow = 0;
    if (p > 1 / 38) k = Math.max(0.5, k * 0.86); else if (p < 1 / 57 && k < 1) k = Math.min(1, k * 1.07); if (Math.abs(k - this.scale) > 0.01) { this.scale = k; this.resize(this.w, this.h); }
  }
  /** Move the subject on screen, as a fraction of the size, so that panels do not cover it. */
  shift(x: number, y: number, now = false) { this.wx = x; this.wy = y; if (now) { this.ox = x; this.oy = y; } }
  get renderScale() { return this.scale; }

  /** Returns false while the sky is still being computed. */
  bakeStep(n = 1) { if (this.sky.ready) { if (this.wasBaking) this.skyDone(); return true; } const f = this.sky.bake(n); this.onProgress(f, 'Rendering the sky'); if (f >= 1) this.skyDone(); return f >= 1; }
  private skyDone() { this.wasBaking = false; this.scene.environment = this.sky.env; this.scene.environmentIntensity = 0.95; const f = this.scene.fog as THREE.FogExp2; f.color.copy(this.sky.horizon).multiplyScalar(0.92); f.density = 0.000085 * (0.6 + this.preset.haze * 0.55); this.ocean.mat.uniforms.uFogP.value.x = f.density * 1.02; }

  frame(dt: number, t: number, b: Yacht, waves: WaveField, wind: WindField, wakeBoats: WakeBoat[], ideal?: number, simDt = dt) {
    const r = this.renderer; this.govern(dt); this.bakeStep(1);
    this.yacht.update(b, t, simDt, ideal); const at = (x: number, z: number) => waves.height(x, z); this.rig.tell = this.inset.tell = this.yacht.tellPoint(1); this.ox += (this.wx - this.ox) * Math.min(1, dt * 5); this.oy += (this.wy - this.oy) * Math.min(1, dt * 5); this.rig.cam.setViewOffset(this.w, this.h, -this.ox * this.w, -this.oy * this.h, this.w, this.h); this.rig.update(b, this.yacht.group, dt, at); this.vectors.update(b, this.yacht.group);
    if (simDt > 0) this.wake.update(r, simDt, b.x, b.z, wakeBoats);
    const s = this.sun; s.target.position.set(b.x, 5.5, b.z); s.position.copy(s.target.position).addScaledVector(this.sky.sunDir, 60);
    const cam = this.rig.cam; this.yacht.helmsman.visible = !this.rig.aboardAft; this.ocean.update(waves, wind, this.wake, cam);
    r.getDrawingBufferSize(this.ocean.mat.uniforms.uRes.value); const flat = this.rig.id === 'top';
    this.ocean.mat.uniforms.uHasRefl.value = this.ocean.reflRT && !flat ? 1 : 0; if (!flat) { const vis = this.vectors.group.visible; this.vectors.group.visible = false; this.ocean.renderReflection(this.scene, cam, [this.ocean.mesh, this.sky.dome], r.domElement.width, r.domElement.height, this.q.reflection); this.vectors.group.visible = vis; }
    this.composer.render(dt); this.lookForBlack(dt);
    if (this.insetOn) this.renderInset(b, dt, at, waves, wind);
  }

  private pbo: WebGLBuffer | null = null; private fence: WebGLSync | null = null; private row = new Uint8Array(0); private lookT = 1; private black = 0;
  /** Now and then fetch one row of the finished picture, without waiting for it, and check that it is not black. */
  private lookForBlack(dt: number) {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (this.fence) {
      const s = gl.clientWaitSync(this.fence, 0, 0); if (s === gl.TIMEOUT_EXPIRED) return; gl.deleteSync(this.fence); this.fence = null; if (s === gl.WAIT_FAILED) return;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.row); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      let n = 0; for (let i = 0; i < this.row.length; i += 4) if (this.row[i] + this.row[i + 1] + this.row[i + 2] === 0) n++;
      this.black = n * 4 > this.row.length * 0.6 ? this.black + 1 : 0; if (this.black >= 2) { this.black = 0; this.onFail('black'); } return;
    }
    if ((this.lookT -= dt) > 0 || !this.sky.ready) return; this.lookT = this.black ? 0.3 : 1.5;
    const w = gl.drawingBufferWidth, y = Math.floor(gl.drawingBufferHeight * 0.55); if (this.row.length !== w * 4) this.row = new Uint8Array(w * 4); this.pbo ??= gl.createBuffer();
    this.renderer.setRenderTarget(null); this.renderer.state.bindFramebuffer(gl.READ_FRAMEBUFFER, null); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pbo); gl.bufferData(gl.PIXEL_PACK_BUFFER, w * 4, gl.STREAM_READ); gl.readPixels(0, y, w, 1, gl.RGBA, gl.UNSIGNED_BYTE, 0); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush();
  }

  private renderInset(b: Yacht, dt: number, at: (x: number, z: number) => number, waves: WaveField, wind: WindField) {
    const r = this.renderer, el = document.getElementById('inset'); if (!el) return; const a = el.getBoundingClientRect(), c = r.domElement.getBoundingClientRect(); if (a.width < 20) return;
    this.inset.cam.aspect = a.width / a.height; this.inset.cam.updateProjectionMatrix(); this.inset.update(b, this.yacht.group, dt, at); this.yacht.helmsman.visible = !this.inset.aboardAft;
    const u = this.ocean.mat.uniforms; u.uHasRefl.value = 0; u.uCenter.value.set(this.inset.cam.position.x, 0, this.inset.cam.position.z);
    const k = Math.min(r.getPixelRatio(), 1.5), iw = Math.round(a.width * k), ih = Math.round(a.height * k); if (this.insetRT.width !== iw || this.insetRT.height !== ih) this.insetRT.setSize(iw, ih);
    r.setRenderTarget(this.insetRT); r.clear(); r.render(this.scene, this.inset.cam); r.setRenderTarget(null);
    r.setScissorTest(true); const x = a.left - c.left, y = c.bottom - a.bottom; r.setViewport(x, y, a.width, a.height); r.setScissor(x, y, a.width, a.height); this.insetOut.render(r, this.insetRT, this.insetRT, dt, false);
    r.setScissorTest(false); r.setViewport(0, 0, this.w, this.h); this.yacht.helmsman.visible = true; void waves; void wind;
  }
  /** No-go sector painted on the water: wind direction in degrees, opacity 0..1. */
  zone(b: Yacht, opacity: number) { const u = this.ocean.mat.uniforms, a = b.twd * DEG; u.uBoatP.value.set(b.x, b.z); u.uZone.value.set(Math.sin(a), -Math.cos(a), Math.cos(40 * DEG), opacity); }
  dispose() { this.dead = true; this.composer.dispose(); this.renderer.dispose(); this.renderer.forceContextLoss(); }
  recentre(x: number, z: number) { this.wake.clear(this.renderer, x, z); }
}
