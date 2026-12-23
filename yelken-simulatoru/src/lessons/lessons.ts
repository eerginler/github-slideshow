import { DEG, KN, clamp, wrap360, wrapPi } from '../physics/math';
import type { CamId } from '../render/cameras';
import { MARINA } from '../world/bay';
import { FAIR, type Conditions, type Sim, type Vessel } from '../sim';

export interface Card { h: string; p: string; fig?: string }
export interface Question { q: string; a: string[]; ok: number; why: string }
export interface Step {
  say: string; why?: string; /** control ids to point out */ ui?: string[]; cam?: CamId; /** no coaching: this step asks for something that is normally wrong */ quiet?: boolean;
  enter?(s: Sim, L: Run): void; /** progress 0..1; 1 completes the step */ test(s: Sim, L: Run, dt: number): number;
}
export interface Lesson {
  id: string; name: string; line: string; minutes: number; learn: string[]; cards: Card[]; setup(s: Sim, L: Run): void; steps: Step[]; quiz: Question[]; /** controls offered in this lesson */ kit?: ('sails' | 'engine')[];
}
export interface Prompt { text: string; options: { label: string; pick(): void }[] }

/** State of one attempt. */
export class Run {
  i = 0; done = false; timer = 0; data: Record<string, any> = {}; prompt: Prompt | null = null; zone = false; notes: string[] = [];
  onStep: () => void = () => {}; onDone: () => void = () => {}; onSay: (t: string, tone?: 'good' | 'bad') => void = () => {};
  progress = 0;
  /** Replaces the text of the step, for lessons whose situation changes. */ now: { say: string; why: string } | null = null;
  constructor(readonly lesson: Lesson, readonly s: Sim) {}
  begin() { this.lesson.setup(this.s, this); this.enter(); }
  get step() { return this.lesson.steps[this.i]; }
  private enter() { this.timer = 0; this.progress = 0; this.step.enter?.(this.s, this); this.onStep(); }
  goto(i: number) { this.i = i; this.enter(); }
  tick(dt: number) { if (this.done) return; const at = this.i; const p = this.step.test(this.s, this, dt); if (this.i !== at) return; this.progress = clamp(p, 0, 1); if (p >= 1) { if (this.i === this.lesson.steps.length - 1) { this.done = true; this.onDone(); } else { this.i++; this.enter(); } } }
  /** Progress towards holding a condition for some seconds; lapses drain it slowly. */
  hold(cond: boolean, secs: number, dt: number) { this.timer = Math.max(0, this.timer + (cond ? dt : -dt * 0.6)); return this.timer / secs; }
}

const twa = (s: Sim) => Math.abs(s.boat.twa / DEG), kn = (s: Sim) => s.boat.stw / KN, between = (x: number, a: number, b: number) => x >= a && x <= b;
const sea = (c: Partial<Conditions> = {}): Conditions => ({ ...FAIR, ...c });
const pos = (a: number, b: number, secs: number): Step['test'] => (s, L, dt) => L.hold(between(twa(s), a, b) && kn(s) > 1.5, secs, dt);
const ahead = (s: Sim, dist: number, side = 0) => { const b = s.boat, f = b.fwd, r = b.stbd; return { x: b.x + f.x * dist + r.x * side, z: b.z + f.z * dist + r.z * side }; };
const onTack = (s: Sim) => (s.boat.twa > 0 ? 1 : -1);

// ---------------------------------------------------------------- collision-rule encounters
interface Encounter { name: string; own: number; power?: boolean; kind: Vessel['kind']; other: number; speed: number; duty: 'give' | 'stand'; rule: string; why: string; hint: string; length?: number }
export const ENCOUNTERS: Encounter[] = [
  { name: 'A yacht on the opposite tack', own: 48, kind: 'sail', other: -48, speed: 5.2, duty: 'give', rule: 'Rule 12 (a)(i)', why: 'You have the wind over your port side; she has it over starboard. The vessel on port tack keeps clear.', hint: 'Bear away early and pass behind her stern.' },
  { name: 'Another yacht crossing', own: -48, kind: 'sail', other: 48, speed: 5.0, duty: 'stand', rule: 'Rules 12 and 17', why: 'You are on starboard tack, so she must keep clear. Your duty is to hold course and speed so she can plan.', hint: 'Hold your course and watch her bearing.' },
  { name: 'Same tack, yacht to leeward', own: 105, kind: 'sail', other: 62, speed: 5.0, duty: 'give', rule: 'Rule 12 (a)(ii)', why: 'Both of you are on port tack. The windward vessel keeps clear, and that is you.', hint: 'Alter early. Heading up to pass behind her works well here.' },
  { name: 'Motor yacht crossing from starboard', own: 90, kind: 'motor', other: 0, speed: 7, duty: 'stand', rule: 'Rule 18 (a)', why: 'A power-driven vessel keeps out of the way of a sailing vessel. You are under sail alone.', hint: 'Hold your course, but keep an escape in mind.' },
  { name: 'Slow boat ahead', own: 100, kind: 'motor', other: 100, speed: 2.2, duty: 'give', rule: 'Rule 13', why: 'Any vessel overtaking any other keeps clear. This beats the sail-over-power rule.', hint: 'Choose a side early and pass wide.' },
  { name: 'You are motoring; motor yacht to starboard', own: 90, power: true, kind: 'motor', other: 0, speed: 6, duty: 'give', rule: 'Rule 15', why: 'With the engine in gear you are a power-driven vessel, even with sails up. The vessel that has the other on her starboard side gives way.', hint: 'Turn to starboard and pass behind her.' },
  { name: 'Ship in a narrow channel', own: 90, kind: 'ship', other: 180, speed: 9, duty: 'give', rule: 'Rule 9 (b)', why: 'A sailing vessel or a vessel under 20 m must not impede a vessel that can navigate safely only within a narrow channel.', hint: 'Turn away and wait for her to pass. She needs a very long distance to stop.', length: 62 },
];
const T_MEET = 58;
function startEncounter(s: Sim, L: Run, n: number) {
  const e = ENCOUNTERS[n]; s.vessels.length = 0; s.env.obstacles = s.env.obstacles.filter((o) => o.kind !== 'vessel'); s.setConditions(sea({ wind: 11, sky: 'morning' })); const b = s.boat; b.c.engineOn = !!e.power; b.c.throttle = e.power ? 0.62 : 0; b.c.mainHoist = e.power ? 0 : 1; b.c.jibUnfurl = e.power ? 0 : 1;
  const v0 = e.power ? 5.4 : 5.6; s.place(0, 120, wrap360(e.own), v0); s.boat.c.helm = 0; s.autoMain = s.autoJib = !e.power; s.holdHeading = wrapPi(e.own * DEG); s.pilot.reset();
  const px = Math.sin(e.own * DEG) * v0 * KN * T_MEET, pz = 120 - Math.cos(e.own * DEG) * v0 * KN * T_MEET, d = e.other * DEG, q = e.speed * KN * T_MEET; const v = s.addVessel(e.kind, px - Math.sin(d) * q, pz + Math.cos(d) * q, e.other, e.speed, e.length);
  Object.assign(L.data, { n, e, v, t: 0, min: 1e9, said: null, course: e.own * DEG, turned: 0, judged: false, state: 'ask', yielded: false, last: 1e9 }); s.watch.muted.add('oversheeted');
  L.prompt = { text: `${e.name}. You are on a collision course. What is your duty?`, options: [{ label: 'Give way', pick: () => answer(s, L, 'give') }, { label: 'Stand on', pick: () => answer(s, L, 'stand') }] };
}
function answer(s: Sim, L: Run, a: 'give' | 'stand') {
  const e: Encounter = L.data.e; L.prompt = null; L.data.said = a; L.data.state = 'act'; L.now = { say: `${e.duty === 'give' ? 'You give way.' : 'You stand on.'} ${e.hint}`, why: `${e.rule}: ${e.why}` };
  if (a === e.duty) L.onSay('Correct.', 'good'); else { s.watch.report('colreg', `${e.rule}: ${e.why}`); L.onSay(e.duty === 'give' ? 'No, you must give way here.' : 'No, you are the stand-on vessel here.', 'bad'); L.data.wrong = (L.data.wrong ?? 0) + 1; }
}
function runEncounter(s: Sim, L: Run, dt: number): number {
  const D = L.data, e: Encounter = D.e, v: Vessel = D.v, b = s.boat; if (D.state === 'ask') return D.n / ENCOUNTERS.length; D.t += dt;
  const d = Math.hypot(v.x - b.x, v.z - b.z) - (e.length ?? 0) * 0.3; D.min = Math.min(D.min, d); D.turned = Math.max(D.turned, Math.abs(wrapPi(b.heading - D.course)) / DEG);
  if (e.duty === 'stand') {
    // the other vessel does her duty, a little late
    if (!D.yielded && D.t > 26) { D.yielded = true; v.target = v.heading + (e.kind === 'motor' ? 55 : -55 * Math.sign(1)) * DEG; L.onSay('She is altering course. Keep yours.', 'good'); }
    if (D.turned > 17 && !D.judged) { D.judged = true; s.watch.report('colreg', `${e.rule}: the stand-on vessel holds course and speed. You turned ${D.turned.toFixed(0)}°.`); }
  } else if (!D.judged && D.t > T_MEET - 22 && D.turned < 12 && d < 130) { D.judged = true; s.watch.report('colreg', `${e.rule}: act early and make it obvious.`); }
  const opening = d > D.last + 0.002; D.last = d;
  if ((opening && D.t > 22 && d > 34) || D.t > 100) {
    const safe = D.min > (e.kind === 'ship' ? 38 : 24); if (e.duty === 'give' && !safe && !D.judged) s.watch.report('colreg', `You passed only ${Math.max(0, D.min).toFixed(0)} m off.`);
    L.onSay(`Clear. Closest distance ${Math.max(0, D.min).toFixed(0)} m.`, safe ? 'good' : 'bad'); if (D.n + 1 >= ENCOUNTERS.length) return 1; startEncounter(s, L, D.n + 1);
  } return D.n / ENCOUNTERS.length;
}

// ---------------------------------------------------------------- the course
const tackStep = (say: string, why: string, manual = false): Step => ({ say, why, ui: manual ? ['wheel', 'tackjib'] : ['wheel'], cam: 'chase',
  enter: (s, L) => { s.jibCrew = !manual; L.data.side = onTack(s); L.data.n0 = s.stats.tacks; L.data.entry = kn(s); },
  test: (s, L, dt) => { const crossed = onTack(s) !== L.data.side && s.stats.tacks > L.data.n0; if (!crossed) { L.timer = 0; return Math.min(0.35, (0.35 * (50 - Math.min(twa(s), 50))) / 50); } const ok = between(twa(s), 37, 62) && kn(s) > Math.min(3.2, L.data.entry * 0.6) && !s.boat.jibBacked && s.boat.c.jibSide === (s.boat.twa > 0 ? -1 : 1); return 0.4 + 0.6 * L.hold(ok, 4, dt); } });

export const LESSONS: Lesson[] = [
  {
    id: 'wind', name: 'Wind and points of sail', line: 'Where the wind comes from, and where you can go', minutes: 7, learn: ['Read the wind from the masthead arrow and the dial', 'Name and sail every point of sail', 'Know the no-go zone and escape from it'],
    cards: [
      { h: 'A sailing boat cannot go straight upwind', p: 'Every course is named by its angle to the true wind. Between about 40° either side of the wind the sails only flap: this is the no-go zone. The fastest course is usually a beam or broad reach, not dead downwind.', fig: 'points' },
      { h: 'You feel the apparent wind, not the true wind', p: 'Your own motion adds a headwind. True wind plus motion gives the apparent wind, which the sails and the masthead arrow see. It always comes from further ahead than the true wind.', fig: 'triangle' },
    ],
    setup: (s) => { s.clear(); s.setConditions(sea({ wind: 10 })); s.place(-250, 150, 90, 5); s.autoMain = s.autoJib = true; ['irons', 'luffing', 'pinching', 'gybe', 'slowtack', 'backed'].forEach((m) => s.watch.muted.add(m)); },
    steps: [
      { say: 'Hold a beam reach: wind at 90° to the boat.', why: 'The wind blows from the north. The crew trims the sails, so you only steer. Keep the blue true-wind marker near 90 on the dial.', ui: ['dial', 'wheel'], cam: 'chase', test: pos(78, 102, 7) },
      { say: 'Bear away to a broad reach, 120° to 145°.', why: 'Bearing away means turning away from the wind. The boom goes out as the wind moves aft.', ui: ['dial'], test: pos(118, 147, 7) },
      { say: 'Bear away again to a run, 160° or more.', why: 'The apparent wind drops because you travel with it. It feels calm, and the genoa hides behind the main.', ui: ['dial'], test: pos(158, 181, 6) },
      { say: 'Head up to a close reach, 55° to 70°.', why: 'Heading up means turning towards the wind. Feel the apparent wind and the heel build.', ui: ['dial'], test: pos(53, 72, 7) },
      { say: 'Head up to close-hauled, 40° to 50°.', why: 'This is as close to the wind as she sails well.', ui: ['dial'], test: pos(39, 51, 8) },
      { quiet: true, say: 'Now steer into the no-go zone and stay there until she stops.', why: 'Watch the sails lose their shape and the speed drain away.', ui: ['dial'], cam: 'top', enter: (_s, L) => { L.zone = true; }, test: (s, L, dt) => L.hold(twa(s) < 33 && kn(s) < 1.7, 1.5, dt) },
      { say: 'Get out: back the genoa, let the bow fall off, then sail away above 3 knots.', why: 'Press "Back genoa" so the sail fills from the wrong side and pushes the bow round. A rudder needs moving water, so it does little until she moves.', ui: ['tackjib', 'wheel'], enter: (s) => { s.jibCrew = true; }, test: (s, L, dt) => (twa(s) > 45 ? 0.5 : (0.5 * twa(s)) / 45) + 0.5 * L.hold(twa(s) > 45 && kn(s) > 3, 2.5, dt) },
    ],
    quiz: [
      { q: 'The wind is from the north. Which course can you not sail directly?', a: ['East', 'South-west', 'North-north-east', 'South'], ok: 2, why: 'North-north-east is only 22° from the wind, inside the no-go zone. You would have to tack.' },
      { q: 'You speed up on a beam reach. The apparent wind…', a: ['moves aft and drops', 'moves forward and increases', 'does not change', 'moves forward and drops'], ok: 1, why: 'More boat speed adds more headwind, which pulls the apparent wind forward and makes it stronger.' },
      { q: 'To bear away means to…', a: ['turn towards the wind', 'turn away from the wind', 'stop the boat', 'ease the sails'], ok: 1, why: 'Bear away is away from the wind; head up or luff is towards it.' },
    ],
  },
  {
    id: 'helm', name: 'Steering', line: 'Small movements, water over the rudder', minutes: 6, learn: ['Hold a compass course', 'Anticipate and check a turn', 'See why a stopped boat cannot steer'],
    cards: [{ h: 'The rudder works only in moving water', p: 'It is a wing under water. Its force grows with the square of speed: half the speed leaves a quarter of the turning force. Past about 20° to 25° it stalls and becomes a brake.', fig: 'rudder' }, { h: 'She has momentum when turning', p: 'Six tonnes keep turning after you centre the wheel. Start to straighten before you reach your course, then give a touch of opposite helm to stop the swing.' }],
    setup: (s) => { s.clear(); s.setConditions(sea({ wind: 10, gust: 0.08 })); s.place(-420, 60, 90, 5.5); s.autoMain = s.autoJib = true; ['irons', 'luffing', 'pinching', 'slowtack', 'gybe'].forEach((m) => s.watch.muted.add(m)); },
    steps: [
      { say: 'Steer 090° and hold it within 5° for 15 seconds.', why: 'Watch the horizon as well as the compass. If you let go of the wheel it returns to centre.', ui: ['wheel', 'dial'], cam: 'helm', test: (s, L, dt) => L.hold(Math.abs(wrapPi(s.boat.heading - 90 * DEG)) < 5 * DEG, 15, dt) },
      { say: 'Turn to 130° and settle there for 8 seconds without overshooting.', why: 'Begin to centre the wheel about 10° early.', ui: ['wheel'], test: (s, L, dt) => { const e = wrapPi(s.boat.heading - 130 * DEG) / DEG; if (e > 14) L.data.over = true; return L.hold(Math.abs(e) < 6, 8, dt); } },
      { say: 'Weave through the four buoys: leave the first to starboard, the next to port, and so on.', why: '"Leave to starboard" means the buoy passes on your right-hand side.', ui: ['wheel'], cam: 'chase',
        enter: (s, L) => { const b = s.boat; s.marks = []; for (let i = 0; i < 4; i++) { const p = ahead(s, 95 + i * 78, 0); s.marks.push({ ...p, kind: i % 2 ? 'race2' : 'race', name: i % 2 ? 'Leave to port' : 'Leave to starboard', active: i === 0 }); } L.data.k = 0; L.data.f = { ...b.fwd }; L.data.r = { ...b.stbd }; },
        test: (s, L) => { const k: number = L.data.k; if (k >= 4) return 1; const m = s.marks[k], b = s.boat, f = L.data.f, r = L.data.r, dx = m.x - b.x, dz = m.z - b.z, al = dx * f.x + dz * f.z, ac = dx * r.x + dz * r.z; if (al < 0) { const good = k % 2 ? ac < 0 : ac > 0; if (good && Math.abs(ac) < 60) L.onSay(`Buoy ${k + 1} passed.`, 'good'); else { L.onSay(Math.abs(ac) >= 60 ? 'Too wide: pass within 60 m.' : 'Wrong side of that buoy.', 'bad'); L.data.miss = (L.data.miss ?? 0) + 1; } m.active = false; L.data.k = k + 1; if (s.marks[k + 1]) s.marks[k + 1].active = true; } return k / 4; } },
      { quiet: true, say: 'Turn into the wind and wait until she is below 1 knot. Then put the wheel hard over for 3 seconds.', why: 'Nothing happens: no flow over the blade, no steering. Sailors call it losing steerage way.', ui: ['wheel'], cam: 'top', enter: (s) => { s.marks = []; }, test: (s, L, dt) => L.hold(kn(s) < 1.1 && Math.abs(s.boat.rudder) > 22 * DEG, 3, dt) },
    ],
    quiz: [
      { q: 'At 2 knots the rudder force, compared with 6 knots, is about…', a: ['one third', 'one ninth', 'the same', 'half'], ok: 1, why: 'Force goes with speed squared: (2/6)² = 1/9.' },
      { q: 'You hold the wheel hard over at 6 knots and she slows without turning faster. Why?', a: ['The keel is too big', 'The rudder is stalled', 'The wind dropped', 'The sails are backed'], ok: 1, why: 'Beyond roughly 20° to 25° the flow separates and the blade acts as a brake.' },
      { q: 'When should you begin to straighten up from a turn?', a: ['Exactly on the new course', 'A little before the new course', 'After passing it', 'It does not matter'], ok: 1, why: 'The boat keeps turning for a moment because of her momentum.' },
    ],
  },
  {
    id: 'trim', name: 'Sail trim', line: 'When in doubt, let it out', minutes: 8, learn: ['Set a sail from the shake of its luff', 'Read telltales', 'Retrim after every change of course'],
    cards: [{ h: 'A sail is a wing with a narrow working range', p: 'It pulls best about 20° to 25° to the apparent wind. Less than about 8° and it flaps. More than about 27° and the flow breaks away: it stalls, pushes sideways and stops driving.', fig: 'alpha' }, { h: 'Telltales show the flow you cannot see', p: 'Both streaming aft: good. Windward one fluttering: haul in or bear away. Leeward one drooping: ease or head up. On this boat, red is on the port side and green on the starboard side.', fig: 'tell' }],
    setup: (s, L) => { s.clear(); s.setConditions(sea({ wind: 9, gust: 0.05, shift: 2 })); s.place(-300, 200, 90, 3); L.data.course = 90; s.holdHeading = 90 * DEG; s.boat.c.mainsheet = 0.0; s.boat.c.jibsheet = 0.02; ['oversheeted', 'jibstall', 'luffing'].forEach((m) => s.watch.muted.add(m)); },
    steps: [
      { quiet: true, say: 'The main is far too tight. Ease the mainsheet until its luff shakes.', why: 'The crew steers. Watch the speed rise as the sail comes out of the stall, then the luff shake when you have gone too far.', ui: ['main'], cam: 'chase', test: (s, L, dt) => { keep(s, L); return L.hold(s.boat.main.luff > 0.45, 1.2, dt); } },
      { say: 'Haul in slowly until the shaking just stops.', why: 'This is the best trim on every course: eased as far as possible without luffing.', ui: ['main'], test: (s, L, dt) => { keep(s, L); return L.hold(near(s, 'main', 9) && s.boat.main.luff < 0.4, 3.5, dt); } },
      { say: 'Now the genoa. Ease it until both telltales stream aft.', why: 'From this camera you can see the telltales near the luff.', ui: ['jib'], cam: 'trim', test: (s, L, dt) => { keep(s, L); return L.hold(near(s, 'jib', 8), 4, dt); } },
      { say: 'The crew heads up to close-hauled. Retrim both sails.', why: 'As the wind comes forward, both sails come in.', ui: ['main', 'jib'], cam: 'chase', enter: (s, L) => { L.data.course = 48; s.holdHeading = 48 * DEG; }, test: (s, L, dt) => { keep(s, L); return L.hold(twa(s) < 58 && near(s, 'main', 7) && near(s, 'jib', 7), 5, dt); } },
      { say: 'The crew bears away to a broad reach. Retrim again.', why: 'Leave the sheets in and she stalls and heels. Ease as she turns.', ui: ['main', 'jib'], enter: (s, L) => { L.data.course = 125; s.holdHeading = 125 * DEG; }, test: (s, L, dt) => { keep(s, L); return L.hold(twa(s) > 112 && near(s, 'main', 10) && near(s, 'jib', 10), 5, dt); } },
    ],
    quiz: [
      { q: 'On a beam reach the leeward genoa telltale droops. You should…', a: ['haul the genoa in', 'ease the genoa', 'reef', 'tack'], ok: 1, why: 'The leeward side has stalled: the angle is too large, so ease the sheet or head up.' },
      { q: 'You do not know if the main is stalled or right. The quick test is to…', a: ['haul it in hard', 'ease it until the luff shakes, then haul in a little', 'lower it', 'look at the compass'], ok: 1, why: 'A stalled sail looks full and quiet. Easing to the first shake always finds the right angle.' },
      { q: 'You head up from a reach to close-hauled. The sheets must be…', a: ['eased', 'hauled in', 'left alone', 'let go'], ok: 1, why: 'The wind moves forward, so the sails must come closer to the centreline.' },
    ],
  },
  {
    id: 'upwind', name: 'Sailing to windward', line: 'Zigzag up the wind', minutes: 9, learn: ['Steer by the genoa telltales', 'Trade speed against angle', 'Beat to a windward mark'],
    cards: [{ h: 'The keel turns side force into progress', p: 'Upwind most of the sail force is sideways. The keel resists it by moving through the water at a small angle, called leeway, usually 3° to 5°. Slow boats slip sideways more.', fig: 'forces' }, { h: 'Velocity made good', p: 'VMG is the part of your speed that goes straight upwind. Too low an angle is fast but long; too high is slow. The best compromise on this yacht is near 45° true.', fig: 'vmg' }],
    setup: (s) => { s.clear(); s.setConditions(sea({ wind: 11, gust: 0.15, shift: 6 })); s.place(-60, 330, 70, 5); s.autoMain = s.autoJib = true; s.watch.muted.add('irons'); },
    steps: [
      { say: 'Head up to close-hauled and hold it, 41° to 50°, for 12 seconds.', why: 'If the luff of the genoa lifts you are too high. If she feels dull and heels, you are too low.', ui: ['dial', 'wheel'], cam: 'helm', test: (s, L, dt) => L.hold(between(twa(s), 40, 51) && kn(s) > 3, 12, dt) },
      { say: 'Beat to the orange mark, dead upwind. You will have to tack.', why: 'Tack when the mark is about abeam, at 90° to your heading. Turn the wheel steadily; the crew handles the genoa.', ui: ['wheel', 'map'], cam: 'chase', enter: (s, L) => { const b = s.boat, m = { x: b.x + 20, z: b.z - 330 }; s.marks = [{ ...m, kind: 'race', name: 'Windward mark', active: true }]; L.data.d0 = 330; }, test: (s, L) => { const m = s.marks[0], d = Math.hypot(m.x - s.boat.x, m.z - s.boat.z); L.data.best = Math.min(L.data.best ?? 1e9, d); return d < 28 ? 1 : clamp(1 - d / 340, 0, 0.95); } },
    ],
    quiz: [
      { q: 'Why does pinching (pointing too high) lose ground?', a: ['The sails tear', 'Lower speed means more leeway and less VMG', 'The compass is wrong', 'It does not lose ground'], ok: 1, why: 'Keel lift falls with speed squared, so a slow boat slides sideways.' },
      { q: 'Leeway is…', a: ['the drift of the anchor', 'the sideways slip through the water', 'the heel angle', 'the current'], ok: 1, why: 'The keel needs a few degrees of slip to make the side force that balances the sails.' },
      { q: 'The wind shifts 10° towards your bow on a beat (a header). You should usually…', a: ['tack', 'ease sheets and wait', 'reef', 'bear away 30°'], ok: 0, why: 'A header on one tack is a lift on the other, so tacking takes you closer to the mark.' },
    ],
  },
  {
    id: 'tack', name: 'Tacking', line: 'Turn the bow through the wind', minutes: 7, learn: ['Tack without stopping', 'Give the right commands', 'Handle the genoa sheets yourself'],
    cards: [{ h: 'Speed carries you across', p: 'From close-hauled to close-hauled is about 90°, and for half of it no sail pulls. This yacht takes about 7 to 10 seconds and loses about a third of her speed in a good tack.', fig: 'tack' }, { h: 'Commands', p: '"Ready about" asks the crew to prepare; "Ready" is the answer. "Lee-oh" (or "Helm\'s a-lee") tells them you are turning. Release the old genoa sheet as the sail starts to back, then haul in on the new side before it loads up.' }],
    setup: (s) => { s.clear(); s.setConditions(sea({ wind: 11 })); s.place(-150, 300, 50, 5.5); s.autoMain = s.autoJib = true; s.watch.muted.add('irons'); },
    steps: [
      { say: 'Sail close-hauled and build at least 5 knots.', why: 'A tack started slowly ends in irons.', ui: ['dial', 'wheel'], cam: 'chase', test: (s, L, dt) => L.hold(between(twa(s), 38, 58) && kn(s) > 4.9, 4, dt) },
      tackStep('Ready about. Tack: turn through the wind and settle on the other side.', 'About half helm. Start to straighten as the bow passes 35° on the new side.'),
      tackStep('Tack back.', 'Aim for a smooth, steady rate of turn.'),
      tackStep('Now you handle the genoa. Tack, and press "Tack genoa" as it begins to back.', 'Too early and it flogs. Too late and it pushes the bow too far and stops you.', true),
      tackStep('Once more, on your own.', 'Helm, then genoa, then straighten.', true),
    ],
    quiz: [
      { q: 'What is the main reason a tack fails?', a: ['Too much speed', 'Too little speed at the start', 'The main is eased', 'A full crew'], ok: 1, why: 'Only momentum moves the boat through the no-go zone.' },
      { q: 'When do you release the old genoa sheet?', a: ['Before turning', 'As the sail begins to back', 'Ten seconds after the tack', 'Never'], ok: 1, why: 'The backing helps the bow through the wind for a moment. After that it is a brake.' },
      { q: 'You are on starboard tack when…', a: ['the wind comes over the starboard side', 'the boom is to starboard', 'you turn to starboard', 'the genoa is to starboard'], ok: 0, why: 'A tack is named after the side the wind comes from; the boom is on the other side.' },
    ],
  },
  {
    id: 'gybe', name: 'Gybing', line: 'The stern through the wind, under control', minutes: 7, learn: ['Haul the main in before the gybe', 'Turn slowly through dead downwind', 'Avoid sailing by the lee'],
    cards: [{ h: 'The boom is the danger', p: 'In a tack the sail flaps across. In a gybe it is full until the last moment, then full on the other side. With the sheet eased, the boom swings through about 150° in a second or two.', fig: 'gybe' }, { h: 'Four moves', p: '"Stand by to gybe": haul the main to the centreline. "Gybe-oh": turn slowly through dead downwind. The boom crosses a short distance. Ease the main out at once on the new side.' }],
    setup: (s) => { s.clear(); s.setConditions(sea({ wind: 11, gust: 0.1 })); s.place(-80, -260, 140, 5); s.autoJib = true; s.watch.muted.add('oversheeted'); },
    steps: [
      { say: 'Bear away to a deep broad reach, 150° to 170°.', why: 'Keep the wind on the same quarter. If it crosses the stern now, she will gybe on her own.', ui: ['dial', 'wheel'], cam: 'chase', test: (s, L, dt) => L.hold(between(twa(s), 148, 172), 4, dt) },
      ...gybePair('Stand by to gybe. Haul the main in to the centreline and keep steering straight.'),
      { say: 'Ease the main right out on the new side.', why: 'Left in tight it makes her heel and turn into the wind.', ui: ['main'], test: (s, L, dt) => L.hold(Math.abs(s.boat.main.angle) > 50 * DEG && twa(s) > 115, 3, dt) },
      ...gybePair('Now gybe back. Main to the centreline first.'),
      { say: 'Ease the main out again.', ui: ['main'], test: (s, L, dt) => L.hold(Math.abs(s.boat.main.angle) > 50 * DEG && twa(s) > 115, 3, dt) },
    ],
    quiz: [
      { q: 'Before a gybe the mainsheet should be…', a: ['fully eased', 'hauled in to the centreline', 'let go', 'unchanged'], ok: 1, why: 'It limits how far, and how hard, the boom can swing.' },
      { q: 'You are running and the wind has crept onto the boom\'s side. This is called…', a: ['in irons', 'sailing by the lee', 'heaving to', 'pinching'], ok: 1, why: 'One wave or shift is now enough to gybe her. Head up a little.' },
      { q: 'In 25 knots you need to change gybe and are not confident. A safe option is to…', a: ['gybe quickly', 'tack round instead', 'let go of the wheel', 'hoist more sail'], ok: 1, why: 'Going the long way round by tacking keeps the boom under control.' },
    ],
  },
  {
    id: 'reef', name: 'Reefing', line: 'Less sail, more speed', minutes: 8, learn: ['Recognise when she is overpowered', 'Depower at once with the mainsheet', 'Reef with the main unloaded'],
    cards: [{ h: 'Wind force grows with the square', p: 'From 12 to 20 knots the wind speed rises by two thirds, but the force almost triples. Heeled past about 25° the hull drags, the keel slips and the rudder lifts out.', fig: 'reef' }, { h: 'The procedure', p: 'Close reach. Ease the mainsheet until the main shakes. Lower the halyard, hook on the new tack, pull down the new clew, hoist, trim. Then roll in some genoa for balance. Reef early: it is easy at 16 knots and hard at 25.' }],
    setup: (s) => { s.clear(); s.setConditions(sea({ wind: 13, gust: 0.16, fetch: 7000, sky: 'squally' })); s.place(-250, 320, 55, 6); s.autoJib = true; s.watch.muted.add('luffing'); },
    steps: [
      { say: 'Sail close-hauled to a close reach while the wind builds to 21 knots.', why: 'Watch the heel angle and the weight on the wheel.', ui: ['dial', 'main'], cam: 'chase', enter: (s) => { s.windRamp = { to: 21, rate: 0.28 }; s.watch.muted.add('overpowered').add('roundup'); }, test: (s) => (s.wind.speed / KN - 13) / 7.7 },
      { quiet: true, say: 'First aid: ease the mainsheet until heel stays under 24° for 6 seconds.', why: 'This works at once. It wastes sail, so it is a stopgap.', ui: ['main'], test: (s, L, dt) => L.hold(Math.abs(s.boat.heel) < 24 * DEG && kn(s) > 2.5, 6, dt) },
      { quiet: true, say: 'Reef the main. Ease the sheet until the sail shakes, then press "Reef 1".', why: 'The sail only comes down when it is empty.', ui: ['main', 'reef'], cam: 'bow', enter: (s) => { s.watch.muted.delete('overpowered'); s.watch.muted.delete('roundup'); }, test: (s) => (s.boat.c.reef >= 1 && !s.reefing ? 1 : s.reefing ? 0.3 + (0.6 * s.reefing.t) / 9 : 0) },
      { say: 'Roll the genoa in to about 70% to balance her.', why: 'Too much genoa forward pushes the bow away from the wind.', ui: ['furl'], cam: 'chase', test: (s, L, dt) => L.hold(s.boat.c.jibUnfurl < 0.8 && s.boat.c.jibUnfurl > 0.35, 1, dt) },
      { say: 'Trim the main again and sail between 42° and 70° with less than 27° of heel, above 5 knots, for 12 seconds.', why: 'Same speed as before with less heel and a lighter wheel.', ui: ['main', 'dial'], test: (s, L, dt) => L.hold(between(twa(s), 40, 72) && Math.abs(s.boat.heel) < 27.5 * DEG && kn(s) > 4.9, 12, dt) },
    ],
    quiz: [
      { q: 'The wind rises from 10 to 20 knots. The force on the same sail is about…', a: ['the same', 'twice', 'four times', 'ten times'], ok: 2, why: 'Force goes with wind speed squared.' },
      { q: 'When is the right time to reef?', a: ['When the rail is under water', 'When you first think about it', 'When something breaks', 'After the gust'], ok: 1, why: 'Reefing takes time and hands on deck. It is far easier before you need it.' },
      { q: 'The main will not come down for the reef. The likely cause is…', a: ['the sail is full of wind', 'the genoa is furled', 'you are too slow', 'the engine is off'], ok: 0, why: 'Pressure jams the slides. Ease the sheet and come up to a close reach.' },
    ],
  },
  {
    id: 'mob', name: 'Man overboard', line: 'Get back, stop, recover', minutes: 8, learn: ['React in the first ten seconds', 'Sail the reach–tack–reach return', 'Stop beside the casualty'],
    cards: [{ h: 'The first ten seconds', p: 'Shout "Man overboard". Throw the lifebuoy. One person points at the casualty and never looks away. Press MOB on the plotter. In real life also call Mayday, and start the engine if you can: this drill uses sails only.' }, { h: 'Reach, tack, close reach', p: 'Sail away on a beam to broad reach for about six boat lengths, tack, and return. Make the last approach on a close reach, about 60° to the wind. There you can let both sails fly to stop, or haul in for more speed.', fig: 'mob' }],
    setup: (s) => { s.clear(); s.setConditions(sea({ wind: 10, gust: 0.08, shift: 2 })); s.place(-200, 120, 90, 5.5); s.autoMain = s.autoJib = true; ['luffing', 'irons', 'slowtack', 'pinching'].forEach((m) => s.watch.muted.add(m)); },
    steps: [
      { say: 'Sail a beam reach. Keep a good lookout.', cam: 'chase', ui: ['wheel'], test: (s, L, dt) => { L.timer += dt; if (L.timer > 7) { s.overboard(); L.onSay('MAN OVERBOARD!', 'bad'); return 1; } return L.timer / 7; } },
      { say: 'Man overboard! Throw the lifebuoy.', why: 'It gives flotation and marks the place. The danbuoy flag shows above the waves.', ui: ['ring'], cam: 'drone', enter: (_s, L) => { L.data.t0 = _s.time; }, test: (s, L) => { if (s.mob.ring) { L.data.ring = s.time - L.data.t0; return 1; } return 0; } },
      { quiet: true, say: 'Return to the casualty and stop beside them: closer than 5 m, slower than 1.5 knots.', why: 'Go to a broad reach, tack round, aim a little downwind of them, then come up to a close reach. Press "Let fly" to stop. Haul in briefly if you stop short.', ui: ['wheel', 'fly', 'map'], cam: 'chase', test: (s, L, dt) => { const d = Math.hypot(s.mob.x - s.boat.x, s.mob.z - s.boat.z), sp = s.boat.sog / KN; const ok = d < 5.2 && sp < 1.6 && s.time - s.mob.t0 > 10; const p = L.hold(ok, 1.2, dt); if (p >= 1) { s.mob.recovered = true; L.data.took = s.time - s.mob.t0; L.notes.push(`Recovered in ${Math.floor(L.data.took / 60)} min ${Math.round(L.data.took % 60)} s`); } return Math.max(p, clamp(1 - d / 160, 0, 0.8)); } },
    ],
    quiz: [
      { q: 'Why is the last approach made on a close reach?', a: ['It is the fastest course', 'You can both stop and speed up again', 'The boom is safest', 'The casualty sees you better'], ok: 1, why: 'On a close reach the sails empty when eased and fill when hauled in. On a run you cannot stop.' },
      { q: 'What must the spotter do?', a: ['Handle the genoa', 'Point at the casualty all the time', 'Fetch a blanket', 'Steer'], ok: 1, why: 'A head is hard to find again after looking away for only seconds.' },
      { q: 'The casualty is alongside and the engine is running. The gear must be…', a: ['slow ahead', 'slow astern', 'neutral', 'full astern'], ok: 2, why: 'A turning propeller near a swimmer can kill.' },
    ],
  },
  {
    id: 'dock', name: 'Docking under engine', line: 'Slow is smooth', minutes: 9, learn: ['Handle her at low speed under power', 'Use prop walk and wind', 'Come alongside and make fast'], kit: ['engine'],
    cards: [{ h: 'A boat steers from the stern', p: 'The bow goes one way and the stern swings out the other. She pivots near the mast. Give the stern room on the outside of every turn.', fig: 'pivot' }, { h: 'Prop walk', p: 'In reverse, this right-handed propeller pulls the stern to port before the rudder has any effect. Coming port side to the dock, a short burst astern both stops her and tucks the stern in.', fig: 'walk' }, { h: 'The plan', p: 'Wind and berth both lie north, so approach into the wind: it is a free brake. Fenders out before you enter. Come in at about 20° to the pontoon, turn parallel one boat width off, then a touch astern.' }],
    setup: (s) => { s.clear(); s.setConditions(sea({ wind: 7, gust: 0.1, shift: 3, fetch: 2500 })); Object.assign(s.boat.c, { mainHoist: 0, jibUnfurl: 0 }); s.place(MARINA.entrance.x + 2, MARINA.southZ + 75, 0, 0.6); Object.assign(s.boat.c, { mainsheet: 0, jibsheet: 0 }); s.boat.main.angle = 0; s.marks = [{ x: MARINA.berth.x + 0.1, z: MARINA.berth.z, kind: 'pin', name: 'Your berth', active: true }]; },
    steps: [
      { say: 'Start the engine and put it slow ahead.', why: 'Drag the throttle or use the keys. Neutral is in the middle.', ui: ['engine'], cam: 'chase', test: (s) => (s.boat.c.engineOn && s.boat.prop > 0.12 ? 1 : s.boat.c.engineOn ? 0.5 : 0) },
      { say: 'Put the fenders out, port side.', why: 'Do it outside, while there is time.', ui: ['fender'], test: (s) => (s.fenders ? 1 : 0) },
      { say: 'Enter the harbour between the red and green lights, at 4 knots or less.', why: 'Red to port, green to starboard when entering, in the region A buoyage system used in Europe.', ui: ['wheel', 'engine'], enter: (_s, L) => { L.data.fast = 0; }, test: (s, L, dt) => { const b = s.boat; if (b.z < MARINA.southZ + 10 && kn(s) > 4.4) L.data.fast += dt; return b.z < MARINA.southZ - 14 ? 1 : clamp((MARINA.southZ + 75 - b.z) / 90, 0, 0.98); } },
      { say: 'Approach the marked berth on the east side of the visitors\' pontoon, below 2.5 knots.', why: 'The pontoon will be on your port side. Go to neutral early; she carries her way for a long distance.', ui: ['engine', 'map'], test: (s) => { const b = s.boat, d = Math.hypot(b.x - MARINA.berth.x, b.z - MARINA.berth.z); return d < 16 && kn(s) < 2.6 ? 1 : clamp(1 - d / 170, 0, 0.95); } },
      { say: 'Stop alongside, less than 1.5 m off, and press "Make fast".', why: 'A short burst astern stops her and walks the stern to port, towards the pontoon.', ui: ['engine', 'lines'], cam: 'top', test: (s) => (s.lines ? 1 : clamp(1 - Math.abs(s.boat.x - 1.72 - 541.5) / 14, 0, 0.9)) },
    ],
    quiz: [
      { q: 'A right-handed propeller going astern pulls the stern to…', a: ['starboard', 'port', 'neither side', 'windward'], ok: 1, why: 'That is why coming port side to is easier on this boat.' },
      { q: 'The best speed for coming alongside is…', a: ['fast, for good steering', 'as slow as still gives you control', '4 knots', 'full astern'], ok: 1, why: 'Never approach a dock faster than you are willing to hit it.' },
      { q: 'You turn hard to port away from a dock on your starboard side. The danger is…', a: ['the bow hitting the dock', 'the stern swinging into the dock', 'the engine stalling', 'nothing'], ok: 1, why: 'She pivots near the mast, so the stern swings to starboard.' },
    ],
  },
  {
    id: 'rules', name: 'Rules of the road', line: 'Who gives way, and how', minutes: 10, learn: ['Decide who gives way in seven encounters', 'Act early and obviously', 'Hold your course when you stand on'],
    cards: [{ h: 'Is there a risk of collision?', p: 'Take a bearing of the other vessel and watch it. If the bearing stays the same while she gets closer, you will meet.', fig: 'bearing' }, { h: 'Between sailing vessels', p: 'Opposite tacks: port tack keeps clear of starboard tack. Same tack: the windward boat keeps clear. If you are on port tack and cannot tell what the other is on, keep clear.', fig: 'colreg' }, { h: 'Everyone else', p: 'Overtaking vessels always keep clear. Power keeps clear of sail, but not in a narrow channel, and not of you when you are the one overtaking. With your engine in gear, you are a power vessel.' }],
    setup: (s, L) => { s.clear(); ['luffing', 'irons', 'pinching', 'gybe', 'bythelee', 'slowtack', 'mobfar'].forEach((m) => s.watch.muted.add(m)); startEncounter(s, L, 0); },
    steps: [{ say: 'Decide who gives way, then steer accordingly until you are clear.', why: 'The crew holds the course until you take the wheel. When you give way, turn at least 20° so that the other skipper can see it.', ui: ['wheel', 'map'], cam: 'chase', test: runEncounter }],
    quiz: [
      { q: 'Two yachts meet. You are on port tack, she is on starboard. Who keeps clear?', a: ['You', 'She does', 'The faster one', 'The larger one'], ok: 0, why: 'Rule 12: port tack keeps clear of starboard tack.' },
      { q: 'You sail past a slow motorboat from behind. Who keeps clear?', a: ['The motorboat: power gives way to sail', 'You: you are overtaking', 'Both', 'Neither'], ok: 1, why: 'Rule 13 overrides the sail-over-power rule.' },
      { q: 'The bearing of a ship stays constant and she gets bigger. This means…', a: ['she is stopped', 'you are on a collision course', 'she passes behind', 'she passes ahead'], ok: 1, why: 'Constant bearing and decreasing range is the classic sign of a collision course.' },
    ],
  },
];

function keep(s: Sim, L: Run) { if (s.holdHeading === null) { L.data.idle = s.helmInput === 0 ? (L.data.idle ?? 0) + 1 : 0; if (L.data.idle > 90) { L.data.idle = 0; s.holdHeading = L.data.course * DEG; } } }
function near(s: Sim, w: 'main' | 'jib', tol: number) { return Math.abs(Math.abs(s.boat[w].angle) - s.ideal[w]) < tol * DEG; }
function gybePair(say: string): Step[] {
  return [
    { quiet: true, say, why: 'Boom within about 12° of the centreline.', ui: ['main'], enter: (s, L) => { L.data.side = onTack(s); L.data.home = L.i; }, test: (s, L, dt) => L.hold(Math.abs(s.boat.main.angle) < 13 * DEG && twa(s) > 125, 1, dt) },
    { quiet: true, say: 'Gybe: turn slowly through dead downwind until the wind is on the other quarter.', why: 'Keep the main in until the boom has crossed.', ui: ['wheel'], cam: 'chase', enter: (s, L) => { L.data.bad = s.watch.list.filter((m) => m.info.id === 'gybe').length; }, test: (s, L, dt) => { if (s.watch.list.filter((m) => m.info.id === 'gybe').length > L.data.bad) L.data.bad = 1e9; const over = onTack(s) !== L.data.side && Math.sign(s.boat.main.angle) === -onTack(s); return over ? 0.5 + 0.5 * L.hold(between(twa(s), 120, 174), 2, dt) : clamp((twa(s) - 140) / 80, 0, 0.45); } },
  ];
}

export function score(s: Sim, L: Run) {
  const cut = { 1: 5, 2: 10, 3: 18 }; let v = 100; for (const m of s.watch.list) v -= cut[m.info.severity]; v -= (L.data.miss ?? 0) * 6 + (L.data.over ? 4 : 0) + (L.data.fast > 3 ? 6 : 0) + (L.data.ring > 12 ? 5 : 0); v = clamp(Math.round(v), 0, 100); return { value: v, stars: v >= 85 ? 3 : v >= 60 ? 2 : 1 };
}
