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
    // A swing that only pokes over the walk line (held for less than a real swing) stays a side step.
    sideG: 0.3,         // g. A small step whose sideways push reaches this is a side step (serial key 7 push100 30)
    sideOver: 60,       // °/s. A swing no further over the walk line than this, and not held for swingMinMs, is still a side step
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
    // Dancer's pose: one foot stands flat, the other is raised behind with the knee bent and
    // completely flipped, so its sole points to the sky. A shoe on its end, toe to the sky
    // (about 90°), does not count. Flip is the packet's angle between the shoe's up now and
    // its up when flat. Walking, running and side steps never went past 48° in any saved log.
    dancerRaiseFlip: 120, // °. The raised foot is upside down at least this far (sole to the sky). Toe to the sky is about 90 and does not count
    dancerSoleFlip: 120,  // °. At or past this the sole faces the sky. The pose uses the same line
    dancerStandFlip: 30,  // °. The standing foot stays within this of flat
    dancerStandGyro: 200, // °/s. The standing foot's average rotation stays under this (it is balancing, not stepping)
    dancerHoldMs: 120,    // ms. The raised foot has to stay past the line this long, without still
                           // swinging up, before the pose counts. A kick passes through faster than this.
    dancerGraceMs: 400,   // a wobble out of the pose shorter than this does not end it
    // Stomp and jump (a hop is a jump on one foot), from landing hits and steps on each shoe.
    // In every saved walk and run, hard hits happen, but never while the other shoe is planted
    // and still, which is what a stomp needs.
    landG: 2.0,           // g. A hit this hard is a landing
    stompG: 6.0,          // g. A stomp hits at least this hard. Vinay's stomps on concrete hit 9.0-11.9 g; his steps land at
                          // about 3 g, his hardest walking and side-step landings near 5 g
    plantFlip: 20,        // °. The other shoe within this of its own resting angle counts as planted. A shoe can rest
                          // tilted in its clip (Vinay's left rests at about 21°), so this is not measured from flat
    plantGyro: 100,       // °/s. The other shoe's rotation under this, from 0.6 s before the hit through the hit, counts as still
    plantHitG: 1.6,       // g. ...and no hit on it this hard in that time
    jumpPairMs: 150,      // both shoes stepping within this of each other is a jump on both feet...
    jumpG: 5.0,           // g. ...when both land at least this hard and neither is a side step. A jump on one foot lands
                          // this hard too. Vinay's two-foot jumps on concrete land at 8.8-9.9 g; he walks at about 3 g
    hopRepeatMs: 1500,    // the same foot stepping again within this, with no step of the other foot between, is a jump on one foot
    // Feet to sky, in three stages, from the sampler's first guesses (not yet tried on Vinay):
    // 1) one foot rises slowly while the other stays down, 2) once the first is past
    // skyStage2Flip the other rises slowly too, 3) both feet past skyFlip, held skyHoldMs.
    skyFlip: 120,         // °. Stage 3: both shoes flipped at least this far (sole toward the sky)
    skyHoldMs: 800,       // stage 3 held this long
    skyStage2Flip: 70,    // °. The first foot is up at least this far before the second one's rise counts
    skyClimbDeg: 25,      // °. A foot has to gain at least this much to count as rising
    skySlowDps: 40,       // °/s. Rising faster than this on average is a kick, not the slow lift
    skyGyro: 80,          // °/s. Rotation at or under this is a quiet lift
    skyClimbMs: 400,      // the rise has to last at least this long
    skyDownFlip: 30,      // °. In stage 1 the other foot stays within this of its own resting angle
    skyGraceMs: 400,      // a wobble out of a stage shorter than this does not end it
    skyWaitMs: 3000,      // after the first foot stops rising, the second has this long to start
    // Pose phases (PosePhases), for music that grows through feet to sky and dancer's pose.
    // Pitch is + toes up, - toes down; flip is 0 flat to 180 sole up. Both are measured from
    // each shoe's resting angle (learned while both feet stand still). Pitch stops at 90°, so
    // pitch only starts a pose and flip carries it to the end.
    // Phase 1 of the two poses points opposite ways. A leg lifted in front reads toes down
    // (negative pitch) and is feet to sky. The other raise reads toes up (positive pitch) and
    // is dancer's pose. The Dec 7 sole-up dancer is a later shape: the sole turns up (flip
    // past 120) and the pitch comes back toward flat, so it is not this phase-1 line.
    phSkyPitch: 25,       // °. Feet to sky starts when one foot's toes are down this far...
    phSkyStartMs: 400,    // ...for this long, with the other foot flat, the foot rising, and the lift quiet
    phSkyP2: 60,          // °. Phase 2 once the other foot's flip passes this
    phSkyFrom: 30,        // °. The music level starts at this flip (0%) and is full at phFullFlip
    phDancerPitch: 25,    // °. Dancer's pose phase 1 starts when one foot's toes are up this far...
    phDancerStartMs: 300, // ...for this long, with the other foot flat and still, the foot rising, and the lift quiet
    phDancerP2: 90,       // °. Phase 2 once the raised foot's flip passes this
    phDancerFrom: 45,     // °. The music level starts at this flip (0%) and is full at phFullFlip
    phFullFlip: 150,      // °. Phase 3, the pose itself: flip at or past this (180 = sole straight up)
    phSkyHoldMs: 800,     // phase 3 of feet to sky: both feet past phFullFlip this long
    phDancerHoldMs: 500,  // unused; dancer's pose has two phases and does not wait on this
    phStandFlip: 30,      // °. The other foot counts as flat within this of its resting flip
    phStandGyro: 150,     // °/s. ...and still: its average rotation over 0.3 s under this
    phEndFlip: 20,        // °. The pose ends when its feet are back within this of rest...
    phEndMs: 500,         // ...for this long
    phPitchSignL: 1,      // -1 if the left shoe reads toes up as negative pitch in this placement
    phPitchSignR: 1,      // same for the right shoe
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

    // Sideways push during a step: the biggest size, and where the foot ended up.
    // The foot pushes one way to start and the other way to stop, so the first
    // sample past sideG is not the direction. Direction is the sign of the
    // displacement: add the push once for speed and again for position, from
    // lift-off until the last landing hit. A push the shoe sent twice counts once.
    _sideOf(t0, t1, from = t0) {
      const w = this.recentSide.filter(s => s.t >= t0 && s.t <= t1);
      let peak = 0, peakSign = 0, first = 0, fwdPeak = 0, fwdFirst = 0, hasFwd = false;
      for (const s of w) {
        const a = Math.abs(s.push);
        if (a > peak) { peak = a; peakSign = s.push > 0 ? 1 : -1; }
        if (!first && a >= this.T.sideG) first = s.push > 0 ? 1 : -1;
        if (Number.isFinite(s.fwd)) {
          hasFwd = true;
          const f = Math.abs(s.fwd);
          if (f > fwdPeak) fwdPeak = f;
          if (!fwdFirst && f >= this.T.fwdG) fwdFirst = s.fwd > 0 ? 1 : -1;
        }
      }
      const moved = this.recentSide.filter(s => s.t >= Math.min(from, t0) && s.t <= t1);
      let hardest = 0;
      for (const s of moved) if (s.g > hardest) hardest = s.g;
      let land = moved.length ? moved.length - 1 : -1;
      if (hardest > 0) {
        for (let i = moved.length - 1; i >= 0; i--) if (moved[i].g >= hardest / 2) { land = i; break; }
      }
      let v = 0, x = 0;
      for (let i = 0; i < land; i++) {
        if (moved[i].dup) continue;
        v += moved[i].push;
        x += v;
      }
      return { sidePeak: peak, sideFirst: first, sideSign: peak >= this.T.sideG ? peakSign : 0,
               sideDir: x === 0 ? 0 : (x > 0 ? 1 : -1), sideMove: x,
               fwdPeak: hasFwd ? fwdPeak : null, fwdFirst: hasFwd ? fwdFirst : 0 };
    }

    _lastSide() {
      for (let i = this.steps.length - 1; i >= 0; i--) {
        if (this.steps[i].foot !== this.foot) continue;
        if (this.steps[i].kind === 'side' || this.steps[i].kind === 'small') return this.steps[i];
        break;
      }
      return null;
    }

    // Point this side step's direction at the landing the window now reaches.
    _retarget(prev, t1) {
      if (!prev) return;
      const from = prev.sideFrom != null ? prev.sideFrom : prev.t - 100;
      const end = Math.min(t1, prev.t + 900);
      if (end < from) return;
      const side = this._sideOf(from, end, from);
      const moreForward = side.fwdPeak !== null && side.fwdPeak > side.sidePeak;
      const sideways = prev.kind === 'side' && side.sidePeak >= this.T.sideG && !moreForward;
      const sign = side.sideDir || side.sideSign || side.sideFirst;
      const dir = sideways ? sign * (this.foot === 'L' ? this.T.sideSignL : this.T.sideSignR) : prev.dir;
      Object.assign(prev, side, { dir, sideTo: end });
      const phrase = sideways ? `moved ${sign > 0 ? '+' : '-'} before landing so ${dir > 0 ? 'right' : 'left'}` : '';
      if (/, (larger push|moved) /.test(prev.why || '')) prev.why = prev.why.replace(/, (larger push|moved) [^,]*/, phrase ? ', ' + phrase : '');
      else if (phrase && prev.kind === 'side') prev.why = (prev.why || '') + ', ' + phrase;
    }

    // The foot came down again while the same sideways push was still going.
    // Keep it as one step, and let the direction run through to this landing.
    _extendTail(t1) {
      const prev = this._lastSide();
      if (prev && (prev.kind === 'side' || prev.kind === 'small')) prev.kind = 'side';
      this._retarget(prev, t1 + 100);
    }

    // The step can close while the shoe is quiet between the start and the real
    // landing. Keep the window open until that landing, and stop at the next step.
    _refreshOpen(t) {
      const prev = this._lastSide();
      if (!prev || t <= prev.t || t - prev.t > 900) return;
      let end = t;
      const T = this.T;
      if (this.burst && this.burst.start > prev.t + 200 && this.burst.end - this.burst.start >= T.swingMinMs) end = Math.min(end, this.burst.start);
      if (this.moving && this.mStart > prev.t + 200 && t - this.mStart >= T.smallMinMs) end = Math.min(end, this.mStart);
      this._retarget(prev, end);
    }

    // The sideways push was already past the line before this step started, and this foot
    // stepped a moment ago, so this is the tail of that push (the extra right step at
    // 60.73 s in the 12:14 PM log: the push had been over 0.3 g for about 180 ms already).
    _sideStillGoing(t0) {
      const T = this.T;
      let prev = null;
      for (let i = this.steps.length - 1; i >= 0; i--) {
        if (this.steps[i].foot !== this.foot) continue;
        if (this.steps[i].kind === 'side' || this.steps[i].kind === 'small') prev = this.steps[i].t;
        break;
      }
      if (prev === null || t0 - prev > 1500 || t0 <= prev) return false;
      let since = null;
      for (let i = this.recentSide.length - 1; i >= 0; i--) {
        const s = this.recentSide[i];
        if (s.t >= t0) continue;
        if (Math.abs(s.push) < T.sideG) break;
        since = s.t;
      }
      return since !== null && t0 - since >= 150;
    }

    _noteAbove(b, t, gyro) {
      if (!b) return;
      if (gyro >= this.line()) {
        // Only back-to-back packets count as holding the line. A later spike is a new poke.
        if (b.aboveAt != null && t > b.aboveAt && t - b.aboveAt <= 80) b.aboveMs += t - b.aboveAt;
        b.aboveAt = t;
      } else b.aboveAt = null;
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

    // Remember when the hardest hit of this move happened. A later equal hit wins, so a
    // landing that matches the takeoff is kept.
    _noteHit(b, t, g) { if ((g || 0) >= (b.hit || 0)) { b.hit = g || 0; b.hitAt = t; } }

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
        const prev = this.recentSide.length ? this.recentSide[this.recentSide.length - 1] : null;
        // The shoe notifies twice, a few milliseconds apart, with the same push.
        // Counting both doubles the displacement.
        const dup = !!(prev && t - prev.t < 60 && prev.push === s.push && prev.g === s.g &&
          prev.gyro === s.gyro && prev.roll === s.roll && prev.yaw === s.yaw);
        this.recentSide.push({ t, push: s.push, fwd: s.fwd, g: s.g, gyro: s.gyro, roll: s.roll, yaw: s.yaw, dup });
        while (this.recentSide.length && this.recentSide[0].t < t - 4000) this.recentSide.shift();
      }
      if (s.gyro < 40 && s.dist > 0 && s.dist < 400) {
        this.floorBuf.push(s.dist);
        if (this.floorBuf.length > 200) this.floorBuf.shift();
      }

      if (s.gyro > T.swingMin) {
        const b = this.burst;
        if (b && !b.dipped && t - b.end <= T.mergeMs && t - b.start <= this.capMs()) {
          b.end = t; b.peak = Math.max(b.peak, s.gyro); this._noteHit(b, t, s.g);
          if (s.dist < 400) b.maxDist = Math.max(b.maxDist, s.dist);
          if (s.g >= T.strideEndG && t - b.start >= T.strideEndAfterMs) b.landed = true;
        } else {
          if (b) this.pending.push(b);
          // Lift-off can be a moment before the gyro crosses the walk line. Look back
          // along the motion that is already going, but not more than 600 ms.
          this.burst = { start: t, end: t, peak: s.gyro, hit: s.g, hitAt: t, maxDist: s.dist < 400 ? s.dist : 0, aboveMs: 0, aboveAt: null,
            movedFrom: this.moving ? Math.max(this.mStart, t - 600) : t };
        }
      } else if (this.burst) {
        this._noteHit(this.burst, t, s.g);
        if (s.g >= T.strideEndG && t - this.burst.start >= T.strideEndAfterMs) this.burst.landed = true;
        if (this.burst.landed) this.burst.dipped = true;
        if (t - this.burst.end > T.mergeMs) { this.pending.push(this.burst); this.burst = null; }
      }
      this._noteAbove(this.burst, t, s.gyro);
      for (const p of this.pending) if (t <= p.end + T.heelWithinMs) this._noteHit(p, t, s.g);
      while (this.pending.length && t > this.pending[0].end + T.heelWithinMs) this._swing(this.pending.shift(), t);

      const active = s.gyro > this.smallGyroLine() || Math.abs(s.g - 1) > this.smallGLine();
      if (active) {
        if (!this.moving) { this.moving = true; this.mStart = t; this.mPeak = 0; this.mPeakAt = t; }
        this.mLast = t;
        if (s.g >= this.mPeak) { this.mPeak = s.g; this.mPeakAt = t; }
      } else if (this.moving && t - this.mLast >= T.settleMs) {
        this.moving = false;
        if (this.mLast - this.mStart >= T.smallMinMs && this.mPeak >= T.heelG &&
            (this.lastSmall === null || this.mStart - this.lastSmall >= T.smallGapMs)) {
          // The same sideways push is still going: stretch the step already counted
          // through this landing, instead of dropping the tail or opening another step.
          if (this._sideStillGoing(this.mStart)) this._extendTail(this.mLast);
          else {
            this.small.push({ s0: this.mStart, s1: this.mLast, peak: this.mPeak, peakAt: this.mPeakAt });
            this.lastSmall = this.mStart;
          }
        }
      }
      while (this.small.length && this._smallSettled(this.small[0], t)) this._small(this.small.shift(), t);
      this._refreshOpen(t);
    }

    // A small step can be decided once no swing that could overlap it is still open.
    _smallSettled(c, t) {
      const edge = c.s1 + 100;
      if (t <= edge) return false;
      if (this.burst && this.burst.start <= edge) return false;
      return !this.pending.some(p => p.start <= edge);
    }

    flush() {
      const last = this.recentSide.length ? this.recentSide[this.recentSide.length - 1].t : 0;
      if (this.burst) { this.pending.push(this.burst); this.burst = null; }
      while (this.pending.length) this._swing(this.pending.shift(), last);
      while (this.small.length) this._small(this.small.shift(), last);
      this._refreshOpen(last);
    }

    _swing(b, knownAt) {
      const T = this.T;
      if (b.end - b.start < T.swingMinMs) return;
      const line = this.line();
      this.peaks.push(b.peak);
      if (this.peaks.length > 10) this.peaks.shift();
      if (b.peak < line) return;
      if (b.hit < T.heelG) return;
      if (this.lastSwing !== null && b.start - this.lastSwing < T.sameFootMs) return;
      const side = this._sideOf(b.start - 100, b.end + T.heelWithinMs, (b.movedFrom || b.start) - 100);
      // A real walking swing holds the line. One that only pokes over it, and pushes
      // sideways, is a side step (the 184-208 °/s steps in the 12:14 PM side-step log).
      const moreForward = side.fwdPeak !== null && side.fwdPeak > side.sidePeak;
      const sideways = side.sidePeak >= T.sideG && !moreForward;
      // A walk holds the line. A side step's landing can still spike the gyro for
      // one packet. Judge the swing with the landing packet (g >= 2) set aside.
      // Vinay's soft first steps stay walks: they reach the line, and their
      // sideways push stays under a hard shove. A stomp or jump lands past 8 g.
      const win = this.recentSide.filter(s => !s.dup && s.t >= b.start && s.t <= b.end + T.heelWithinMs);
      let swingGyro = 0, landGyro = 0, above = 0, last = null;
      for (const s of win) {
        if ((s.g || 0) < 2) {
          if ((s.gyro || 0) > swingGyro) swingGyro = s.gyro;
          if ((s.gyro || 0) >= line) {
            if (last != null && s.t - last <= 80) above += s.t - last;
            last = s.t;
          } else last = null;
        } else if ((s.gyro || 0) > landGyro) landGyro = s.gyro;
      }
      const shove = side.sidePeak >= 1.1;
      const inBand = (b.aboveMs || 0) < T.swingMinMs && b.peak >= line + 30 && b.peak <= line + T.sideOver;
      // These two only apply in a side-step bout. A step that follows a walk
      // within a stride stays a walk, which is what the walking logs do.
      let afterWalk = false;
      for (let i = this.steps.length - 1; i >= 0; i--) {
        if (this.steps[i].foot !== this.foot) continue;
        afterWalk = this.steps[i].kind === 'walk' && b.start - this.steps[i].t < 1500;
        break;
      }
      const landingOnly = !afterWalk && swingGyro < line && landGyro >= line && side.sidePeak >= 1.5 && b.hit < 8;
      const hardShove = !afterWalk && swingGyro <= line + 90 && side.sidePeak >= 3.5 && b.hit < 8 && above < 250;
      if (sideways && shove && (inBand || landingOnly || hardShove)) {
        const sign = side.sideDir || side.sideSign || side.sideFirst;
        const dir = sign * (this.foot === 'L' ? T.sideSignL : T.sideSignR);
        // Keep the small-step path from counting this same move a second time.
        this.swingTimes.push(b.start);
        // A side swing is not this. The outward leg swing is SideSwing, and it
        // does not wait for a landing. This stays a small step so it is not a walk.
        this._emit(Object.assign({ t: b.start, kind: 'small', peak: b.peak, hit: b.hit, hitAt: b.hitAt, dir, fb: 0, knownAt,
          sideFrom: (b.movedFrom || b.start) - 100,
          why: `swing ${Math.round(b.peak)} °/s, only briefly over the ${Math.round(line)} °/s line, landed at ${b.hit.toFixed(2)} g, sideways ${side.sidePeak.toFixed(2)} g, moved ${sign > 0 ? '+' : '-'} before landing so ${dir > 0 ? 'right' : 'left'}` }, side));
        return;
      }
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
      this._emit(Object.assign({ t: b.start, kind: 'walk', peak: b.peak, hit: b.hit, hitAt: b.hitAt, fb: side.fwdFirst, knownAt,
        why: `swing ${Math.round(b.peak)} °/s over the ${Math.round(line)} °/s line, landed at ${b.hit.toFixed(2)} g, sideways ${side.sidePeak.toFixed(2)} g` + fwdText(side) }, side));
    }

    _small(c, knownAt) {
      if (this.swingTimes.some(x => x >= c.s0 - 400 && x <= c.s1 + 100)) return;
      const side = this._sideOf(c.s0 - 100, c.s1 + 100);
      // With a forward axis (USB), a step that pushes more forward or back than sideways is not a side step.
      const moreForward = side.fwdPeak !== null && side.fwdPeak > side.sidePeak;
      const sideways = side.sidePeak >= this.T.sideG && !moreForward;
      const sign = side.sideDir || side.sideSign || side.sideFirst;
      const dir = sideways ? sign * (this.foot === 'L' ? this.T.sideSignL : this.T.sideSignR) : 0;
      this._emit(Object.assign({ t: c.s0, kind: 'small', hit: c.peak, hitAt: c.peakAt, dir, fb: sideways ? 0 : side.fwdFirst, knownAt,
        sideFrom: c.s0 - 100,
        why: `moved for ${Math.round(c.s1 - c.s0)} ms, landed at ${c.peak.toFixed(2)} g, sideways ${side.sidePeak.toFixed(2)} g` +
             (sideways ? `, moved ${sign > 0 ? '+' : '-'} before landing so ${dir > 0 ? 'right' : 'left'}` : '') + fwdText(side) }, side));
    }

    _emit(step) {
      step.foot = this.foot;
      if (step.knownAt == null) step.knownAt = step.t;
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

  // Dancer's pose from both shoes: one foot raised and flipped (flip past dancerRaiseFlip, sole
  // to the sky), the other standing flat and calm. Toe to the sky is not enough. It counts on
  // the packet where that raised foot has stayed there for dancerHoldMs without still swinging
  // up, so the sound plays when the foot is in position. A kick swings on through. A slow rise
  // is feet to sky, not this. Reports when a hold starts and ends, how long it lasted, and how
  // much the standing foot wobbled.
  class DancerTracker {
    constructor(T, onEvent) {
      this.T = Object.assign({}, DEFAULTS, T || {});
      this.onEvent = onEvent || (() => {});
      this.restFlip = new RestFlip();
      this.last = { L: null, R: null };
      this.gyros = { L: [], R: [] };
      this.hist = { L: [], R: [] };
      this.cand = null;
      this.active = null;
      this.holds = [];
      this.block = null;   // optional () => true while another movement owns the raised foot
    }
    _calm(foot, t) {
      const g = this.gyros[foot].filter(x => x.t >= t - 300);
      return g.length ? g.reduce((a, x) => a + x.v, 0) / g.length : 0;
    }
    _candidate(t) {
      const T = this.T;
      if (this.block && this.block(t)) return null;
      for (const raised of ['L', 'R']) {
        const stand = raised === 'L' ? 'R' : 'L';
        const r = this.last[raised], s = this.last[stand];
        if (!r || !s || t - r.t > 500 || t - s.t > 500) continue;
        if (!Number.isFinite(r.flip) || !Number.isFinite(s.flip)) continue;
        if (r.flip >= T.dancerRaiseFlip && this.restFlip.off(stand, s.flip) <= T.dancerStandFlip && this._calm(stand, t) <= T.dancerStandGyro)
          return { raised, stand, flip: r.flip, pitch: r.pitch, roll: s.roll };
      }
      return null;
    }
    push(foot, s) {
      this.restFlip.push(foot, s);
      this.last[foot] = s;
      this.gyros[foot].push({ t: s.t, v: s.gyro || 0 });
      while (this.gyros[foot].length && this.gyros[foot][0].t < s.t - 1000) this.gyros[foot].shift();
      this.hist[foot].push({ t: s.t, flip: s.flip, g: s.g || 0, gyro: s.gyro || 0 });
      while (this.hist[foot].length && this.hist[foot][0].t < s.t - 8000) this.hist[foot].shift();
      this.update(s.t);
    }
    // The raised foot is in the pose, not swinging through it: for the settle window it stays
    // past the line, the gyro is quiet, the shoe reads about 1 g, and the flip does not keep
    // climbing. A slow rise from flat is feet to sky.
    _ready(c, t) {
      const T = this.T;
      const w = this.hist[c.raised].filter(s => s.t >= t - T.dancerHoldMs && s.t <= t);
      // The span is the raised foot's own samples. A later packet from the standing
      // foot must not make a short swing look settled.
      if (w.length < 2 || t - w[w.length - 1].t > 80 || w[w.length - 1].t - w[0].t < T.dancerHoldMs - 20) return false;
      if (!w.every(s => s.flip >= T.dancerRaiseFlip && s.gyro <= 80 && s.g >= 0.85 && s.g <= 1.4)) return false;
      // Still climbing through the line is a kick. The pose has arrived.
      if (w[w.length - 1].flip - w[0].flip > 12) return false;
      let down = null;
      for (let i = this.hist[c.raised].length - 1; i >= 0; i--) {
        const s = this.hist[c.raised][i];
        if (s.t >= t) continue;
        if (this.restFlip.off(c.raised, s.flip) <= T.dancerStandFlip) { down = s; break; }
      }
      if (down) {
        const dt = (t - down.t) / 1000;
        const rise = (this.last[c.raised].flip || 0) - down.flip;
        if (dt >= 0.4 && rise > 0 && rise / dt <= T.skySlowDps) return false;
      }
      return true;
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
      if (!this._ready(c, t)) return;
      // since is this packet: the sound, the tile and the mark all use it.
      this.active = { raised: c.raised, stand: c.stand, since: t, lastOk: t, maxFlip: c.flip,
                      kind: c.flip >= T.dancerSoleFlip ? 'sole' : 'toe',
                      rollMin: Number.isFinite(c.roll) ? c.roll : 0, rollMax: Number.isFinite(c.roll) ? c.roll : 0 };
      this.onEvent('start', this.active);
    }
    // What to show right now: in the pose, getting into it, or nothing.
    now(t) {
      if (this.active) return Object.assign({ state: 'pose', heldMs: t - this.active.since }, this.active,
        { kind: this.active.maxFlip >= this.T.dancerSoleFlip ? 'sole' : 'toe' });
      if (this.cand) return { state: 'getting', raised: this.cand.raised, heldMs: t - this.cand.since };
      return { state: 'none' };
    }
  }

  // Feet to sky from both shoes' flip. Stage 1: one foot rises slowly while the other stays near
  // its resting angle. Stage 2: that foot is past skyStage2Flip and the other rises slowly too.
  // Stage 3: both past skyFlip for skyHoldMs. A stage holds while its feet stay up, through wobbles
  // shorter than skyGraceMs; stage 1 ends if the second foot has not started skyWaitMs after the
  // first stopped rising. segs is the stage history; holds are the stage-3 holds.
  // Rising slowly is judged over the whole lift, from the last moment the foot was near its resting
  // angle: at least skyClimbDeg and skyClimbMs, on average no faster than skySlowDps, no quarter
  // second faster than 2.5 x skySlowDps, a quiet gyro on average, and still going up (a new top
  // within 0.8 s). A raise behind is slow too: pitch goes toes up and then folds back toward
  // flat as the sole turns up. That lift is dancer's pose, so it never becomes a stage.
  class SkyTracker {
    constructor(T, onEvent) {
      this.T = Object.assign({}, DEFAULTS, T || {});
      this.onEvent = onEvent || (() => {});
      this.restFlip = new RestFlip();
      const blank = () => ({ t: -1e9, flip: 0, pitch: 0, gyro: 0, hist: [], downT: null, downFlip: 0, lastRiseT: -1e9, highSince: 0 });
      this.f = { L: blank(), R: blank() };
      this.stage = 0; this.lead = null; this.lastOk = 0;
      this.segs = []; this.holds = []; this.hold = null;
    }
    push(foot, s) {
      if (!Number.isFinite(s.flip)) return;
      const T = this.T, f = this.f[foot], flip = s.flip, gyro = s.gyro || 0;
      this.restFlip.push(foot, s);
      if (flip >= T.skyFlip) { if (!f.highSince) f.highSince = s.t; } else f.highSince = 0;
      f.hist.push({ t: s.t, flip, gyro, pitch: Number.isFinite(s.pitch) ? s.pitch : 0 });
      while (f.hist.length && f.hist[0].t < s.t - 15000) f.hist.shift();
      if (this.restFlip.off(foot, flip) <= T.skyDownFlip) { f.downT = s.t; f.downFlip = flip; }
      Object.assign(f, { flip, gyro, pitch: Number.isFinite(s.pitch) ? s.pitch : f.pitch, t: s.t });
      if (this._climbing(foot, s.t)) f.lastRiseT = s.t;
      this._update(s.t);
    }
    _climbing(foot, t) {
      const T = this.T, f = this.f[foot];
      if (f.downT === null || t - f.downT < T.skyClimbMs) return false;
      const rise = f.flip - f.downFlip;
      if (rise < T.skyClimbDeg || rise / ((t - f.downT) / 1000) > T.skySlowDps) return false;
      const lift = f.hist.filter(x => x.t >= f.downT);
      if (lift.reduce((a, x) => a + x.gyro, 0) / lift.length > T.skyGyro) return false;
      const fast = 2.5 * T.skySlowDps * 0.25;
      let top = -1, topT = 0;
      for (let i = 0, j = 0; i < lift.length; i++) {
        while (lift[j].t < lift[i].t - 250) j++;
        let lo = lift[i].flip;
        for (let k = j; k < i; k++) lo = Math.min(lo, lift[k].flip);
        if (lift[i].flip - lo > fast) return false;
        if (lift[i].flip > top) { top = lift[i].flip; topT = lift[i].t; }
      }
      return t - topT <= 800;
    }
    _off(foot) { return this.restFlip.off(foot, this.f[foot].flip); }
    // Toes up at any point in this lift, including after pitch folds back past vertical.
    _toesUp(foot) {
      const f = this.f[foot], line = this.T.phDancerPitch;
      if (f.pitch >= line) return true;
      if (f.downT === null) return false;
      return f.hist.some(x => x.t >= f.downT && x.pitch >= line);
    }
    _raw(t) {
      const T = this.T, A = this.f.L, B = this.f.R;
      if (t - A.t > 600 || t - B.t > 600) return { stage: 0 };
      const high = f => f.highSince && t - f.highSince >= T.skyHoldMs;
      if (high(A) && high(B) && !this._toesUp('L') && !this._toesUp('R')) return { stage: 3 };
      for (const [lead, other] of [['L', 'R'], ['R', 'L']]) {
        if (this.f[lead].flip >= T.skyStage2Flip && !this._toesUp(lead) && !this._toesUp(other) && this._climbing(other, t)) return { stage: 2, lead };
      }
      for (const [lead, other] of [['L', 'R'], ['R', 'L']]) {
        // Feet to sky phase 1 is the leg in front: toes down, so pitch stays negative.
        // A raise behind is toes up. Pitch folding back toward flat does not make it feet to sky.
        if (this._climbing(lead, t) && !this._toesUp(lead) && this.f[lead].pitch <= 0 && this._off(other) <= T.skyDownFlip && this.f[other].gyro <= T.skyGyro) return { stage: 1, lead };
      }
      return { stage: 0 };
    }
    _keep(t) {
      const T = this.T, A = this.f.L, B = this.f.R;
      if (this.stage === 3) return A.flip >= T.skyFlip - 15 && B.flip >= T.skyFlip - 15;
      const other = this.lead === 'L' ? 'R' : 'L';
      if (this.stage === 2) return this.f[this.lead].flip >= T.skyStage2Flip - 10 && this._off(other) >= T.skyClimbDeg;
      return this._off(this.lead) >= T.skyClimbDeg && t - this.f[this.lead].lastRiseT <= T.skyWaitMs;
    }
    _set(stage, lead, t) {
      const prev = this.stage, seg = this.segs[this.segs.length - 1];
      // Stage 3 starts when both feet passed skyFlip (it is confirmed skyHoldMs later); a stage that
      // ends, ends at the last moment it still held.
      const at = stage === 3 ? Math.max(this.f.L.highSince, this.f.R.highSince) : stage < prev ? this.lastOk : t;
      if (prev > 0 && seg && seg.to === null) seg.to = at;
      let ended = null;
      if (prev === 3 && this.hold) {
        ended = Object.assign(this.hold, { end: this.lastOk, heldMs: this.lastOk - this.hold.since });
        this.holds.push(ended); this.hold = null;
      }
      this.stage = stage; this.lead = stage === 3 ? this.lead : lead;
      if (stage > 0) this.segs.push({ stage, lead: this.lead, from: at, to: null });
      if (stage === 3) this.hold = { since: Math.max(this.f.L.highSince, this.f.R.highSince), maxL: this.f.L.flip, maxR: this.f.R.flip };
      this.onEvent({ stage, prev, lead: this.lead, t, flipL: this.f.L.flip, flipR: this.f.R.flip, ended });
    }
    _update(t) {
      const r = this._raw(t);
      if (r.stage > this.stage) { this._set(r.stage, r.lead, t); this.lastOk = t; }
      else if (this.stage > 0 && (r.stage === this.stage || this._keep(t))) this.lastOk = t;
      else if (this.stage > 0 && t - this.lastOk > this.T.skyGraceMs) this._set(r.stage, r.lead, t);
      if (this.hold) { this.hold.maxL = Math.max(this.hold.maxL, this.f.L.flip); this.hold.maxR = Math.max(this.hold.maxR, this.f.R.flip); }
    }
    now(t) {
      return { stage: this.stage, lead: this.lead, flipL: this.f.L.flip, flipR: this.f.R.flip,
               heldMs: this.hold ? t - this.hold.since : 0, since: this.stage ? this.segs[this.segs.length - 1].from : null };
    }
  }

  // Each shoe's resting angle: its median flip while both shoes have been still for 0.6 s
  // (both feet on the floor). A shoe tilted in its clip rests away from 0. Angles over 45°
  // are never a resting foot, so a foot held up still does not become the rest.
  class RestFlip {
    constructor() { this.rest = { L: null, R: null }; this.since = { L: null, R: null }; this.flips = { L: [], R: [] }; }
    push(foot, s) {
      const still = (s.gyro || 0) <= 30 && Math.abs((s.g || 1) - 1) <= 0.15 && Number.isFinite(s.flip);
      if (!still) { this.since[foot] = null; this.flips[foot] = []; return; }
      if (this.since[foot] === null) this.since[foot] = s.t;
      const f = this.flips[foot];
      f.push({ t: s.t, v: s.flip });
      while (f.length && f[0].t < s.t - 1500) f.shift();
      const other = foot === 'L' ? 'R' : 'L';
      if (this.since[other] !== null && s.t - this.since[foot] >= 600 && s.t - this.since[other] >= 600) {
        for (const x of ['L', 'R']) {
          const m = median(this.flips[x].map(y => y.v));
          if (this.flips[x].length && m <= 45) this.rest[x] = m;
        }
      }
    }
    // How far a flip reading is from that shoe's resting angle (from flat until a rest is known).
    off(foot, flip) { const r = this.rest[foot]; return r === null ? flip : Math.abs(flip - r); }
  }

  // A shoe's resting value of one reading (flip or pitch): its median while both shoes have
  // been still for 0.6 s. Values further than maxAbs from 0 are never a resting foot.
  class RestAngle {
    constructor(key, maxAbs) { this.key = key; this.maxAbs = maxAbs; this.rest = { L: null, R: null }; this.since = { L: null, R: null }; this.vals = { L: [], R: [] }; }
    push(foot, s) {
      const v = s[this.key];
      // Only a foot near flat can be resting: a pose held still (sole up) is not.
      const flatish = !Number.isFinite(s.flip) || s.flip <= 40;
      const still = (s.gyro || 0) <= 30 && Math.abs((s.g || 1) - 1) <= 0.15 && Number.isFinite(v) && flatish;
      if (!still) { this.since[foot] = null; this.vals[foot] = []; return; }
      if (this.since[foot] === null) this.since[foot] = s.t;
      const a = this.vals[foot];
      a.push({ t: s.t, v });
      while (a.length && a[0].t < s.t - 1500) a.shift();
      const other = foot === 'L' ? 'R' : 'L';
      if (this.since[other] !== null && s.t - this.since[foot] >= 600 && s.t - this.since[other] >= 600) {
        for (const x of ['L', 'R']) {
          if (!this.vals[x].length) continue;
          const vs = this.vals[x].map(y => y.v);
          // A slow, quiet lift is not standing: the value has to hold within 4° for the window.
          if (Math.max(...vs) - Math.min(...vs) > 4) continue;
          const m = median(vs);
          if (Math.abs(m) <= this.maxAbs) this.rest[x] = m;
        }
      }
    }
  }

  // Feet to sky and dancer's pose as three phases and a 0-1 music level.
  //   Feet to sky phase 1 starts when one foot's pitch is -phSkyPitch or less (toes down, the
  //   leg lifted in front) for phSkyStartMs while the other foot is flat. The foot has to be
  //   rising, and the lift has to be quiet: a fast kick into sole-up is the full dancer's pose,
  //   and a foot that is already up, or coming back down, is not a start. Phase 2 once the
  //   other foot's flip passes phSkyP2, phase 3 once both feet are past phFullFlip for
  //   phSkyHoldMs. Level: half from each foot, each rising from phSkyFrom to phFullFlip.
  //   Dancer's pose phase 1 starts when one foot's pitch is +phDancerPitch or more (toes up)
  //   for phDancerStartMs, rising and quiet, while the other stands flat and still. Phase 2
  //   past phDancerP2. There is no phase 3. Level: the raised foot's flip from phDancerFrom
  //   to phFullFlip. The sole-up dancer (flip past 120, pitch back near flat) is still
  //   DancerTracker, not this pitch line.
  //   Either ends once its feet are back within phEndFlip of rest for phEndMs.
  // Angles are from each shoe's resting angle. segs: phase history; trail: levels over time.
  class PosePhases {
    constructor(T) {
      this.T = Object.assign({}, DEFAULTS, T || {});
      this.rest = { flip: new RestAngle('flip', 45), pitch: new RestAngle('pitch', 45) };
      this.last = { L: null, R: null };
      this.gyros = { L: [], R: [] };
      this.cand = {};
      this.act = null;
      this.segs = [];
      this.trail = [];
      this.poses = [];
    }
    rel(foot, key) {
      const s = this.last[foot];
      if (!s || !Number.isFinite(s[key])) return null;
      const r = this.rest[key].rest[foot] || 0;
      if (key === 'flip') return Math.max(0, s[key] - r);
      return (s[key] - r) * (foot === 'L' ? this.T.phPitchSignL : this.T.phPitchSignR);
    }
    _calm(foot, t) {
      const g = this.gyros[foot].filter(x => x.t >= t - 300);
      return g.length ? g.reduce((a, x) => a + x.v, 0) / g.length : 0;
    }
    _flat(foot, t) { const f = this.rel(foot, 'flip'); return f !== null && f <= this.T.phStandFlip && this._calm(foot, t) <= this.T.phStandGyro; }
    push(foot, s) {
      this.rest.flip.push(foot, s);
      this.rest.pitch.push(foot, s);
      this.last[foot] = s;
      this.gyros[foot].push({ t: s.t, v: s.gyro || 0 });
      while (this.gyros[foot].length && this.gyros[foot][0].t < s.t - 1000) this.gyros[foot].shift();
      this.update(s.t);
    }
    _quiet(foot, since, t, max) {
      const g = this.gyros[foot].filter(x => x.t >= since && x.t <= t);
      if (!g.length) return true;
      return g.reduce((a, x) => a + x.v, 0) / g.length <= max;
    }
    // ok has to hold for ms, the foot has to rise over that window, and the lift has to stay
    // quiet. A loud start stays in the average, so the pose does not begin once the foot settles.
    _held(key, ok, t, ms, flip, foot) {
      if (!ok) { delete this.cand[key]; return false; }
      if (this.cand[key] == null) this.cand[key] = { t, flip };
      const c = this.cand[key];
      if (t - c.t < ms) return false;
      if (flip == null || c.flip == null || flip < c.flip + 4) return false;
      if (foot && !this._quiet(foot, c.t, t, this.T.skyGyro)) return false;
      return true;
    }
    _ramp(flip, from) { return flip === null ? 0 : Math.min(1, Math.max(0, (flip - from) / (this.T.phFullFlip - from))); }
    _setPhase(phase, t) {
      const a = this.act;
      if (a.phase === phase) return;
      const seg = this.segs[this.segs.length - 1];
      if (seg && seg.to === null) seg.to = t;
      a.phase = phase;
      a.maxPhase = Math.max(a.maxPhase, phase);
      this.segs.push({ action: a.action, phase, from: t, to: null });
    }
    _end(t) {
      const a = this.act, seg = this.segs[this.segs.length - 1];
      if (seg && seg.to === null) seg.to = a.lastUp;
      a.end = a.lastUp;
      this.poses.push(a);
      this.act = null;
      this.cand = {};
    }
    update(t) {
      const T = this.T, L = this.last.L, R = this.last.R;
      if (!L || !R) return;
      if (this.act && (t - L.t > 600 || t - R.t > 600)) { this._end(t); return; }
      if (!this.act) {
        for (const [lead, other] of [['L', 'R'], ['R', 'L']]) {
          const p = this.rel(lead, 'pitch');
          if (p === null) continue;
          const flat = this._flat(other, t);
          const fl0 = this.rel(lead, 'flip');
          if (this._held('sky' + lead, p <= -T.phSkyPitch && flat, t, T.phSkyStartMs, fl0, lead)) { this.act = { action: 'sky', lead, since: t, phase: 0, maxPhase: 0, maxLevel: 0, lastUp: t, fullSince: null }; break; }
          if (this._held('dancer' + lead, p >= T.phDancerPitch && flat, t, T.phDancerStartMs, fl0, lead)) { this.act = { action: 'dancer', lead, since: t, phase: 0, maxPhase: 0, maxLevel: 0, lastUp: t, fullSince: null }; break; }
        }
        if (!this.act) { this._trail(t, 0, 0); return; }
        this._setPhase(1, t);
      }
      const a = this.act, other = a.lead === 'L' ? 'R' : 'L';
      const fl = this.rel(a.lead, 'flip'), fo = this.rel(other, 'flip'), pl = this.rel(a.lead, 'pitch');
      let level, phase, full;
      if (a.action === 'sky') {
        level = 0.5 * this._ramp(fl, T.phSkyFrom) + 0.5 * this._ramp(fo, T.phSkyFrom);
        full = fl >= T.phFullFlip && fo >= T.phFullFlip;
        phase = fo !== null && fo >= T.phSkyP2 ? 2 : 1;
      } else {
        level = this._ramp(fl, T.phDancerFrom);
        full = fl >= T.phFullFlip;
        phase = fl >= T.phDancerP2 ? 2 : 1;
      }
      if (full) { if (a.fullSince === null) a.fullSince = t; } else a.fullSince = null;
      // Feet to sky still has a phase 3. Dancer's pose stops at phase 2.
      if (a.action === 'sky' && full && t - a.fullSince >= T.phSkyHoldMs) phase = 3;
      a.level = level; a.maxLevel = Math.max(a.maxLevel, level);
      // Still up: the lead foot (or for feet to sky, either foot) away from rest.
      const up = (fl !== null && fl > T.phEndFlip) || (pl !== null && Math.abs(pl) > T.phEndFlip) || (a.action === 'sky' && fo !== null && fo > T.phEndFlip);
      // On the way back down the phase does not drop to 1 again; the level does fall.
      // A drop to a lower phase has to last 250 ms, so one shoe's packet arriving before the
      // other's does not flicker the phase.
      if (up) {
        a.lastUp = t;
        if (phase >= a.phase) { a.downSince = null; this._setPhase(phase, t); }
        else { if (a.downSince == null) a.downSince = t; if (t - a.downSince >= 250) this._setPhase(phase, t); }
      }
      else if (t - a.lastUp > T.phEndMs) { this._end(t); this._trail(t, 0, 0); return; }
      this._trail(t, a.action === 'sky' ? level : 0, a.action === 'dancer' ? level : 0);
    }
    _trail(t, sky, dancer) {
      const prev = this.trail[this.trail.length - 1];
      if (prev && t - prev.t < 40) { prev.sky = Math.max(prev.sky, sky); prev.dancer = Math.max(prev.dancer, dancer); return; }
      this.trail.push({ t, sky, dancer });
      while (this.trail.length && this.trail[0].t < t - 600000) this.trail.shift();
    }
    now(t) {
      const a = this.act;
      const feet = Object.fromEntries(['L', 'R'].map(f => [f, { pitch: this.rel(f, 'pitch'), flip: this.rel(f, 'flip'), restPitch: this.rest.pitch.rest[f], restFlip: this.rest.flip.rest[f] }]));
      if (!a) return { action: null, phase: 0, level: 0, feet };
      return { action: a.action, lead: a.lead, phase: a.phase, level: a.level || 0, since: a.since, heldMs: a.fullSince !== null ? t - a.fullSince : 0, feet };
    }
  }

  // Stomps and jumps. Stomps come from landing hits; jumps from the steps the StepCounters find,
  // because one walking step can hit a shoe twice and one foot's landing jolts the other shoe too.
  //   stomp: a hit of stompG or more on the packet where the foot hits, while the other shoe
  //          is planted (near its resting angle, still, no hit) from 0.6 s before through that
  //          packet. The sound fires then. It does not wait the next 0.4 s, so a hard step
  //          with the other foot still down can also pass. If both feet land together, the
  //          jump wins and this hit is not also a stomp.
  //   jump on both feet: both shoes land at jumpG or more within jumpPairMs, on the packet
  //          where the second landing is seen. That spike is the one after the shoe leaves
  //          the ground (the takeoff is also a hard hit, and it does not fire). A side step
  //          does not block it, and the jump is not taken back if the steps are labeled
  //          later. Those steps get move 'jump' so they are not also counted as side steps.
  //   jump on one foot (a hop): the same foot steps again within hopRepeatMs with no step of the
  //          other foot between, while the other shoe is not planted (that confirms the first one too)
  // A hop and a jump are the same movement: both are kind 'jump', foot 'both', 'L' or 'R'.
  // The event time is the landing, the spike after the shoe gets light, not the swing start.
  // The steps a stomp or jump is made of get step.move = 'stomp' or 'jump', so walking
  // (classify) leaves them out.
  class HopStompTracker {
    constructor(T, onEvent) {
      this.T = Object.assign({}, DEFAULTS, T || {});
      this.onEvent = onEvent || (() => {});
      this.restFlip = new RestFlip();
      this.hist = { L: [], R: [] };
      this.hit = { L: null, R: null };
      this.stepQ = [];
      this.seen = [];
      this.lastStep = null;
      this.events = [];
      // Per shoe: the hard spike in progress, the lightest g since the last one, and when that
      // spike started. A landing is a new spike within 0.5 s of the previous one after the shoe
      // dropped below a landing (2 g). The takeoff has no such spike behind it, so it does not fire.
      this.watch = {
        L: { spike: null, low: Infinity, prev: null, landing: null },
        R: { spike: null, low: Infinity, prev: null, landing: null }
      };
      this.earlyJump = null;
      this.openJump = null;
      this.stompAt = [];    // stomps already fired, so a later step of that hit is still marked
    }
    _now() {
      const l = this.hist.L, r = this.hist.R;
      return Math.max(l.length ? l[l.length - 1].t : 0, r.length ? r[r.length - 1].t : 0);
    }
    push(foot, s) {
      const T = this.T, h = this.hist[foot];
      this.restFlip.push(foot, s);
      h.push(s);
      while (h.length && h[0].t < s.t - 5000) h.shift();
      const cur = this.hit[foot];
      if (s.g >= T.landG) {
        if (!cur) this.hit[foot] = { t: s.t, g: s.g, start: s.t };
        else if (s.g > cur.g) { cur.g = s.g; cur.t = s.t; }
      } else if (cur && (s.g < T.landG * 0.75 || s.t - cur.start > 200)) {
        this.hit[foot] = null;
      }
      this._liveBoth(foot, s);
      this._liveStomp(foot, s);
      this._settleStomps(this._now());
      this._run(this._now());
    }
    // The other shoe has to be planted over the 0.6 s before the hit and on the packets at
    // the hit. The stomp fires on that packet, so the sound starts with the impact.
    // The next jumpPairMs (0.15 s) only takes it back: if the other shoe lands too (landG
    // or more), both feet came down together, which is a jump, not a stomp.
    // In Vinay's and Liz's stomps the planted shoe stays at 1.0-1.2 g over that time.
    _liveStomp(foot, s) {
      const T = this.T, g = s.g || 0, t = s.t;
      if (g < T.stompG) return;
      const prev = this.stompAt.find(h => h.foot === foot && t - h.t < 250 && t >= h.t);
      // Same hit, a later packet in it. Keep the time on the first packet and keep the hardest g.
      if (prev) {
        if (t - prev.t <= 80 && g > prev.g) {
          prev.g = g;
          if (prev.e && !prev.e.dropped) { prev.e.g = g; prev.e.why = this._stompWhy(g, prev.o); }
        }
        return;
      }
      if (this.earlyJump && Math.abs(t - this.earlyJump.t) <= T.jumpPairMs) return;
      const other = foot === 'L' ? 'R' : 'L', w = this.watch[other];
      const otherLanding = (spk) => spk && spk.g >= T.jumpG && Math.abs(t - spk.t) <= T.jumpPairMs;
      if (otherLanding(w.spike) || otherLanding(w.landing)) return;
      const o = this._plantedAt(foot, t);
      if (!o) return;
      const h = { foot, t, g, e: null, o };
      this.stompAt.push(h);
      while (this.stompAt.length && this.stompAt[0].t < t - 5000) this.stompAt.shift();
      h.e = this._emit('stomp', h.foot, h.t, h.g, this._stompWhy(h.g, h.o));
    }
    _stompWhy(g, o) {
      return `${g.toFixed(1)} g while the other shoe stayed planted (${Math.round(o.flip)}° off its resting angle, ${Math.round(o.gyro)} °/s, hit ${o.hit.toFixed(1)} g)`;
    }
    // The stomp already fired on the impact. Once jumpPairMs has passed, take it back if
    // the other shoe landed too or a jump took that landing.
    _settleStomps(now) {
      const T = this.T;
      for (let i = this.stompAt.length - 1; i >= 0; i--) {
        const h = this.stompAt[i];
        if (h.e && h.e.dropped) { this.stompAt.splice(i, 1); continue; }
        if (h.settled || now - h.t < T.jumpPairMs) continue;
        h.settled = true;
        const other = h.foot === 'L' ? 'R' : 'L';
        const otherHit = this._window(other, h.t + 1, h.t + T.jumpPairMs).some(s => (s.g || 0) >= T.landG);
        const jumped = this.earlyJump && Math.abs(h.t - this.earlyJump.t) <= T.jumpPairMs;
        if (!(otherHit || jumped)) continue;
        this._retractStomp(h);
        this.stompAt.splice(i, 1);
      }
    }
    // A stomp that already sounded is not kept when the other foot lands too.
    _retractStomp(h) {
      if (!h.e || h.e.dropped) return;
      h.e.dropped = true;
      const k = this.events.indexOf(h.e);
      if (k >= 0) this.events.splice(k, 1);
      for (const st of this.seen) {
        if (st.move === 'stomp' && st.foot === h.foot && st.t >= h.t - 800 && st.t <= h.t + 300) delete st.move;
      }
      this.onEvent(h.e);
    }
    // Planted from 0.6 s before the hit through the hit itself. The latest packets have to
    // be planted too: a 0.6 s average can hide the other shoe already leaving, which is the
    // first foot of a jump.
    _plantedAt(foot, t) {
      const T = this.T, other = foot === 'L' ? 'R' : 'L';
      const o = this._other(foot, t - 600, t);
      if (!this._planted(o)) return null;
      const recent = this._window(other, t - 80, t);
      if (!recent.length) return null;
      const flip = Math.max(...recent.map(s => this.restFlip.off(other, s.flip)).filter(Number.isFinite));
      const gyro = Math.max(...recent.map(s => s.gyro || 0));
      const hit = Math.max(...recent.map(s => s.g || 0));
      if (!(flip <= T.plantFlip && gyro < T.plantGyro && hit < T.plantHitG)) return null;
      return o;
    }
    _claimStomp(st) {
      if (!st || st.move === 'jump') return;
      for (const h of this.stompAt) {
        if (!h.e || h.e.dropped) continue;
        if (st.foot === h.foot && st.t >= h.t - 800 && st.t <= h.t + 300) { st.move = 'stomp'; return; }
      }
    }
    // Both feet landed within the jump window. The jump is the only event for that landing.
    _dropNearStomps(t) {
      const T = this.T;
      for (let i = this.events.length - 1; i >= 0; i--) {
        const e = this.events[i];
        if (e.kind === 'stomp' && Math.abs(e.t - t) <= T.jumpPairMs) {
          const h = this.stompAt.find(x => x.e === e);
          if (h) this._retractStomp(h);
          else { e.dropped = true; this.events.splice(i, 1); }
        }
      }
    }
    // Both feet have landed hard. Fire on this packet. Do not wait for the swing to end,
    // the heel window, or the 1.6 s step delay. A later step label does not take it back.
    _liveBoth(foot, s) {
      const T = this.T, g = s.g || 0, w = this.watch[foot];
      if (g >= T.jumpG) {
        if (!w.spike) {
          const afterFlight = w.prev != null && s.t - w.prev <= 500 && w.low <= T.landG;
          w.spike = { t: s.t, g, peakT: s.t, afterFlight };
          w.low = Infinity;
          if (afterFlight) { w.landing = w.spike; this._tryBoth(s.t); }
        } else if (g > w.spike.g) {
          w.spike.g = g; w.spike.peakT = s.t; this._raiseOpen(w.spike, s.t);
        }
      } else {
        if (w.spike) { w.prev = w.spike.t; w.spike = null; w.low = g; }
        else if (g < w.low) w.low = g;
      }
    }
    _tryBoth(now) {
      const T = this.T;
      if (this.earlyJump && now < this.earlyJump.quiet) return;
      const L = this.watch.L.landing, R = this.watch.R.landing;
      if (!L || !R || L.g < T.jumpG || R.g < T.jumpG) return;
      if (Math.abs(L.t - R.t) > T.jumpPairMs) return;
      const land = L.g >= R.g ? L : R;
      this._dropNearStomps(land.t);
      this.earlyJump = { t: land.t, g: land.g, quiet: now + 500 };
      this.liveJumpAt = land.t;
      this.watch.L.landing = this.watch.R.landing = null;
      for (const st of this.seen) this._owns(st);
      const e = this._emit('jump', 'both', land.peakT, land.g,
        `on both feet: landings ${Math.round(Math.abs(L.t - R.t))} ms apart, ${L.g.toFixed(1)} g and ${R.g.toFixed(1)} g`);
      // The sound already played. If the same spike peaks a packet or two later, the marker follows it.
      this.openJump = { e, spikes: [L, R], until: now + 80 };
    }
    _raiseOpen(spike, now) {
      const o = this.openJump;
      if (!o || now > o.until || !o.spikes.includes(spike)) return;
      const top = o.spikes[0].g >= o.spikes[1].g ? o.spikes[0] : o.spikes[1];
      o.e.t = top.peakT; o.e.g = top.g;
      o.e.why = `on both feet: landings ${Math.round(Math.abs(o.spikes[0].t - o.spikes[1].t))} ms apart, ${o.spikes[0].g.toFixed(1)} g and ${o.spikes[1].g.toFixed(1)} g`;
    }
    // A step that belongs to a jump already fired at the landing. Mark it, and do not fire again.
    _owns(st) {
      const j = this.earlyJump;
      if (!j || st.t < j.t - 800 || st.t > j.t + 250) return false;
      st.move = 'jump';
      st.used = true;
      return true;
    }
    // Feed every step a StepCounter emits (both feet).
    step(st) {
      this._owns(st);
      this._swingPair(st);
      this._claimStomp(st);
      this.stepQ.push(st); this.stepQ.sort((a, b) => a.t - b.t);
      this.seen.push(st);
      while (this.seen.length && this.seen[0].t < st.t - 5000) this.seen.shift();
    }
    // A jump at any height: both feet swing and leave the ground together. A left and a right
    // walking swing that start within jumpPairMs, both landing at landG or more. Walking feet
    // start 230 ms or more apart (350 ms in Vinay's walk); in Liz's jump test every jump's two
    // swings started 0-130 ms apart and landed 2.8-11.4 g, often under jumpG on one foot.
    // Side steps barely swing, so they are not part of this. Decided when the second foot's
    // step arrives, before the page counts it, so these steps are never walking.
    _swingPair(st) {
      const T = this.T;
      if (!st || st.kind !== 'walk' || st.move || st.used || (st.hit || 0) < T.landG) return;
      const p = this.seen.find(x => x.foot !== st.foot && x.kind === 'walk' && !x.move && !x.used
        && Math.abs(x.t - st.t) <= T.jumpPairMs && (x.hit || 0) >= T.landG);
      if (!p) return;
      p.used = st.used = true; p.move = st.move = 'jump';
      // Time the jump from this swing's own landing: the hardest hit within 0.6 s of the swing
      // starting (Liz's jumps land 0.3-0.4 s after it). A step's stored hitAt, or a longer
      // window, can reach the next jump when jumps come back to back, about a second apart.
      const start = Math.min(st.t, p.t);
      const hardest = f => this._window(f, start, start + 600).reduce((m, s) => (s.g || 0) > m.g ? { t: s.t, g: s.g } : m, { t: start, g: 0 });
      const a = hardest(st.foot), b = hardest(p.foot);
      const land = a.g >= b.g ? a : b;
      // The live landing rule already fired for this jump: its landing came during this swing.
      if (this.liveJumpAt != null && this.liveJumpAt >= start && this.liveJumpAt <= start + T.swingCapMs) return;
      this._dropNearStomps(land.t);
      this.earlyJump = { t: land.t, g: land.g, quiet: land.t + 500 };
      this.lastStep = null;
      this._emit('jump', 'both', land.t, land.g,
        `on both feet: both shoes swung ${Math.round(Math.abs(st.t - p.t))} ms apart, landing ${a.g.toFixed(1)} g and ${b.g.toFixed(1)} g`);
    }
    flush() { this._settleStomps(Infinity); this._run(Infinity); }
    _run(now) {
      while (this.stepQ.length && now - this.stepQ[0].t >= 1600) this._step(this.stepQ.shift());
    }
    _window(foot, t0, t1) { return this.hist[foot].filter(s => s.t >= t0 && s.t <= t1); }
    _other(foot, t0, t1) {
      const other = foot === 'L' ? 'R' : 'L';
      const w = this._window(other, t0, t1);
      const flips = w.map(s => s.flip).filter(Number.isFinite).map(f => this.restFlip.off(other, f));
      return { n: w.length, flip: flips.length ? Math.max(...flips) : 0,
               gyro: w.length ? w.reduce((a, s) => a + (s.gyro || 0), 0) / w.length : 0,
               hit: w.length ? Math.max(...w.map(s => s.g || 0)) : 0 };
    }
    // The foot stood on the floor for 150 ms or more between t0 and t1: near its resting angle, gyro under 60 °/s.
    _touchedDown(foot, t0, t1) {
      let since = null;
      for (const x of this.hist[foot]) {
        if (x.t <= t0 || x.t >= t1) continue;
        const down = (x.gyro || 0) < 60 && Number.isFinite(x.flip) && this.restFlip.off(foot, x.flip) <= this.T.plantFlip;
        if (!down) { since = null; continue; }
        if (since === null) since = x.t;
        if (x.t - since >= 150) return true;
      }
      return false;
    }
    _planted(o) { const T = this.T; return o.n > 0 && o.flip <= T.plantFlip && o.gyro < T.plantGyro && o.hit < T.plantHitG; }
    // The landing is the spike after the shoe gets light. The hardest hit stored on the step
    // is often the takeoff, so a jump is timed from this later spike. If the shoe never gets
    // light, the hardest hit itself is the landing.
    _landing(step) {
      const w = this._window(step.foot, step.t, step.t + 800);
      let peak = 0, light = false, best = null;
      for (const s of w) {
        const g = s.g || 0;
        if (!light) {
          if (g > peak) peak = g;
          if (peak >= 4 && g <= 1.6) light = true;
        } else if (g >= 2 && (!best || g > best.g)) best = { t: s.t, g };
      }
      if (best && best.g >= 4) return best;
      return { t: step.hitAt != null ? step.hitAt : step.t, g: step.hit || 0 };
    }
    _emit(kind, foot, t, g, why) { const e = { kind, foot, t, g, why }; this.events.push(e); this.onEvent(e); return e; }
    _step(st) {
      if (st.used || st.move === 'stomp') return;
      const T = this.T, other = st.foot === 'L' ? 'R' : 'L';
      // A side step lands hard too. It does not block a jump on both feet.
      const hard = x => (x.hit || 0) >= T.jumpG;
      const pair = hard(st) && this.stepQ.find(p => p.foot === other && !p.used && Math.abs(p.t - st.t) <= T.jumpPairMs && hard(p));
      if (pair) {
        pair.used = true; st.used = true; pair.move = st.move = 'jump';
        const a = this._landing(st), b = this._landing(pair);
        const land = a.g >= b.g ? a : b;
        // Already fired on the landing packet. Keep the steps out of the walk and side counts.
        if (!(this.earlyJump && Math.abs(this.earlyJump.t - land.t) < 1200)) {
          this._emit('jump', 'both', land.t, land.g,
            `on both feet: both shoes stepped ${Math.round(Math.abs(st.t - pair.t))} ms apart, landing ${a.g.toFixed(1)} g and ${b.g.toFixed(1)} g`);
        }
        this.lastStep = null;
        return;
      }
      const prev = this.lastStep;
      if (prev && st.t < prev.t) return;
      // A soft step of a foot that never stood on the floor (the raised foot, jolted by the jumping
      // one) does not end a run of one-foot jumps. A walking foot stands, so it still does.
      if (prev && st.foot !== prev.foot && (st.hit || 0) < T.landG && !this._touchedDown(st.foot, prev.t, st.t + 1000)) return;
      // The other foot coming down between the two is walking, not a jump on one foot: a step of it
      // landing at landG or more (whenever it arrived), or a stand near its resting angle with a
      // quiet gyro. A raised foot jolted by the jumping one can log a soft step, so that alone does
      // not count. Both landings have to be as hard as a jump's.
      const between = prev && (this.seen.some(x => x.foot !== st.foot && x.t > prev.t && x.t < st.t && (x.hit || 0) >= T.landG)
        || this._touchedDown(st.foot === 'L' ? 'R' : 'L', prev.t, st.t));
      const hard1 = x => (x.hit || 0) >= T.jumpG;
      // Only between the two steps of the same foot: in side steps the other foot stays planted there.
      const o = this._other(st.foot, prev ? prev.t : st.t - 600, st.t);
      const repeat = prev && prev.foot === st.foot && !between && hard1(st) && hard1(prev) && st.t - prev.t <= T.hopRepeatMs && o.n > 0 && !this._planted(o);
      if (repeat) {
        prev.step.move = st.move = 'jump';
        const prevLand = this._landing(prev.step), land = this._landing(st);
        if (!prev.counted) { prev.counted = true; this._emit('jump', prev.foot, prevLand.t, prevLand.g, `on one foot: landing ${prevLand.g.toFixed(1)} g, confirmed by the next one`); }
        this._emit('jump', st.foot, land.t, land.g,
          `on one foot: landing ${land.g.toFixed(1)} g, ${Math.round(land.t - prevLand.t)} ms after the last, the other shoe off the floor (${Math.round(o.flip)}° off its resting angle, ${Math.round(o.gyro)} °/s)`);
      }
      this.lastStep = { foot: st.foot, t: st.t, hit: st.hit, counted: repeat, step: st };
    }
  }

  // A forward step counts when the other foot steps forward too. Each shoe still
  // reports its own swings; this holds the latest one until the opposite foot
  // steps, then both count. Until that first pair, the same foot swinging again
  // replaces the one that was waiting, so a repeated swing never counts. After
  // the feet have alternated, a step that was already waiting counts when the
  // same foot swings again, and the new swing waits: a run's strides stay, and
  // a last swing with no other foot after it still does not count. A side step
  // counts at once and does not confirm a walk. The step object the shoe
  // reported is left as it was; what counts is a copy. Bluetooth has no forward
  // axis. A forward step is one the side-step test did not take. A same-foot
  // landing under 0.5 g within 0.7 s is that step landing, not a new side step:
  // on these logs every real side step that follows the same foot is 0.5 g or
  // more, and the walking log's 0.4 g touchdown is the only one under that.
  class ForwardPairs {
    constructor(onStep) {
      this.onStep = onStep || (() => {});
      this.held = null;
      this.seenPair = false;
      this.withinMs = 3500;
      this.sameStepMs = 700;
      this.sameStepSideG = 0.5;
    }
    reset() { this.held = null; this.seenPair = false; }
    _wrap(step) { return { step: step, hit: step.hit, hitAt: step.hitAt, knownAt: step.knownAt }; }
    _emit(h) {
      const out = Object.assign({}, h.step);
      out.kind = 'walk';
      if (h.hit != null) out.hit = h.hit;
      if (h.hitAt != null) out.hitAt = h.hitAt;
      if (h.knownAt != null) out.knownAt = h.knownAt;
      if (h.again != null) out.why = `${out.why}; the same foot came down again at ${h.again.toFixed(2)} g, sideways ${(h.againSide || 0).toFixed(2)} g, and that was still this step`;
      this.onStep(out);
    }
    push(step) {
      if (step.kind === 'side') {
        if (this._sameLanding(step)) return;
        this.onStep(step);
        return;
      }
      if (step.kind !== 'walk' && step.kind !== 'small') { this.onStep(step); return; }
      const now = this._wrap(step);
      if (this.held && this.held.step.foot === step.foot) {
        if (this.seenPair) this._emit(this.held);
        this.held = now;
        return;
      }
      if (this.held && Math.abs(step.t - this.held.step.t) <= this.withinMs) {
        this._emit(this.held);
        this._emit(now);
        this.held = null;
        this.seenPair = true;
        return;
      }
      this.held = now;
    }
    // The foot came down again on the step already waiting. The sideways push
    // is too small to be its own side step.
    _sameLanding(step) {
      const h = this.held;
      if (!h || h.step.foot !== step.foot) return false;
      if (step.t < h.step.t || step.t - h.step.t > this.sameStepMs) return false;
      if ((step.sidePeak || 0) >= this.sameStepSideG) return false;
      if ((step.hit || 0) > (h.hit || 0)) { h.hit = step.hit; h.hitAt = step.hitAt; }
      if (step.knownAt != null && (h.knownAt == null || step.knownAt > h.knownAt)) h.knownAt = step.knownAt;
      h.again = step.hit || 0;
      h.againSide = step.sidePeak || 0;
      return true;
    }
  }

  // Walking, running, or standing still from both shoes' recent steps.
  // now: same clock as the step times. wasRunning keeps a run going down to runExitSpm.
  // Cadence is measured per foot (the same foot from one step to its next), then
  // doubled for both feet. Gaps between the two feet are uneven, and two feet
  // shuffling at once would otherwise read as hundreds of steps/min.
  // feetLive: how many shoes are sending. With both, walking needs steps from both feet, so the
  // lift and slam of a stomp, or a shuffle on one foot, is not walking.
  // Walking starts on the packet that counts the second forward step, the other
  // foot confirming the first. knownAt is the packet that closed that step, not
  // the start of its swing. Running and side stepping still use the steps' own times.
  function classify(steps, now, T, wasRunning, feetLive) {
    T = Object.assign({}, DEFAULTS, T || {});
    // A pair that will be a jump on both feet is not walking, even before the jump is decided.
    // A side step that lands that hard is part of the pair, same as the jump rule.
    const jumpy = s => (s.hit || 0) >= T.jumpG;
    steps = steps.filter(s => !s.move && !(jumpy(s) && steps.some(o => o.foot !== s.foot && jumpy(o) && Math.abs(o.t - s.t) <= T.jumpPairMs)));
    const recent = steps.filter(s => s.t >= now - 3500 && s.t <= now);
    if (recent.length < 2) return { state: 'still', recent: recent.length };
    if ((feetLive === undefined || feetLive >= 2) && !(recent.some(s => s.foot === 'L') && recent.some(s => s.foot === 'R')))
      return { state: 'still', recent: recent.length, oneFoot: true };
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
    // Walking starts when the other foot has confirmed the first forward step.
    // knownAt is that confirming step's packet. A side step is not one of the two.
    const known = recent.filter(s => s.kind === 'walk' && (s.knownAt == null || s.knownAt <= now))
      .slice().sort((a, b) => (a.knownAt == null ? a.t : a.knownAt) - (b.knownAt == null ? b.t : b.knownAt) || a.t - b.t);
    const needBoth = feetLive === undefined || feetLive >= 2;
    let at = null;
    const seen = [];
    for (const s of known) {
      seen.push(s);
      const pkt = s.knownAt == null ? s.t : s.knownAt;
      const win = seen.filter(x => x.t >= pkt - 3500 && x.t <= pkt);
      const both = !needBoth || (win.some(x => x.foot === 'L') && win.some(x => x.foot === 'R'));
      if (win.length >= 2 && both) { at = pkt; break; }
    }
    if (at == null) return { state: 'still', recent: known.length, oneFoot: needBoth && known.length >= 2 && !(known.some(s => s.foot === 'L') && known.some(s => s.foot === 'R')) };
    return Object.assign(base, { state: 'walk', at, recent: known.length });
  }

  // Running and side stepping are decided from every swing the shoes reported.
  // Walking is decided from the forward steps that counted (one foot, then the
  // other). A run or a side step wins, so holding a step back cannot move them.
  function decideGait(swings, steps, now, T, wasRunning, feetLive) {
    const raw = classify(swings, now, T, wasRunning, feetLive);
    if (raw.state === 'run' || raw.state === 'side') return raw;
    return classify(steps, now, T, false, feetLive);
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

  // A side swing: the right foot swings out to the right, or the left foot swings
  // out to the left, and the sound fires on that outward swing. It does not look
  // at steps, landings, or the step counter, and the foot coming back does not
  // fire again. On these shoes the outward swing is a short yaw with the shoe
  // rolling the same way, pitch staying near flat, and a sideways shove under
  // about 0.5 g the other way from a forward step. A walking swing is faster
  // and pitches the shoe; this ignores that.
  class SideSwing {
    constructor(onSwing) {
      this.onSwing = onSwing || (() => {});
      this.feet = { L: this._blank(), R: this._blank() };
    }
    _blank() { return { phase: 'arm', yawAt: null, hist: [] }; }
    reset() { this.feet = { L: this._blank(), R: this._blank() }; }
    push(foot, s) {
      const k = this.feet[foot];
      if (!k || s.yaw == null || s.roll == null) return;
      k.hist.push({ t: s.t, yaw: s.yaw, roll: s.roll, pitch: s.pitch || 0, gyro: s.gyro || 0, push: s.push || 0 });
      if (k.hist.length > 40) k.hist.shift();
      const yawOut = foot === 'R' ? (s.yaw <= -24 && s.yaw >= -160) : (s.yaw >= 32 && s.yaw <= 160);
      const yawBack = foot === 'R' ? (s.yaw >= 32 && s.yaw <= 200) : (s.yaw <= -32 && s.yaw >= -200);
      if (k.phase === 'arm') {
        if (yawOut) {
          if (k.yawAt == null) k.yawAt = s.t;
          const w = k.hist.filter(x => s.t - x.t <= 180);
          const roll0 = w.length ? w[0].roll : s.roll;
          const dRoll = s.roll - roll0;
          const outRoll = foot === 'R' ? (dRoll >= 5 && s.roll >= 6) : (dRoll <= -5 && s.roll <= -6);
          const pitches = w.map(x => x.pitch);
          const pitchSpan = Math.max(...pitches) - Math.min(...pitches);
          const pitchOk = Math.abs(s.pitch || 0) <= 6 && pitchSpan <= 6;
          const gyroOk = (s.gyro || 0) >= 48 && (s.gyro || 0) <= 200;
          const pushOk = (s.push || 0) <= -0.45;
          if (outRoll && pitchOk && gyroOk && pushOk && s.t - k.yawAt <= 250) {
            this.onSwing({
              foot, t: s.t, dir: foot === 'R' ? 1 : -1,
              yaw: s.yaw, roll: s.roll, pitch: s.pitch || 0, gyro: s.gyro || 0, push: s.push || 0,
            });
            k.phase = 'out';
            k.yawAt = null;
          }
        } else if (k.yawAt != null && s.t - k.yawAt > 300) k.yawAt = null;
      } else if (k.phase === 'out') {
        if (yawBack) k.phase = 'back';
      } else if (k.phase === 'back') {
        if ((s.gyro || 0) < 40 && Math.abs(s.yaw) < 24) k.phase = 'arm';
      }
    }
  }

  // A side raise: the leg lifts slowly out to its own side. Separate from a side
  // swing, which is the quick outward swing. A slow raise does not shove, so the
  // sideways push stays near zero. The direction is the sideways tilt: roll goes
  // positive when the right foot goes out to the right, and negative when the
  // left foot goes out to the left. The height is that outward roll. Each of the four
  // lines crossed on the way out is the next chord, low to high. The lines are
  // outward roll, the same angles each way: positive on the right foot, negative
  // on the left. The first line is 8°. Standing sway stays under 6°, and a
  // one-sample poke to 7° showed up in a walk, so 8° is the earliest start
  // that is still the foot going out. The foot does not have to hold there.
  // A normal raise on these logs rolls out to at least 57°, so 54° is the
  // last line and every one of them reaches it. The steps are 16°, 16°, and 14°.
  // It arms while the foot is still crossing that first line. A foot that is
  // already rolled out, such as a pose on the way down, does not start.
  // The tilt is still slow when it arms. A side swing is told apart by how it gets
  // there, not by a wait: the tilt flicks (faster than about 24 °/s) or the
  // gyro was already up in the last 0.7 s. Once a raise has started, a wobble
  // under 64 °/s does not skip a line. A harder flick does. Coming back in
  // does not play them again. A front lift pitches down with the shoe still
  // upright, so it is not this.
  class SideRaise {
    constructor(onCheckpoint) {
      this.onCheckpoint = onCheckpoint || (() => {});
      this.lines = [8, 24, 40, 54]; // outward roll, degrees. Right foot positive, left foot negative
      this.roll = this.lines[0];     // past the first line is out. A raise starts on this crossing
      this.gyro = 80;                // above this right now, the foot is swinging, not starting a raise
      this.lineGyro = 64;            // a line still counts through a wobble; a hard flick is faster than this
      this.swingGyro = 80;           // a side swing already went this fast in the last 0.7 s
      this.rollRate = 24;            // °/s. A raise rolls out slower than this; a swing flicks past it
      this.margin = 4;               // roll has to lead pitch by this, or the lift is to the front
      this.feet = { L: this._blank(), R: this._blank() };
      this.done = [];
    }
    _blank() { return { inSince: null, roll0: null, seenIn: false, active: null, hist: [] }; }
    _out(foot, roll) { return foot === 'R' ? roll >= this.roll : roll <= -this.roll; }
    _sideways(roll, pitch) { return Math.abs(roll) >= Math.abs(pitch) + this.margin; }
    // How fast the tilt is moving outward, from a sample about 0.2 s ago.
    // Positive is further out. A swing is a flick; a raise is a slow roll.
    _outRate(foot, k, t, roll) {
      const ago = k.hist.filter(x => t - x.t >= 160);
      const prev = ago.length ? ago[ago.length - 1] : null;
      if (!prev || t - prev.t < 80) return null;
      const dt = (t - prev.t) / 1000;
      return foot === 'R' ? (roll - prev.roll) / dt : (prev.roll - roll) / dt;
    }
    _swung(k, t) {
      return k.hist.some(x => t - x.t <= 700 && x.gyro >= this.swingGyro);
    }
    push(foot, s) {
      const k = this.feet[foot];
      if (!k) return;
      const roll = s.roll || 0, pitch = s.pitch || 0, gyro = s.gyro || 0;
      k.hist.push({ t: s.t, roll, gyro });
      while (k.hist.length && k.hist[0].t < s.t - 800) k.hist.shift();
      const outward = this._out(foot, roll);
      if (!outward) {
        k.seenIn = true;
        if (k.inSince == null) k.inSince = s.t;
        if (k.active && s.t - k.inSince >= 200) this._end(foot, k.inSince);
        if (!k.active) k.roll0 = null;
        return;
      }
      k.inSince = null;
      // A foot that is already out when the log starts has not begun a raise.
      if (!k.seenIn) return;
      const side = this._sideways(roll, pitch);
      const rising = k.roll0 == null || (foot === 'R' ? roll >= k.roll0 - 2 : roll <= k.roll0 + 2);
      k.roll0 = roll;
      if (!k.active) {
        const rate = this._outRate(foot, k, s.t, roll);
        // No hold. One slow outward sample starts it. A swing was already fast,
        // or the tilt is flicking, so it does not start.
        const outNow = foot === 'R' ? roll : -roll;
        // Start on the crossing itself. Past the first line by more than 4°, the
        // foot was already out (a pose settling) and this is not the start.
        if (!(outNow <= this.lines[0] + 4 && gyro < this.gyro && side && rising && pitch <= 12 && rate != null && rate <= this.rollRate && rate >= -8 && !this._swung(k, s.t))) return;
        k.active = { foot, from: s.t, level: 0, checkpoints: [] };
      } else if (pitch > 12) {
        // Toes up this far is not the side raise. Drop it so the snap back down
        // does not play the chords.
        this._end(foot, s.t); return;
      } else if (!(side && gyro < this.lineGyro)) return;
      const a = k.active;
      const out = foot === 'R' ? roll : -roll;
      while (a.level < this.lines.length && out >= this.lines[a.level]) {
        const ev = { foot, t: s.t, n: a.level + 1, pitch, roll, out };
        a.checkpoints.push(ev);
        a.level = ev.n;
        this.onCheckpoint(ev);
      }
    }
    _end(foot, t) {
      const k = this.feet[foot];
      const a = k.active;
      k.active = null;
      if (!a || a.level < 1) return;
      a.to = t;
      this.done.push(a);
    }
    // The raise still in progress, if it has reached a chord.
    now() {
      for (const f of ['L', 'R']) {
        const a = this.feet[f].active;
        if (a && a.level > 0) {
          const last = a.checkpoints[a.checkpoints.length - 1];
          return { foot: f, level: a.level, since: a.checkpoints[0].t, at: last.t, pitch: last.pitch, roll: last.roll };
        }
      }
      return null;
    }
    finish(t) {
      for (const f of ['L', 'R']) if (this.feet[f].active) this._end(f, t);
    }
  }

  const api = { StepCounter, SpinTracker, DancerTracker, HopStompTracker, SkyTracker, ForwardPairs, PosePhases, SideSwing, SideRaise, DEFAULTS, parseLog, median, classify, decideGait };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Steps = api;
})(typeof window !== 'undefined' ? window : this);
