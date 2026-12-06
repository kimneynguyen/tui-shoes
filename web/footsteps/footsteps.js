// Two XIAO shoes: MPU-6050 gyro and VL53L1X on each. No pressure sensors.
// Packet layout matches xiao_foot/packet.h: 23 bytes, little endian.
// Distance and lift time are bytes 4 and 6 so they arrive even when Bluetooth
// only delivers the first 20 bytes. tofUp is flag 0x40 in byte 2.
//   0 state u8 | 1 spins u8 | 2 flags u8 | 3 spinPct u8
//   4 distMm u16 | 6 liftMs u16
//   8 steps u16 | 10 stepMs u16
//  12 pitch i8 | 13 roll i8 | 14 peakG u8 | 15 gyro u8
//  16 yawRate i16 | 18 event u8 | 19 events u8
//  20 pose u8 | 21 air10 u8 | 22 move u8
// The move on the page comes from both shoes, not from byte 22.
// Notify: service 7b1e0001-… / characteristic 7b1e0002-… at 25 Hz.

export const SERVICE_UUID = '7b1e0001-5d2c-4c3b-9a41-50a1c5717e00';
export const DATA_UUID = '7b1e0002-5d2c-4c3b-9a41-50a1c5717e00';
export const FOOT_UUID = '7b1e0003-5d2c-4c3b-9a41-50a1c5717e00';

export const FLAG_TOF_OK = 0x20;
export const FLAG_TOF_UP = 0x40;
export const PACKET_BYTES = 23;

export const MOVE_STILL = 0;
export const MOVE_WALK = 1;
export const MOVE_RUN = 2;
export const MOVE_JUMP = 3;
export const MOVE_ONE = 4;

export const MOVE_LABEL = {
  [MOVE_STILL]: '',
  [MOVE_WALK]: 'walking',
  [MOVE_RUN]: 'running',
  [MOVE_JUMP]: 'jump',
  [MOVE_ONE]: 'one-foot jump',
};

// config.h. Same-foot run limit is 800 ms, so a step from one foot to the
// other faster than half of that is running. Landings closer than ALT_MIN_MS
// are the two feet of one jump coming back together, not two steps.
export const MIN_LIFT_MS = 40;
export const ALT_RUN_MS = 400;
export const ALT_MIN_MS = 180;
export const ALT_MAX_MS = 1200;
export const BOTH_UP_MIN_MS = 40;
export const JUMP_AIR_MS = 160;
export const JUMP_SHOW_MS = 700;
export const ONE_MIN_MS = 80;
export const ONE_SHOW_MS = 500;
export const GAIT_HOLD_MS = 1200;
export const RUN_HYST_MS = 50;
export const RECENT_LIMIT = 20;

export function decodePacket(view) {
  if (!view || typeof view.getUint8 !== 'function' || view.byteLength < 3) return null;
  const n = view.byteLength;
  const packet = {
    byteLength: n,
    complete: n >= PACKET_BYTES,
    state: view.getUint8(0),
    spins: n >= 2 ? view.getUint8(1) : 0,
    flags: view.getUint8(2),
    spinPct: n >= 4 ? view.getUint8(3) : 0,
    distMm: n >= 6 ? view.getUint16(4, true) : null,
    liftMs: n >= 8 ? view.getUint16(6, true) : null,
    steps: n >= 10 ? view.getUint16(8, true) : 0,
    stepMs: n >= 12 ? view.getUint16(10, true) : 0,
    pitch: n >= 13 ? view.getInt8(12) : null,
    roll: n >= 14 ? view.getInt8(13) : null,
    peakG: n >= 15 ? view.getUint8(14) : null,
    gyro: n >= 16 ? view.getUint8(15) : null,
    yawRate: n >= 18 ? view.getInt16(16, true) : null,
    event: n >= 19 ? view.getUint8(18) : 0,
    events: n >= 20 ? view.getUint8(19) : 0,
    pose: n >= 21 ? view.getUint8(20) : 0,
    air10: n >= 22 ? view.getUint8(21) : 0,
    move: n >= 23 ? view.getUint8(22) : 0,
  };
  packet.laser = packet.distMm != null && packet.liftMs != null;
  packet.gyroReady = packet.yawRate != null && packet.gyro != null;
  return packet;
}

// A step is this foot's distance leaving the floor and coming back.
export class LaserSteps {
  constructor() {
    this.count = 0;
    this.recent = [];
    this.wasUp = false;
    this.seen = false;
  }

  clearCount() {
    this.count = 0;
    this.recent = [];
  }

  push(packet, at = new Date()) {
    if (!packet?.laser) return null;
    const up = (packet.flags & FLAG_TOF_UP) !== 0;
    const reading = (packet.flags & FLAG_TOF_OK) !== 0 && packet.distMm > 0;
    let step = null;
    if (this.seen && this.wasUp && !up && reading && packet.liftMs >= MIN_LIFT_MS) {
      this.count += 1;
      step = { at, airMs: packet.liftMs };
      this.recent.unshift(step);
      if (this.recent.length > RECENT_LIMIT) this.recent.pop();
    }
    if ((packet.flags & FLAG_TOF_OK) !== 0) {
      this.wasUp = up;
      this.seen = true;
    }
    return step;
  }
}

// Walking and running need the feet to land in turn. A jump is both feet
// leaving and both coming back. A one-foot jump is only one foot leaving.
// Nothing is named until both shoes have sent a packet.
export class PairMoves {
  constructor() {
    this.foot = {
      L: this.blank(),
      R: this.blank(),
    };
    this.gait = MOVE_STILL;
    this.avgMs = 0;
    this.lastGaitLand = 0;
    this.bothUpSince = 0;
    this.bothLeft = false;
    this.jumpUntil = 0;
    this.oneUntil = 0;
    this.move = MOVE_STILL;
  }

  blank() {
    return { up: false, seen: false, wasUp: false, upSince: 0, lastLand: 0 };
  }

  resetFoot(which) {
    this.foot[which] = this.blank();
    this.gait = MOVE_STILL;
    this.avgMs = 0;
    this.lastGaitLand = 0;
    this.bothUpSince = 0;
    this.bothLeft = false;
    this.jumpUntil = 0;
    this.oneUntil = 0;
    this.move = MOVE_STILL;
  }

  update(which, packet, now) {
    const f = this.foot[which];
    const other = this.foot[which === 'L' ? 'R' : 'L'];
    if (!packet?.laser) return this.move;

    const up = (packet.flags & FLAG_TOF_UP) !== 0;
    const reading = (packet.flags & FLAG_TOF_OK) !== 0 && packet.distMm > 0;
    const landed = f.seen && f.wasUp && !up && reading && packet.liftMs >= MIN_LIFT_MS;

    if (up && !f.wasUp) f.upSince = now;
    if (!up) f.upSince = 0;
    f.wasUp = up;
    f.up = up;
    f.seen = true;

    if (!this.foot.L.seen || !this.foot.R.seen) {
      this.move = MOVE_STILL;
      return this.move;
    }

    const bothUp = this.foot.L.up && this.foot.R.up;
    if (bothUp) {
      if (!this.bothUpSince) this.bothUpSince = now;
      if (now - this.bothUpSince >= BOTH_UP_MIN_MS) this.bothLeft = true;
    } else if (!this.foot.L.up && !this.foot.R.up) {
      this.bothUpSince = 0;
    }

    if (landed) {
      const gap = other.lastLand ? now - other.lastLand : Infinity;
      const together = this.bothLeft && !other.up && gap < ALT_MIN_MS;
      f.lastLand = now;
      if (together) {
        this.jumpUntil = now + JUMP_SHOW_MS;
        this.gait = MOVE_STILL;
        this.avgMs = 0;
        this.lastGaitLand = 0;
        this.bothLeft = false;
        this.oneUntil = 0;
      } else if (!other.up && gap >= ALT_MIN_MS && gap <= ALT_MAX_MS) {
        this.avgMs = this.avgMs ? Math.round(this.avgMs * 0.6 + gap * 0.4) : gap;
        const limit = ALT_RUN_MS + (this.gait === MOVE_RUN ? RUN_HYST_MS : 0);
        this.gait = this.avgMs < limit ? MOVE_RUN : MOVE_WALK;
        this.lastGaitLand = now;
        this.bothLeft = false;
        this.oneUntil = 0;
      } else if (!other.up && !this.bothLeft) {
        this.oneUntil = now + ONE_SHOW_MS;
        this.gait = MOVE_STILL;
        this.avgMs = 0;
        this.lastGaitLand = 0;
      }
    }

    const bothUpLong = bothUp && this.bothUpSince && now - this.bothUpSince >= JUMP_AIR_MS;
    const inJump = bothUpLong || (this.jumpUntil && now < this.jumpUntil);
    const since = this.lastGaitLand ? now - this.lastGaitLand : Infinity;
    const inGait = this.gait !== MOVE_STILL && since < GAIT_HOLD_MS;
    const onlyOne = this.foot.L.up !== this.foot.R.up;
    let oneLive = false;
    if (onlyOne && !this.bothLeft && !inGait) {
      const upFoot = this.foot.L.up ? this.foot.L : this.foot.R;
      if (upFoot.upSince && now - upFoot.upSince >= ONE_MIN_MS) oneLive = true;
    }

    if (inJump) this.move = MOVE_JUMP;
    else if (inGait) this.move = this.gait;
    else if (oneLive || (this.oneUntil && now < this.oneUntil)) this.move = MOVE_ONE;
    else this.move = MOVE_STILL;
    return this.move;
  }
}

const GRAPH_MS = 5000;
const DIST_FLOOR = 800;

function createSensorGraph(canvas) {
  const samples = [];
  const ctx = canvas.getContext('2d');

  function colors() {
    const css = getComputedStyle(document.documentElement);
    const read = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
    return {
      dist: read('--accent', '#a58bff'),
      pitch: read('--L', '#3fd0c0'),
      roll: read('--R', '#f5a54a'),
      yaw: read('--ok', '#4cc38a'),
      gyro: read('--text', '#e9ebf1'),
      g: '#d6d3ff',
      grid: read('--line', '#2a2f3a'),
      mute: read('--mute', '#8d95a8'),
      plot: read('--plot', '#0a0c10'),
    };
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(rect.width * dpr));
    const h = Math.max(1, Math.floor((rect.height || 420) * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    return dpr;
  }

  function span(pick, floorMin, floorMax) {
    let min = floorMin;
    let max = floorMax;
    for (const s of samples) {
      const v = pick(s);
      if (v == null || Number.isNaN(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    if (min === max) max = min + 1;
    return { min, max };
  }

  function draw() {
    const dpr = resize();
    const c = colors();
    const w = canvas.width;
    const h = canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = c.plot;
    ctx.fillRect(0, 0, w, h);
    if (w < 20 || h < 20) return;

    const labelW = 92 * dpr;
    const axisH = 18 * dpr;
    const padT = 8 * dpr;
    const padR = 8 * dpr;
    const plotL = labelW;
    const plotW = Math.max(1, w - padR - plotL);
    const plotT = padT;
    const plotB = h - axisH;
    const lanes = [
      { name: 'Distance', color: c.dist, pick: (s) => s.dist, ...span((s) => s.dist, 0, DIST_FLOOR), unit: ' mm', digits: 0 },
      { name: 'Pitch', color: c.pitch, pick: (s) => s.pitch, ...span((s) => s.pitch, -45, 45), unit: '°', digits: 0 },
      { name: 'Roll', color: c.roll, pick: (s) => s.roll, ...span((s) => s.roll, -45, 45), unit: '°', digits: 0 },
      { name: 'Yaw', color: c.yaw, pick: (s) => s.yaw, ...span((s) => s.yaw, -200, 200), unit: ' °/s', digits: 0 },
      { name: 'Gyro', color: c.gyro, pick: (s) => s.gyro, ...span((s) => s.gyro, 0, 400), unit: ' °/s', digits: 0 },
      { name: 'Peak g', color: c.g, pick: (s) => s.g, ...span((s) => s.g, 0, 4), unit: ' g', digits: 1 },
    ];
    const gap = 6 * dpr;
    const laneH = (plotB - plotT - gap * (lanes.length - 1)) / lanes.length;
    const newest = samples.length ? samples[samples.length - 1].t : GRAPH_MS;
    const oldest = newest - GRAPH_MS;
    const font = `${11 * dpr}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    ctx.font = font;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    lanes.forEach((lane, i) => {
      const top = plotT + i * (laneH + gap);
      const bottom = top + laneH;
      ctx.strokeStyle = c.grid;
      ctx.lineWidth = dpr;
      ctx.strokeRect(plotL + 0.5, top + 0.5, plotW - 1, laneH - 1);

      let last = null;
      for (let n = samples.length - 1; n >= 0; n--) {
        const v = lane.pick(samples[n]);
        if (v != null) { last = v; break; }
      }
      const shown = last == null ? '—' : `${lane.digits ? last.toFixed(lane.digits) : Math.round(last)}${lane.unit}`;
      ctx.textAlign = 'left';
      ctx.fillStyle = lane.color;
      ctx.textBaseline = 'bottom';
      ctx.fillText(lane.name, 8 * dpr, top + laneH / 2 - dpr);
      ctx.fillStyle = c.mute;
      ctx.textBaseline = 'top';
      ctx.fillText(shown, 8 * dpr, top + laneH / 2 + dpr);

      ctx.save();
      ctx.beginPath();
      ctx.rect(plotL, top, plotW, laneH);
      ctx.clip();
      ctx.strokeStyle = c.grid;
      ctx.lineWidth = dpr;
      for (let s = 0; s <= 5; s++) {
        const x = plotL + (s / 5) * plotW;
        ctx.beginPath();
        ctx.moveTo(x, top);
        ctx.lineTo(x, bottom);
        ctx.stroke();
      }
      const yOf = (v) => {
        const pad = 5 * dpr;
        const frac = (v - lane.min) / (lane.max - lane.min);
        const clamped = Math.max(0, Math.min(1, frac));
        return (bottom - pad) - clamped * (bottom - top - pad * 2);
      };
      if (lane.min < 0 && lane.max > 0) {
        ctx.strokeStyle = c.grid;
        ctx.beginPath();
        const y = yOf(0);
        ctx.moveTo(plotL, y);
        ctx.lineTo(plotL + plotW, y);
        ctx.stroke();
      }
      const xOf = (t) => plotL + ((t - oldest) / GRAPH_MS) * plotW;
      ctx.strokeStyle = lane.color;
      ctx.fillStyle = lane.color;
      ctx.lineWidth = 1.6 * dpr;
      let run = [];
      const flush = () => {
        if (!run.length) return;
        if (run.length === 1) {
          ctx.beginPath();
          ctx.arc(run[0].x, run[0].y, 1.8 * dpr, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.moveTo(run[0].x, run[0].y);
          for (let k = 1; k < run.length; k++) ctx.lineTo(run[k].x, run[k].y);
          ctx.stroke();
        }
        run = [];
      };
      for (const sample of samples) {
        const v = lane.pick(sample);
        if (v == null) { flush(); continue; }
        run.push({ x: xOf(sample.t), y: yOf(v) });
      }
      flush();
      ctx.restore();
    });

    ctx.fillStyle = c.mute;
    ctx.textBaseline = 'top';
    ctx.font = font;
    for (let ago = 5; ago >= 0; ago--) {
      const x = plotL + ((5 - ago) / 5) * plotW;
      ctx.textAlign = ago === 5 ? 'left' : ago === 0 ? 'right' : 'center';
      ctx.fillText(ago === 0 ? 'now' : `${ago}s`, x, plotB + 3 * dpr);
    }
  }

  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => draw()).observe(canvas);
  draw();

  return {
    push(sample) {
      samples.push(sample);
      const cut = sample.t - GRAPH_MS;
      while (samples.length && samples[0].t < cut) samples.shift();
      draw();
    },
  };
}

function boot() {
  const $ = (id) => document.getElementById(id);
  const statusEl = $('status');
  const moveNow = $('moveNow');
  const logEl = $('log');
  const emptyEl = $('empty');
  const moveEls = {
    [MOVE_WALK]: $('m-walk'),
    [MOVE_RUN]: $('m-run'),
    [MOVE_JUMP]: $('m-jump'),
    [MOVE_ONE]: $('m-one'),
  };
  const moves = new PairMoves();
  let shownMove = null;

  function setStatus(text) {
    if (statusEl.textContent !== text) statusEl.textContent = text;
  }

  function renderMove(code) {
    for (const [key, el] of Object.entries(moveEls)) {
      el.classList.toggle('on', Number(key) === code);
    }
    if (shownMove === code) return;
    shownMove = code;
    moveNow.textContent = MOVE_LABEL[code] || '';
  }

  function setBar(el, frac) {
    el.style.width = `${Math.max(0, Math.min(1, frac)) * 100}%`;
  }

  function makeShoe(id) {
    const shoe = {
      id,
      name: `MusicShoe-${id}`,
      device: null,
      dataChar: null,
      connected: false,
      counter: new LaserSteps(),
      rateStamps: [],
      graph: createSensorGraph($(`graph${id}`)),
      connectBtn: $(`connect${id}`),
      dot: $(`dot${id}`),
      rate: $(`rate${id}`),
      dist: $(`dist${id}`),
      foot: $(`foot${id}`),
      lift: $(`lift${id}`),
      liftNote: $(`liftNote${id}`),
      count: $(`count${id}`),
      distBar: $(`distBar${id}`),
      upBar: $(`upBar${id}`),
      liftBar: $(`liftBar${id}`),
    };
    shoe.onNotify = (event) => onView(shoe, event.target.value);
    shoe.connectBtn.addEventListener('click', () => connect(shoe));
    return shoe;
  }

  const shoes = { L: makeShoe('L'), R: makeShoe('R') };

  function renderLog() {
    const steps = [];
    for (const shoe of Object.values(shoes)) {
      for (const step of shoe.counter.recent) steps.push({ ...step, foot: shoe.id });
    }
    steps.sort((a, b) => b.at - a.at);
    logEl.replaceChildren();
    for (const step of steps.slice(0, RECENT_LIMIT)) {
      const li = document.createElement('li');
      const who = document.createElement('span');
      who.textContent = step.foot;
      const time = document.createElement('time');
      time.dateTime = step.at.toISOString();
      time.textContent = step.at.toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
        second: '2-digit',
      });
      const air = document.createElement('span');
      air.textContent = `${step.airMs} ms`;
      li.append(who, time, air);
      logEl.append(li);
    }
    emptyEl.hidden = steps.length > 0;
    shoes.L.count.textContent = String(shoes.L.counter.count);
    shoes.R.count.textContent = String(shoes.R.counter.count);
  }

  function renderLaser(shoe, packet) {
    const tofOk = (packet.flags & FLAG_TOF_OK) !== 0;
    const up = (packet.flags & FLAG_TOF_UP) !== 0;
    shoe.foot.textContent = up ? 'up' : (tofOk ? 'down' : '—');
    shoe.foot.classList.toggle('up', up);
    shoe.foot.classList.toggle('down', tofOk && !up);
    setBar(shoe.upBar, up ? 1 : 0);
    if (packet.distMm == null) return;
    if (!tofOk && !packet.distMm) {
      shoe.dist.textContent = 'not ranging';
      setBar(shoe.distBar, 0);
    } else if (!packet.distMm) {
      shoe.dist.textContent = 'no reading';
      setBar(shoe.distBar, 0);
    } else {
      shoe.dist.textContent = `${packet.distMm} mm`;
      setBar(shoe.distBar, packet.distMm / DIST_FLOOR);
    }
    if (packet.liftMs == null) return;
    shoe.lift.textContent = `${packet.liftMs} ms`;
    setBar(shoe.liftBar, packet.liftMs / 1000);
    shoe.liftNote.textContent = up ? 'in the air' : (packet.liftMs ? 'last lift' : '');
  }

  function noteRate(shoe, now) {
    shoe.rateStamps.push(now);
    const cut = now - 1000;
    while (shoe.rateStamps.length && shoe.rateStamps[0] < cut) shoe.rateStamps.shift();
    shoe.rate.textContent = `${shoe.rateStamps.length}/s`;
    const total = shoes.L.rateStamps.length + shoes.R.rateStamps.length;
    $('rate').textContent = total ? `${total}/s` : '';
  }

  function liveStatus() {
    const left = shoes.L.connected;
    const right = shoes.R.connected;
    if (left && right) setStatus('Left and right live.');
    else if (left) setStatus('Left live. Connect the right shoe to name the move.');
    else if (right) setStatus('Right live. Connect the left shoe to name the move.');
    else setStatus('Not connected.');
  }

  function onView(shoe, view) {
    const packet = decodePacket(view);
    if (!packet) {
      setStatus(`${shoe.name} sent a packet that is too short to read.`);
      return;
    }
    if (!packet.laser) {
      setStatus(`${shoe.name} sent ${packet.byteLength} bytes. Distance and lift time need bytes 4 through 7.`);
      if (packet.flags != null) renderLaser(shoe, packet);
      return;
    }
    renderLaser(shoe, packet);
    shoe.dot.classList.add('live');
    shoe.connected = true;
    const now = performance.now();
    renderMove(moves.update(shoe.id, packet, now));
    if (packet.gyroReady) {
      shoe.graph.push({
        t: now,
        dist: packet.distMm > 0 ? packet.distMm : null,
        pitch: packet.pitch,
        roll: packet.roll,
        yaw: packet.yawRate,
        gyro: packet.gyro * 8,
        g: packet.peakG / 16,
      });
    }
    if (shoe.counter.push(packet)) renderLog();
    noteRate(shoe, now);
    liveStatus();
  }

  async function readFoot(service) {
    try {
      const footChar = await service.getCharacteristic(FOOT_UUID);
      const view = await footChar.readValue();
      return new TextDecoder().decode(view).replace(/\0/g, '').trim();
    } catch (err) {
      return '';
    }
  }

  function onDisconnect(shoe) {
    shoe.connected = false;
    shoe.connectBtn.textContent = shoe.id === 'L' ? 'Connect left' : 'Connect right';
    shoe.connectBtn.classList.remove('on');
    shoe.dot.classList.remove('live');
    shoe.rate.textContent = '';
    shoe.rateStamps.length = 0;
    moves.resetFoot(shoe.id);
    renderMove(MOVE_STILL);
    liveStatus();
  }

  async function connect(shoe) {
    if (shoe.device?.gatt?.connected) {
      shoe.device.gatt.disconnect();
      return;
    }
    if (!navigator.bluetooth) {
      setStatus('Open this page in Chrome at http://localhost:8000. Web Bluetooth does not run from a file on disk.');
      return;
    }
    shoe.connectBtn.disabled = true;
    try {
      const device = await navigator.bluetooth.requestDevice({
        filters: [{ namePrefix: shoe.name }],
        optionalServices: [SERVICE_UUID],
      });
      shoe.device = device;
      device.removeEventListener('gattserverdisconnected', shoe.onGatt);
      shoe.onGatt = () => onDisconnect(shoe);
      device.addEventListener('gattserverdisconnected', shoe.onGatt);
      setStatus(shoe.id === 'L' ? 'Connecting left…' : 'Connecting right…');
      const server = await device.gatt.connect();
      const service = await server.getPrimaryService(SERVICE_UUID);
      const marked = await readFoot(service);
      if (marked && marked !== shoe.id) {
        device.gatt.disconnect();
        setStatus(`That shoe says it is ${marked}, not ${shoe.id}.`);
        return;
      }
      const data = await service.getCharacteristic(DATA_UUID);
      if (shoe.dataChar) shoe.dataChar.removeEventListener('characteristicvaluechanged', shoe.onNotify);
      shoe.dataChar = data;
      data.addEventListener('characteristicvaluechanged', shoe.onNotify);
      try {
        await data.startNotifications();
      } catch (err) {
        if (!err || err.name !== 'InvalidStateError') throw err;
      }
      shoe.connected = true;
      shoe.connectBtn.textContent = shoe.id === 'L' ? 'Disconnect left' : 'Disconnect right';
      shoe.connectBtn.classList.add('on');
      liveStatus();
    } catch (err) {
      if (err && err.name === 'NotFoundError') setStatus('No shoe picked.');
      else setStatus(err && err.message ? err.message : 'Could not connect.');
    } finally {
      shoe.connectBtn.disabled = false;
    }
  }

  $('reset').addEventListener('click', () => {
    shoes.L.counter.clearCount();
    shoes.R.counter.clearCount();
    renderLog();
  });

  if (!navigator.bluetooth) {
    setStatus('Open this page in Chrome at http://localhost:8000. Web Bluetooth does not run from a file on disk.');
  }
}

if (typeof document !== 'undefined') boot();
