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
    startLineL: 170,    // °/s. Left swing line from Vinay's walks (his left swings peak about 430)
    startLineR: 150,    // °/s. Right swing line from Vinay's walks (his right swings peak about 370)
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
  };

  const median = a => {
    if (!a.length) return 0;
    const s = a.slice().sort((x, y) => x - y);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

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
      this.moving = false;
      this.mStart = 0; this.mLast = 0; this.mPeak = 0;
      this.lastSmall = null;
      this.small = [];
      this.steps = [];
      this.floorBuf = [];
      this.noise = null;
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

    floor() { return this.floorBuf.length ? median(this.floorBuf) : null; }
    typicalPeak() { return this.peaks.length ? median(this.peaks) : null; }
    typicalHit() { return this.hits.length ? median(this.hits) : null; }
    typicalLift() { return this.lifts.length ? median(this.lifts) : null; }

    push(s) {
      const T = this.T, t = s.t;
      if (s.gyro < 40 && s.dist > 0 && s.dist < 400) {
        this.floorBuf.push(s.dist);
        if (this.floorBuf.length > 200) this.floorBuf.shift();
      }

      if (s.gyro > T.swingMin) {
        const b = this.burst;
        if (b && t - b.end <= T.mergeMs && t - b.start <= T.swingCapMs) {
          b.end = t; b.peak = Math.max(b.peak, s.gyro); b.hit = Math.max(b.hit, s.g);
          if (s.dist < 400) b.maxDist = Math.max(b.maxDist, s.dist);
        } else {
          if (b) this.pending.push(b);
          this.burst = { start: t, end: t, peak: s.gyro, hit: s.g, maxDist: s.dist < 400 ? s.dist : 0 };
        }
      } else if (this.burst) {
        this.burst.hit = Math.max(this.burst.hit, s.g);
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
      while (this.small.length && t > this.small[0].s1 + 1700) this._small(this.small.shift());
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
      this.lastSwing = b.start;
      this.swingTimes.push(b.start);
      this.hits.push(b.hit);
      if (this.hits.length > 10) this.hits.shift();
      const fl = this.floor();
      const lift = fl !== null && b.maxDist ? b.maxDist - fl : null;
      if (lift !== null) { this.lifts.push(lift); if (this.lifts.length > 10) this.lifts.shift(); }
      this._emit({ t: b.start, kind: 'walk', why: `swing ${Math.round(b.peak)} °/s over the ${Math.round(line)} °/s line, landed at ${b.hit.toFixed(2)} g` });
    }

    _small(c) {
      if (this.swingTimes.some(x => x >= c.s0 - 400 && x <= c.s1 + 100)) return;
      this._emit({ t: c.s0, kind: 'small', why: `moved for ${Math.round(c.s1 - c.s0)} ms and landed at ${c.peak.toFixed(2)} g` });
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
      out[p[1]].push({ t: t - t0, steps: n[3], pitch: n[5], g: n[7] / 16, gyro: n[9] * 8, flags: n[10], dist: n[16] });
    }
    return out;
  }

  const api = { StepCounter, DEFAULTS, parseLog, median };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Steps = api;
})(typeof window !== 'undefined' ? window : this);
