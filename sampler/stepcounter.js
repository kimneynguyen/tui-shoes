// Step counting from the gyro board, one counter per shoe. The laser is not used
// to count, because its height above the floor changes with every wearer, floor,
// and clip, and it often has no valid reading in the middle of a swing.
//
// A step is either:
//   a walking swing: the gyro goes over this shoe's swing line, the swing ends,
//     and the shoe lands with an impact of at least heelG; or
//   a small step (side steps, shuffles): the shoe moves, lands with at least heelG,
//     then stays still for settleMs, with no walking swing counted around it.
//
// Each shoe's swing line is fixed at startLineL / startLineR (calibrated from
// Vinay's walks). While calibrating, or with learn on, it is learned instead:
// swingFrac times the median peak of that shoe's last 10 swings, kept between
// swingMin and swingMax.

(function (root) {
  const DEFAULTS = {
    swingMin: 120,      // °/s. The swing line never goes under this
    swingMax: 300,      // °/s. ...or over this
    swingFrac: 0.4,     // swing line = this × the shoe's typical swing peak
    startLineL: 150,    // °/s. Left swing line from Vinay's walks (steady swings about 430, his first step from standing 160-168)
    startLineR: 150,    // °/s. Right swing line from Vinay's walks (steady swings about 370, first right step 216-248)
    learn: false,       // true = keep following the wearer's last 10 swings instead of the fixed lines
    swingMinMs: 100,    // a swing shorter than this is a bump
    mergeMs: 250,       // dips under the line shorter than this stay inside one swing
    swingCapMs: 900,    // one swing never lasts longer than this (Vinay's last about 700 ms)
    heelG: 1.3,         // g. The landing has to hit at least this (Vinay lands at 2.6-3.3 g)
    heelWithinMs: 350,  // the landing has to come within this long after the swing ends
    sameFootMs: 300,    // the same foot never steps twice inside this
    smallGyro: 60,      // °/s. A small step starts when the gyro passes this...
    smallG: 0.25,       // g. ...or the impact moves this far from 1 g
    settleMs: 120,      // the foot has to stay still this long after a small step
    smallMinMs: 60,     // a small move shorter than this is a bump
    smallGapMs: 250,    // two small steps of the same foot at least this far apart
    laserWarnMm: 40,    // a laser floor closer than this is under the sensor's minimum range
    // Running, from Vinay's two runs on concrete: 165-190 steps/min (each foot every
    // 0.63-0.76 s), landings 6.8-12.4 g (about 9.5), swings about 680 °/s left and 660 right.
    // He walks at 93-98 steps/min, landings about 3.0 g, swings about 420 left and 360 right.
    runSpm: 130,        // steps/min, both feet. At or above this with a hard landing or a fast swing = running
    runExitSpm: 115,    // once running, it stays running down to this
    sureRunSpm: 155,    // steps/min. At or above this it is running whatever the landings
    runG: 5.5,          // g. Average landing of the last 4 steps at or above this
    runSwingL: 550,     // °/s. Left swings averaging this or faster
    runSwingR: 500,     // °/s. Right swings averaging this or faster
    runCapShare: 1.1,   // a swing is cut at this share of the same foot's recent stride, a safety net behind strideEndG
    strideEndG: 6.0,    // g. A landing this hard ends the swing at the next dip under the swing line, however short.
                        // Vinay's running strides end at 6.8-12 g and dip under 120 °/s for only 30-90 ms; he walks at about 3 g.
    strideEndAfterMs: 250, // ...but only once the swing has lasted this long (a hit right after push-off is not a landing)
    // Side steps, first guesses. The sideways value is the packet's push: the shoe's
    // sideways axis (ax or ay, whichever points sideways), gravity removed. Forward walking
    // already pushes it 0.5-2.4 g with one fixed sign per foot (Vinay), so size alone
    // cannot tell a side step. Side steps barely swing the foot, so they come in as small steps.
    sideG: 0.3,         // g. A small step whose sideways push reaches this is a side step (serial key 7 push100 30)
    sideSignL: 1,       // +1 if the left shoe's sideways axis reads + when it moves right, -1 if it reads -
    sideSignR: 1,       // same for the right shoe
    sideWithinMs: 2500, // side steps further apart than this are not one side-stepping run
    // Front-to-back. The Bluetooth packet has no forward axis, so a step's forward or
    // backward direction comes from a sample's fwd value, which only USB key 2 gives.
    fwdG: 0.3,          // g. The first forward push past this gives the step's direction (+ forward, - backward)
    // Spin, from the packet's yaw rate. Turning around by stepping turns each shoe in bursts of
    // about 100-130° with that foot planted for about half a second in between, so the angle
    // keeps adding up through those pauses. The shoe's own SpinDetector cancels after 0.4 s
    // and 3 s, which never reaches 330° when spinning by stepping.
    spinDps: 120,       // °/s. Turning faster than this, either way, starts or keeps a turn going
    spinDeg: 330,       // °. The first spin counts here, then every 360° more
    spinWindowMs: 6000, // each 360 has to come within this time of the last
    spinGapMs: 1500,    // slower than spinDps for longer than this ends the turn (a planted foot rests under a second)
    // Dancer's pose: one foot stands flat, the other is raised behind with the knee bent so its
    // sole or its toe points to the sky. Flip is the packet's angle between the shoe's up now and
    // its up when flat. Walking, running and side steps never went past 48° in any saved log.
    dancerRaiseFlip: 70,  // °. The raised foot is turned at least this far (toe to the sky is about 90)
    dancerSoleFlip: 120,  // °. At or past this the sole faces the sky; under it, the toe points to the sky
    dancerStandFlip: 30,  // °. The standing foot stays within this of flat
    dancerStandGyro: 200, // °/s. The standing foot's average rotation stays under this (it is balancing, not stepping)
    dancerHoldMs: 1000,   // both held this long before it counts as the pose
    dancerGraceMs: 400,   // a wobble out of the pose shorter than this does not end it
    // Hop, stomp, and two-foot jump, from landing hits on each shoe. First guesses, not yet
    // checked on Vinay. In every saved walk and run, hits of 4.5 g and more happen, but never
    // while the other shoe is flat and still, which is what a stomp needs.
    landG: 2.0,           // g. A hit this hard is a landing
    stompG: 4.5,          // g. A stomp hits at least this hard (Vinay walks at about 3 g; one side step landed at 4.2 g)
    plantFlip: 20,        // °. The other shoe within this of flat counts as planted
    plantGyro: 100,       // °/s. The other shoe's average rotation under this, 0.6 s before to 0.4 s after, counts as still
    plantHitG: 1.6,       // g. ...and no hit on it this hard in that time
    jumpPairMs: 150,      // both shoes stepping within this of each other is a two-foot jump...
    jumpG: 2.5,           // g. ...when both land at least this hard and neither is a side step (a shuffle lands softer)
    hopRepeatMs: 1500,    // the same foot stepping again within this, with no step of the other foot between, is a hop
  };

  const median = a => {
    if (!a.length) return 0;
    const s = a.slice().sort((x, y) => x - y);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const fwdText = side => side.fwdPeak === null ? '' :
    `, forward axis ${side.fwdPeak.toFixed(2)} g` + (side.fwdFirst ? `, first push ${side.fwdFirst > 0 ? 'forward' : 'backward'}` : '');

  class StepCounter {
    constructor(foot, T, onStep) {
      this.foot = foot;
      this.T = Object.assign({}, DEFAULTS, T || {});
      this.onStep = onStep || (() => {});
      this.reset(true);
    }

    reset(keepLearning) {
      if (!keepLearning) { this.peaks = []; this.hits = []; this.lifts = []; }
      else { this.peaks = this.peaks || []; this.hits = this.hits || []; this.lifts = this.lifts || []; }
      this.burst = null;
      this.pending = [];
      this.lastSwing = null;
      this.swingTimes = [];
      this.strides = [];
      this.moving = false;
      this.mStart = 0; this.mLast = 0; this.mPeak = 0;
      this.lastSmall = null;
      this.small = [];
      this.steps = [];
      this.floorBuf = [];
      this.noise = null;
      this.recentSide = [];
    }

    // Sideways push during a step: the biggest size, and the sign of the first push past sideG.
    // A side step pushes one way to start and the other way to stop, so the first push is the direction.
    _sideOf(t0, t1) {
      const w = this.recentSide.filter(s => s.t >= t0 && s.t <= t1);
      let peak = 0, first = 0, fwdPeak = 0, fwdFirst = 0, hasFwd = false;
      for (const s of w) {
        const a = Math.abs(s.push);
        if (a > peak) peak = a;
        if (!first && a >= this.T.sideG) first = s.push > 0 ? 1 : -1;
        if (Number.isFinite(s.fwd)) {
          hasFwd = true;
          const f = Math.abs(s.fwd);
          if (f > fwdPeak) fwdPeak = f;
          if (!fwdFirst && f >= this.T.fwdG) fwdFirst = s.fwd > 0 ? 1 : -1;
        }
      }
      return { sidePeak: peak, sideFirst: first, fwdPeak: hasFwd ? fwdPeak : null, fwdFirst: hasFwd ? fwdFirst : 0 };
    }

    startLine() { return this.foot === 'L' ? this.T.startLineL : this.T.startLineR; }

    // While calibrating, a new wearer's first swings are judged by the lowest line,
    // so a softer walker than Vinay is not missed before the line is learned.
    line() {
      const T = this.T;
      if (this.calibrating || T.learn) {
        if (this.peaks.length >= 3) return clamp(T.swingFrac * median(this.peaks), T.swingMin, T.swingMax);
        if (this.calibrating) return T.swingMin;
      }
      return this.startLine();
    }

    learnedLine() {
      return this.peaks.length >= 3 ? clamp(this.T.swingFrac * median(this.peaks), this.T.swingMin, this.T.swingMax) : null;
    }

    smallGyroLine() { return Math.max(this.T.smallGyro, this.noise ? this.noise.gyro * 4 : 0); }
    smallGLine() { return Math.max(this.T.smallG, this.noise ? this.noise.g * 4 : 0); }

    // Longest one swing may last. Walking keeps swingCapMs; when this foot's strides
    // get short, as in running, it shrinks so two strides never join into one swing.
    capMs() {
      const T = this.T;
      if (this.strides.length < 2) return T.swingCapMs;
      return clamp(T.runCapShare * median(this.strides), 350, T.swingCapMs);
    }

    floor() { return this.floorBuf.length ? median(this.floorBuf) : null; }
    typicalPeak() { return this.peaks.length ? median(this.peaks) : null; }
    typicalHit() { return this.hits.length ? median(this.hits) : null; }
    typicalLift() { return this.lifts.length ? median(this.lifts) : null; }

    push(s) {
      const T = this.T, t = s.t;
      if (Number.isFinite(s.push)) {
        this.recentSide.push({ t, push: s.push, fwd: s.fwd });
        while (this.recentSide.length && this.recentSide[0].t < t - 4000) this.recentSide.shift();
      }
      if (s.gyro < 40 && s.dist > 0 && s.dist < 400) {
        this.floorBuf.push(s.dist);
        if (this.floorBuf.length > 200) this.floorBuf.shift();
      }

      if (s.gyro > T.swingMin) {
        const b = this.burst;
        if (b && !b.dipped && t - b.end <= T.mergeMs && t - b.start <= this.capMs()) {
          b.end = t; b.peak = Math.max(b.peak, s.gyro); b.hit = Math.max(b.hit, s.g);
          if (s.dist < 400) b.maxDist = Math.max(b.maxDist, s.dist);
          if (s.g >= T.strideEndG && t - b.start >= T.strideEndAfterMs) b.landed = true;
        } else {
          if (b) this.pending.push(b);
          this.burst = { start: t, end: t, peak: s.gyro, hit: s.g, maxDist: s.dist < 400 ? s.dist : 0 };
        }
      } else if (this.burst) {
        this.burst.hit = Math.max(this.burst.hit, s.g);
        if (s.g >= T.strideEndG && t - this.burst.start >= T.strideEndAfterMs) this.burst.landed = true;
        if (this.burst.landed) this.burst.dipped = true;
        if (t - this.burst.end > T.mergeMs) { this.pending.push(this.burst); this.burst = null; }
      }
      for (const p of this.pending) if (t <= p.end + T.heelWithinMs) p.hit = Math.max(p.hit, s.g);
      while (this.pending.length && t > this.pending[0].end + T.heelWithinMs) this._swing(this.pending.shift());

      const active = s.gyro > this.smallGyroLine() || Math.abs(s.g - 1) > this.smallGLine();
      if (active) {
        if (!this.moving) { this.moving = true; this.mStart = t; this.mPeak = 0; }
        this.mLast = t;
        this.mPeak = Math.max(this.mPeak, s.g);
      } else if (this.moving && t - this.mLast >= T.settleMs) {
        this.moving = false;
        if (this.mLast - this.mStart >= T.smallMinMs && this.mPeak >= T.heelG &&
            (this.lastSmall === null || this.mStart - this.lastSmall >= T.smallGapMs)) {
          this.small.push({ s0: this.mStart, s1: this.mLast, peak: this.mPeak });
          this.lastSmall = this.mStart;
        }
      }
      while (this.small.length && this._smallSettled(this.small[0], t)) this._small(this.small.shift());
    }

    // A small step can be decided once no swing that could overlap it is still open.
    _smallSettled(c, t) {
      const edge = c.s1 + 100;
      if (t <= edge) return false;
      if (this.burst && this.burst.start <= edge) return false;
      return !this.pending.some(p => p.start <= edge);
    }

    flush() {
      if (this.burst) { this.pending.push(this.burst); this.burst = null; }
      while (this.pending.length) this._swing(this.pending.shift());
      while (this.small.length) this._small(this.small.shift());
    }

    _swing(b) {
      const T = this.T;
      if (b.end - b.start < T.swingMinMs) return;
      const line = this.line();
      this.peaks.push(b.peak);
      if (this.peaks.length > 10) this.peaks.shift();
      if (b.peak < line) return;
      if (b.hit < T.heelG) return;
      if (this.lastSwing !== null && b.start - this.lastSwing < T.sameFootMs) return;
      if (this.lastSwing !== null && b.start - this.lastSwing <= 2000) {
        this.strides.push(b.start - this.lastSwing);
        if (this.strides.length > 4) this.strides.shift();
      } else this.strides = [];
      this.lastSwing = b.start;
      this.swingTimes.push(b.start);
      this.hits.push(b.hit);
      if (this.hits.length > 10) this.hits.shift();
      const fl = this.floor();
      const lift = fl !== null && b.maxDist ? b.maxDist - fl : null;
      if (lift !== null) { this.lifts.push(lift); if (this.lifts.length > 10) this.lifts.shift(); }
      const side = this._sideOf(b.start - 100, b.end + T.heelWithinMs);
      this._emit(Object.assign({ t: b.start, kind: 'walk', peak: b.peak, hit: b.hit, fb: side.fwdFirst,
        why: `swing ${Math.round(b.peak)} °/s over the ${Math.round(line)} °/s line, landed at ${b.hit.toFixed(2)} g, sideways ${side.sidePeak.toFixed(2)} g` + fwdText(side) }, side));
    }

    _small(c) {
      if (this.swingTimes.some(x => x >= c.s0 - 400 && x <= c.s1 + 100)) return;
      const side = this._sideOf(c.s0 - 100, c.s1 + 100);
      // With a forward axis (USB), a step that pushes more forward or back than sideways is not a side step.
      const moreForward = side.fwdPeak !== null && side.fwdPeak > side.sidePeak;
      const sideways = side.sidePeak >= this.T.sideG && !moreForward;
      const dir = sideways ? side.sideFirst * (this.foot === 'L' ? this.T.sideSignL : this.T.sideSignR) : 0;
      this._emit(Object.assign({ t: c.s0, kind: sideways ? 'side' : 'small', hit: c.peak, dir, fb: sideways ? 0 : side.fwdFirst,
        why: `moved for ${Math.round(c.s1 - c.s0)} ms, landed at ${c.peak.toFixed(2)} g, sideways ${side.sidePeak.toFixed(2)} g` +
             (sideways ? `, first push ${side.sideFirst > 0 ? '+' : '-'} so ${dir > 0 ? 'right' : 'left'}` : '') + fwdText(side) }, side));
    }

    _emit(step) {
      step.foot = this.foot;
      this.steps.push(step);
      this.onStep(step);
    }

    setNoise(samples) {
      if (!samples.length) return;
      const gy = samples.map(s => s.gyro).sort((a, b) => a - b);
      const gg = samples.map(s => Math.abs(s.g - 1)).sort((a, b) => a - b);
      const p95 = a => a[Math.min(a.length - 1, Math.floor(a.length * 0.95))];
      this.noise = { gyro: p95(gy), g: p95(gg) };
    }
  }

  // Adds up the yaw rate into a turn angle and counts every full turn. A turn starts when
  // yaw passes spinDps either way and starts over if it changes direction. The angle keeps
  // adding up through a continuous spin, and a spin counts each time it passes spinDeg,
  // spinDeg + 360, spinDeg + 720 and so on (one 360 each, with the shoe's 30° of slack).
  // Each of those turns has to come within spinWindowMs of the last one, and slower than
  // the line for spinGapMs ends the turn.
  class SpinTracker {
    constructor(foot, T, onSpin) {
      this.foot = foot;
      this.T = Object.assign({}, DEFAULTS, T || {});
      this.onSpin = onSpin || (() => {});
      this.spins = [];
      this.lastT = null;
      this._reset();
    }
    _reset() { this.turning = false; this.angle = 0; this.start = 0; this.lastMark = 0; this.lastFast = 0; this.peak = 0; this.inTurn = 0; }
    nextAt() { return this.T.spinDeg + 360 * this.inTurn; }
    push(s) {
      const T = this.T, t = s.t, yaw = Number.isFinite(s.yaw) ? s.yaw : 0;
      const dt = this.lastT === null ? 0 : clamp((t - this.lastT) / 1000, 0, 0.25);
      this.lastT = t;
      if (Math.abs(yaw) > T.spinDps) {
        if (this.turning && this.angle * yaw < 0) this._reset();
        if (!this.turning) { this.turning = true; this.start = t; this.lastMark = t; this.angle = 0; this.peak = 0; this.inTurn = 0; }
        this.lastFast = t;
      }
      if (this.turning) {
        this.angle += yaw * dt;
        this.peak = Math.max(this.peak, Math.abs(yaw));
        if (t - this.lastFast > T.spinGapMs || t - this.lastMark > T.spinWindowMs) { this._reset(); return 0; }
        while (Math.abs(this.angle) >= this.nextAt()) {
          this.inTurn++;
          const spin = { t, foot: this.foot, dir: this.angle > 0 ? 1 : -1, angle: this.angle, inTurn: this.inTurn,
                         ms: t - this.lastMark, totalMs: t - this.start, peak: this.peak };
          this.lastMark = t;
          this.spins.push(spin);
          this.onSpin(spin);
        }
      }
      return this.angle;
    }
  }

  // Dancer's pose from both shoes: one foot raised (flip past dancerRaiseFlip), the other standing
  // flat and calm, held for dancerHoldMs. Reports when a hold starts and ends, how long it lasted,
  // whether the sole or the toe pointed to the sky, and how much the standing foot wobbled.
  class DancerTracker {
    constructor(T, onEvent) {
      this.T = Object.assign({}, DEFAULTS, T || {});
      this.onEvent = onEvent || (() => {});
      this.last = { L: null, R: null };
      this.gyros = { L: [], R: [] };
      this.cand = null;
      this.active = null;
      this.holds = [];
    }
    _calm(foot, t) {
      const g = this.gyros[foot].filter(x => x.t >= t - 300);
      return g.length ? g.reduce((a, x) => a + x.v, 0) / g.length : 0;
    }
    _candidate(t) {
      const T = this.T;
      for (const raised of ['L', 'R']) {
        const stand = raised === 'L' ? 'R' : 'L';
        const r = this.last[raised], s = this.last[stand];
        if (!r || !s || t - r.t > 500 || t - s.t > 500) continue;
        if (!Number.isFinite(r.flip) || !Number.isFinite(s.flip)) continue;
        if (r.flip >= T.dancerRaiseFlip && s.flip <= T.dancerStandFlip && this._calm(stand, t) <= T.dancerStandGyro)
          return { raised, stand, flip: r.flip, pitch: r.pitch, roll: s.roll };
      }
      return null;
    }
    push(foot, s) {
      this.last[foot] = s;
      this.gyros[foot].push({ t: s.t, v: s.gyro || 0 });
      while (this.gyros[foot].length && this.gyros[foot][0].t < s.t - 1000) this.gyros[foot].shift();
      this.update(s.t);
    }
    update(t) {
      const T = this.T, c = this._candidate(t);
      const a = this.active;
      if (a) {
        if (c && c.raised === a.raised) {
          a.lastOk = t;
          a.maxFlip = Math.max(a.maxFlip, c.flip);
          if (Number.isFinite(c.roll)) { a.rollMin = Math.min(a.rollMin, c.roll); a.rollMax = Math.max(a.rollMax, c.roll); }
        } else if (t - a.lastOk > T.dancerGraceMs) {
          a.end = a.lastOk;
          a.heldMs = a.lastOk - a.since;
          a.kind = a.maxFlip >= T.dancerSoleFlip ? 'sole' : 'toe';
          this.holds.push(a);
          this.active = null;
          this.cand = null;
          this.onEvent('end', a);
        }
        return;
      }
      if (!c) { this.cand = null; return; }
      if (!this.cand || this.cand.raised !== c.raised) this.cand = { raised: c.raised, since: t };
      if (t - this.cand.since >= T.dancerHoldMs) {
        this.active = { raised: c.raised, stand: c.stand, since: this.cand.since, lastOk: t, maxFlip: c.flip,
                        kind: c.flip >= T.dancerSoleFlip ? 'sole' : 'toe',
                        rollMin: Number.isFinite(c.roll) ? c.roll : 0, rollMax: Number.isFinite(c.roll) ? c.roll : 0 };
        this.onEvent('start', this.active);
      }
    }
    // What to show right now: in the pose, getting into it, or nothing.
    now(t) {
      if (this.active) return Object.assign({ state: 'pose', heldMs: t - this.active.since }, this.active,
        { kind: this.active.maxFlip >= this.T.dancerSoleFlip ? 'sole' : 'toe' });
      if (this.cand) return { state: 'getting', raised: this.cand.raised, heldMs: t - this.cand.since };
      return { state: 'none' };
    }
  }

  // Hops, stomps, and two-foot jumps. Stomps come from landing hits; hops and jumps from the
  // steps the StepCounters find, because one walking step can hit a shoe twice and one foot's
  // landing jolts the other shoe too.
  //   stomp: a hit of stompG or more while the other shoe stays planted (flat, still, no hit)
  //          from 0.6 s before to 0.4 s after
  //   jump:  both shoes step within jumpPairMs of each other
  //   hop:   the same foot steps again within hopRepeatMs with no step of the other foot between,
  //          while the other shoe is not planted (that confirms the first hop of the run too)
  class HopStompTracker {
    constructor(T, onEvent) {
      this.T = Object.assign({}, DEFAULTS, T || {});
      this.onEvent = onEvent || (() => {});
      this.hist = { L: [], R: [] };
      this.hit = { L: null, R: null };
      this.lastLand = { L: -1e9, R: -1e9 };
      this.hits = [];
      this.stepQ = [];
      this.lastStep = null;
      this.events = [];
    }
    _now() {
      const l = this.hist.L, r = this.hist.R;
      return Math.max(l.length ? l[l.length - 1].t : 0, r.length ? r[r.length - 1].t : 0);
    }
    push(foot, s) {
      const T = this.T, h = this.hist[foot];
      h.push(s);
      while (h.length && h[0].t < s.t - 5000) h.shift();
      const cur = this.hit[foot];
      if (s.g >= T.landG) {
        if (!cur) this.hit[foot] = { t: s.t, g: s.g, start: s.t };
        else if (s.g > cur.g) { cur.g = s.g; cur.t = s.t; }
      } else if (cur && (s.g < T.landG * 0.75 || s.t - cur.start > 200)) {
        this.hit[foot] = null;
        if (cur.t - this.lastLand[foot] >= 250) { this.lastLand[foot] = cur.t; this.hits.push({ foot, t: cur.t, g: cur.g }); }
      }
      this._run(this._now());
    }
    // Feed every step a StepCounter emits (both feet).
    step(st) { this.stepQ.push(st); this.stepQ.sort((a, b) => a.t - b.t); }
    flush() { this._run(Infinity); }
    _run(now) {
      while (this.hits.length && now - this.hits[0].t >= 450) this._stomp(this.hits.shift());
      while (this.stepQ.length && now - this.stepQ[0].t >= 1600) this._step(this.stepQ.shift());
    }
    _window(foot, t0, t1) { return this.hist[foot].filter(s => s.t >= t0 && s.t <= t1); }
    _other(foot, t0, t1) {
      const w = this._window(foot === 'L' ? 'R' : 'L', t0, t1);
      const flips = w.map(s => s.flip).filter(Number.isFinite);
      return { n: w.length, flip: flips.length ? Math.max(...flips) : 0,
               gyro: w.length ? w.reduce((a, s) => a + (s.gyro || 0), 0) / w.length : 0,
               hit: w.length ? Math.max(...w.map(s => s.g || 0)) : 0 };
    }
    _planted(o) { const T = this.T; return o.n > 0 && o.flip <= T.plantFlip && o.gyro < T.plantGyro && o.hit < T.plantHitG; }
    _emit(kind, foot, t, g, why) { const e = { kind, foot, t, g, why }; this.events.push(e); this.onEvent(e); }
    _stomp(h) {
      if (h.g < this.T.stompG) return;
      const o = this._other(h.foot, h.t - 600, h.t + 400);
      if (this._planted(o)) this._emit('stomp', h.foot, h.t, h.g,
        `${h.g.toFixed(1)} g while the other shoe stayed planted (flip ${Math.round(o.flip)}°, ${Math.round(o.gyro)} °/s, hit ${o.hit.toFixed(1)} g)`);
    }
    _step(st) {
      if (st.used) return;
      const T = this.T, other = st.foot === 'L' ? 'R' : 'L';
      const hard = x => x.kind !== 'side' && (x.hit || 0) >= T.jumpG;
      const pair = hard(st) && this.stepQ.find(p => p.foot === other && !p.used && Math.abs(p.t - st.t) <= T.jumpPairMs && hard(p));
      if (pair) {
        pair.used = true; st.used = true;
        this._emit('jump', 'both', Math.min(st.t, pair.t), Math.max(st.hit || 0, pair.hit || 0),
          `both shoes stepped ${Math.round(Math.abs(st.t - pair.t))} ms apart, landing ${(st.hit || 0).toFixed(1)} g and ${(pair.hit || 0).toFixed(1)} g`);
        this.lastStep = null;
        return;
      }
      const prev = this.lastStep;
      // A soft step of the other foot (under landG) or one that arrives after a later step is
      // not a landing that breaks a run of hops: a raised leg moving the whole time can log one.
      if (prev && (st.t < prev.t || (st.foot !== prev.foot && (st.hit || 0) < T.landG))) return;
      // Only between the two steps of the same foot: in side steps the other foot stays planted there.
      const o = this._other(st.foot, prev ? prev.t : st.t - 600, st.t);
      const repeat = prev && prev.foot === st.foot && st.t - prev.t <= T.hopRepeatMs && o.n > 0 && !this._planted(o);
      if (repeat) {
        if (!prev.counted) { prev.counted = true; this._emit('hop', prev.foot, prev.t, prev.hit || 0, `landing ${(prev.hit || 0).toFixed(1)} g, first hop, confirmed by the next one`); }
        this._emit('hop', st.foot, st.t, st.hit || 0,
          `landing ${(st.hit || 0).toFixed(1)} g, ${Math.round(st.t - prev.t)} ms after the last hop, the other shoe off the floor (flip ${Math.round(o.flip)}°, ${Math.round(o.gyro)} °/s)`);
      }
      this.lastStep = { foot: st.foot, t: st.t, hit: st.hit, counted: repeat };
    }
  }

  // Walking, running, or standing still from both shoes' recent steps.
  // now: same clock as the step times. wasRunning keeps a run going down to runExitSpm.
  // Cadence is measured per foot (the same foot from one step to its next), then
  // doubled for both feet. Gaps between the two feet are uneven, and two feet
  // shuffling at once would otherwise read as hundreds of steps/min.
  function classify(steps, now, T, wasRunning) {
    T = Object.assign({}, DEFAULTS, T || {});
    const recent = steps.filter(s => s.t >= now - 3500);
    if (recent.length < 2) return { state: 'still', recent: recent.length };
    const last = steps.filter(s => s.t >= now - 6000).sort((a, b) => a.t - b.t);
    const strides = [];
    for (const foot of ['L', 'R']) {
      const mine = last.filter(s => s.foot === foot);
      for (let i = 1; i < mine.length; i++) { const g = mine[i].t - mine[i - 1].t; if (g >= 250 && g <= 2000) strides.push(g); }
    }
    const spm = strides.length ? Math.round(120000 / median(strides)) : 0;
    const walks = last.filter(s => s.kind === 'walk').slice(-4);
    const walkStrides = [];
    for (const foot of ['L', 'R']) {
      const mine = last.filter(s => s.foot === foot && s.kind === 'walk');
      for (let i = 1; i < mine.length; i++) { const g = mine[i].t - mine[i - 1].t; if (g >= 250 && g <= 2000) walkStrides.push(g); }
    }
    const hits = walks.map(s => s.hit).filter(Number.isFinite);
    const avgHit = hits.length ? hits.reduce((a, b) => a + b, 0) / hits.length : 0;
    const ratios = walks.filter(s => Number.isFinite(s.peak)).map(s => s.peak / (s.foot === 'L' ? T.runSwingL : T.runSwingR));
    const swingShare = ratios.length ? ratios.reduce((a, b) => a + b, 0) / ratios.length : 0;
    const tail = last.slice(-6);
    let turns = 0;
    for (let i = 1; i < tail.length; i++) if (tail[i].foot !== tail[i - 1].foot) turns++;
    // Running needs real swings: at least 2 same-foot strides of walking-swing steps.
    const runSpmNow = walkStrides.length >= 2 ? Math.round(120000 / median(walkStrides)) : 0;
    const hard = avgHit >= T.runG, swift = swingShare >= 1;
    // A run takes turns: the foot changes at least twice in the last 4 swings. Hopping on one foot has a running pace too.
    let alternations = 0;
    for (let i = 1; i < walks.length; i++) if (walks[i].foot !== walks[i - 1].foot) alternations++;
    const bothFeet = alternations >= 2;
    let reason = '';
    let run = false;
    if (!bothFeet) { /* one foot only: not a run */ }
    else if (runSpmNow >= T.runSpm && (hard || swift)) {
      run = true;
      reason = [hard ? `landings ${avgHit.toFixed(1)} g` : '', swift ? `swings ${Math.round(swingShare * 100)}% of the run speed` : ''].filter(Boolean).join(' and ');
    } else if (runSpmNow >= T.sureRunSpm) { run = true; reason = `${runSpmNow} steps/min is at or over ${T.sureRunSpm}`; }
    else if (wasRunning && runSpmNow >= T.runExitSpm) { run = true; reason = `still ${runSpmNow} steps/min, running until under ${T.runExitSpm}`; }
    else if (runSpmNow >= T.runSpm) reason = `fast steps, but landings ${avgHit.toFixed(1)} g and swings ${Math.round(swingShare * 100)}% of the run speed, so still walking`;
    const base = { spm, avgHit, swingShare, turns, pairs: Math.max(0, tail.length - 1), recent: recent.length, reason };
    if (run) return Object.assign(base, { state: 'run' });
    // Side stepping: the last two steps are side steps, from both feet or the same foot,
    // no further apart than sideWithinMs, with no walking swing after them.
    const lastTwo = last.slice(-2);
    if (lastTwo.length === 2 && lastTwo.every(s => s.kind === 'side') && lastTwo[1].t - lastTwo[0].t <= T.sideWithinMs) {
      const dir = lastTwo[1].dir;
      return Object.assign(base, { state: 'side', dir, reason: `last two steps were side steps, the latest ${dir > 0 ? 'to the right' : 'to the left'}` });
    }
    return Object.assign(base, { state: 'walk' });
  }

  // One line of a sampler log: "  12.34  L  BT  L,state,spins,push,steps,stepMs,pitch,roll,peakG,yaw,gyro,flags,..."
  function parseLog(text) {
    const out = { L: [], R: [] };
    let t0 = null;
    for (const line of text.split(/\n/)) {
      const p = line.trim().split(/\s+/);
      if (p.length < 4 || p[2] !== 'BT' || !(p[1] in out)) continue;
      const c = p.slice(3).join('').split(',');
      const n = (c[0] === 'L' || c[0] === 'R') ? c.slice(1).map(Number) : c.map(Number);
      if (n.length < 18 || n.slice(0, 18).some(v => !Number.isFinite(v))) continue;
      const t = parseFloat(p[0]) * 1000;
      if (t0 === null) t0 = t;
      out[p[1]].push({ t: t - t0, spins: n[1], push: n[2] / 20, steps: n[3], pitch: n[5], roll: n[6], g: n[7] / 16, yaw: n[8], gyro: n[9] * 8, flags: n[10], dist: n[16],
                       event: n[11], events: n[12], flip: Number.isFinite(n[18]) ? n[18] : undefined });
    }
    return out;
  }

  const api = { StepCounter, SpinTracker, DancerTracker, HopStompTracker, DEFAULTS, parseLog, median, classify };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Steps = api;
})(typeof window !== 'undefined' ? window : this);
