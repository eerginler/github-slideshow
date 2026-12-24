import { DEG, KN, clamp, wrap360, wrapPi } from './physics/math';
import { Yacht } from './physics/boat';
import type { Bay } from './world/bay';
import { MARINA } from './world/bay';
import { Stage } from './render/scene';
import { SKIES } from './render/sky';
import { CAMERAS, type CamId } from './render/cameras';
import { LEVELS, type Quality } from './render/quality';
import { FAIR, Sim, type Conditions } from './sim';
import { LESSONS, Run, score, type Lesson } from './lessons/lessons';
import type { Mistake } from './lessons/mistakes';
import { Audio } from './audio/audio';
import { Hud } from './ui/hud';
import { Chart } from './ui/chart';
import { h, store } from './ui/dom';
import { Screens } from './ui/screens';

export interface Settings { quality: 'auto' | Quality['name']; coach: boolean; pause: boolean; centre: boolean; volume: number; muted: boolean; wind: boolean; forces: boolean; zone: boolean }
export interface Best { score: number; stars: number; quiz: number }
export interface Replay { t: number; sel: number; speed: number; playing: boolean; from: number; to: number; back: () => void }
type Mode = 'menu' | 'brief' | 'sail' | 'debrief';

export class App {
  readonly sim: Sim; stage!: Stage; readonly audio = new Audio(); readonly hud: Hud; readonly chart: Chart; readonly screens: Screens; readonly ghost: Yacht;
  mode: Mode = 'menu'; run: Run | null = null; free = false; paused = false; replaying: Replay | null = null; insetMode: 'map' | 'off' | CamId = 'map'; wheelDrag = false;
  set: Settings = { quality: 'auto', coach: true, pause: true, centre: true, volume: 0.7, muted: false, wind: false, forces: false, zone: false, ...store.get<Partial<Settings>>('settings', {}) };
  best: Record<string, Best> = store.get('best', {}); freeCond: Conditions = { ...FAIR, ...store.get<Partial<Conditions>>('free', {}) }; traffic = false;
  private keys = new Set<string>(); private last = 0; private px = 0; private pz = 0; private explained = new Set<string>(); private camBefore: CamId = 'chase'; private waveNow = 0; private demoT = 0; private zoneA = 0; fps = 60; loops = 0;

  constructor(readonly bay: Bay, readonly root: HTMLElement) {
    this.sim = new Sim(bay); this.ghost = new Yacht(this.sim.env); this.chart = new Chart(bay); this.hud = new Hud(this, this.chart); this.screens = new Screens(this); root.append(this.hud.el, this.screens.el);
    this.sim.onConditions = () => this.dress(); this.sim.onSay = (t) => this.hud.say(t); this.sim.watch.onMistake = (m, first) => this.mistake(m, first); this.makeStage(); this.input();
    addEventListener('resize', () => this.resize()); document.addEventListener('visibilitychange', () => { if (document.hidden && this.live && !this.loops) this.pauseMenu(); this.last = 0; });
  }
  // ---- stage
  makeStage() {
    const old = document.getElementById('sea') as HTMLCanvasElement, c = document.createElement('canvas'); c.id = 'sea'; c.setAttribute('aria-label', '3D view of the yacht'); old.replaceWith(c); this.stage?.dispose(); this.stage = new Stage(c, this.bay, this.set.quality === 'auto' ? store.get<Quality['name'] | undefined>('level', undefined) : this.set.quality); this.stage.onFail = (w) => this.failed(w); this.pointer(c); this.resize(); this.dress(); this.stage.rig.set('chase'); this.options();
  }
  private dress() { this.stage?.setConditions(SKIES[this.sim.cond.sky] ?? SKIES.afternoon, this.sim.waves, this.sim.cond.dir); }
  private resize() { this.stage.resize(innerWidth, innerHeight); this.frameUp(true); }
  /** Keep the yacht clear of whatever panel is open. */
  frameUp(now = false) { const w = innerWidth, sm = w < 760; if (this.mode === 'menu') this.stage.shift(sm ? 0 : 250 / w, sm ? -0.32 : 0, now); else if (this.mode === 'brief') this.stage.shift(sm ? 0 : Math.min(390 / w, 0.5), 0, now); else this.stage.shift(0, sm && innerHeight > w ? -0.17 : innerHeight < 520 ? -0.05 : -0.085, now); }
  private options() { this.stage.vectors.wind = this.set.wind; this.stage.vectors.forces = this.set.forces; this.audio.volume = this.set.muted ? 0 : this.set.volume; this.sim.selfCentre = this.set.centre; }
  option<K extends keyof Settings>(k: K, v: Settings[K]) { this.set[k] = v; store.set('settings', this.set); if (k === 'quality') { store.set('level', undefined); void this.rebuild(null, 'Changing the graphics'); } this.options(); }

  // ---- state
  get live() { return this.mode === 'sail' && !this.paused && !this.replaying; }
  /** Hints and green marks are on, unless this step asks for something that is normally wrong. */
  get coaching() { return this.set.coach && this.live && !this.run?.prompt && !this.run?.step.quiet; }
  get shown() { return this.replaying ? this.ghost : this.sim.boat; }
  menu() {
    this.run = null; this.free = false; this.paused = false; this.endReplay(); this.mode = 'menu'; const s = this.sim; s.clear(); s.setConditions({ ...FAIR, wind: 12, sky: 'afternoon' }); s.place(-120, 220, 78, 5.5); s.autoMain = s.autoJib = true; s.holdHeading = 78 * DEG; this.demoT = 0; s.watch.onMistake = () => {}; this.jump(); this.camera('chase'); this.stage.rig.yaw = 0.95; this.hud.el.hidden = true; this.setInset('off'); this.screens.menu(); this.frameUp(true);
  }
  brief(l: Lesson) { this.free = false; this.endReplay(); this.mode = 'brief'; this.run = new Run(l, this.sim); this.wire(this.run); this.hud.el.hidden = true; this.setInset('off'); this.run.lesson.setup(this.sim, this.run); this.hud.layout(l.kit ?? ['sails'], false); this.camera('chase'); this.jump(); this.screens.brief(l); this.frameUp(true); }
  private wire(r: Run) { r.onStep = () => { if (this.mode !== 'sail') return; this.hud.drawStep(); if (r.i > 0) this.audio.good(); if (r.step.cam) this.camera(r.step.cam); }; r.onSay = (t, tone) => { this.hud.say(t, tone ?? ''); if (tone === 'bad') this.audio.bad(); else if (tone === 'good') this.audio.good(); }; r.onDone = () => this.finish(); }
  /** Begin (or repeat) the lesson that was briefed. */
  start() {
    const l = this.run!.lesson; this.audio.start(); this.endReplay(); this.run = new Run(l, this.sim); this.wire(this.run); this.mode = 'sail'; this.paused = false; this.explained.clear(); this.sim.watch.onMistake = (m, f) => this.mistake(m, f); this.hud.clearToasts(); this.hud.el.hidden = false; this.screens.hide(); this.setInset(innerWidth < 760 ? 'off' : 'map'); this.run.begin(); this.sim.restartClock(); this.frameUp(); this.jump();
  }
  freeSail() {
    this.audio.start(); this.endReplay(); this.run = null; this.free = true; this.mode = 'sail'; this.paused = false; this.explained.clear(); const s = this.sim, c = this.freeCond; s.clear(); s.setConditions(c); s.watch.onMistake = (m, f) => this.mistake(m, f); if (c.wind >= 18) { s.boat.c.reef = c.wind >= 25 ? 2 : 1; s.boat.c.jibUnfurl = c.wind >= 25 ? 0.5 : 0.75; } s.place(0, 150, wrap360(c.dir + 90), 4); if (this.traffic) this.addTraffic(); this.hud.layout(['sails', 'engine'], true); this.hud.clearToasts(); this.hud.el.hidden = false; this.hud.drawStep(); this.screens.hide(); this.setInset(innerWidth < 760 ? 'off' : 'map'); this.camera('chase'); this.frameUp(); this.jump(); if (s.boat.c.reef) this.hud.say(`You start with reef ${s.boat.c.reef} and a part-rolled genoa for this wind.`);
  }
  /** Change the weather under way without moving the yacht. */
  applyFree() { store.set('free', this.freeCond); if (this.free && this.mode === 'sail') { this.sim.setConditions(this.freeCond); this.sim.vessels.length = 0; this.sim.env.obstacles = this.sim.env.obstacles.filter((o) => o.kind !== 'vessel'); if (this.traffic) this.addTraffic(); } }
  private addTraffic() { const s = this.sim; for (const [k, x, z, h, v] of [['sail', 420, 300, 285, 5], ['sail', -430, 60, 100, 4.6], ['motor', 250, -420, 200, 8], ['motor', -200, 620, 60, 7]] as const) s.addVessel(k, x, z, h, v).roam = 0; }
  private jump() { const b = this.sim.boat; this.px = b.x; this.pz = b.z; this.stage.recentre(b.x, b.z); this.stage.rig.snap(); this.stage.inset.snap(); }
  private finish() {
    const r = this.run!, sc = score(this.sim, r), old = this.best[r.lesson.id]; this.best[r.lesson.id] = { score: Math.max(sc.value, old?.score ?? 0), stars: Math.max(sc.stars, old?.stars ?? 0), quiz: old?.quiz ?? -1 }; store.set('best', this.best); this.audio.good(); this.debrief();
  }
  debrief() { this.endReplay(); this.mode = 'debrief'; this.paused = false; this.hud.el.hidden = true; this.setInset('off'); this.stage.rig.set('chase'); this.screens.debrief(); }
  quizDone(id: string, right: number) { const b = this.best[id]; if (b) { b.quiz = Math.max(b.quiz, right); store.set('best', this.best); } }

  // ---- mistakes
  private mistake(m: Mistake, first: boolean) {
    const n = this.sim.watch.list.length; if (m.info.id === 'gybe') this.audio.slam(); else if (m.info.id === 'collision') this.audio.bump(); else this.audio.bad();
    const fresh = first && !this.explained.has(m.info.id); if (fresh && this.set.pause && m.info.severity >= 2) { this.explain(n - 1); return; } this.hud.toast(n, m.info.title, m.info.fix.split('. ')[0].replace(/\.?$/, '.'), m.info.severity, () => this.explain(n - 1));
  }
  explain(i: number) { const m = this.sim.watch.list[i]; if (!m) return; this.explained.add(m.info.id); this.paused = true; this.screens.mistake(i); }
  resume() { this.paused = false; this.screens.hide(); this.last = 0; }

  // ---- replay
  replay(i: number, back: () => void) {
    const s = this.sim, F = s.frames; if (F.length < 3) return; const m = s.watch.list[i], end = F[F.length - 1].t, start = F[0].t; this.camBefore = this.stage.rig.id; this.waveNow = s.waves.time;
    this.replaying = { t: m ? clamp(m.t - 11, start, end) : start, sel: m ? i : -1, speed: 1, playing: true, from: start, to: end, back }; this.hud.el.hidden = false; this.hud.el.classList.add('replay'); this.setInset(innerWidth < 760 ? 'off' : 'map'); this.camera(m ? m.info.cam : 'drone'); s.replayInto(this.ghost, this.replaying.t); this.stage.recentre(this.ghost.x, this.ghost.z); this.stage.rig.snap(); this.frameUp(true); this.screens.replay();
  }
  seek(t: number, sel?: number) { const r = this.replaying; if (!r) return; r.t = clamp(t, r.from, r.to); if (sel !== undefined) r.sel = sel; this.sim.replayInto(this.ghost, r.t); this.stage.recentre(this.ghost.x, this.ghost.z); this.stage.rig.snap(); this.stage.inset.snap(); }
  endReplay(call = false) { const r = this.replaying; if (!r) return; this.replaying = null; this.sim.waves.time = this.waveNow; this.hud.el.classList.remove('replay'); this.stage.actors.endReplay(); this.camera(this.camBefore); this.jump(); if (call) r.back(); }

  // ---- crew and helm actions, shared by keys and buttons
  act(f: () => void) { if (this.live) f(); }
  toggleHold() { this.act(() => { const s = this.sim; s.holdHeading = s.holdHeading === null ? s.boat.heading : null; s.pilot.reset(); if (s.holdHeading === null) s.boat.c.helm = 0; }); }
  tackJib() { this.act(() => this.sim.tackJib()); }
  toggleAuto() { this.act(() => { const s = this.sim, on = !(s.autoMain && s.autoJib); s.autoMain = s.autoJib = on; this.hud.say(on ? 'The crew trims both sails.' : 'You trim the sails.'); }); }
  private flyAuto = false;
  letFly() { this.act(() => { const s = this.sim, b = s.boat, out = b.c.mainsheet > 0.85 && b.c.jibsheet > 0.85; if (out) { s.autoMain = s.autoJib = this.flyAuto; if (!this.flyAuto) { b.c.mainsheet = b.sheetForMain(s.ideal.main); b.c.jibsheet = b.sheetForJib(s.ideal.jib); } } else { this.flyAuto = s.autoMain && s.autoJib; s.autoMain = s.autoJib = false; b.c.mainsheet = b.c.jibsheet = 1; } }); }
  reef(n: 0 | 1 | 2) { this.act(() => this.sim.reef(n)); }
  engine() { this.act(() => { const c = this.sim.boat.c; c.engineOn = !c.engineOn; if (!c.engineOn) c.throttle = 0; }); }
  fenders() { this.act(() => { this.sim.fenders = !this.sim.fenders; }); }
  lines() { this.act(() => { const s = this.sim; if (s.lines) { s.castOff(); this.hud.say('Lines are off.'); return; } const e = s.makeFast(); if (e) this.hud.say(e, 'bad'); else this.audio.good(); }); }
  ring() { this.act(() => { const m = this.sim.mob; if (m.active && !m.recovered) this.sim.throwRing(); else if (this.free) { this.sim.overboard(); this.audio.bad(); this.hud.say('Man overboard! Throw the lifebuoy, then sail back and stop beside them.', 'bad'); } }); }
  mute() { this.option('muted', !this.set.muted); this.hud.say(this.set.muted ? 'Sound off.' : 'Sound on.'); }
  fullscreen() { const d = document as any; try { if (d.fullscreenElement) void d.exitFullscreen(); else void document.documentElement.requestFullscreen?.()?.catch(() => this.hud.say('Full screen is not available here.')); } catch { this.hud.say('Full screen is not available here.'); } }
  camera(id: CamId) { this.stage.rig.set(id); this.hud.showCam(id); if (this.insetMode === id) this.setInset('map'); }
  setInset(m: 'map' | 'off' | CamId) { this.insetMode = m; this.stage.insetOn = m !== 'map' && m !== 'off'; if (m !== 'map' && m !== 'off') this.stage.inset.set(m); this.hud.inset(m); }
  nextInset() { const L: ('map' | 'off' | CamId)[] = ['map', ...(['top', 'trim', 'chase', 'helm', 'masthead', 'water', 'drone'] as CamId[]).filter((c) => c !== this.stage.rig.id), 'off'], i = L.indexOf(this.insetMode); this.setInset(L[(i + 1) % L.length]); }
  pauseMenu() { if (this.mode !== 'sail' || this.replaying) return; this.paused = true; this.screens.pause(); }
  help() { if (this.mode === 'sail') this.paused = true; this.screens.help(); }

  // ---- input
  private input() {
    const down = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return; const k = e.key.length === 1 ? e.key.toLowerCase() : e.key; if (this.replaying) { if (k === ' ') { this.replaying.playing = !this.replaying.playing; e.preventDefault(); } else if (k === 'Escape') this.endReplay(true); else if (/^[1-8]$/.test(k)) this.camera(CAMERAS[+k - 1].id); return; }
      if (this.mode !== 'sail') return; if (this.paused) { if ((k === 'Escape' || k === 'p') && this.screens.closable) this.resume(); return; }
      const held = ['a', 'd', 'w', 's', 'q', 'e', 'z', 'x', 'v', 'b', 'n', 'j', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']; if (held.includes(k)) { this.keys.add(k); e.preventDefault(); return; } if (e.repeat) return;
      const one: Record<string, () => void> = { t: () => this.tackJib(), h: () => this.toggleHold(), g: () => this.letFly(), y: () => this.toggleAuto(), r: () => this.reef(((this.sim.boat.c.reef + 1) % 3) as 0 | 1 | 2), f: () => this.fenders(), l: () => this.lines(), o: () => this.ring(), i: () => this.engine(), k: () => (this.sim.boat.c.throttle = 0), m: () => this.nextInset(), p: () => this.pauseMenu(), Escape: () => this.pauseMenu(), F1: () => this.help(), '?': () => this.help(), c: () => this.camera(CAMERAS[(CAMERAS.findIndex((q) => q.id === this.stage.rig.id) + 1) % CAMERAS.length].id), ' ': () => { this.sim.holdHeading = null; this.sim.boat.c.helm = 0; } };
      if (/^[1-8]$/.test(k)) this.camera(CAMERAS[+k - 1].id); else if (one[k]) { one[k](); e.preventDefault(); }
    };
    addEventListener('keydown', down); addEventListener('keyup', (e) => this.keys.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key)); addEventListener('blur', () => this.keys.clear());
  }
  private pointer(c: HTMLCanvasElement) {
    const P = new Map<number, [number, number]>(); let pinch = 0; c.style.touchAction = 'none';
    c.onpointerdown = (e) => { P.set(e.pointerId, [e.clientX, e.clientY]); try { c.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ } }; c.onpointerup = c.onpointercancel = (e) => { P.delete(e.pointerId); pinch = 0; };
    c.onpointermove = (e) => { const o = P.get(e.pointerId); if (!o) return; const dx = e.clientX - o[0], dy = e.clientY - o[1]; P.set(e.pointerId, [e.clientX, e.clientY]); if (P.size === 2) { const [a, b] = [...P.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) this.stage.rig.wheel((pinch - d) * 4); pinch = d; } else this.stage.rig.drag(dx, dy); };
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.stage.rig.wheel(clamp(e.deltaY, -240, 240)); }, { passive: false });
  }
  private held(dt: number) {
    const K = this.keys, on = (...k: string[]) => k.some((q) => K.has(q)), s = this.sim, c = s.boat.c; s.selfCentre = this.set.centre && !this.wheelDrag; s.helmInput = (on('d', 'ArrowRight') ? 1 : 0) - (on('a', 'ArrowLeft') ? 1 : 0);
    const mv = (k: 'mainsheet' | 'jibsheet' | 'traveller' | 'vang' | 'throttle', d: number, r: number, lo = 0) => { if (d) c[k] = clamp(c[k] + d * r * dt, lo, 1); }; const m = (on('s', 'ArrowDown') ? 1 : 0) - (on('w', 'ArrowUp') ? 1 : 0); if (m) { s.autoMain = false; mv('mainsheet', m, m > 0 ? 0.45 : 0.28); } const j = (on('q') ? 1 : 0) - (on('e') ? 1 : 0); if (j) { s.autoJib = false; mv('jibsheet', j, j > 0 ? 0.45 : 0.28); }
    mv('traveller', (on('x') ? 1 : 0) - (on('z') ? 1 : 0), 0.8, -1); mv('vang', (on('b') ? 1 : 0) - (on('v') ? 1 : 0), 0.5); mv('throttle', (on('j') ? 1 : 0) - (on('n') ? 1 : 0), 0.7, -1);
  }

  // ---- frame
  /** Advance simulation time by dt in fixed-size slices, then draw once. */
  frame = (now: number) => { requestAnimationFrame(this.frame); if (this.loops || this.busy) { this.last = 0; return; } const dt = this.last ? clamp((now - this.last) / 1000, 0, 0.1) : 1 / 60; this.last = now; this.fps += (1 / Math.max(dt, 0.001) - this.fps) * 0.05; this.tick(dt); this.draw(dt); };
  private simDt = 0;
  tick(dt: number) {
    const s = this.sim; this.simDt = 0; const run = this.live && !this.run?.prompt, demo = this.mode === 'menu';
    if (this.replaying) { const r = this.replaying; if (r.playing) { r.t += dt * r.speed; this.simDt = dt; if (r.t >= r.to) { r.t = r.to; r.playing = false; } } s.replayInto(this.ghost, r.t); return; }
    if (!run && !demo) return; if (demo) { this.demoT += dt; if (this.demoT > 95) { this.demoT = 0; s.holdHeading = wrapPi(-s.holdHeading!); } if (Math.abs(s.boat.x) > 700) s.holdHeading = (s.boat.x > 0 ? -78 : 78) * DEG; }
    const n = Math.max(1, Math.ceil(dt * 60 - 0.05)), h = dt / n; for (let i = 0; i < n; i++) { if (run) this.held(h); s.step(h); if (demo) s.frames.length = 0; if (this.run && run) { this.run.tick(h); if (this.mode !== 'sail' || this.paused || this.run.prompt) break; } this.simDt += h; }
    if (Math.abs(s.boat.x - this.px) + Math.abs(s.boat.z - this.pz) > 25) this.jump(); this.px = s.boat.x; this.pz = s.boat.z;
  }
  /** Step down when even the smallest picture is too slow. */
  private slowCheck() {
    const st = this.stage; if (st.slow < 2) return; st.slow = 0; const i = LEVELS.indexOf(st.q.name); if (i === 0) return;
    if (this.set.quality === 'auto') void this.rebuild(LEVELS[i - 1], 'Choosing lighter graphics for this computer'); else if (!this.warned) { this.warned = true; this.hud.say('This computer is struggling with the picture. Choose a lower graphics setting under Pause, Settings.'); }
  }
  private warned = false; private busy = false; /** times the picture had to be restarted, shown in the settings */ fails = 0; lastFail = '';
  /** The picture was lost or went black: start it again, one level lighter, and carry on where the student was. */
  private failed(why: 'lost' | 'black') {
    if (this.busy) return; this.fails++; this.lastFail = why === 'lost' ? 'the graphics driver stopped' : 'the picture went black'; const next = LEVELS[Math.max(0, LEVELS.indexOf(this.stage.q.name) - 1)]; this.set.quality = 'auto'; store.set('settings', this.set);
    if (this.fails > 5) this.veil('The picture keeps failing on this computer. Update the graphics driver, close other programs, or try another browser.', true); else void this.rebuild(next, why === 'lost' ? 'The graphics driver stopped. Restarting with lighter graphics' : 'The picture was lost. Restarting with lighter graphics');
  }
  private veilEl: HTMLElement | null = null;
  private veil(text: string | null, reload = false) { this.veilEl?.remove(); this.veilEl = null; if (text === null) return; this.busy = true; this.veilEl = h('div.veil', { role: 'status' }, h('p', {}, text), reload ? h('button.main', { type: 'button', onclick: () => location.reload() }, 'Reload') : null); this.root.append(this.veilEl); }
  /** Replace the 3D view while everything else, the exercise included, waits. */
  async rebuild(level: Quality['name'] | null, text: string) {
    if (this.busy) return; const cam = this.stage.rig.id, yaw = this.stage.rig.yaw, wait = (ms: number) => new Promise((r) => setTimeout(r, ms)); if (level) store.set('level', level); this.veil(text);
    for (let n = 0; ; n++) { await wait(n ? 2500 : 150); try { this.makeStage(); break; } catch (e) { console.warn(e); if (n >= 2) { this.veil('The graphics driver is not answering. Reload the page, or restart the browser.', true); return; } } }
    while (!this.stage.bakeStep(1)) await wait(0); this.camera(cam); this.stage.rig.yaw = yaw; this.frameUp(true); this.jump(); this.last = 0; this.veil(null); this.busy = false;
  }
  draw(dt: number) {
    this.slowCheck(); const s = this.sim, st = this.stage, b = this.shown, own = { x: b.x, z: b.z, heading: b.heading, speed: b.u, length: 10.4, beam: 3.3, churn: Math.max(0, b.prop) * (this.replaying ? 0 : 1) }; const at = (x: number, z: number) => s.waves.height(x, z);
    if (this.replaying) { const w = s.replayWorld(this.replaying.t); s.waves.time = w.wave; st.actors.update(s, dt, at, b); st.actors.replay(w, at, b); } else st.actors.update(s, dt, at, b);
    st.yacht.fendersOut = s.fenders; this.zoneA += ((this.set.zone || (this.run?.zone && this.mode === 'sail') ? 1 : 0) - this.zoneA) * Math.min(1, dt * 3); if (!this.replaying) st.zone(b, this.zoneA); else st.zone(b, 0);
    if (this.mode === 'menu' || this.mode === 'brief') st.rig.yaw += dt * 0.012; const id = s.ideal, hint = this.coaching && !s.autoMain && b.c.mainHoist > 0.5 ? id.lee * id.main : undefined;
    st.frame(dt, s.waves.time, b, s.waves, s.wind, this.replaying ? [own] : [own, ...st.actors.wakes()], hint, this.simDt); this.audio.update(b, dt, this.live || (!!this.replaying && this.replaying.playing)); if (!this.hud.el.hidden) this.hud.update(dt); this.screens.update();
  }
  results() { const s = this.sim, r = this.run; return { score: r ? score(s, r) : null, time: s.time, dist: s.stats.dist / 1852, maxHeel: s.stats.maxHeel / DEG, trim: s.stats.effN > 5 ? s.stats.effSum / s.stats.effN : null, tacks: s.stats.tacks, gybes: s.stats.gybes, avg: s.time > 1 ? s.stats.dist / s.time / KN : 0 }; }
  nextLesson(id: string) { return LESSONS[LESSONS.findIndex((l) => l.id === id) + 1] ?? null; }
}
void MARINA;
