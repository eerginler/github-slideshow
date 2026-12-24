import type { App } from '../app';
import { LESSONS, type Lesson } from '../lessons/lessons';
import type { Mistake } from '../lessons/mistakes';
import { h } from './dom';
import { FIGS } from './diagrams';
import { Slider, button, icon, segment, toggle } from './widgets';

const star = (n: number) => { const e = h('span.stars', { role: 'img', 'aria-label': `${n} of 3 stars` }); for (let i = 0; i < 3; i++) { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', i < n ? 'on' : ''); const p = document.createElementNS(s.namespaceURI!, 'path'); p.setAttribute('d', 'M12 2.6l2.9 6 6.5.9-4.7 4.6 1.1 6.5L12 17.5l-5.8 3.1 1.1-6.5L2.6 9.5l6.5-.9z'); s.append(p); e.append(s); } return e; };
const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
export const KEYS: [string, string][] = [['A D  or  ← →', 'Turn the wheel to port, to starboard'], ['Space', 'Centre the wheel'], ['H', 'Hold this course (autopilot)'], ['W S  or  ↑ ↓', 'Mainsheet: haul in, ease'], ['E Q', 'Genoa sheet: haul in, ease'], ['T', 'Tack the genoa to the other side'], ['G', 'Let both sheets fly, then haul in'], ['Y', 'Crew trims the sails for you'], ['R', 'Reef: full, first, second'], ['Z X', 'Traveller to leeward, to windward'], ['V B', 'Vang looser, tighter'], ['I', 'Start or stop the engine'], ['J N', 'Throttle: more ahead, more astern'], ['K', 'Neutral'], ['F', 'Fenders'], ['L', 'Make fast or cast off'], ['O', 'Lifebuoy; in free sail, start a man-overboard drill'], ['1 to 8, C', 'Cameras'], ['M', 'Second window: chart or another camera'], ['P', 'Pause'], ['Drag, scroll', 'Look around, zoom']];

/** Menus, briefings, explanations and results. One screen is shown at a time. */
export class Screens {
  readonly el = h('div.screens'); closable = false; private tick: (() => void) | null = null; private back: () => void = () => {};
  constructor(private app: App) {}
  private show(kind: string, closable: boolean, ...kids: (Node | null)[]) { this.tick = null; this.closable = closable; this.el.className = `screens on ${kind}`; const p = h('div.sheet', { role: closable ? 'dialog' : 'region' }, ...kids); this.el.replaceChildren(p); const f = p.querySelector<HTMLElement>('[data-focus]') ?? p.querySelector<HTMLElement>('button.main'); f?.focus({ preventScroll: true }); p.scrollTop = 0; }
  hide() { this.el.className = 'screens'; this.el.replaceChildren(); this.tick = null; }
  update() { this.tick?.(); }

  menu() {
    const a = this.app, next = LESSONS.find((l) => !a.best[l.id]) ?? null, done = LESSONS.filter((l) => a.best[l.id]).length;
    this.show('home', false, h('header', {}, h('h1', {}, 'Sailing school'), h('p', {}, 'Ten lessons on a ten-metre yacht. Wind, water and hull follow real forces, and every mistake is explained and can be replayed.')),
      h('div.row.big', {}, button('main', next ? (done ? `Continue: ${next.name}` : 'Start the first lesson') : 'Sail freely', () => (next ? a.brief(next) : this.free())), button('', 'Free sail', () => this.free())),
      h('ol.lessons', {}, ...LESSONS.map((l) => { const b = a.best[l.id]; return h('li', {}, h('button', { type: 'button', id: `lesson-${l.id}`, onclick: () => a.brief(l) }, h('span', {}, h('b', {}, l.name), h('small', {}, l.line)), b ? h('span.res', {}, star(b.stars), h('small', {}, `${b.score} points`)) : h('span.res', {}, h('small', {}, `${l.minutes} min`)))); })),
      h('footer', {}, button('plain', 'Settings', () => this.settings(() => this.menu()), 'gear'), button('plain', 'Keys', () => this.help(() => this.menu()), 'help')));
  }

  brief(l: Lesson) {
    const a = this.app; this.show('brief', false, h('header', {}, button('plain', 'All lessons', () => a.menu(), 'back'), h('h1', {}, l.name), h('p', {}, l.line + '.')), h('ul.learn', {}, ...l.learn.map((t) => h('li', {}, icon('check'), h('span', {}, t)))),
      h('div.cards', {}, ...l.cards.map((c) => h('article', {}, c.fig && FIGS[c.fig] ? h('figure', { html: FIGS[c.fig]() }) : null, h('h2', {}, c.h), h('p', {}, c.p)))), h('div.row.big.end', {}, button('main', 'Go sailing', () => a.start()), h('span', {}, 'Best on a computer with a keyboard. Press P at any time to pause.')));
  }

  /** What went wrong, why, and what to do. */
  mistake(i: number) {
    const a = this.app, m = a.sim.watch.list[i], live = a.mode === 'sail';
    this.show('modal mistake', true, this.explainBody(m, i), h('div.row.big', {}, button('main', live ? 'Continue' : 'Close', () => (live ? a.resume() : a.debrief())), button('', 'Watch it again', () => { a.replay(i, () => { if (live) { a.paused = true; this.mistake(i); } else a.debrief(); }); })), live ? toggle('pause2', 'Pause when I make a new mistake', '', () => a.set.pause, (v) => a.option('pause', v)) : null);
  }
  private explainBody(m: Mistake, i: number) { const I = m.info; return h('div', {}, h('div.title', {}, h('b.pin', {}, String(i + 1)), h('h2', {}, I.title), h('span', {}, `${clock(m.t)}${m.note ? `, ${m.note}` : ''}`)), h('dl', {}, h('dt', {}, 'What happened'), h('dd', {}, I.what), h('dt', {}, 'Why'), h('dd', {}, I.why), h('dt', {}, 'What to do'), h('dd', {}, I.fix))); }

  pause() {
    const a = this.app, r = a.run; this.show('modal', true, h('h2', {}, 'Paused'), r ? h('p', {}, `${r.lesson.name}. ${r.step.say}`) : h('p', {}, 'Change the weather, or go back to sailing.'), r ? null : this.weather(),
      h('div.stack', {}, button('main', 'Continue sailing', () => { if (!r) a.applyFree(); a.resume(); }), r ? button('', 'Restart this lesson', () => a.start(), 'restart') : button('', 'Finish and see my track', () => a.debrief()), a.sim.watch.list.length ? button('', `Mistakes so far: ${a.sim.watch.list.length}`, () => this.soFar()) : null, button('', 'Settings', () => this.settings(() => this.pause()), 'gear'), button('', 'Keys and help', () => this.help(() => this.pause()), 'help'), button('', 'Back to all lessons', () => a.menu(), 'back')));
  }
  private soFar() { const a = this.app; this.show('modal', true, h('h2', {}, 'Mistakes so far'), h('ol.errs', {}, ...a.sim.watch.list.map((m, i) => this.errRow(m, i, () => this.mistake(i)))), h('div.row.big', {}, button('main', 'Continue sailing', () => a.resume()), button('', 'Back', () => this.pause()))); }
  private errRow(m: Mistake, i: number, on: () => void) { return h('li', {}, h('button', { type: 'button', onclick: on }, h('b.pin', {}, String(i + 1)), h('span', {}, h('b', {}, m.info.title), h('small', {}, `${clock(m.t)}${m.note ? `, ${m.note}` : ''}`)), icon('next'))); }

  help(back: () => void = () => this.app.resume()) {
    this.back = back; this.show('modal wide', true, h('h2', {}, 'Keys and help'), h('dl.keys', {}, ...KEYS.flatMap(([k, t]) => [h('dt', {}, h('kbd', {}, k)), h('dd', {}, t)])), h('h3', {}, 'Reading the dial'), h('p', {}, 'The boat points up. Blue T is the true wind, orange A the apparent wind you feel on board. The red sector is the no-go zone. The orange lines are your boom and genoa; the dashed green line shows where the boom should be.'), h('div.row.big', {}, button('main', 'Done', () => this.back())));
  }

  settings(back: () => void) {
    const a = this.app, vol = new Slider({ id: 'volume', label: 'Sound volume', min: 0, max: 1, get: () => a.set.volume, set: (v) => { a.set.muted = false; a.option('volume', v); }, text: (v) => `${Math.round(v * 100)}%` });
    const line = () => `Now: ${a.stage.q.name} quality, picture size ${Math.round(a.stage.renderScale * 100)}%, ${Math.round(a.fps)} frames a second, on ${a.stage.gpu}.${a.fails ? ` Restarted ${a.fails} time${a.fails > 1 ? 's' : ''}: ${a.lastFail}.` : ''}`, now = h('p.dim', {}, line());
    this.show('modal wide', true, h('h2', {}, 'Settings'), segment('quality', 'Graphics', [['auto', 'Automatic'], ['basic', 'Basic'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']], () => a.set.quality, (v) => a.option('quality', v)).el, now,
      toggle('coach', 'Coach', 'One-line hints and green marks for the best trim', () => a.set.coach, (v) => a.option('coach', v)), toggle('pause', 'Pause when I make a new mistake', 'Serious mistakes stop the clock and are explained', () => a.set.pause, (v) => a.option('pause', v)), toggle('centre', 'Wheel returns to centre', 'Turn off to leave the rudder where you put it', () => a.set.centre, (v) => a.option('centre', v)), vol.el, h('div.row.big', {}, button('main', 'Done', back))); let n = 0; this.tick = () => { vol.refresh(); if (++n % 20 === 0) now.textContent = line(); };
  }

  private weather() {
    const a = this.app, c = a.freeCond, S: Slider[] = [], G: { refresh(): void }[] = []; const sl = (o: ConstructorParameters<typeof Slider>[0]) => { const s = new Slider(o); S.push(s); return s.el; }, dirs = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'], word = (d: number) => dirs[Math.round(d / 45) % 8]; const sg = (...x: Parameters<typeof segment>) => { const s = segment(...x); G.push(s); return s.el; };
    const force = (k: number) => (k < 4 ? 'light air' : k < 7 ? 'light breeze' : k < 11 ? 'gentle breeze' : k < 17 ? 'moderate breeze' : k < 22 ? 'fresh breeze' : k < 28 ? 'strong breeze' : 'near gale');
    const el = h('div.weather', {}, sl({ id: 'w-wind', label: 'Wind', min: 3, max: 32, step: 1, get: () => c.wind, set: (v) => (c.wind = Math.round(v)), text: (v) => `${Math.round(v)} kn, ${force(Math.round(v))}` }), sl({ id: 'w-dir', label: 'Wind from', min: 0, max: 345, step: 15, get: () => c.dir, set: (v) => (c.dir = Math.round(v / 15) * 15), text: (v) => `${String(Math.round(v)).padStart(3, '0')}°, ${word(v)}` }), sg('w-gust', 'Gusts', [[0.04, 'Steady'], [0.14, 'Some'], [0.3, 'Strong']], () => c.gust, (v) => { c.gust = v; c.shift = v * 34; }), sg('w-sea', 'Sea', [[1200, 'Flat'], [4000, 'Slight'], [15000, 'Rough']], () => c.fetch, (v) => { c.fetch = v; c.swell = v > 9000 ? 0.7 : 0; }), sg('w-sky', 'Sky', [['morning', 'Morning'], ['midday', 'Midday'], ['afternoon', 'Afternoon'], ['evening', 'Evening'], ['squally', 'Squally']], () => c.sky, (v) => (c.sky = v)), sl({ id: 'w-cur', label: 'Current', min: 0, max: 3, step: 0.5, get: () => c.current ?? 0, set: (v) => { c.current = Math.round(v * 2) / 2; c.currentTo ??= 90; }, text: (v) => (v < 0.25 ? 'None' : `${v.toFixed(1)} kn towards ${word(c.currentTo ?? 90)}`) }), sg('w-traffic', 'Other boats', [[0, 'None'], [1, 'Some']], () => Number(a.traffic), (v) => (a.traffic = !!v)));
    this.pendingTick = () => { S.forEach((s) => s.refresh()); }; queueMicrotask(() => (this.tick = this.pendingTick)); return el;
  }
  private pendingTick: (() => void) | null = null;
  free() {
    const a = this.app, c = a.freeCond, set = (o: Partial<typeof c>) => { Object.assign(c, o); this.free(); }; this.show('brief free', false, h('header', {}, button('plain', 'All lessons', () => a.menu(), 'back'), h('h1', {}, 'Free sail'), h('p', {}, 'Choose the weather. You start in the middle of the bay; the harbour is in the north.')),
      h('div.row.presets', {}, button('', 'Light day', () => set({ wind: 7, gust: 0.04, shift: 3, fetch: 1200, swell: 0, sky: 'morning', current: 0 })), button('', 'Good breeze', () => set({ wind: 13, gust: 0.14, shift: 5, fetch: 4000, swell: 0, sky: 'afternoon', current: 0 })), button('', 'Fresh and gusty', () => set({ wind: 20, gust: 0.3, shift: 10, fetch: 15000, swell: 0.7, sky: 'midday', current: 0 })), button('', 'Heavy weather', () => set({ wind: 28, gust: 0.3, shift: 10, fetch: 15000, swell: 0.7, sky: 'squally', current: 0 }))), this.weather(), h('div.row.big.end', {}, button('main', 'Go sailing', () => { a.applyFree(); a.freeSail(); })));
  }

  // ---- results
  debrief() {
    const a = this.app, R = a.results(), L = a.run?.lesson ?? null, list = a.sim.watch.list, next = L ? a.nextLesson(L.id) : null; const cv = h('canvas', { role: 'img', 'aria-label': 'Chart of your track with numbered mistakes' }) as HTMLCanvasElement; let sel = -1, pins: { x: number; y: number }[] = [], drawn = '';
    const verdict = !R.score ? 'Your track' : R.score.stars === 3 ? 'Well sailed' : R.score.stars === 2 ? 'Good, with things to work on' : 'Finished. Look at the mistakes, then try again'; const fact = (k: string, v: string) => h('div', {}, h('dt', {}, k), h('dd', {}, v));
    const rows = list.map((m, i) => this.errRow(m, i, () => this.mistake(i))); rows.forEach((r, i) => { r.onpointerenter = () => (sel = i); r.onpointerleave = () => (sel = -1); });
    this.show('result', false, h('div.main', {}, h('header', {}, h('h1', {}, verdict), R.score ? h('p.score', {}, star(R.score.stars), h('b', {}, `${R.score.value}`), h('span', {}, `of 100 points in ${L!.name}`)) : null), h('dl.facts', {}, fact('Time', clock(R.time)), fact('Distance', `${R.dist.toFixed(2)} NM`), fact('Average speed', `${R.avg.toFixed(1)} kn`), fact('Most heel', `${R.maxHeel.toFixed(0)}°`), R.trim !== null ? fact('Sail trim', `${Math.round(R.trim * 100)}%`) : null, fact('Tacks, gybes', `${R.tacks}, ${R.gybes}`)), h('h2', {}, list.length ? `Mistakes: ${list.length}` : 'No mistakes'), list.length ? h('ol.errs', {}, ...rows) : h('p', {}, 'Nothing to correct this time.'), ...(a.run?.notes ?? []).map((t) => h('p', {}, t)),
      h('div.row.big', {}, L ? button('main', a.best[L.id]?.quiz === L.quiz.length ? 'Quiz again' : `Take the quiz (${L.quiz.length} questions)`, () => this.quiz(L, 0, 0)) : button('main', 'Sail again', () => a.freeSail()), button('', 'Watch the replay', () => a.replay(-1, () => a.debrief()), 'play'), L ? button('', 'Sail it again', () => a.start(), 'restart') : null, next ? button('', `Next: ${next.name}`, () => a.brief(next)) : null, button('plain', 'All lessons', () => a.menu()))), h('div.track', {}, cv, h('p.ramp', {}, h('span', {}, '0 kn'), h('i'), h('span', {}, '7 kn, boat speed'))));
    cv.onclick = (e) => { const r = cv.getBoundingClientRect(), i = pins.findIndex((p) => Math.hypot(p.x - (e.clientX - r.left), p.y - (e.clientY - r.top)) < 20); if (i >= 0) this.mistake(i); };
    this.tick = () => { const k = `${sel},${cv.clientWidth},${cv.clientHeight}`; if (k === drawn) return; drawn = k; pins = a.chart.track(cv, a.sim, sel); };
  }
  quiz(L: Lesson, i: number, right: number) {
    const a = this.app, q = L.quiz[i]; const out = h('div', { 'aria-live': 'polite' }), opts = q.a.map((t, k) => h('button.opt', { type: 'button', onclick: () => { opts.forEach((o, n) => { (o as HTMLButtonElement).disabled = true; if (n === q.ok) o.classList.add('ok'); else if (n === k) o.classList.add('no'); }); const good = k === q.ok; if (good) { right++; a.audio.good(); } else a.audio.bad(); const nx = button('main', i + 1 < L.quiz.length ? 'Next question' : 'See the result', () => (i + 1 < L.quiz.length ? this.quiz(L, i + 1, right) : this.quizEnd(L, right))); out.replaceChildren(h('p', {}, h('b', {}, good ? 'Correct. ' : 'Not quite. '), q.why), h('div.row.big', {}, nx)); nx.focus(); } }, t));
    this.show('modal quiz', false, h('p.dim', {}, `${L.name}, question ${i + 1} of ${L.quiz.length}`), h('h2', {}, q.q), h('div.opts', {}, ...opts), out);
  }
  private quizEnd(L: Lesson, right: number) { const a = this.app, next = a.nextLesson(L.id); a.quizDone(L.id, right); this.show('modal', false, h('h2', {}, `${right} of ${L.quiz.length} correct`), h('p', {}, right === L.quiz.length ? 'You know the theory of this lesson.' : 'Read the briefing again before the next lesson.'), h('div.stack', {}, next ? button('main', `Next lesson: ${next.name}`, () => a.brief(next)) : button('main', 'All lessons', () => a.menu()), button('', 'Back to the results', () => a.debrief()), next ? button('', 'All lessons', () => a.menu()) : null)); }

  // ---- replay
  replay() {
    const a = this.app, r = a.replaying!, s = a.sim, list = s.watch.list, info = h('div.info'), pos = h('input', { type: 'range', id: 'replay-time', min: r.from, max: r.to, step: 0.1, 'aria-label': 'Replay time' }) as HTMLInputElement, time = h('output'), play = h('button.icon', { type: 'button', 'aria-label': 'Play or pause', onclick: () => { if (r.t >= r.to) a.seek(r.from); r.playing = !r.playing; } }) as HTMLButtonElement; pos.oninput = () => a.seek(+pos.value);
    const go = (i: number) => { a.seek(list[i].t - 9, i); r.playing = true; a.camera(list[i].info.cam); }; const pins = h('div.pins', {}, ...list.map((m, i) => h('button.pin', { type: 'button', style: `left:${(((m.t - r.from) / Math.max(r.to - r.from, 0.1)) * 100).toFixed(2)}%`, 'aria-label': `Mistake ${i + 1}: ${m.info.title}`, title: m.info.title, onclick: () => go(i) }, String(i + 1))));
    const sp = segment('speed', 'Speed', [[0.5, '½×'], [1, '1×'], [2, '2×'], [4, '4×']], () => r.speed, (v) => (r.speed = v)); this.show('replaybar', false, info, h('div.ctl', {}, play, h('div.time', {}, pins, pos), time, sp.el, button('main', 'Close replay', () => a.endReplay(true)))); let was = -2, wasP: boolean | null = null;
    this.tick = () => { const q = a.replaying; if (!q) return; pos.value = String(q.t); time.textContent = `${clock(q.t)} / ${clock(q.to)}`; if (q.playing !== wasP) { wasP = q.playing; play.replaceChildren(icon(q.playing ? 'pause' : 'play')); }
      let cur = q.sel; list.forEach((m, i) => { if (q.t > m.t - 9 && q.t < m.t + 8) cur = q.sel >= 0 && Math.abs(list[q.sel].t - q.t) < 9.5 ? q.sel : i; }); q.sel = cur; if (cur !== was) { was = cur; const m = list[cur]; info.replaceChildren(...(m ? [h('b.pin', {}, String(cur + 1)), h('div', {}, h('b', {}, m.info.title), h('p', {}, m.info.what), h('p', {}, h('b', {}, 'Do this: '), m.info.fix))] : [h('div', {}, h('b', {}, 'Replay'), h('p', {}, 'Change the camera to see it from another side. The numbers on the timeline are your mistakes.'))])); } };
  }
}
