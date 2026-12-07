// Sound Effect Shoes: which movement is happening, from the shoes' packets.
// Used by index.html, and by a node test on a laptop.
//
// Each shoe reports steps, walk / run / still, spins, pose, a signed sideways
// push, and how far the shoe has flipped (0-180). This file combines a pair
// of shoes into one movement, and a second pair (player 2) for a foot tap.
// Speed and the feet-to-sky stage are a detail on that one movement.
(function (root) {
'use strict';

// =====================================================================
//  App-side thresholds, all in one place. Times in milliseconds.
//  One-foot hit sizes (stomp g, spin deg/s on the shoe) are in
//  xiao_foot/config.h. These are first guesses, not tuned on real feet.
// =====================================================================
const TUNING = {
  LIVE_MS: 1000,                // no packet from a shoe for this long = shoe not connected

  // Walking / running: with both shoes, the feet have to take turns
  TURN_MIN_MS: 150,             // a left step and a right step closer than this = both feet together, not a turn
  TURN_MAX_MS: 1500,            // further apart than this = not a turn
  TURN_WINDOW_MS: 3000,         // count turns in this window...
  TURNS_NEEDED: 2,              // ...this many = walking (running if the rate is high)
  STOP_MS: 2000,                // no step for this long = not walking any more

  // Walking vs running, by step rate in steps per minute, both feet counted
  // (a person walks at ~100-120, runs at ~150-180). With one shoe, that foot's rate x 2.
  RUN_SPM: 150,                 // this fast or faster = running (the graph's slider changes it)
  RUN_HYST_SPM: 10,             // must drop this far under RUN_SPM to go back to walking
  WALK_FAST_SPM: 100,           // a walk at or above this (and under the run line) is the fast walk
  FOOT_RATE_GAPS: 4,            // each foot's rate averages its last this many gaps between steps
  FOOT_STOP_MS: 3000,           // a foot's rate starts fresh after a gap this long (one missed step is shorter)
  RATE_LATE: 1.5,               // the rate only starts falling once the next step is this many average gaps late
  WALK_MIN_SPM: 40,             // slowest rate that still counts as walking (= TURN_MAX_MS 1500)

  SPIN_TOGETHER_MS: 1200,       // both feet spinning this close together = one spin
  SPIN_MED_DPS: 300,            // peak |yaw| from here up to SPIN_FAST_DPS = a medium spin
  SPIN_FAST_DPS: 600,           // peak |yaw| above this = a fast spin. Under SPIN_MED_DPS = slow

  EVENT_HOLD_MS: 900,           // a quick move (spin, jump, stomp, tap) stays "now" this long

  // Jump with both feet: both in the air together, then both land together
  JUMP_LAND_TOGETHER_MS: 200,   // the two landings at most this far apart
  JUMP_MIN_AIR_MS: 120,         // both feet in the air together at least this long...
  JUMP_MAX_AIR_MS: 1000,        // ...and at most this long

  // One-foot hop: the hopping foot leaves and lands, the other foot never touches
  // the floor during that flight, and both shoes were weightless in the air.
  HOP_MIN_AIR_MS: 80,

  // Side step: right small step right, left small step right, left small step left,
  // right small step left, and repeat. The sign is the sideways push while that foot was up.
  SIDE_MIN_AIR_MS: 40,          // a small step, shorter than a normal walking swing
  SIDE_MAX_AIR_MS: 320,
  SIDE_PUSH_G: 0.35,            // |sideways push| at least this, or the step is not sideways
  SIDE_FAST_GAP_MS: 420,        // average gap between the side steps at or under this = the fast version
  SIDE_HOLD_MS: 1400,           // keep showing the side step this long after a finished cycle

  // Dancer's pose: one laser stays on the floor, the other stays off it
  DANCER_HOLD_MS: 1500,         // one foot down and the other up, both for at least this long
  DANCER_SPIN_DEG: 300,         // yaw added up across hops, while the pose holds
  DANCER_HOPS: 2,               // at least this many hops of the standing foot during the pose

  // Feet to sky, in three stages. Flip is 0 flat, 180 sole-up.
  SKY_HOLD_MS: 800,             // stage 3: both feet past the line, held this long
  SKY_FLIP_DONE: 120,           // stage 3 flip (degrees), both feet
  SKY_STAGE2_FLIP: 70,          // the first foot has risen at least this far before the second starts
  SKY_FLIP_CLIMB: 25,           // a foot has to gain at least this many degrees to count as rising
  SKY_FLIP_SLOW_DPS: 40,        // rising slower than this (deg/s) is the gradual lift
  SKY_GYRO_LOW: 80,             // rotation (deg/s, any axis) at or under this counts as a quiet lift
  SKY_CLIMB_MS: 400,            // the rise has to last at least this long

  // Stomp speed, from the gap between stomps. A stomp still counts while running.
  STOMP_FAST_MS: 450,           // gaps at or under this = fast stomps
  STOMP_SLOW_MS: 800,           // gaps at or over this = slow stomps. In between = medium
  OTHER_FOOT_DOWN_MS: 80,       // the other foot has been down at least this long (else it's a jump landing)
  STOMP_MIN_G: 0,               // g. A stomp has to hit at least this hard (0 = take every shoe STOMP). Calibration sets it above this wearer's normal landings

  // Foot tap between two players: a sharp mostly-sideways spike on one shoe of
  // each player, close together, and neither shoe lands.
  TAP_G: 1.2,                   // |sideways push| at least this
  TAP_SIDE_RATIO: 0.55,         // |push| at least this fraction of the total peak g (mostly sideways)
  TAP_MS: 50,                   // the two spikes at most this far apart
  TAP_LOCK_MS: 300,             // don't count another tap until this long after the last one

  TEST_STATE_MS: 2500,          // the Test button holds a lasting movement this long
};

// kind 'state' = lasts while you do it (sound loops by default),
// 'event' = a quick move (sound plays once). feet 2 = needs both shoes of a pair.
// Speed and the sky stage are current.detail, not extra slots.
const MOVES = [
  {key:'still',  n:1,  name:'Standing still',          kind:'state', feet:1, how:'No other movement. Sound loops while you stand.'},
  {key:'walk',   n:2,  name:'Walking',                 kind:'state', feet:1, how:'Left and right landings taking turns. Slow under 100 steps/min, fast from there up to the run line.'},
  {key:'run',    n:3,  name:'Running',                 kind:'state', feet:1, how:'Landings at or above the run line on the step-rate graph.'},
  {key:'spin',   n:4,  name:'Spin',                    kind:'event', feet:1, how:'A full 360 on the gyro. Slow about 120–300 °/s, medium 300–600, fast over 600.'},
  {key:'side',   n:5,  name:'Side step',               kind:'state', feet:2, how:'Right foot steps right, left foot steps right, left foot steps left, right foot steps left, and repeat. A shorter gap is the fast version.'},
  {key:'stomp',  n:6,  name:'Stomp',                   kind:'event', feet:1, how:'A hard gyro hit as the laser sees the floor, including while running. Speed is the gap between stomps.'},
  {key:'jump',   n:7,  name:'Jump (both feet)',        kind:'event', feet:2, how:'Both distance sensors leave the floor and come back together.'},
  {key:'hop',    n:8,  name:'One-foot jump',           kind:'event', feet:2, how:'One foot leaves and lands. The other stays off the floor the whole time, and both shoes go weightless.'},
  {key:'dancer', n:9,  name:"Dancer's pose",           kind:'state', feet:2, how:'One distance sensor stays on the floor. The other stays off it.'},
  {key:'djump',  n:10, name:"Dancer's pose jump",      kind:'event', feet:2, how:'From the pose, the standing foot hops. The raised shoe stays up in the same pose.'},
  {key:'dspin',  n:11, name:"Dancer's pose hop-spin",  kind:'event', feet:2, how:'The turn is the yaw added up across several hops, while the pose holds.'},
  {key:'sky',    n:12, name:'Feet to sky',             kind:'state', feet:2, how:'One foot rises slowly, then the other, then both are flipped past 120° and held. The stage shows next to the name.'},
  {key:'tap',    n:13, name:'Foot tap',                kind:'event', feet:4, how:'A sharp sideways hit on one shoe of each player, within about 50 ms, with no landing.'},
];
const MOVE = Object.fromEntries(MOVES.map(m => [m.key, m]));
const RANK = {tap:100, dspin:90, djump:85, hop:80, jump:80, stomp:70, spin:70, side:60, sky:55, dancer:40, run:30, walk:20, still:0};

const STILL = 0, WALK = 1, RUN = 2, SPIN = 3;
const GAIT_NAMES = ['STILL', 'WALK', 'RUN', 'SPIN'];
const POSE_FLAT = 0, POSE_TIPTOE = 1, POSE_HEEL = 2, POSE_SIDE = 3, POSE_SKY = 4;
const POSE_NAMES = ['FLAT', 'TIPTOE', 'HEEL', 'SIDE', 'SKY'];
const EVENT_STOMP = 1, EVENT_TOE_TAP = 2, EVENT_KICK = 3, EVENT_SHUFFLE = 4;
const EVENT_NAMES = ['-', 'STOMP', 'TOE TAP', 'KICK', 'SHUFFLE'];
const FLAG_DOWN = 0x02;
const FLAG_AIRBORNE = 0x10;
const SHOE_IDS = ['L', 'R', 'L2', 'R2'];
const FOOT_NAME = {L:'left', R:'right', L2:'left', R2:'right'};
const PLAYER = {L:1, R:1, L2:2, R2:2};
// Right +, left +, left −, right −. Player 2 uses L2 / R2 with the same signs.
const SIDE_SEQ = [['R', 1], ['L', 1], ['L', -1], ['R', -1]];

function newFoot(id){
  return { id, last:-1e9, d:null, down:false, downSince:0, upSince:0, state:STILL, pose:POSE_FLAT, poseSince:0,
    steps:0, spins:0, events:0, lastLand:null, lastEvent:0, pendingLand:null,
    pushPeak:0, sawAir:false, flip:0, prevFlip:0, gyro:0, yaw:0, yawPeak:0,
    climbSince:0, climbFrom:0, flipHighSince:0, tapAt:-1e9, hitG:0, hitAt:-1e9 };
}
function newPair(a, b, player){
  return { a, b, player, lastStep:null, turns:[], running:false,
    sideIdx:0, sideMark:0, sideGaps:[], sideUntil:-1e9, sideFast:false,
    dancerOk:false, dancerStand:a, dancerRaised:b, dancerYaw:0, dancerHops:0,
    lastStomp:-1e9 };
}

class MovementDetector {
  constructor(opts = {}){
    this.T = Object.assign({}, TUNING, opts.tuning || {});
    this.requireTurns = opts.requireTurns !== undefined ? opts.requireTurns : true;
    this.onLog = opts.onLog || (() => {});
    this.reset();
  }

  reset(){
    this.feet = Object.fromEntries(SHOE_IDS.map(id => [id, newFoot(id)]));
    this.pairs = [newPair('L', 'R', 1), newPair('L2', 'R2', 2)];
    this.stepTimes = Object.fromEntries(SHOE_IDS.map(id => [id, []]));
    this.running = false;
    this.seq = 0;
    this.current = {key:'still', why:'start', detail:'', since:0, isEvent:false, id:0};
    this.eventUntil = -1e9;
    this.lastSpin = {t:-1e9, foot:null};
    this.lastTap = -1e9;
    this.forced = null;
    this.counts = Object.fromEntries(MOVES.map(m => [m.key, 0]));
  }

  isLive(id, now){ return now - this.feet[id].last < this.T.LIVE_MS; }
  pairOf(id){ return this.pairs[PLAYER[id] === 1 ? 0 : 1]; }
  bothOf(pair, now){ return this.isLive(pair.a, now) && this.isLive(pair.b, now); }
  log(text){ this.onLog(text); }
  who(pair){ return pair.player === 2 ? 'player 2 ' : ''; }

  ingest(id, d, now){
    const f = this.feet[id], down = !!(d.flags & FLAG_DOWN);
    const fresh = !this.isLive(id, now);
    const prev = f.last;
    const dt = (!fresh && now > prev) ? Math.min(0.25, (now - prev) / 1000) : 0;
    f.last = now; f.d = d; f.state = d.state; f.yaw = d.yaw || 0; f.gyro = d.gyro || 0; f.flip = d.flip || 0;
    // The shoe's STOMP arrives a packet or two after the hit, so keep the hardest recent hit.
    if (!(now - f.hitAt <= 300) || (d.peakG || 0) >= f.hitG){ f.hitG = d.peakG || 0; f.hitAt = now; }
    if (fresh){
      f.down = down; f.downSince = f.upSince = now;
      f.steps = d.steps; f.spins = d.spins; f.events = d.events;
      f.pose = d.pose; f.poseSince = now; f.prevFlip = f.flip;
      return;
    }
    // Push and weightlessness on the way up, in the air, and on the packet that lands
    // (that packet still carries the peak from the end of the flight).
    const wasUp = !f.down;
    if (!down || wasUp){
      if (Math.abs(d.push || 0) >= Math.abs(f.pushPeak)) f.pushPeak = d.push || 0;
      if (d.flags & FLAG_AIRBORNE) f.sawAir = true;
    }
    if (Math.abs(f.yaw) > f.yawPeak) f.yawPeak = Math.abs(f.yaw);
    this._climb(f, d, now);
    if (down !== f.down){ f.down = down; if (down) f.downSince = now; else f.upSince = now; }
    if (d.pose !== f.pose){ f.pose = d.pose; f.poseSince = now; }

    const airborne = !!(d.flags & FLAG_AIRBORNE);
    const airMs = (d.air10 || 0) * 10;
    if (f.pendingLand !== null && (!airborne || now - f.pendingLand > 200)){
      this._landing(id, f.pendingLand, airMs, f.pushPeak, f.sawAir);
      f.pendingLand = null; f.pushPeak = 0; f.sawAir = false;
    }
    const newSteps = (d.steps - f.steps + 65536) % 65536; f.steps = d.steps;
    if (newSteps > 0 && newSteps < 10){
      if (airborne) f.pendingLand = now;
      else { this._landing(id, now, airMs, f.pushPeak, f.sawAir); f.pushPeak = 0; f.sawAir = false; }
    }
    const newSpins = (d.spins - f.spins + 256) % 256; f.spins = d.spins;
    if (newSpins > 0 && newSpins < 10) this._spin(id, now);
    const newEvents = (d.events - f.events + 256) % 256; f.events = d.events;
    if (newEvents > 0 && newEvents < 10) this._footEvent(id, d.event, now, d);
    if (newSteps === 0) this._tap(id, d, now);
    this._latchDancer(this.pairOf(id), now);
    this._dancerYaw(id, d, dt, now);
  }

  _climb(f, d, now){
    const T = this.T, flip = d.flip || 0, gyro = d.gyro || 0;
    if (flip >= T.SKY_FLIP_DONE){ if (!f.flipHighSince) f.flipHighSince = now; }
    else f.flipHighSince = 0;
    if (gyro <= T.SKY_GYRO_LOW && flip >= f.prevFlip - 2){
      if (!f.climbSince && flip > f.prevFlip + 0.4){ f.climbSince = now; f.climbFrom = f.prevFlip; }
    } else if (gyro > T.SKY_GYRO_LOW) f.climbSince = 0;
    if (flip + 12 < f.prevFlip) f.climbSince = 0;
    f.prevFlip = flip;
  }
  _climbing(f, now){
    const T = this.T;
    if (!f.climbSince) return false;
    const dt = (now - f.climbSince) / 1000;
    if (dt * 1000 < T.SKY_CLIMB_MS) return false;
    const rise = f.flip - f.climbFrom;
    if (rise < T.SKY_FLIP_CLIMB) return false;
    if (rise / dt > T.SKY_FLIP_SLOW_DPS) return false;
    if (f.gyro > T.SKY_GYRO_LOW) return false;
    return true;
  }

  _landing(id, now, air, push, sawAir){
    this._recordStepTime(id, now);
    const pair = this.pairOf(id);
    this._recordTurn(pair, id, now);
    const T = this.T, f = this.feet[id];
    const otherId = id === pair.a ? pair.b : pair.a;
    const o = this.feet[otherId];
    f.lastLand = {t:now, air, used:false};
    const both = this.bothOf(pair, now);
    let used = false;
    if (both){
      const ol = o.lastLand;
      if (ol && !ol.used && now - ol.t <= T.JUMP_LAND_TOGETHER_MS){
        const together = Math.min(now, ol.t) - Math.max(now - air, ol.t - ol.air);
        if (together >= T.JUMP_MIN_AIR_MS && together <= T.JUMP_MAX_AIR_MS){
          used = true; if (ol) ol.used = true;
          this._fire('jump', now, `${this.who(pair)}both feet landed ${Math.round(now - ol.t)} ms apart, ${Math.round(together)} ms in the air together`);
        }
      }
      const raised = this.feet[pair.dancerRaised];
      if (!used && pair.dancerOk && id === pair.dancerStand && !raised.down && raised.upSince <= now - Math.max(air, 1)){
        pair.dancerHops++;
        if (sawAir && now - raised.poseSince >= T.DANCER_HOLD_MS){
          used = true;
          this._fire('djump', now, `${this.who(pair)}standing ${FOOT_NAME[id]} foot hopped, ${FOOT_NAME[raised.id]} foot stayed in pose`);
        }
      }
      if (!used && air >= T.HOP_MIN_AIR_MS && !o.down && o.upSince <= now - air && sawAir && o.sawAir){
        used = true;
        this._fire('hop', now, `${this.who(pair)}${FOOT_NAME[id]} foot hopped, ${FOOT_NAME[otherId]} foot stayed up, both weightless`);
      }
    }
    f.lastLand.used = used;
    if (!used) this._side(pair, id, now, air, push);
  }

  _sideSeq(pair){
    return SIDE_SEQ.map(([foot, sign]) => [pair.player === 2 ? foot + '2' : foot, sign]);
  }
  _side(pair, id, now, air, push){
    const T = this.T;
    if (!this.bothOf(pair, now)) return;
    if (air < T.SIDE_MIN_AIR_MS || air > T.SIDE_MAX_AIR_MS || Math.abs(push) < T.SIDE_PUSH_G){
      pair.sideIdx = 0; pair.sideGaps = []; return;
    }
    const seq = this._sideSeq(pair);
    const sign = push > 0 ? 1 : -1;
    const hit = pair.sideIdx < seq.length && id === seq[pair.sideIdx][0] && sign === seq[pair.sideIdx][1];
    if (!hit){
      pair.sideIdx = 0; pair.sideGaps = [];
      if (id === seq[0][0] && sign === seq[0][1]){ pair.sideIdx = 1; pair.sideMark = now; }
      return;
    }
    if (pair.sideIdx > 0) pair.sideGaps.push(now - pair.sideMark);
    pair.sideMark = now;
    pair.sideIdx++;
    if (pair.sideIdx >= seq.length){
      const gaps = pair.sideGaps.slice(-3);
      const avg = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : T.SIDE_FAST_GAP_MS + 1;
      pair.sideFast = avg <= T.SIDE_FAST_GAP_MS;
      pair.sideUntil = now + T.SIDE_HOLD_MS;
      pair.sideIdx = 0;
      pair.sideGaps = [];
      this.log(`${this.who(pair)}side step cycle, ${pair.sideFast ? 'fast' : 'slow'} (gap ${Math.round(avg)} ms)`);
    }
  }

  _spin(id, now){
    const peak = this.feet[id].yawPeak;
    this.feet[id].yawPeak = 0;
    const pair = this.pairOf(id);
    if (this.lastSpin.foot && this.lastSpin.foot !== id && PLAYER[this.lastSpin.foot] === pair.player && now - this.lastSpin.t < this.T.SPIN_TOGETHER_MS){
      this.log(`${FOOT_NAME[id]} foot spun too: both feet together count as one spin`);
      this.lastSpin = {t:-1e9, foot:null};
      return;
    }
    this.lastSpin = {t:now, foot:id};
    const detail = peak >= this.T.SPIN_FAST_DPS ? 'fast' : peak >= this.T.SPIN_MED_DPS ? 'medium' : 'slow';
    this._fire('spin', now, `${this.who(pair)}${FOOT_NAME[id]} foot turned 360 at about ${Math.round(peak)} °/s`, detail);
  }

  _footEvent(id, ev, now, d){
    const T = this.T, pair = this.pairOf(id);
    const otherId = id === pair.a ? pair.b : pair.a;
    const o = this.feet[otherId], both = this.bothOf(pair, now);
    const name = FOOT_NAME[id];
    this.feet[id].lastEvent = ev;
    if (ev !== EVENT_STOMP) return;
    const hit = Math.max(d && d.peakG || 0, now - this.feet[id].hitAt <= 300 ? this.feet[id].hitG : 0);
    if (T.STOMP_MIN_G && hit < T.STOMP_MIN_G){
      this.log(`${name} STOMP ignored: ${hit.toFixed(1)} g is under this wearer's stomp line (${T.STOMP_MIN_G} g)`);
      return;
    }
    if (both && !(o.down && now - o.downSince >= T.OTHER_FOOT_DOWN_MS)){
      this.log(`${name} STOMP ignored: ${FOOT_NAME[otherId]} foot was in the air too (a jump landing)`);
      return;
    }
    let detail = '';
    if (pair.lastStomp > 0){
      const gap = now - pair.lastStomp;
      detail = gap <= T.STOMP_FAST_MS ? 'fast' : gap >= T.STOMP_SLOW_MS ? 'slow' : 'medium';
    }
    pair.lastStomp = now;
    const pace = detail ? `, ${detail}` : '';
    this._fire('stomp', now, `${this.who(pair)}${name} foot hit the floor hard${d.peakG ? ' (' + d.peakG.toFixed(1) + ' g)' : ''}${pace}`, detail);
  }

  _tap(id, d, now){
    const T = this.T, push = d.push || 0, mag = Math.abs(push);
    const peak = Math.max(d.peakG || 0, mag);
    if (mag < T.TAP_G || mag < T.TAP_SIDE_RATIO * peak) return;
    const f = this.feet[id];
    f.tapAt = now;
    if (now - this.lastTap < T.TAP_LOCK_MS) return;
    const mine = PLAYER[id];
    for (const oid of SHOE_IDS){
      if (PLAYER[oid] === mine) continue;
      const o = this.feet[oid];
      if (now - o.tapAt <= T.TAP_MS){
        this.lastTap = now;
        this._fire('tap', now, `player ${mine} ${FOOT_NAME[id]} and player ${PLAYER[oid]} ${FOOT_NAME[oid]} tapped (${mag.toFixed(1)} g sideways)`);
        return;
      }
    }
  }

  _dancer(pair, now){
    if (!this.bothOf(pair, now)) return null;
    const T = this.T, A = this.feet[pair.a], B = this.feet[pair.b];
    if (A.down && now - A.downSince >= T.DANCER_HOLD_MS && !B.down && now - B.upSince >= T.DANCER_HOLD_MS) return {stand:A, raised:B};
    if (B.down && now - B.downSince >= T.DANCER_HOLD_MS && !A.down && now - A.upSince >= T.DANCER_HOLD_MS) return {stand:B, raised:A};
    return null;
  }
  _latchDancer(pair, now){
    const pose = this._dancer(pair, now);
    if (pose){
      pair.dancerOk = true; pair.dancerStand = pose.stand.id; pair.dancerRaised = pose.raised.id;
      return;
    }
    if (!pair.dancerOk) return;
    const raised = this.feet[pair.dancerRaised], stand = this.feet[pair.dancerStand];
    const raisedStill = this.isLive(raised.id, now) && !raised.down && now - raised.poseSince >= this.T.DANCER_HOLD_MS;
    const standOk = this.isLive(stand.id, now) && (stand.down || now - stand.upSince < this.T.JUMP_MAX_AIR_MS);
    if (!(raisedStill && standOk)){
      pair.dancerOk = false; pair.dancerYaw = 0; pair.dancerHops = 0;
    }
  }
  _dancerYaw(id, d, dt, now){
    const pair = this.pairOf(id);
    if (!pair.dancerOk || id !== pair.dancerStand || dt <= 0) return;
    pair.dancerYaw += (d.yaw || 0) * dt;
    if (pair.dancerHops >= this.T.DANCER_HOPS && Math.abs(pair.dancerYaw) >= this.T.DANCER_SPIN_DEG){
      const deg = Math.round(Math.abs(pair.dancerYaw));
      pair.dancerYaw = 0; pair.dancerHops = 0;
      this._fire('dspin', now, `${this.who(pair)}turned ${deg}° across hops while the raised foot stayed in pose`);
    }
  }

  _recordTurn(pair, id, t){
    const T = this.T, last = pair.lastStep;
    const gap = last ? t - last.t : Infinity, otherFoot = last && last.foot !== id;
    if (otherFoot && gap < T.TURN_MIN_MS){
      if (last.turn) pair.turns.pop();
      pair.lastStep = {foot:id, t, turn:false, together:true};
      return;
    }
    const turn = otherFoot && !last.together && gap <= T.TURN_MAX_MS;
    if (turn) pair.turns.push(t);
    pair.lastStep = {foot:id, t, turn, together:false};
    while (pair.turns.length && pair.turns[0] < t - T.TURN_WINDOW_MS) pair.turns.shift();
  }
  recentTurns(now){ const p = this.pairs[0]; return p.turns.filter(t => t > now - this.T.TURN_WINDOW_MS).length; }

  _recordStepTime(id, t){
    const list = this.stepTimes[id];
    if (list.length && t - list[list.length - 1] > this.T.FOOT_STOP_MS) list.length = 0;
    list.push(t);
    while (list.length > this.T.FOOT_RATE_GAPS + 1) list.shift();
  }
  _rate(times, now){
    const n = times.length;
    if (n < 2) return 0;
    const since = now - times[n - 1];
    if (since > this.T.FOOT_STOP_MS) return 0;
    const gaps = [];
    for (let i = 1; i < n; i++) gaps.push(times[i] - times[i - 1]);
    gaps.sort((a, b) => a - b);
    const use = gaps.length >= 4 ? gaps.slice(1, -1) : gaps;
    const gap = use.reduce((a, b) => a + b, 0) / use.length;
    return 60000 / Math.max(gap, since / this.T.RATE_LATE);
  }
  rateZone(spm){ return spm < this.T.WALK_MIN_SPM ? 'still' : spm >= this.T.RUN_SPM ? 'run' : 'walk'; }

  rates(now){
    const live = {}, out = {live};
    for (const id of SHOE_IDS){
      live[id] = this.isLive(id, now);
      out[id] = live[id] ? 2 * this._rate(this.stepTimes[id], now) : 0;
    }
    const both = live.L && live.R ? (out.L + out.R) / 2 : (live.L ? out.L : out.R);
    const both2 = live.L2 && live.R2 ? (out.L2 + out.R2) / 2 : (live.L2 ? out.L2 : out.R2);
    return Object.assign(out, {both, both2, used:both, live});
  }
  runFrom(pair){ return pair.running ? this.T.RUN_SPM - this.T.RUN_HYST_SPM : this.T.RUN_SPM; }
  pairRate(pair, now){
    const r = this.rates(now);
    const a = r.live[pair.a] ? r[pair.a] : 0, b = r.live[pair.b] ? r[pair.b] : 0;
    if (r.live[pair.a] && r.live[pair.b]) return (a + b) / 2;
    return r.live[pair.a] ? a : b;
  }
  footGait(id, now){ return this.isLive(id, now) ? this.feet[id].state : STILL; }
  gaitOf(pair, now){
    const s = [pair.a, pair.b].map(id => this.footGait(id, now));
    const using = this.requireTurns && this.bothOf(pair, now);
    let moving;
    if (using) moving = pair.lastStep && now - pair.lastStep.t < this.T.STOP_MS && pair.turns.filter(t => t > now - this.T.TURN_WINDOW_MS).length >= this.T.TURNS_NEEDED;
    else moving = s.includes(WALK) || s.includes(RUN);
    if (!moving){ pair.running = false; return 'still'; }
    pair.running = this.pairRate(pair, now) >= this.runFrom(pair);
    return pair.running ? 'run' : 'walk';
  }
  gait(now){
    const g = this.gaitOf(this.pairs[0], now);
    this.running = this.pairs[0].running;
    return g;
  }

  _skyStage(A, B, now){
    const T = this.T;
    const high = f => !f.down && (
      (f.pose === POSE_SKY && now - f.poseSince >= T.SKY_HOLD_MS && now - f.upSince >= T.SKY_HOLD_MS) ||
      (f.flip >= T.SKY_FLIP_DONE && f.flipHighSince && now - f.flipHighSince >= T.SKY_HOLD_MS && now - f.upSince >= T.SKY_HOLD_MS));
    if (high(A) && high(B)) return 3;
    const upFar = f => !f.down && f.flip >= T.SKY_STAGE2_FLIP && now - f.upSince >= T.SKY_CLIMB_MS;
    const down = f => f.down && now - f.downSince >= 200;
    if ((upFar(A) && this._climbing(B, now)) || (upFar(B) && this._climbing(A, now))) return 2;
    if ((this._climbing(A, now) && down(B)) || (this._climbing(B, now) && down(A))) return 1;
    return 0;
  }

  _pairLasting(pair, now){
    const who = this.who(pair);
    if (this.bothOf(pair, now)){
      const stage = this._skyStage(this.feet[pair.a], this.feet[pair.b], now);
      if (stage) return ['sky', `${who}feet to sky, stage ${stage}`, `stage ${stage}`, RANK.sky];
      if (pair.sideUntil > now) return ['side', `${who}side step, ${pair.sideFast ? 'short gaps' : 'longer gaps'}`, pair.sideFast ? 'fast' : 'slow', RANK.side];
      const pose = this._dancer(pair, now);
      if (pose) return ['dancer', `${who}balancing on the ${FOOT_NAME[pose.stand.id]} foot, ${FOOT_NAME[pose.raised.id]} foot up`, '', RANK.dancer];
    }
    const g = this.gaitOf(pair, now);
    const spm = Math.round(this.pairRate(pair, now));
    if (g === 'run') return ['run', `${who}fast steps (${spm} steps/min, running from ${this.T.RUN_SPM})`, '', RANK.run];
    if (g === 'walk'){
      const detail = spm >= this.T.WALK_FAST_SPM ? 'fast' : 'slow';
      const turns = pair.turns.filter(t => t > now - this.T.TURN_WINDOW_MS).length;
      return ['walk', `${who}${spm} steps/min` + (this.requireTurns && this.bothOf(pair, now) ? `, feet taking turns (${turns} in 3 s)` : ''), detail, RANK.walk];
    }
    return null;
  }

  _lasting(now){
    if (this.forced && now < this.forced.until) return [this.forced.key, 'test button', '', 1000];
    let best = null;
    for (const pair of this.pairs){
      const got = this._pairLasting(pair, now);
      if (got && (!best || got[3] > best[3])) best = got;
    }
    return best || ['still', 'no other movement', '', 0];
  }

  _fire(key, now, why, detail){
    this.current = {key, why, detail: detail || '', since:now, isEvent:true, id:++this.seq};
    this.eventUntil = now + this.T.EVENT_HOLD_MS;
    this.counts[key]++;
    this.forced = null;
    this.log(`${MOVE[key].n} ${MOVE[key].name.toUpperCase()}${this.current.detail ? ' · ' + this.current.detail : ''}: ${why}`);
  }

  update(now){
    if (now < this.eventUntil) return this.current;
    const [key, why, detail] = this._lasting(now);
    if (this.current.isEvent || key !== this.current.key){
      this.current = {key, why, detail: detail || '', since:now, isEvent:false, id:++this.seq};
      this.counts[key]++;
      this.log(`${MOVE[key].n} ${MOVE[key].name.toUpperCase()}${detail ? ' · ' + detail : ''}: ${why}`);
    } else { this.current.why = why; this.current.detail = detail || ''; }
    return this.current;
  }

  test(key, now){
    if (MOVE[key].kind === 'event') this._fire(key, now, 'test button', '');
    else { this.forced = {key, until:now + this.T.TEST_STATE_MS}; this.eventUntil = -1e9; this.log(`test: ${MOVE[key].name}`); }
  }
}

const api = { TUNING, MOVES, MOVE, MovementDetector, GAIT_NAMES, POSE_NAMES, EVENT_NAMES, SHOE_IDS };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.Moves = api;
})(typeof window !== 'undefined' ? window : globalThis);
