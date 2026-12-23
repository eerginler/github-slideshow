import { describe, expect, it } from 'vitest';
import { DEG, KN, clamp, wrapPi } from '../src/physics/math';
import { LESSONS, Run } from '../src/lessons/lessons';
import { MARINA, Bay } from '../src/world/bay';
import { Sim } from '../src/sim';

const bay = new Bay(); bay.updateShelter(0); const dt = 1 / 60;
/** A scripted student sails each lesson through the same controls a person has. */
type Bot = (s: Sim, L: Run, t: number) => void;
const course = (s: Sim, deg: number) => { s.holdHeading = wrapPi(deg * DEG); };
/** heading for a true wind angle on the present side */
const side = (s: Sim) => (s.boat.twa > 0 ? 1 : -1), atTwa = (s: Sim, a: number, sd = side(s)) => course(s, s.boat.twd - sd * a);
const trimTo = (s: Sim, m = true, j = true) => { const b = s.boat, go = (x: number, g: number) => x + clamp(g - x, -0.3 * dt, 0.3 * dt); if (m) b.c.mainsheet = go(b.c.mainsheet, b.sheetForMain(s.ideal.main)); if (j) b.c.jibsheet = go(b.c.jibsheet, b.sheetForJib(s.ideal.jib)); };
const BOTS: Record<string, Bot> = {
  wind: (s, L, t) => { if (L.i < 5) atTwa(s, [90, 130, 168, 62, 45][L.i], 1 * (L.data.sd ??= side(s))); else if (L.i === 5) atTwa(s, 0, L.data.sd); else { L.data.e ??= (s.tackJib(), (s.jibCrew = false), t); if (Math.abs(s.boat.twa) < 48 * DEG) { s.holdHeading = null; s.boat.c.helm = 0; } else { s.jibCrew = true; atTwa(s, 75); } } },
  helm: (s, L) => { if (L.i === 0) course(s, 90); else if (L.i === 1) course(s, 130); else if (L.i === 2) { const k = L.data.k ?? 0, m = s.marks[Math.min(k, 3)], r = L.data.r, w = k % 2 ? 22 : -22, x = m.x + r.x * w, z = m.z + r.z * w; course(s, Math.atan2(x - s.boat.x, -(z - s.boat.z)) / DEG); } else if (s.boat.stw > 0.5 * KN) atTwa(s, 0); else { s.holdHeading = null; s.boat.c.helm = 0.9; } },
  trim: (s, L) => { if (L.i === 0) s.boat.c.mainsheet = Math.min(1, s.boat.c.mainsheet + 0.12 * dt); else trimTo(s, true, L.i >= 2); },
  upwind: (s, L) => { if (L.i === 0) { atTwa(s, 45); return; } const m = s.marks[0], b = s.boat, brg = Math.atan2(m.x - b.x, -(m.z - b.z)) / DEG, rel = wrapPi((b.twd - brg) * DEG) / DEG; L.data.sd ??= side(s); if (Math.abs(rel) > 47 && L.data.sd !== Math.sign(rel) && s.time - (L.data.lt ?? 0) > 20) { L.data.sd = Math.sign(rel); L.data.lt = s.time; } if (Math.abs(rel) > 45 && L.data.sd === Math.sign(rel)) course(s, brg); else atTwa(s, 45, L.data.sd); },
  tack: (s, L) => { if (L.data.at !== L.i) { L.data.at = L.i; L.data.want = L.i === 0 ? side(s) : -side(s); } if (s.boat.stw / KN > 4.4 || L.timer > 0 || Math.abs(s.boat.twa) < 38 * DEG) L.data.go = L.i; atTwa(s, 46, L.data.go === L.i ? L.data.want : side(s)); if (!s.jibCrew && s.boat.jibBacked && Math.sign(s.boat.heading - s.boat.twd * DEG)) s.tackJib(); },
  gybe: (s, L) => { L.data.home0 ??= side(s); const c = s.boat.c; if (L.i === 0) atTwa(s, 160, L.data.home0); else if (L.i === 1 || L.i === 4) { c.mainsheet = Math.max(0.03, c.mainsheet - 0.3 * dt); atTwa(s, 158, L.i === 1 ? L.data.home0 : -L.data.home0); } else if (L.i === 2 || L.i === 5) atTwa(s, 150, L.i === 2 ? -L.data.home0 : L.data.home0); else { c.mainsheet = Math.min(0.9, c.mainsheet + 0.3 * dt); atTwa(s, 145, L.i === 3 ? -L.data.home0 : L.data.home0); } },
  reef: (s, L) => { const c = s.boat.c; atTwa(s, L.i === 2 ? 58 : 52); if (L.i === 0) { if (Math.abs(s.boat.heel) < 24 * DEG) trimTo(s, true, false); else c.mainsheet += 0.1 * dt; } else if (L.i === 1) { if (Math.abs(s.boat.heel) > 21 * DEG) c.mainsheet = Math.min(0.75, c.mainsheet + 0.15 * dt); } else if (L.i === 2) { c.mainsheet = Math.min(1, c.mainsheet + 0.3 * dt); if (s.boat.main.luff > 0.6) s.reef(1); } else if (L.i === 3) c.jibUnfurl = Math.max(0.7, c.jibUnfurl - 0.2 * dt); else if (Math.abs(s.boat.heel) < 23 * DEG) trimTo(s, true, false); else c.mainsheet += 0.1 * dt; },
  mob: (s, L) => {
    if (L.i === 0) return atTwa(s, 90); if (L.i === 1) { s.throwRing(); return; } const b = s.boat, m = s.mob, D = L.data, t = s.time - m.t0, d = Math.hypot(m.x - b.x, m.z - b.z); D.sd ??= side(s);
    if (!D.back && t < 20) return atTwa(s, 126, D.sd); D.back = true;
    // aim down-wind of the casualty, then finish on a close reach
    const w = b.twd * DEG, dn = { x: -Math.sin(w), z: Math.cos(w) }, rx = b.x - m.x, rz = b.z - m.z, below = rx * dn.x + rz * dn.z, cx = { x: dn.z, z: -dn.x }, ac = rx * cx.x + rz * cx.z, across = Math.abs(ac), ss = Math.sign(ac);
    if (side(s) === D.sd) return atTwa(s, Math.abs(b.twa) > 60 * DEG ? 48 : -40, D.sd); // round through the wind, not the stern
    D.wp ??= { x: m.x + dn.x * 24 + cx.x * ss * 34, z: m.z + dn.z * 24 + cx.z * ss * 34 }; D.fin ||= Math.hypot(b.x - D.wp.x, b.z - D.wp.z) < 9; const ax = D.fin ? m.x : D.wp.x, az = D.fin ? m.z : D.wp.z; course(s, Math.atan2(ax - b.x, -(az - b.z)) / DEG); s.autoMain = s.autoJib = false;
    const go = Math.max(1.0, d / 10); if (b.sog / KN > go) { b.c.mainsheet = Math.min(1, b.c.mainsheet + 0.9 * dt); b.c.jibsheet = Math.min(1, b.c.jibsheet + 0.9 * dt); } else trimTo(s);
  },
  dock: (s, L) => { const b = s.boat, c = b.c, B = MARINA.berth, sp = (k: number) => { c.throttle = clamp((k - b.u / KN) * 0.45 + k * 0.07, -0.6, 0.6); }; c.engineOn = true; if (L.i === 0) sp(3); else if (L.i === 1) { s.fenders = true; } else if (L.i === 2) { course(s, 0 + clamp((MARINA.entrance.x - b.x) * 2, -20, 20)); sp(3.2); } else { const dz = b.z - B.z, off = b.x - (B.x + 0.0), aim = clamp(dz * 0.32, 0, 60); course(s, clamp((aim - off) * 5, -42, 14)); sp(clamp(dz * 0.05 + 0.05, -0.2, 2.4)); if (L.i === 4 && Math.abs(b.u) < 0.35) s.makeFast(); } },
  rules: (s, L) => { if (L.prompt) { L.prompt.options[L.data.e.duty === 'give' ? 0 : 1].pick(); return; } const D = L.data; if (D.e.duty !== 'give') return; const alter = [55, 0, -38, 0, -28, 60, -75][D.n]; if (D.t > 4) course(s, D.e.own + (D.min < 1e8 && D.t > 62 ? 0 : alter)); },
};

describe('every lesson can be completed by a competent student', () => {
  for (const l of LESSONS) it(l.id, () => {
    const s = new Sim(bay), L = new Run(l, s); let t = 0; const trail: string[] = []; L.onStep = () => trail.push(`${L.i}@${t.toFixed(0)}s`); L.begin();
    for (; t < 600 && !L.done; t += dt) { BOTS[l.id](s, L, t); s.step(dt); L.tick(dt); if (process.env.TRACE === l.id && Math.round(t * 60) % 240 === 0 && t < 130) console.log(t.toFixed(0), 'd', Math.hypot(s.mob.x - s.boat.x, s.mob.z - s.boat.z).toFixed(0), 'twa', (s.boat.twa / DEG).toFixed(0), 'kn', (s.boat.stw / KN).toFixed(1), 'below', (s.boat.z - s.mob.z).toFixed(0), 'dx', (s.boat.x - s.mob.x).toFixed(0), 'ms', s.boat.c.mainsheet.toFixed(2)); }
    const errs = s.watch.list.map((m) => `${m.info.id}@${m.t.toFixed(0)}${m.note ? ` (${m.note})` : ''}`); const b = s.boat;
    console.log(`${l.id}: ${L.done ? 'done' : 'STUCK'} in ${t.toFixed(0)} s; steps ${trail.join(' ')}; mistakes: ${errs.join(', ') || 'none'}; end pos ${b.x.toFixed(0)},${b.z.toFixed(0)} twa ${(b.twa / DEG).toFixed(0)} kn ${(b.stw / KN).toFixed(1)} heel ${(b.heel / DEG).toFixed(0)}`);
    expect(L.done).toBe(true); expect(errs.filter((e) => /gybe|collision|aground|colreg|mobfast/.test(e))).toEqual([]);
  }, 60000);
});
describe('mistakes are caught', () => {
  const run = (secs: number, setup: (s: Sim) => void, act?: (s: Sim, t: number) => void) => { const s = new Sim(bay); s.clear(); setup(s); for (let t = 0; t < secs; t += dt) { act?.(s, t); s.step(dt); } return s.watch.list.map((m) => m.info.id); };
  const at = (s: Sim, w: number, h: number, v = 5) => { s.setConditions({ ...s.cond, wind: w, gust: 0, shift: 0 }); s.place(0, 100, h, v); course(s, h); };
  it('none for a well-sailed reach', () => expect(run(90, (s) => { at(s, 11, 90); s.autoMain = s.autoJib = true; })).toEqual([]));
  it('none for a well-sailed beat', () => expect(run(90, (s) => { at(s, 11, 46); s.autoMain = s.autoJib = true; })).toEqual([]));
  it('stuck in irons', () => expect(run(60, (s) => { at(s, 10, 45, 2); s.autoMain = s.autoJib = true; course(s, 2); })).toContain('irons'));
  it('over-sheeted main', () => expect(run(25, (s) => { at(s, 11, 95); s.autoJib = true; s.boat.c.mainsheet = 0; })).toContain('oversheeted'));
  it('flapping sails', () => expect(run(25, (s) => { at(s, 11, 70); s.boat.c.mainsheet = 1; s.boat.c.jibsheet = 1; })).toContain('luffing'));
  it('uncontrolled gybe', () => expect(run(30, (s) => { at(s, 16, 165); s.autoJib = true; s.boat.c.mainsheet = 1; }, (s, t) => { if (t > 5) course(s, 212); })).toContain('gybe'));
  it('overpowered', () => expect(run(40, (s) => { at(s, 25, 55); s.boat.c.mainsheet = 0.08; s.boat.c.jibsheet = 0.05; })).toContain('overpowered'));
  it('running aground', () => expect(run(80, (s) => { at(s, 12, 270); s.boat.x = -1270; s.boat.z = 100; s.autoMain = s.autoJib = true; })).toEqual(expect.arrayContaining(['shallow', 'aground'])));
  it('reefing a full main', () => expect(run(4, (s) => { at(s, 16, 60); }, (s, t) => { if (t > 2 && t < 2.02) s.reef(1); })).toContain('reefload'));
  it('docking too fast and hitting the pontoon', () => { const l = run(60, (s) => { s.setConditions({ ...s.cond, wind: 5 }); s.boat.c.mainHoist = 0; s.boat.c.jibUnfurl = 0; s.place(560, -780, 340, 3); s.boat.c.engineOn = true; s.boat.c.throttle = 0.6; }); expect(l).toContain('dockfast'); expect(l).toContain('collision'); });
  it('ploughing over the casualty', () => expect(run(20, (s) => { at(s, 12, 90); s.autoMain = s.autoJib = true; s.overboard(); s.mob.t0 = -30; const p = s.boat.toWorld(40, 1); s.mob.x = p.x; s.mob.z = p.z; })).toContain('mobfast'));
  it('pinching', () => expect(run(60, (s) => { at(s, 11, 45); s.autoMain = s.autoJib = true; }, (s, t) => { if (t > 5) course(s, 34); })).toContain('pinching'));
  it('over-sheeted genoa', () => expect(run(30, (s) => { at(s, 11, 100); s.autoMain = true; s.boat.c.jibsheet = 0; })).toContain('jibstall'));
  it('sailing by the lee', () => expect(run(40, (s) => { at(s, 9, 172); s.autoJib = true; s.boat.c.mainsheet = 0.95; s.boat.c.vang = 1; }, (s, t) => { if (t > 4) course(s, 192); })).toContain('bythelee'));
  it('rounding up', () => expect(run(40, (s) => { at(s, 27, 60, 6); s.boat.c.mainsheet = 0.12; s.boat.c.jibsheet = 0.15; }, (s) => { course(s, 78); })).toContain('roundup'));
  it('slow tack', () => expect(run(60, (s) => { at(s, 9, 46, 4.5); s.autoMain = s.autoJib = true; }, (s, t) => { if (t > 10) { s.holdHeading = null; const off = wrapPi(s.boat.heading) / DEG; s.boat.c.helm = off > -40 ? -0.11 : 0; } })).toContain('slowtack'));
  it('genoa left aback', () => expect(run(45, (s) => { at(s, 11, 46); s.autoMain = true; s.jibCrew = false; }, (s, t) => { if (t > 6) course(s, 312); })).toContain('backed'));
  it('rudder hard over at speed', () => expect(run(12, (s) => { at(s, 12, 100, 6); s.autoMain = s.autoJib = true; }, (s) => { s.holdHeading = null; s.boat.c.helm = 1; })).toContain('rudder'));
  it('propeller turning beside the casualty', () => expect(run(12, (s) => { at(s, 5, 90, 1); s.boat.c.mainHoist = 0; s.boat.c.jibUnfurl = 0; s.boat.c.engineOn = true; s.boat.c.throttle = 0.25; s.overboard(); s.mob.t0 = -30; const p = s.boat.toWorld(8, 2); s.mob.x = p.x; s.mob.z = p.z; })).toContain('mobprop'));
  it('sailing far from the casualty', () => expect(run(75, (s) => { at(s, 12, 90); s.autoMain = s.autoJib = true; s.overboard(); })).toContain('mobfar'));
  it('hoisting with the wind in the sail', () => expect(run(4, (s) => { at(s, 14, 110); }, (s, t) => { if (t > 2 && t < 2.02) s.hoist(false); })).toContain('hoistload'));
  it('collision rules: a wrong answer, a late turn and a needless turn', () => {
    const go = (pick: number, steer: (s: Sim, L: Run) => void) => { const l = LESSONS.find((q) => q.id === 'rules')!, s = new Sim(bay), L = new Run(l, s); L.begin(); L.prompt!.options[pick].pick(); for (let t = 0; t < 45 && !L.prompt; t += dt) { steer(s, L); s.step(dt); L.tick(dt); } return s.watch.list.map((m) => m.info.id); };
    expect(go(1, (s) => course(s, 95))).toEqual(['colreg']); expect(go(0, () => {})).toContain('colreg'); expect(go(0, (s, L) => { if (L.data.t > 3) course(s, 103); })).toEqual([]);
    // second encounter: stand on, but turn anyway
    const l = LESSONS.find((q) => q.id === 'rules')!, s = new Sim(bay), L = new Run(l, s); L.begin(); L.prompt!.options[0].pick(); for (let t = 0; t < 120 && L.data.n === 0; t += dt) { if (L.data.t > 3) course(s, 103); s.step(dt); L.tick(dt); } L.prompt!.options[1].pick(); for (let t = 0; t < 20; t += dt) { course(s, -90); s.step(dt); L.tick(dt); } expect(s.watch.list.map((m) => m.info.id)).toEqual(['colreg']);
  });
  it('replay reproduces the recorded track', () => { const s = new Sim(bay); s.clear(); at(s, 11, 90); let x = 0, awa = 0, aws = 0, deep = 0; for (let t = 0; t < 20; t += dt) { s.step(dt); if (Math.abs(t - 10) < dt / 2) { x = s.boat.x; awa = s.boat.awa; aws = s.boat.aws; deep = s.boat.depth; } } const g = new Sim(bay).boat; expect(s.replayInto(g, 10)).toBe(true); expect(Math.abs(g.x - x)).toBeLessThan(0.2); expect(Math.abs(awa)).toBeGreaterThan(0.6); expect(Math.abs(g.awa - awa)).toBeLessThan(0.05); expect(Math.abs(g.depth - deep)).toBeLessThan(0.5); expect(Math.abs(g.aws - aws)).toBeLessThan(0.3); expect(Math.abs(wrapPi(g.twd * DEG - s.cond.dir * DEG))).toBeLessThan(0.35); });
});
describe('content', () => {
  it('has a valid quiz and cards in every lesson', () => { for (const l of LESSONS) { expect(l.quiz.length).toBeGreaterThanOrEqual(3); expect(l.cards.length).toBeGreaterThan(0); for (const q of l.quiz) { expect(q.ok).toBeLessThan(q.a.length); expect(new Set(q.a).size).toBe(q.a.length); } } });
});
