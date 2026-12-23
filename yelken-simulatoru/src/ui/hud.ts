import { DEG, KN, clamp, wrap360 } from '../physics/math';
import { YACHT } from '../physics/boat';
import { CAMERAS, type CamId } from '../render/cameras';
import { coach } from '../lessons/mistakes';
import type { App } from '../app';
import { h } from './dom';
import { Slider, button, iconButton, segment } from './widgets';
import type { Chart } from './chart';

const SVG = 'http://www.w3.org/2000/svg';
const S = (t: string, a: Record<string, string | number>, ...k: (Node | string)[]) => { const e = document.createElementNS(SVG, t); for (const [n, v] of Object.entries(a)) e.setAttribute(n, String(v)); e.append(...k); return e as SVGElement; };

/** Everything on screen while sailing. */
export class Hud {
  readonly el: HTMLElement; private num: Record<string, HTMLElement> = {}; private sliders: Slider[] = []; private segs: { refresh(): void }[] = []; private t = 0; private dial!: { rose: SVGElement; zone: SVGElement; tw: SVGElement; aw: SVGElement; boom: SVGElement; jib: SVGElement; ghost: SVGElement; rud: SVGElement; hdg: SVGElement };
  readonly step = h('section.step', { 'aria-live': 'polite' }); private coachEl = h('p.coach'); private toastBox = h('div.toasts', { 'aria-live': 'assertive' }); private actions = h('div.actions'); private actKey = ''; private camBtns = new Map<CamId, HTMLElement>(); readonly insetBox = h('div.inset'); private mapEl = h('canvas', { role: 'img', 'aria-label': 'Chart of the bay with your position and track' }) as HTMLCanvasElement; private insetTitle = h('span'); private more = false; private moreBox = h('div.more'); private sails = h('div.panel.sails'); private engine = h('div.panel.engine'); private helm!: HTMLElement; private power!: HTMLElement; private holdBtn!: HTMLButtonElement; private flyBtn!: HTMLButtonElement; private engBtn!: HTMLButtonElement; private autoBtn: HTMLButtonElement; private mapZoom = 1; private camHint = h('p.camhint'); private shows = h('div.shows'); private hintT = 0; private stepKey = ''; private bar!: HTMLElement; private note!: HTMLElement; private noteT = 0;
  constructor(private app: App, private chart: Chart) {
    const s = app.sim, c = () => s.boat.c, a = app;
    const sl = (o: ConstructorParameters<typeof Slider>[0]) => { const x = new Slider(o); this.sliders.push(x); return x.el; };
    const pc = (v: number) => `${Math.round(v * 100)}%`, coachOn = () => a.coaching;
    // ---- instruments
    const cell = (id: string, label: string, unit: string) => h('div.cell', {}, h('span', {}, label), h('p', {}, (this.num[id] = h('b', {}, '0')), h('small', {}, unit)));
    const dash = h('div.panel.dash', { 'data-ctl': 'dial' }, h('div.cells', {}, cell('stw', 'Speed', 'kn'), cell('hdg', 'Heading', '°'), cell('heel', 'Heel', '°')), this.buildDial(), h('div.cells.r', {}, cell('tws', 'True wind', 'kn'), cell('aws', 'Apparent', 'kn'), cell('dep', 'Depth', 'm')));
    // ---- wheel
    this.holdBtn = button('small', 'Hold course', () => a.toggleHold(), undefined, 'H');
    const wheel = h('div.panel.wheel', {}, sl({ id: 'wheel', label: 'Wheel', min: -1, max: 1, centre: true, ends: ['Port', 'Starboard'], keys: 'A D', get: () => c().helm, set: (v) => { s.holdHeading = null; a.wheelDrag = true; c().helm = v; }, release: () => (a.wheelDrag = false), text: () => { const r = Math.round(s.boat.rudder / DEG); return r === 0 ? 'Rudder amidships' : `Rudder ${Math.abs(r)}° ${r > 0 ? 'stbd' : 'port'}`; } }), h('div.row', {}, this.holdBtn, button('small', 'Centre', () => { s.holdHeading = null; c().helm = 0; }, undefined, 'Space')));
    // ---- sails
    this.flyBtn = button('small', 'Let fly', () => a.letFly(), undefined, 'G'); this.flyBtn.dataset.ctl = 'fly'; const tack = button('small', 'Tack genoa', () => a.tackJib(), undefined, 'T'); tack.dataset.ctl = 'tackjib'; this.autoBtn = button('small', 'Crew trims', () => a.toggleAuto(), undefined, 'Y');
    const moreBtn = button('small.fold', 'More', () => { this.openMore(!this.more); }); moreBtn.setAttribute('aria-expanded', 'false'); this.moreBtn = moreBtn;
    const reef = segment('reef', 'Mainsail', [[0, 'Full'], [1, 'Reef 1'], [2, 'Reef 2']], () => (s.reefing ? s.reefing.to : c().reef), (v) => a.reef(v)); this.segs.push(reef);
    this.moreBox.append(reef.el, sl({ id: 'furl', label: 'Genoa unrolled', min: 0, max: 1, ends: ['Furled', 'Full'], get: () => c().jibUnfurl, set: (v) => (c().jibUnfurl = v), text: pc }), sl({ id: 'traveller', label: 'Traveller', min: -1, max: 1, centre: true, ends: ['Leeward', 'Windward'], keys: 'Z X', get: () => c().traveller, set: (v) => (c().traveller = v), text: (v) => (Math.abs(v) < 0.05 ? 'Centred' : pc(Math.abs(v))) }), sl({ id: 'vang', label: 'Vang', min: 0, max: 1, ends: ['Loose', 'Tight'], keys: 'V B', get: () => c().vang, set: (v) => (c().vang = v), text: pc }), h('div.row', {}, button('small', 'Hoist main', () => a.act(() => s.hoist(true))), button('small', 'Lower main', () => a.act(() => s.hoist(false))))); this.moreBox.hidden = true;
    this.sails.append(sl({ id: 'main', label: 'Mainsheet', min: 0, max: 1, ends: ['Hauled in', 'Eased'], keys: 'W S', get: () => c().mainsheet, set: (v) => { s.autoMain = false; c().mainsheet = v; }, ideal: () => (coachOn() && !s.autoMain && c().mainHoist > 0.5 ? s.boat.sheetForMain(s.ideal.main) : null), text: () => (s.autoMain ? 'Crew' : `Boom ${Math.round(Math.abs(s.boat.main.angle / DEG))}°`) }), sl({ id: 'jib', label: 'Genoa sheet', min: 0, max: 1, ends: ['Hauled in', 'Eased'], keys: 'E Q', get: () => c().jibsheet, set: (v) => { s.autoJib = false; c().jibsheet = v; }, ideal: () => (coachOn() && !s.autoJib && c().jibUnfurl > 0.4 ? s.boat.sheetForJib(s.ideal.jib) : null), text: () => (s.autoJib ? 'Crew' : pc(c().jibsheet)) }), h('div.row', {}, tack, this.flyBtn, this.autoBtn, moreBtn), this.moreBox);
    // ---- engine
    this.engBtn = button('small', 'Start engine', () => a.engine(), undefined, 'I'); this.engine.append(sl({ id: 'engine', label: 'Throttle', min: -1, max: 1, centre: true, ends: ['Astern', 'Ahead'], keys: 'N J', get: () => c().throttle, set: (v) => (c().throttle = Math.abs(v) < 0.09 ? 0 : v), text: (v) => (Math.abs(v) < 0.03 ? 'Neutral' : `${v > 0 ? 'Ahead' : 'Astern'} ${Math.round(Math.abs(v) * 100)}%`) }), h('div.row', {}, this.engBtn, button('small', 'Neutral', () => (c().throttle = 0), undefined, 'K')));
    // ---- cameras
    const cams = h('div.cams', { role: 'group', 'aria-label': 'Camera' }, ...CAMERAS.map((q, i) => { const b = h('button', { type: 'button', title: `${q.hint} (${i + 1})`, onclick: () => { a.camera(q.id); b.blur(); } }, q.name); this.camBtns.set(q.id, b); return b; }));
    this.insetBox.append(h('div.bar', {}, this.insetTitle, iconButton('Zoom chart out', 'minus', () => (this.mapZoom = clamp(this.mapZoom * 1.4, 0.4, 6))), iconButton('Zoom chart in', 'plus', () => (this.mapZoom = clamp(this.mapZoom / 1.4, 0.4, 6))), iconButton('Next view for this window', 'next', () => a.nextInset(), 'M')), h('div.view', { id: 'inset' }, this.mapEl));
    const show = (k: 'wind' | 'forces' | 'zone', t: string) => { const b = h('button', { type: 'button', 'aria-pressed': String(a.set[k]), onclick: () => { a.option(k, !a.set[k]); b.setAttribute('aria-pressed', String(a.set[k])); b.blur(); } }, t); return b; };
    this.shows.append(h('span', {}, 'Show'), show('wind', 'Wind triangle'), show('forces', 'Forces'), show('zone', 'No-go zone'));
    const top = h('div.topbar', {}, iconButton('Pause and menu', 'pause', () => a.pauseMenu(), 'P'), iconButton('Keys and help', 'help', () => a.help(), 'F1'), iconButton('Sound', 'sound', () => a.mute()), iconButton('Full screen', 'full', () => a.fullscreen()));
    this.el = h('div.hud', { hidden: true }, h('div.left', {}, this.step, this.coachEl, this.toastBox), h('div.right', {}, top, cams, this.camHint, this.insetBox, this.shows), h('div.bottom', {}, this.actions, h('div.deck', {}, (this.helm = h('div.power', {}, wheel)), dash, (this.power = h('div.power', {}, this.sails)))));
  }
  private moreBtn!: HTMLButtonElement;
  private buildDial() {
    const ring = S('g', {}); for (let i = 0; i < 72; i++) { const m = i % 6 === 0; ring.append(S('line', { x1: 0, y1: -88, x2: 0, y2: m ? -79 : -84, transform: `rotate(${i * 5})`, stroke: '#0b2b33', 'stroke-width': m ? 2 : 1, opacity: m ? 0.9 : 0.4 })); } for (const d of [30, 60, 90, 120, 150]) for (const s of [-1, 1]) { const a = d * s * DEG; ring.append(S('text', { x: Math.sin(a) * 68, y: -Math.cos(a) * 68 + 4, class: 'n' }, String(d))); }
    const rose = S('g', {}), zone = S('path', { d: sector(40, 88), fill: '#c8102e', opacity: 0.2 }), tw = S('g', {}, S('path', { d: 'M0-76L8-93H-8Z', fill: '#1c6fd6' }), S('text', { x: 0, y: -97, class: 'k', fill: '#1555a8' }, 'T')), aw = S('g', {}, S('path', { d: 'M0-50L9-90H-9Z', fill: '#e8490f' }), S('text', { x: 0, y: -73, class: 'a' }, 'A'));
    const hull_ = S('path', { d: 'M0-42C12-22 15 6 11 34H-11C-15 6-12-22 0-42Z', fill: '#fff', stroke: '#0b2b33', 'stroke-width': 2 }), boom = S('path', { d: 'M0 0V34', stroke: '#e8490f', 'stroke-width': 4, 'stroke-linecap': 'round', transform: 'translate(0 -14)' }), jib = S('path', { d: 'M0 0V27', stroke: '#e8490f', 'stroke-width': 3, 'stroke-linecap': 'round' }), ghost = S('path', { d: 'M0 0V38', stroke: '#00843d', 'stroke-width': 3, 'stroke-dasharray': '4 4' }), rud = S('path', { d: 'M0 0V11', stroke: '#0b2b33', 'stroke-width': 4, 'stroke-linecap': 'round' }), hdg = S('text', { x: 0, y: 0, class: 'h' });
    this.dial = { rose, zone, tw, aw, boom, jib, ghost, rud, hdg }; return S('svg', { viewBox: '-108 -112 216 212', class: 'dial', role: 'img', 'aria-label': 'Wind angle dial' }, S('circle', { r: 92, fill: '#f4fafb', stroke: '#0b2b33', 'stroke-width': 2 }), zone, ring, rose, tw, aw, hull_, ghost, jib, boom, rud) as unknown as HTMLElement;
  }

  // ---- lesson card
  drawStep() {
    const r = this.app.run, el = this.step; el.replaceChildren(); this.note = h('p.note', { hidden: true }); this.stepKey = ''; if (!r) { el.hidden = !this.app.free; if (this.app.free) el.append(h('h2', {}, 'Free sail'), h('p.why', {}, 'Mistakes are still caught and marked on your track. Press P for conditions, or O to practise a man overboard.'), this.note); this.point([]); return; }
    el.hidden = false; const L = r.lesson, st = r.step; this.bar = h('i'); const enc = r.data.e ? h('p.enc', {}, `Encounter ${r.data.n + 1} of 7: ${r.data.e.name}`) : null; this.stepKey = r.data.e ? String(r.data.n) + String(!!r.prompt) : '';
    el.append(h('div.top', {}, h('h2', {}, L.name), h('span', {}, L.steps.length > 1 ? `Step ${r.i + 1} of ${L.steps.length}` : '')), enc ?? '', h('p.say', {}, r.prompt ? r.prompt.text : r.now?.say ?? st.say), r.prompt ? h('div.row.big', {}, ...r.prompt.options.map((o) => button('main', o.label, () => { o.pick(); this.drawStep(); }))) : (r.now?.why ?? st.why) ? h('p.why', {}, r.now?.why ?? st.why!) : '', r.prompt ? h('p.why', {}, 'Time is stopped while you decide. Look around with the cameras.') : h('div.bar', { role: 'progressbar', 'aria-label': 'Step progress' }, this.bar), this.note); this.point(r.prompt ? [] : st.ui ?? []);
    if ((st.ui ?? []).some((u) => ['reef', 'furl', 'traveller', 'vang'].includes(u))) this.openMore(true); else if (r.i > 0) this.openMore(false);
  }
  private openMore(on: boolean) { this.more = on; this.moreBox.hidden = !on; this.moreBtn.setAttribute('aria-expanded', String(on)); this.el.classList.toggle('more-open', on); }
  /** Outline the controls that matter for this step. */
  private point(ids: string[]) { this.el.querySelectorAll('.point').forEach((e) => e.classList.remove('point')); for (const id of ids) this.el.querySelectorAll(`[data-ctl="${id}"]`).forEach((e) => e.classList.add('point')); this.pointed = ids; }
  private pointed: string[] = [];
  say(text: string, tone: 'good' | 'bad' | '' = '') { this.note.className = `note ${tone}`; this.note.textContent = text; this.note.hidden = false; this.noteT = 4 + text.length * 0.07; }
  toast(n: number, title: string, fix: string, sev: number, explain: () => void) {
    const el = h(`div.toast.s${sev}`, {}, h('b.pin', {}, String(n)), h('div', {}, h('b', {}, title), h('p', {}, fix)), button('small', 'Explain', () => { el.remove(); explain(); })); this.toastBox.prepend(el); while (this.toastBox.children.length > 2) this.toastBox.lastChild!.remove(); setTimeout(() => el.remove(), 9000);
  }
  clearToasts() { this.toastBox.replaceChildren(); }
  showCam(id: CamId) { for (const [k, b] of this.camBtns) b.setAttribute('aria-pressed', String(k === id)); const cur = this.camBtns.get(id), row = cur?.parentElement; if (cur && row && row.scrollWidth > row.clientWidth) row.scrollLeft = cur.offsetLeft - row.offsetLeft - (row.clientWidth - cur.offsetWidth) / 2; const q = CAMERAS.find((x) => x.id === id)!; this.camHint.textContent = q.hint; this.camHint.classList.add('on'); this.hintT = 3.5; }
  inset(mode: 'map' | 'off' | CamId) { this.insetBox.classList.toggle('off', mode === 'off'); this.insetBox.classList.toggle('map', mode === 'map'); this.insetTitle.textContent = mode === 'map' ? 'Chart' : mode === 'off' ? 'Second view' : CAMERAS.find((c) => c.id === mode)!.name; }
  layout(kit: string[], full: boolean) { this.sails.hidden = !kit.includes('sails'); this.engine.hidden = !kit.includes('engine'); if (full) this.helm.prepend(this.engine); else this.power.append(this.engine); this.openMore(false); }

  private contextual() {
    const a = this.app, s = a.sim, L: [string, string, () => void, string][] = []; if (a.replaying) return; if (s.mob.active && !s.mob.ring && !s.mob.recovered) L.push(['ring', 'Throw lifebuoy', () => s.throwRing(), 'O']); if (s.inHarbour || a.run?.lesson.id === 'dock') { if (!s.fenders) L.push(['fender', 'Fenders out', () => a.fenders(), 'F']); if (s.lines) L.push(['cast', 'Cast off', () => a.lines(), 'L']); else if (s.inHarbour) L.push(['lines', 'Make fast', () => a.lines(), 'L']); }
    const key = L.map((l) => l[0]).join(); if (key === this.actKey) return; this.actKey = key; this.actions.replaceChildren(...L.map(([id, t, f, k]) => { const b = button('main', t, f, undefined, k); b.dataset.ctl = id; if (this.pointed.includes(id)) b.classList.add('point'); return b; }));
  }
  update(dt: number) {
    const a = this.app, s = a.sim, b = a.shown, d = this.dial, r2 = (x: number) => x.toFixed(1), rot = (e: SVGElement, v: number, pre = '') => e.setAttribute('transform', `${pre}rotate(${v.toFixed(1)})`);
    rot(d.tw, b.twa / DEG); rot(d.zone, b.twa / DEG); rot(d.aw, b.awa / DEG); rot(d.boom, -b.main.angle / DEG, 'translate(0 -14) '); rot(d.jib, -b.jib.angle / DEG, 'translate(0 -40) '); rot(d.rud, -b.rudder / DEG, 'translate(0 35) '); d.boom.style.opacity = b.c.mainHoist > 0.3 ? '1' : '.25'; d.jib.style.opacity = b.c.jibUnfurl > 0.2 ? '1' : '0';
    const gh = a.coaching && !s.autoMain && b.c.mainHoist > 0.5 && Math.abs(Math.abs(b.main.angle) - s.ideal.main) > 5 * DEG; d.ghost.style.display = gh ? '' : 'none'; if (gh) rot(d.ghost, -(s.ideal.lee * s.ideal.main) / DEG, 'translate(0 -14) ');
    for (const x of this.sliders) x.refresh(); if (this.hintT > 0 && (this.hintT -= dt) <= 0) this.camHint.classList.remove('on'); if (this.noteT > 0 && (this.noteT -= dt) <= 0) this.note.hidden = true;
    if (a.run && !a.replaying) { if (this.bar) this.bar.style.width = `${(a.run.progress * 100).toFixed(1)}%`; if (a.run.data.e) { const k = String(a.run.data.n) + String(!!a.run.prompt); if (k !== this.stepKey) this.drawStep2(); } }
    if ((this.t -= dt) > 0) return; this.t = 0.12; const n = this.num; n.stw.textContent = r2(Math.abs(b.stw / KN)); n.hdg.textContent = String(Math.round(wrap360(b.headingDeg)) % 360).padStart(3, '0'); n.heel.textContent = String(Math.round(Math.abs(b.heel / DEG))); n.tws.textContent = r2(b.tws / KN); n.aws.textContent = r2(b.aws / KN); n.dep.textContent = b.depth > 39 ? '40+' : r2(b.depth); n.dep.classList.toggle('low', b.depth < YACHT.draft + 1.6); n.heel.classList.toggle('low', Math.abs(b.heel) > 27 * DEG);
    this.segs.forEach((q) => q.refresh()); this.contextual(); this.holdBtn.setAttribute('aria-pressed', String(s.holdHeading !== null)); this.autoBtn.setAttribute('aria-pressed', String(s.autoMain && s.autoJib)); this.flyBtn.querySelector('span')!.textContent = s.boat.c.mainsheet > 0.85 && s.boat.c.jibsheet > 0.85 ? 'Haul in' : 'Let fly'; this.engBtn.querySelector('span')!.textContent = s.boat.c.engineOn ? 'Stop engine' : 'Start engine';
    const c = a.coaching ? coach(s) : null; this.coachEl.hidden = !c; if (c) { this.coachEl.textContent = c.text; this.coachEl.className = `coach ${c.tone}`; }
    if (a.insetMode === 'map') { if (a.replaying) this.chart.track(this.mapEl, s, a.replaying.sel, a.replaying.t); else this.chart.live(this.mapEl, s, this.mapZoom); }
  }
  private drawStep2() { const t = this.note.textContent, k = this.note.className, hid = this.note.hidden; this.drawStep(); if (!hid) { this.note.textContent = t; this.note.className = k; this.note.hidden = false; } }
}
function sector(a: number, r: number) { const x = r * Math.sin(a * DEG), y = -r * Math.cos(a * DEG); return `M0 0L${-x} ${y}A${r} ${r} 0 0 1 ${x} ${y}Z`; }
