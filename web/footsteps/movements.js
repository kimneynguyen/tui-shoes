// Sound Effect Shoes: which movement is happening, from both shoes' packets.
// Used by index.html, and by tests/movement_test on a laptop (node).
//
// The shoes (xiao_foot) already report, per foot: steps (with time in the air
// before each), walk / run / still, spins, the pose (flat, tiptoe, heel, side,
// sky) and events (the page uses the stomp). This file combines
// both feet into the eight movements and picks the ONE that plays.
(function (root) {
'use strict';

// =====================================================================
//  App-side thresholds, all in one place. Times in milliseconds.
//  One-foot thresholds (stomp, toe tap, kick, shuffle, tilt angles) are in
//  xiao_foot/config.h. None of these are tested on real feet yet.
// =====================================================================
const TUNING = {
  LIVE_MS: 1000,                // no packet from a shoe for this long = shoe not connected

  // Walking / running: with both shoes, the feet have to take turns
  TURN_MIN_MS: 150,             // a left step and a right step closer than this = both feet together, not a turn
  TURN_MAX_MS: 1500,            // further apart than this = not a turn
  TURN_WINDOW_MS: 3000,         // count turns in this window...
  TURNS_NEEDED: 2,              // ...this many = walking (running if a shoe says RUN)
  STOP_MS: 2000,                // no step for this long = not walking any more

  // Walking vs running, by step rate in steps per minute, both feet counted
  // (a person walks at ~100-120, runs at ~150-180). With one shoe, that foot's rate x 2.
  RUN_SPM: 150,                 // this fast or faster = running (the graph's slider changes it)
  RUN_HYST_SPM: 10,             // must drop this far under RUN_SPM to go back to walking
  FOOT_RATE_GAPS: 4,            // each foot's rate averages its last this many gaps between steps
  FOOT_STOP_MS: 3000,           // a foot's rate starts fresh after a gap this long (one missed step is shorter)
  RATE_LATE: 1.5,               // the rate only starts falling once the next step is this many average gaps late
  WALK_MIN_SPM: 40,             // slowest rate that still counts as walking (= TURN_MAX_MS 1500)

  SPIN_TOGETHER_MS: 1200,       // both feet spinning this close together = one spin

  EVENT_HOLD_MS: 900,           // a quick move (spin, jump, stomp) stays "now" this long

  // Jump with both feet: both in the air together, then both land together
  JUMP_LAND_TOGETHER_MS: 200,   // the two landings at most this far apart
  JUMP_MIN_AIR_MS: 120,         // both feet in the air together at least this long...
  JUMP_MAX_AIR_MS: 1000,        // ...and at most this long (longer = feet coming down from the sky pose, not a jump)

  // Dancer's pose: one laser stays on the floor, the other stays off it
  DANCER_HOLD_MS: 1500,         // one foot down and the other up, both for at least this long

  // Leg lift: both lasers off the floor and both gyros say the feet point up
  SKY_HOLD_MS: 800,             // both shoes SKY pose and off the floor for this long

  OTHER_FOOT_DOWN_MS: 300,      // a stomp only counts if the other foot has been down this long (else it's a jump landing)

  TEST_STATE_MS: 2500,          // the Test button holds a lasting movement this long
};

// The eight movements. kind 'state' = lasts while you do it (sound loops by default),
// 'event' = a quick move (sound plays once). feet 2 = needs both shoes connected.
const MOVES = [
  {key:'still',   n:1, name:'Standing still', kind:'state', feet:1, how:'No other movement. Sound loops while you stand.'},
  {key:'walk',    n:2, name:'Walking',        kind:'state', feet:1, how:'Left and right landings taking turns. Each landing is the laser coming back to the floor.'},
  {key:'run',     n:3, name:'Running',        kind:'state', feet:1, how:'Landings at or above the run line on the step-rate graph.'},
  {key:'spin',    n:4, name:'Spin',           kind:'event', feet:1, how:'A full 360 turn on the gyro, one or both feet.'},
  {key:'stomp',   n:5, name:'Stomp',          kind:'event', feet:1, how:'A hard gyro hit as the laser sees the floor. The other foot stays down.'},
  {key:'jump',    n:6, name:'Jump (both feet)', kind:'event', feet:2, how:'Both distance sensors leave the floor and come back together.'},
  {key:'dancer',  n:7, name:"Dancer's pose",  kind:'state', feet:2, how:'One distance sensor stays on the floor. The other stays off it.'},
  {key:'sky',     n:8, name:'Leg lift',       kind:'state', feet:2, how:'Both feet leave the floor and the gyros say they point up (feet in the sky).'},
];
const MOVE = Object.fromEntries(MOVES.map(m => [m.key, m]));

// Must match xiao_foot/motion.h
const STILL = 0, WALK = 1, RUN = 2, SPIN = 3;
const GAIT_NAMES = ['STILL', 'WALK', 'RUN', 'SPIN'];
const POSE_FLAT = 0, POSE_TIPTOE = 1, POSE_HEEL = 2, POSE_SIDE = 3, POSE_SKY = 4;
const POSE_NAMES = ['FLAT', 'TIPTOE', 'HEEL', 'SIDE', 'SKY'];
const EVENT_STOMP = 1, EVENT_TOE_TAP = 2, EVENT_KICK = 3, EVENT_SHUFFLE = 4;
const EVENT_NAMES = ['-', 'STOMP', 'TOE TAP', 'KICK', 'SHUFFLE'];
const FLAG_DOWN = 0x02;
const FLAG_AIRBORNE = 0x10;   // the shoe's accelerometer says it's weightless right now
const FOOT_NAME = {L:'left', R:'right'};
const OTHER = {L:'R', R:'L'};

function newFoot(id){
  return { id, last:-1e9, d:null, down:false, downSince:0, upSince:0, state:STILL, pose:POSE_FLAT, poseSince:0,
    steps:0, spins:0, events:0, lastLand:null, lastEvent:0, pendingLand:null };
}

class MovementDetector {
  constructor(opts = {}){
    this.T = Object.assign({}, TUNING, opts.tuning || {});
    this.requireTurns = opts.requireTurns !== undefined ? opts.requireTurns : true;
    this.onLog = opts.onLog || (() => {});
    this.reset();
  }

  reset(){
    this.feet = {L:newFoot('L'), R:newFoot('R')};
    this.lastStep = null; this.turns = [];
    this.stepTimes = {L:[], R:[]};
    this.running = false;
    this.seq = 0;
    this.current = {key:'still', why:'start', since:0, isEvent:false, id:0};
    this.eventUntil = -1e9;
    this.lastSpin = {t:-1e9, foot:null};
    this.pending = [];
    this.forced = null;
    this.counts = Object.fromEntries(MOVES.map(m => [m.key, 0]));
  }

  isLive(id, now){ return now - this.feet[id].last < this.T.LIVE_MS; }
  bothLive(now){ return this.isLive('L', now) && this.isLive('R', now); }
  log(text){ this.onLog(text); }

  // ---------- every packet from a shoe comes in here ----------
  ingest(id, d, now){
    const f = this.feet[id], down = !!(d.flags & FLAG_DOWN);
    const fresh = !this.isLive(id, now);
    f.last = now; f.d = d; f.state = d.state;
    if (fresh){
      // first packet (or after a gap): take the counters as they are
      f.down = down; f.downSince = f.upSince = now;
      f.steps = d.steps; f.spins = d.spins; f.events = d.events;
      f.pose = d.pose; f.poseSince = now;
      return;
    }
    if (down !== f.down){ f.down = down; if (down) f.downSince = now; else f.upSince = now; }
    if (d.pose !== f.pose){ f.pose = d.pose; f.poseSince = now; }

    // Air time is the laser's lift (the page copies liftMs into air10 before ingest).
    // The accelerometer can still be weightless for a moment after the laser sees the floor.
    const airborne = !!(d.flags & FLAG_AIRBORNE);
    if (f.pendingLand !== null && (!airborne || now - f.pendingLand > 200)){ this._landing(id, f.pendingLand, d.air10 * 10); f.pendingLand = null; }
    const newSteps = (d.steps - f.steps + 65536) % 65536; f.steps = d.steps;
    if (newSteps > 0 && newSteps < 10){ if (airborne) f.pendingLand = now; else this._landing(id, now, d.air10 * 10); }
    const newSpins = (d.spins - f.spins + 256) % 256; f.spins = d.spins;
    if (newSpins > 0 && newSpins < 10) this._spin(id, now);
    const newEvents = (d.events - f.events + 256) % 256; f.events = d.events;
    if (newEvents > 0 && newEvents < 10) this._footEvent(id, d.event, now, d);
  }

  // ---------- a foot pressed down (a step or a landing) ----------
  _landing(id, now, air){
    this._recordStepTime(id, now);
    this._recordTurn(id, now);
    const T = this.T, f = this.feet[id], o = this.feet[OTHER[id]];
    f.lastLand = {t:now, air, used:false};
    if (!this.bothLive(now)) return;
    const ol = o.lastLand;
    if (ol && !ol.used && now - ol.t <= T.JUMP_LAND_TOGETHER_MS){
      const together = Math.min(now, ol.t) - Math.max(now - air, ol.t - ol.air);
      if (together >= T.JUMP_MIN_AIR_MS && together <= T.JUMP_MAX_AIR_MS){
        f.lastLand.used = ol.used = true;
        this._fire('jump', now, `both feet landed ${Math.round(now - ol.t)} ms apart, ${Math.round(together)} ms in the air together`);
      }
    }
  }

  _decidePending(){}

  _spin(id, now){
    if (this.lastSpin.foot && this.lastSpin.foot !== id && now - this.lastSpin.t < this.T.SPIN_TOGETHER_MS){
      this.log(`${FOOT_NAME[id]} foot spun too: both feet together count as one spin`);
      this.lastSpin = {t:-1e9, foot:null};
      return;
    }
    this.lastSpin = {t:now, foot:id};
    this._fire('spin', now, `${FOOT_NAME[id]} foot turned 360`);
  }

  // ---------- stomp from the shoe, checked against the other foot ----------
  _footEvent(id, ev, now, d){
    const T = this.T, o = this.feet[OTHER[id]], both = this.bothLive(now);
    const name = FOOT_NAME[id], oname = FOOT_NAME[o.id], gait = this.gait(now);
    const ignore = why => this.log(`${name} ${EVENT_NAMES[ev] || ev} ignored: ${why}`);
    this.feet[id].lastEvent = ev;
    if (ev !== EVENT_STOMP) return;
    if (both && !(o.down && now - o.downSince >= T.OTHER_FOOT_DOWN_MS)) return ignore(`${oname} foot was in the air too (a jump landing)`);
    if (gait === 'run') return ignore('running');
    this._fire('stomp', now, `${name} foot hit the floor hard (${d.peakG ? d.peakG.toFixed(1) + ' g' : 'big hit'})`);
  }

  // ---------- walking / running: feet taking turns ----------
  _recordTurn(id, t){
    const T = this.T, last = this.lastStep;
    const gap = last ? t - last.t : Infinity, otherFoot = last && last.foot !== id;
    if (otherFoot && gap < T.TURN_MIN_MS){
      if (last.turn) this.turns.pop();   // both feet landed together: neither is a turn
      this.lastStep = {foot:id, t, turn:false, together:true};
      return;
    }
    const turn = otherFoot && !last.together && gap <= T.TURN_MAX_MS;
    if (turn) this.turns.push(t);
    this.lastStep = {foot:id, t, turn, together:false};
    while (this.turns.length && this.turns[0] < t - T.TURN_WINDOW_MS) this.turns.shift();
  }
  recentTurns(now){ return this.turns.filter(t => t > now - this.T.TURN_WINDOW_MS).length; }
  takingTurns(now){ return !!this.lastStep && now - this.lastStep.t < this.T.STOP_MS && this.recentTurns(now) >= this.T.TURNS_NEEDED; }
  usingTurns(now){ return this.requireTurns && this.bothLive(now); }
  footGait(id, now){ return this.isLive(id, now) ? this.feet[id].state : STILL; }

  // ---------- step rate (steps per minute), from laser landings ----------
  _recordStepTime(id, t){
    const list = this.stepTimes[id];
    if (list.length && t - list[list.length - 1] > this.T.FOOT_STOP_MS) list.length = 0;   // a pause starts fresh
    list.push(t);
    while (list.length > this.T.FOOT_RATE_GAPS + 1) list.shift();
  }

  // Rate from a list of step times: the average gap, leaving out the longest and shortest
  // once there are 4+, so one missed or extra step barely moves it. It holds steady until the
  // next step is RATE_LATE gaps late, then falls, and is 0 after FOOT_STOP_MS.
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
  // still / walk / run for one number on the steps/min scale (no hysteresis; for labels)
  rateZone(spm){ return spm < this.T.WALK_MIN_SPM ? 'still' : spm >= this.T.RUN_SPM ? 'run' : 'walk'; }

  // L and R: each foot's own rate x 2 (so they're on the same steps/min scale as both feet together).
  // both: the average of the two (with one shoe, that shoe's). used: the number walk/run is decided on.
  rates(now){
    const live = {L:this.isLive('L', now), R:this.isLive('R', now)};
    const L = live.L ? 2 * this._rate(this.stepTimes.L, now) : 0;
    const R = live.R ? 2 * this._rate(this.stepTimes.R, now) : 0;
    const both = live.L && live.R ? (L + R) / 2 : (live.L ? L : R);
    return {L, R, both, used:both, live};
  }
  runFrom(){ return this.running ? this.T.RUN_SPM - this.T.RUN_HYST_SPM : this.T.RUN_SPM; }

  gait(now){
    const s = ['L','R'].map(id => this.footGait(id, now));
    let moving;
    if (this.usingTurns(now)) moving = this.takingTurns(now);
    else moving = s.includes(WALK) || s.includes(RUN);
    if (!moving){ this.running = false; return 'still'; }
    this.running = this.rates(now).used >= this.runFrom();
    return this.running ? 'run' : 'walk';
  }

  // ---------- lasting movements, most important first ----------
  _lasting(now){
    const T = this.T, L = this.feet.L, R = this.feet.R, both = this.bothLive(now);
    if (this.forced && now < this.forced.until) return [this.forced.key, 'test button'];
    if (both){
      const sky = f => !f.down && f.pose === POSE_SKY && now - f.poseSince >= T.SKY_HOLD_MS && now - f.upSince >= T.SKY_HOLD_MS;
      if (sky(L) && sky(R)) return ['sky', 'both feet up and pointing at the sky'];
      for (const [a, b] of [[L, R], [R, L]]){
        if (a.down && now - a.downSince >= T.DANCER_HOLD_MS && !b.down && now - b.upSince >= T.DANCER_HOLD_MS)
          return ['dancer', `balancing on the ${FOOT_NAME[a.id]} foot, ${FOOT_NAME[b.id]} foot up`];
      }
    }
    const g = this.gait(now);
    if (g === 'run') return ['run', `fast steps (${Math.round(this.rates(now).used)} steps/min, running from ${this.T.RUN_SPM})`];
    if (g === 'walk') return ['walk', `${Math.round(this.rates(now).used)} steps/min` + (this.usingTurns(now) ? `, feet taking turns (${this.recentTurns(now)} in 3 s)` : '')];
    return ['still', 'no other movement'];
  }

  _fire(key, now, why){
    this.current = {key, why, since:now, isEvent:true, id:++this.seq};
    this.eventUntil = now + this.T.EVENT_HOLD_MS;
    this.counts[key]++;
    this.forced = null;
    this.log(`${MOVE[key].n} ${MOVE[key].name.toUpperCase()}: ${why}`);
  }

  // Call often (every 20-50 ms). Returns the one movement that is "now".
  // A new id means a new sound should start.
  update(now){
    this._decidePending(now);
    if (now < this.eventUntil) return this.current;
    const [key, why] = this._lasting(now);
    if (this.current.isEvent || key !== this.current.key){
      this.current = {key, why, since:now, isEvent:false, id:++this.seq};
      this.counts[key]++;
      this.log(`${MOVE[key].n} ${MOVE[key].name.toUpperCase()}: ${why}`);
    } else this.current.why = why;
    return this.current;
  }

  // The Test button on each sound: pretend the movement happened.
  test(key, now){
    if (MOVE[key].kind === 'event') this._fire(key, now, 'test button');
    else { this.forced = {key, until:now + this.T.TEST_STATE_MS}; this.eventUntil = -1e9; this.log(`test: ${MOVE[key].name}`); }
  }
}

const api = { TUNING, MOVES, MOVE, MovementDetector, GAIT_NAMES, POSE_NAMES, EVENT_NAMES };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.Moves = api;
})(typeof window !== 'undefined' ? window : globalThis);
