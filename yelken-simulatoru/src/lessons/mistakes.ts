import { DEG, KN } from '../physics/math';
import type { CamId } from '../render/cameras';
import type { Sim } from '../sim';

export interface MistakeInfo {
  id: string; title: string;
  /** what the student sees happening */ what: string;
  /** the physics behind it */ why: string;
  /** what to do now, and next time */ fix: string;
  severity: 1 | 2 | 3;
  /** best camera for the replay */ cam: CamId;
}
export interface Mistake { info: MistakeInfo; t: number; x: number; z: number; note?: string; count: number }

const I = (id: string, severity: 1 | 2 | 3, cam: CamId, title: string, what: string, why: string, fix: string): MistakeInfo => ({ id, severity, cam, title, what, why, fix });
export const CATALOGUE: Record<string, MistakeInfo> = Object.fromEntries([
  I('irons', 2, 'top', 'Stuck in irons', 'The bow is pointing into the wind, the sails are flogging and the boat has stopped.', 'Inside about 40° of the true wind the sails cannot make drive. With no water flowing past it, the rudder cannot turn her either.', 'Hold the genoa out on one side so it fills aback and pushes the bow off. As she drifts astern, reverse the helm. Sheet in once the wind is 50° or more off the bow. Next time, tack with full speed and keep turning.'),
  I('pinching', 1, 'trim', 'Pinching', 'You are pointing so high that the luffs are lifting, and speed is draining away.', 'A narrower angle looks like a shorter route, but lift from the keel falls with the square of speed. Slower means more leeway, so your real track is no better.', 'Bear away a few degrees until both genoa telltales stream aft, let her accelerate, then ease back up.'),
  I('oversheeted', 1, 'trim', 'Main sheeted in too hard', 'The boom is much closer to the centreline than this wind angle needs. She heels but does not go.', 'The airflow has separated from the leeward side of the sail. A stalled sail gives side force and drag in place of drive.', 'Ease the mainsheet until the luff just starts to shake, then haul in only enough to stop it. When in doubt, let it out.'),
  I('jibstall', 1, 'trim', 'Genoa sheeted in too hard', 'The leeward telltales are drooping and the genoa is stalled.', 'The angle between sail and wind is past about 27°, so the flow no longer follows the curve of the sail.', 'Ease the genoa sheet, or head up, until the leeward telltales stream aft again.'),
  I('luffing', 1, 'trim', 'Sails flapping', 'There is wind to use, but the sails are shaking.', 'A sail that lines up with the apparent wind has no angle of attack, so there is no lift. Flogging also destroys sailcloth.', 'Haul in until the shaking just stops, or bear away.'),
  I('gybe', 3, 'masthead', 'Uncontrolled gybe', 'The boom crashed across the cockpit with the mainsheet eased.', 'With the wind behind you the leech catches it from the wrong side and the whole sail swings through 150° at once. It can break the rig, and the boom can kill.', 'Before a gybe, haul the main in to the centreline, turn slowly through dead downwind, then ease it out on the new side. Call "stand by to gybe" and keep heads down.'),
  I('bythelee', 1, 'top', 'Sailing by the lee', 'The wind is coming over the same side as the boom.', 'You have turned past dead downwind. A small shift or a wave is now enough to throw the boom across.', 'Head up a little towards the side the wind should come from, until it is over the opposite quarter to the boom.'),
  I('overpowered', 2, 'water', 'Overpowered', 'She is heeled more than 30°, with heavy helm.', 'Heeling force grows with the square of the wind speed. Past about 25° the keel and rudder lose grip and the hull drags more, so extra heel makes her slower.', 'Ease the mainsheet or traveller at once. If it keeps happening, reef. The time to reef is when you first think of it.'),
  I('roundup', 2, 'chase', 'Rounding up out of control', 'She turned into the wind although you were steering the other way.', 'The heeled hull and the drive now far out to leeward both twist the bow to windward, while the rudder is lifting out of the water and stalling.', 'Dump the mainsheet first, because more helm will not work. When she comes upright, steer again. Then reef.'),
  I('slowtack', 1, 'top', 'Tack lost too much speed', 'You came out of the tack with less than half your speed.', 'The turn was too slow, or began without enough speed. Momentum has to carry the boat across the no-go zone.', 'Build speed first, turn steadily with about half helm, and straighten up as soon as the sails fill on the new side.'),
  I('backed', 1, 'masthead', 'Genoa left aback', 'The genoa is still sheeted on the old side and is pushing the bow away.', 'Backed cloth is a brake at the front of the boat.', 'Release the old sheet as the genoa starts to fill from the wrong side, then haul in on the new side. Use "Tack genoa".'),
  I('rudder', 1, 'chase', 'Too much helm', 'You are holding the rudder hard over at speed.', 'Past about 20° to 25° the flow separates from the blade. It turns the boat less and acts as a brake.', 'Use smaller, slower movements and wait for her to answer.'),
  I('aground', 3, 'chase', 'Aground', 'The keel has touched the bottom. You draw 1.95 m.', 'The depth fell below your draught. Colour helps: turquoise is shallow, dark blue is deep.', 'Ease the sheets, turn back the way you came and heel her to reduce draught, or go astern under engine. Check the chart and depth sounder before standing into the shore.'),
  I('shallow', 1, 'top', 'Running out of water', 'There is little water left under the keel and it is getting shallower.', 'At 5 knots you cover 2.5 metres every second. The bottom shoals fast near the shore.', 'Turn towards deeper, darker water now.'),
  I('collision', 3, 'chase', 'Collision', 'You hit something.', 'Six tonnes at walking pace carries enough energy to crush a hand or hole a hull.', 'Go slowly and leave room for a way out. Never fend off with arms or legs: use a fender.'),
  I('dockfast', 2, 'top', 'Too fast near the dock', 'You are close to the pontoon with more than 2.5 knots on.', 'A yacht has no brakes. Stopping distance grows with the square of speed, and reverse gear needs seconds to bite.', 'Come in as slowly as you are prepared to hit it. Go to neutral early and use short bursts.'),
  I('mobfast', 3, 'water', 'Too fast at the casualty', 'You reached the person in the water with too much speed.', 'Above about 1.5 knots nobody can hold on to a line, and the hull can injure them.', 'Go round again. Approach on a close reach, from where you can let both sails fly to stop.'),
  I('mobprop', 3, 'water', 'Propeller turning near the casualty', 'The engine was in gear within a few metres of the person.', 'A turning propeller causes terrible injuries.', 'Go to neutral before the person is alongside.'),
  I('mobfar', 2, 'top', 'Too far from the casualty', 'You sailed more than 150 m away.', 'In half a metre of sea a head disappears at about 100 m. Contact lost is very hard to regain.', 'Turn back sooner. One crew member points at the casualty and does nothing else.'),
  I('colreg', 3, 'top', 'Broke the collision rules', 'You did not do what the rules require of your vessel.', 'The rules only work when each skipper can predict the other.', 'If you must give way, act early and make a large, obvious change of course. If you stand on, hold course and speed, but be ready to act.'),
  I('reefload', 2, 'bow', 'Reefing a loaded sail', 'You tried to reef with the mainsail full of wind.', 'Pressure jams the slides against the mast, so the sail will not come down, and it can tear.', 'Head up to a close reach and ease the mainsheet until the main shakes. Then lower, tie in the reef and hoist again.'),
  I('hoistload', 2, 'bow', 'Hoisting with the wind in the sail', 'You tried to hoist or lower the main while it was filling.', 'A full sail presses the battens into the rigging and overloads the halyard.', 'Point into the wind, with the mainsheet loose, before you hoist or lower.'),
].map((m) => [m.id, m]));

/** Watches the simulation and reports errors as they happen. */
export class MistakeWatch {
  readonly list: Mistake[] = [];
  readonly muted = new Set<string>();
  onMistake: (m: Mistake, first: boolean) => void = () => {};
  private held = new Map<string, number>(); private cool = new Map<string, number>();
  private tackT = -99; private entry = 0; private side = 0; private preTack = 0; private headBefore = 0; private roundT = 0;
  constructor(private s: Sim) {}
  reset() { this.list.length = 0; this.muted.clear(); this.held.clear(); this.cool.clear(); this.side = 0; this.tackT = -99; }

  report(id: string, note?: string) {
    if (this.muted.has(id)) return; const c = this.cool.get(id) ?? -99; if (this.s.time - c < 14) return; this.cool.set(id, this.s.time);
    const b = this.s.boat, prev = this.list.filter((m) => m.info.id === id).length, m: Mistake = { info: CATALOGUE[id], t: this.s.time, x: b.x, z: b.z, note, count: prev + 1 };
    this.list.push(m); this.onMistake(m, prev === 0);
  }
  private hold(id: string, cond: boolean, secs: number, dt: number, note?: string) { const t = cond ? (this.held.get(id) ?? 0) + dt : 0; if (t > secs) { this.held.set(id, 0); this.report(id, note); } else this.held.set(id, t); }

  step(dt: number) {
    const s = this.s, b = s.boat, c = b.c, twa = b.twa / DEG, a = Math.abs(twa), kn = b.stw / KN, sailing = c.mainHoist > 0.6 || c.jibUnfurl > 0.3, power = c.engineOn && Math.abs(b.prop) > 0.05;
    const turning = Math.abs(b.r / DEG) > 2.5, both = c.mainHoist > 0.6, windy = b.tws > 3 * KN;
    // tack bookkeeping
    const side = Math.sign(twa); if (this.side && side !== this.side && a < 90) { this.tackT = s.time; this.entry = this.preTack; s.stats.tacks++; } else if (this.side && side !== this.side) s.stats.gybes++;
    this.side = side; if (a > 36 && !turning) this.preTack = kn;
    const since = s.time - this.tackT, tacking = since < 12 || (turning && a < 45);
    if (since > 6 && since < 6 + dt * 1.5 && sailing && !power && this.entry > 2.5 && kn < this.entry * 0.45) this.report('slowtack', `${this.entry.toFixed(1)} kn before, ${kn.toFixed(1)} kn after`);
    if (sailing && windy && !power && !s.mooredOrHoveTo) {
      this.hold('irons', a < 30 && Math.abs(kn) < 1, 4, dt);
      this.hold('pinching', !tacking && a > 24 && a < 41 && (b.jib.luff > 0.35 || a < 33) && kn > 1 && c.jibUnfurl > 0.4, 7, dt, `${a.toFixed(0)}° to the true wind`);
      const id = s.ideal, main = Math.abs(b.main.angle), jib = Math.abs(b.jib.angle);
      this.hold('oversheeted', both && !tacking && a > 52 && b.main.stall > 0.5 && id.main - main > 15 * DEG, 9, dt, `boom ${(main / DEG).toFixed(0)}°, better near ${(id.main / DEG).toFixed(0)}°`);
      this.hold('jibstall', c.jibUnfurl > 0.4 && !tacking && a > 52 && a < 135 && b.jib.stall > 0.5 && id.jib - jib > 15 * DEG, 9, dt);
      this.hold('luffing', !tacking && a > 48 && a < 150 && ((both && b.main.luff > 0.7) || (c.jibUnfurl > 0.4 && b.jib.luff > 0.7)) && !s.reefing, 9, dt);
      this.hold('bythelee', b.byTheLee > 9 * DEG && c.mainsheet > 0.3, 2.5, dt);
      this.hold('overpowered', Math.abs(b.heel) > 30 * DEG, 4, dt, `${Math.abs(b.heel / DEG).toFixed(0)}° of heel`);
      this.hold('backed', b.jibBacked && since < 25 && since > 5.5 && a > 25, 1.5, dt);
      // turning to windward against the helm
      const up = side * b.r / DEG > 4, against = side * b.rudder / DEG < -14; if (up && against && Math.abs(b.heel) > 24 * DEG) this.roundT += dt; else this.roundT = Math.max(0, this.roundT - dt); if (this.roundT > 1.4) { this.roundT = 0; this.report('roundup'); }
    }
    this.hold('rudder', Math.abs(b.rudder) > 27 * DEG && kn > 3.2 && !s.mooredOrHoveTo, 3, dt);
    this.hold('shallow', b.depth < 3.1 && b.depth > 1.9 && kn > 1.5 && !s.inHarbour, 0.6, dt, `${b.depth.toFixed(1)} m deep`);
    if (s.inHarbour) this.hold('dockfast', s.dockDistance() < 14 && Math.abs(kn) > 2.6, 0.8, dt, `${Math.abs(kn).toFixed(1)} kn`);
    const m = s.mob; if (m.active && !m.recovered) {
      const d = Math.hypot(m.x - b.x, m.z - b.z); this.hold('mobfar', d > 150, 0.1, dt, `${d.toFixed(0)} m away`);
      if (d < 4.2 && s.time - m.t0 > 12) { if (b.sog / KN > 2.4) this.report('mobfast', `${(b.sog / KN).toFixed(1)} kn`); if (Math.abs(b.prop) > 0.1) this.report('mobprop'); }
    }
    for (const e of b.events) {
      if (e.type === 'gybe' && e.slam > 0.62 && c.mainsheet > 0.22) this.report('gybe');
      else if (e.type === 'aground') this.report('aground', `${b.depth.toFixed(1)} m deep`);
      else if (e.type === 'collision' && (e.speed > 0.32 || e.kind === 'vessel' || e.kind === 'boat')) this.report('collision', `${(e.speed / KN).toFixed(1)} kn into the ${e.kind === 'vessel' ? 'other vessel' : e.kind}`);
    }
    b.events.length = 0;
  }
}

/** One-line running commentary, for things that are not yet mistakes. */
export function coach(s: Sim): { text: string; tone: 'good' | 'hint' | 'warn' } | null {
  const b = s.boat, c = b.c, a = Math.abs(b.twa / DEG), kn = b.stw / KN; if (s.lines) return { text: 'Made fast.', tone: 'good' };
  if (c.engineOn && c.mainHoist < 0.3 && c.jibUnfurl < 0.3) return s.inHarbour && Math.abs(kn) > 3 ? { text: 'Harbour speed: come down to 3 knots or less.', tone: 'warn' } : null;
  if (b.tws < 2 * KN || (c.mainHoist < 0.3 && c.jibUnfurl < 0.3)) return null;
  if (Math.abs(b.heel) > 27 * DEG) return { text: 'Heeling hard: ease the mainsheet.', tone: 'warn' };
  if (b.byTheLee > 4 * DEG && c.mainsheet > 0.3) return { text: `Close to a gybe: steer ${b.twa > 0 ? 'to port' : 'to starboard'}.`, tone: 'warn' };
  if (a < 33) return { text: kn < 1.5 ? 'No-go zone and no speed: back the genoa to push the bow off.' : `No-go zone: bear away ${b.twa > 0 ? 'to port' : 'to starboard'}, or keep turning to tack.`, tone: 'warn' };
  if (b.jibBacked) return { text: 'Genoa is aback: tack it across.', tone: 'hint' };
  const id = s.ideal, dm = (id.main - Math.abs(b.main.angle)) / DEG, dj = (id.jib - Math.abs(b.jib.angle)) / DEG;
  if (a < 52 && b.jib.luff > 0.3) return { text: 'Genoa luff is lifting: bear away a little.', tone: 'hint' };
  if (c.jibUnfurl > 0.4 && a < 140 && Math.abs(dj) > 8 && Math.abs(dj) >= Math.abs(dm)) return { text: dj > 0 ? 'Genoa is stalled: ease its sheet.' : 'Genoa is luffing: haul in its sheet.', tone: 'hint' };
  if (Math.abs(dm) > 8) return { text: dm > 0 ? 'Main is stalled: ease the mainsheet.' : 'Main is luffing: haul in the mainsheet.', tone: 'hint' };
  if (Math.abs(b.rudder) < 14 * DEG && kn > 2) return { text: 'Well trimmed. Keep her there.', tone: 'good' };
  return null;
}
