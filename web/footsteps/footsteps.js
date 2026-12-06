// Laser footstep counter for the XIAO shoe (VL53L1X).
// Packet layout matches xiao_foot/packet.h: 26 bytes, little endian.
// The first 20 bytes are the original packet. Heel, distance, and lift follow.
//   0 state u8 | 1 spins u8 | 2 flags u8 | 3 spinPct u8
//   4 fsr u16 (ball) | 6 steps u16 (pressure counter; never used here)
//   8 stepMs u16 | 10 pitch i8 | 11 roll i8 | 12 peakG u8 | 13 gyro u8
//  14 yawRate i16 | 16 event u8 | 17 events u8 | 18 pose u8 | 19 air10 u8
//  20 heel u16 | 22 distMm u16 | 24 liftMs u16
// Notify: service 7b1e0001-… / characteristic 7b1e0002-… at 25 Hz.
// The shoe asks for a 64-byte MTU so the last 6 bytes fit in one notification.

export const SERVICE_UUID = '7b1e0001-5d2c-4c3b-9a41-50a1c5717e00';
export const DATA_UUID = '7b1e0002-5d2c-4c3b-9a41-50a1c5717e00';
export const FOOT_UUID = '7b1e0003-5d2c-4c3b-9a41-50a1c5717e00';

export const FLAG_TOF_OK = 0x20;
export const FLAG_TOF_UP = 0x40;

// config.h TOF_CLEAR_MIN_MS: off the floor for less than this is a bump.
export const MIN_LIFT_MS = 40;
export const RECENT_LIMIT = 20;

export function decodePacket(view) {
  if (!view || typeof view.getUint8 !== 'function' || view.byteLength < 20) return null;
  const complete = view.byteLength >= 26;
  return {
    byteLength: view.byteLength,
    complete,
    state: view.getUint8(0),
    spins: view.getUint8(1),
    flags: view.getUint8(2),
    spinPct: view.getUint8(3),
    fsr: view.getUint16(4, true),
    steps: view.getUint16(6, true),
    stepMs: view.getUint16(8, true),
    pitch: view.getInt8(10),
    roll: view.getInt8(11),
    peakG: view.getUint8(12),
    gyro: view.getUint8(13),
    yawRate: view.getInt16(14, true),
    event: view.getUint8(16),
    events: view.getUint8(17),
    pose: view.getUint8(18),
    air10: view.getUint8(19),
    heel: view.byteLength >= 22 ? view.getUint16(20, true) : null,
    distMm: complete ? view.getUint16(22, true) : null,
    liftMs: complete ? view.getUint16(24, true) : null,
  };
}

// A step is the distance leaving the floor and coming back.
// FLAG_TOF_UP is the shoe's tofUp bit: the firmware learned the floor and
// the reading is past it. Pressure fields are ignored.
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
    if (!packet?.complete || packet.distMm == null || packet.liftMs == null) return null;
    const up = (packet.flags & FLAG_TOF_UP) !== 0;
    const reading = (packet.flags & FLAG_TOF_OK) !== 0 && packet.distMm > 0;
    let step = null;
    if (this.seen && this.wasUp && !up && reading && packet.liftMs >= MIN_LIFT_MS) {
      this.count += 1;
      step = { at, airMs: packet.liftMs };
      this.recent.unshift(step);
      if (this.recent.length > RECENT_LIMIT) this.recent.pop();
    }
    this.wasUp = up;
    this.seen = true;
    return step;
  }
}

// Three labeled traces, one time axis, five seconds. Ball and heel use the
// FSR scale (0..4095). Distance uses millimetres, at least 0..800 so a normal
// lift is visible, and the scale grows if a reading is farther.
const GRAPH_MS = 5000;
const FSR_SCALE = 4095;
const DIST_FLOOR = 800;

function createSensorGraph(canvas) {
  const samples = [];
  const ctx = canvas.getContext('2d');

  function colors() {
    const css = getComputedStyle(document.documentElement);
    const read = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
    return {
      ball: read('--L', '#3fd0c0'),
      heel: read('--R', '#f5a54a'),
      dist: read('--accent', '#a58bff'),
      grid: read('--line', '#2a2f3a'),
      mute: read('--mute', '#8d95a8'),
      plot: read('--plot', '#0a0c10'),
    };
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(rect.width * dpr));
    const h = Math.max(1, Math.floor((rect.height || 232) * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    return dpr;
  }

  function distScale() {
    let max = DIST_FLOOR;
    for (const s of samples) if (s.dist != null && s.dist > max) max = s.dist;
    return Math.ceil(max / 100) * 100;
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

    const labelW = 76 * dpr;
    const axisH = 18 * dpr;
    const padT = 8 * dpr;
    const padR = 8 * dpr;
    const plotL = labelW;
    const plotW = Math.max(1, w - padR - plotL);
    const plotT = padT;
    const plotB = h - axisH;
    const lanes = [
      { name: 'Ball', color: c.ball, pick: (s) => s.ball, max: FSR_SCALE },
      { name: 'Heel', color: c.heel, pick: (s) => s.heel, max: FSR_SCALE },
      { name: 'Distance', color: c.dist, pick: (s) => s.dist, max: distScale(), unit: ' mm' },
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
      ctx.textAlign = 'left';
      ctx.fillStyle = lane.color;
      ctx.textBaseline = 'bottom';
      ctx.fillText(lane.name, 8 * dpr, top + laneH / 2 - dpr);
      ctx.fillStyle = c.mute;
      ctx.textBaseline = 'top';
      ctx.fillText(last == null ? '—' : `${last}${lane.unit || ''}`, 8 * dpr, top + laneH / 2 + dpr);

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
        const frac = Math.max(0, Math.min(1, v / lane.max));
        return (bottom - pad) - frac * (bottom - top - pad * 2);
      };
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

    ctx.fillStyle = colors().mute;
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
  const connectBtn = $('connect');
  const resetBtn = $('reset');
  const statusEl = $('status');
  const rateEl = $('rate');
  const countEl = $('count');
  const distEl = $('dist');
  const footEl = $('foot');
  const liftEl = $('lift');
  const liftNote = $('liftNote');
  const ballEl = $('ball');
  const heelEl = $('heel');
  const logEl = $('log');
  const emptyEl = $('empty');
  const dotEl = $('dot');
  const ballBar = $('ballBar');
  const heelBar = $('heelBar');
  const distBar = $('distBar');
  const upBar = $('upBar');
  const liftBar = $('liftBar');
  const graph = createSensorGraph($('graph'));

  function setBar(el, frac) {
    el.style.width = `${Math.max(0, Math.min(1, frac)) * 100}%`;
  }

  function setFoot(up) {
    footEl.classList.toggle('up', up);
    footEl.classList.toggle('down', !up);
  }

  const counter = new LaserSteps();
  let device = null;
  let dataChar = null;
  let label = '';
  let sawPacket = false;
  const rateStamps = [];

  function onNotify(event) {
    onView(event.target.value);
  }

  function setStatus(text) {
    if (statusEl.textContent !== text) statusEl.textContent = text;
  }

  function renderCount() {
    countEl.textContent = String(counter.count);
    logEl.replaceChildren();
    for (const step of counter.recent) {
      const li = document.createElement('li');
      const time = document.createElement('time');
      time.dateTime = step.at.toISOString();
      time.textContent = step.at.toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
        second: '2-digit',
      });
      const air = document.createElement('span');
      air.textContent = `${step.airMs} ms`;
      li.append(time, air);
      logEl.append(li);
    }
    emptyEl.hidden = counter.recent.length > 0;
  }

  function render(packet) {
    ballEl.textContent = String(packet.fsr);
    setBar(ballBar, packet.fsr / FSR_SCALE);
    if (packet.heel != null) {
      heelEl.textContent = String(packet.heel);
      setBar(heelBar, packet.heel / FSR_SCALE);
    }
    const tofOk = (packet.flags & FLAG_TOF_OK) !== 0;
    const up = (packet.flags & FLAG_TOF_UP) !== 0;
    // A 20-byte packet still carries tofUp (flags are byte 2). Distance and
    // lift time are the bytes that got cut off, so leave those as they were.
    if (!packet.complete) {
      if (tofOk || up) {
        footEl.textContent = up ? 'up' : 'down';
        setFoot(up);
        setBar(upBar, up ? 1 : 0);
      }
      return;
    }
    if (!tofOk) {
      distEl.textContent = 'not ranging';
      setBar(distBar, 0);
      footEl.textContent = '—';
      footEl.classList.remove('up', 'down');
      setBar(upBar, 0);
    } else if (!packet.distMm) {
      distEl.textContent = 'no reading';
      setBar(distBar, 0);
      footEl.textContent = up ? 'up' : 'down';
      setFoot(up);
      setBar(upBar, up ? 1 : 0);
    } else {
      distEl.textContent = `${packet.distMm} mm`;
      setBar(distBar, packet.distMm / DIST_FLOOR);
      footEl.textContent = up ? 'up' : 'down';
      setFoot(up);
      setBar(upBar, up ? 1 : 0);
    }
    liftEl.textContent = `${packet.liftMs} ms`;
    setBar(liftBar, packet.liftMs / 1000);
    liftNote.textContent = up ? 'in the air' : (packet.liftMs ? 'last lift' : '');
  }

  function noteRate(now) {
    rateStamps.push(now);
    const cut = now - 1000;
    while (rateStamps.length && rateStamps[0] < cut) rateStamps.shift();
    return rateStamps.length;
  }

  function onView(view) {
    sawPacket = true;
    const packet = decodePacket(view);
    if (!packet) {
      setStatus(`${label} sent a packet that is too short to read.`);
      return;
    }
    render(packet);
    dotEl.classList.add('live');
    graph.push({
      t: performance.now(),
      ball: packet.fsr,
      heel: packet.heel,
      dist: packet.complete && packet.distMm ? packet.distMm : null,
    });
    if (!packet.complete) {
      rateEl.textContent = '';
      setStatus(`${label} is connected, but the packet is ${packet.byteLength} bytes. Distance and lift time need all 26.`);
      return;
    }
    if (counter.push(packet)) renderCount();
    const rate = noteRate(performance.now());
    setStatus(`Connected to ${label}`);
    rateEl.textContent = `${rate}/s`;
  }

  async function readFootLabel(service, advertised) {
    try {
      const footChar = await service.getCharacteristic(FOOT_UUID);
      const view = await footChar.readValue();
      const foot = new TextDecoder().decode(view).replace(/\0/g, '').trim();
      if (foot === 'L' || foot === 'R') return `MusicShoe-${foot}`;
    } catch (err) {
      // The advertised name is enough when the foot characteristic is missing.
    }
    return advertised || 'MusicShoe';
  }

  function onDisconnect() {
    connectBtn.textContent = 'Connect shoe';
    dotEl.classList.remove('live');
    rateEl.textContent = '';
    rateStamps.length = 0;
    if (label) setStatus(`${label} disconnected. The step count is still here.`);
    else setStatus('Disconnected.');
  }

  async function connect() {
    if (device?.gatt?.connected) {
      device.gatt.disconnect();
      return;
    }
    if (!navigator.bluetooth) {
      setStatus('Open this page in Chrome at http://localhost:8000. Web Bluetooth does not run from a file on disk.');
      return;
    }
    connectBtn.disabled = true;
    try {
      device = await navigator.bluetooth.requestDevice({
        filters: [{ namePrefix: 'MusicShoe' }],
        optionalServices: [SERVICE_UUID],
      });
      device.removeEventListener('gattserverdisconnected', onDisconnect);
      device.addEventListener('gattserverdisconnected', onDisconnect);
      setStatus('Connecting…');
      const server = await device.gatt.connect();
      const service = await server.getPrimaryService(SERVICE_UUID);
      const data = await service.getCharacteristic(DATA_UUID);
      label = await readFootLabel(service, device.name);
      if (dataChar) dataChar.removeEventListener('characteristicvaluechanged', onNotify);
      dataChar = data;
      dataChar.addEventListener('characteristicvaluechanged', onNotify);
      sawPacket = false;
      try {
        await dataChar.startNotifications();
      } catch (err) {
        if (!err || err.name !== 'InvalidStateError') throw err;
      }
      connectBtn.textContent = 'Disconnect';
      if (!sawPacket) setStatus(`Connected to ${label}`);
    } catch (err) {
      if (err && err.name === 'NotFoundError') setStatus('No shoe picked.');
      else setStatus(err && err.message ? err.message : 'Could not connect.');
    } finally {
      connectBtn.disabled = false;
    }
  }

  connectBtn.addEventListener('click', connect);
  resetBtn.addEventListener('click', () => {
    counter.clearCount();
    renderCount();
  });

  if (!navigator.bluetooth) {
    setStatus('Open this page in Chrome at http://localhost:8000. Web Bluetooth does not run from a file on disk.');
  }
}

if (typeof document !== 'undefined') boot();
