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
    if (packet.heel != null) heelEl.textContent = String(packet.heel);
    const tofOk = (packet.flags & FLAG_TOF_OK) !== 0;
    const up = (packet.flags & FLAG_TOF_UP) !== 0;
    // A 20-byte packet still carries tofUp (flags are byte 2). Distance and
    // lift time are the bytes that got cut off, so leave those as they were.
    if (!packet.complete) {
      if (tofOk || up) {
        footEl.textContent = up ? 'up' : 'down';
        footEl.className = up ? 'up' : 'down';
      }
      return;
    }
    if (!tofOk) {
      distEl.textContent = 'not ranging';
      footEl.textContent = '—';
      footEl.className = '';
    } else if (!packet.distMm) {
      distEl.textContent = 'no reading';
      footEl.textContent = up ? 'up' : 'down';
      footEl.className = up ? 'up' : 'down';
    } else {
      distEl.textContent = `${packet.distMm} mm`;
      footEl.textContent = up ? 'up' : 'down';
      footEl.className = up ? 'up' : 'down';
    }
    liftEl.textContent = `${packet.liftMs} ms`;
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
    if (!packet.complete) {
      rateEl.textContent = '';
      setStatus(`${label} is connected, but the packet is ${packet.byteLength} bytes. Distance and lift time need all 26.`);
      return;
    }
    if (counter.push(packet)) renderCount();
    const rate = noteRate(performance.now());
    setStatus(`Connected to ${label}`);
    rateEl.textContent = `· ${rate}/s`;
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
