/*
  Sound Effect Shoes : XIAO foot sketch (one per shoe, no Minima)
  ----------------------------------------------------------------
  Board: Seeed XIAO ESP32-C6 (IDE board "XIAO_ESP32C6"), esp32 board package 3.x.
         Tools > USB CDC On Boot: Enabled.
  Wiring: gyro (MPU-6050, 0x68) and VL53L1X (0x29) share D4 SDA / D5 SCL, VL53L1X XSHUT on D3,
          its GPIO1 unconnected. Leave the TCS34725 unplugged (it is also address 0x29).
          Everything on 3.3 V from the XIAO's 3V3 pin. Nothing on the 5V pin.

  Reads the gyro and the distance sensor, works out what this foot is doing,
  and sends it to the laptop over Bluetooth as "MusicShoe-L" or "MusicShoe-R"
  (PLAYER 2 in config.h advertises "MusicShoe-L2" or "MusicShoe-R2").
  There is no pressure sensor. This foot reports:
     move   still / walking / running / jump / one-foot jump
            (from the distance sensor plus the gyro)
     gait   STILL / WALK / RUN / SPIN
     pose   FLAT / TIPTOE / HEEL / SIDE / SKY (how the shoe is tilted)
     events STOMP, TOE TAP, KICK, SHUFFLE
  A jump is this foot off the floor while the gyro is weightless (both feet up).
  A one-foot jump is this foot off the floor while the gyro stays weighted.

  Files (each one is a tab in the Arduino app):
     config.h      settings: FOOT, parts on/off, thresholds   <<< start here
     imu.h         the MPU-6050 gyro
     tof.h         the VL53L1X distance sensor
     motion.h      steps, spins, walk / run / still, pose, one-foot events, laser air time
     packet.h      the 23 bytes sent to the laptop (gyro, laser, current move)

  DEBUGGING: open the Serial Monitor (115200), type a key and press Enter:
     0  app mode: the line the music app reads over USB (default)
     1  distance sensor only        5  walk / run / still decision
     2  gyro board only             6  Bluetooth status
     3  step detector only          7  movements: the current move, every line
     4  spin detector only
     c  re-measure the gyro offset and "flat" (keep the shoe flat and still)
     q  quiet         h  this help
  Every event prints a line like "# L STOMP (4.2)" in modes 0, 5 and 7.
  Modes 1-5 and 7 also work in Tools > Serial Plotter.
  To run without a part, set USE_IMU / USE_TOF to 0 in config.h.
  To test Bluetooth and the app with no sensors, set DEMO_MODE to 1.
*/

#include <Wire.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLE2902.h>
#include "config.h"
#include "packet.h"
#include "motion.h"
#include "imu.h"
#include "tof.h"

// Must match the app (sampler/index.html)
#define SERVICE_UUID "7b1e0001-5d2c-4c3b-9a41-50a1c5717e00"
#define DATA_UUID    "7b1e0002-5d2c-4c3b-9a41-50a1c5717e00"
#define FOOT_UUID    "7b1e0003-5d2c-4c3b-9a41-50a1c5717e00"

enum Mode : char { MODE_APP = '0', MODE_DIST = '1', MODE_IMU = '2', MODE_STEPS = '3',
                   MODE_SPIN = '4', MODE_STATE = '5', MODE_BLE = '6', MODE_MOVES = '7',
                   MODE_QUIET = 'q' };

Mpu6050 imu;
Vl53l1x tof;
StepDetector steps;
GravityTracker gravity;
SpinDetector spin;
MotionClassifier motion;
PoseTracker pose;
EventDetector events;
AirDetector air;
RangeAir rangeAir;
MoveTracker moves;
FootPacket pkt = {};

char mode = MODE_APP;
float yawDps = 0, peakG = 0, sideG = 0, sidePeak = 0;
uint32_t lastSample = 0, lastSend = 0, lastImuRetry = 0, lastTofRetry = 0, lastSlow = 0;
uint8_t lastState = 0xFF, lastPose = 0xFF, lastMove = 0xFF;

// ---------------------------------------------------------------------
// Bluetooth
// ---------------------------------------------------------------------
BLECharacteristic *dataChar = nullptr;
volatile bool connected = false;
uint32_t notifications = 0;

BLEServer *bleServer = nullptr;

// The laptop has subscribed. The local copy of the notify switch starts off, and
// after a reset (opening the Serial Monitor does that) it can stay off even
// though the laptop turned notifications on. notify() then drops every packet
// while USB keeps printing, so the page freezes on the last sample.
void allowNotify() {
  if (!dataChar) return;
  BLE2902 *cccd = (BLE2902 *)dataChar->getDescriptorByUUID((uint16_t)0x2902);
  if (cccd) cccd->setNotifications(true);
}

// Negotiated link size. 23 is the Bluetooth default (20 bytes of payload).
// A notify longer than that is rejected whole, so pitch, roll and distance
// never arrive. The C6 usually agrees a larger size; the C3 often stays at 23.
volatile uint16_t peerMtu = 23;

class ServerCB : public BLEServerCallbacks {
  void noteConnect() {
    connected = true;
    peerMtu = 23;
    allowNotify();
    BLEDevice::setMTU(64);   // ask again after the link is up (the C3 ignores the earlier call)
  }
  void onConnect(BLEServer *s) override { noteConnect(); }
#if defined(CONFIG_BLUEDROID_ENABLED)
  void onConnect(BLEServer *s, esp_ble_gatts_cb_param_t *param) override { noteConnect(); }
  void onMtuChanged(BLEServer *s, esp_ble_gatts_cb_param_t *param) override {
    if (param && param->mtu.mtu >= 23) peerMtu = param->mtu.mtu;
  }
#endif
#if defined(CONFIG_NIMBLE_ENABLED)
  void onConnect(BLEServer *s, ble_gap_conn_desc *desc) override { noteConnect(); }
  void onMtuChanged(BLEServer *s, ble_gap_conn_desc *desc, uint16_t mtu) override {
    if (mtu >= 23) peerMtu = mtu;
  }
#endif
  void onDisconnect(BLEServer *s) override {
    // Bluedroid still counts the client that is leaving. NimBLE has already
    // dropped it. Either way, one leftover client means we are still linked.
    uint32_t n = s ? s->getConnectedCount() : 0;
    connected = n > 1;
    if (!connected) peerMtu = 23;
    BLEDevice::startAdvertising();   // let the laptop reconnect
  }
};

String bleName() {
  String name = String("MusicShoe-") + FOOT;
  if (PLAYER == 2) name += "2";
  return name;
}

void startBluetooth() {
  BLEDevice::init(bleName().c_str());
  // 23 bytes fit easily once Chrome agrees a larger MTU than the default 20.
  BLEDevice::setMTU(64);
  bleServer = BLEDevice::createServer();
  bleServer->setCallbacks(new ServerCB());
  BLEServer *server = bleServer;
  BLEService *svc = server->createService(SERVICE_UUID);
  dataChar = svc->createCharacteristic(DATA_UUID,
               BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_NOTIFY);
  dataChar->addDescriptor(new BLE2902());
  // Size the value before the service starts. A characteristic that comes up
  // empty is easy to leave at the 20-byte default, which cuts off everything
  // past byte 19. Distance and lift are bytes 4..7 either way.
  uint8_t blank[sizeof(FootPacket)] = {};
  dataChar->setValue(blank, sizeof(blank));
  // "L" or "R": the app reads this after connecting, because macOS can list a
  // shoe under an old cached name.
  BLECharacteristic *footChar = svc->createCharacteristic(FOOT_UUID, BLECharacteristic::PROPERTY_READ);
  footChar->setValue(String(FOOT));
  svc->start();

  // Flags + a 128-bit UUID + the name don't fit in one 31-byte packet. The app
  // finds the shoe by name, so the name goes in the main packet, where every
  // scanner sees it, and the UUID goes in the scan response.
  BLEAdvertisementData advData, scanData;
  advData.setFlags(0x06);                         // general discoverable, BLE only
  advData.setName(bleName());
  scanData.setCompleteServices(BLEUUID(SERVICE_UUID));
  BLEAdvertising *adv = BLEDevice::getAdvertising();
  adv->setAdvertisementData(advData);
  adv->setScanResponseData(scanData);
  adv->setScanResponse(true);
  // Loudest this chip can send, so a shoe inside a case or behind a leg is still heard.
  // The C6 can do +20 dBm. The C3 cannot; +9 dBm is its Bluetooth maximum.
#if defined(CONFIG_IDF_TARGET_ESP32C3)
  BLEDevice::setPower(ESP_PWR_LVL_P9, ESP_BLE_PWR_TYPE_DEFAULT);
  BLEDevice::setPower(ESP_PWR_LVL_P9, ESP_BLE_PWR_TYPE_ADV);
#else
  BLEDevice::setPower(ESP_PWR_LVL_P20, ESP_BLE_PWR_TYPE_DEFAULT);
  BLEDevice::setPower(ESP_PWR_LVL_P20, ESP_BLE_PWR_TYPE_ADV);
#endif
  BLEDevice::startAdvertising();
}

bool advertising() { return BLEDevice::getAdvertising()->isAdvertising(); }

int txPowerDbm() {
  int lvl = esp_ble_tx_power_get(ESP_BLE_PWR_TYPE_ADV);
  if (lvl < ESP_PWR_LVL_N15 || lvl > ESP_PWR_LVL_P20) return -128;
  return lvl == ESP_PWR_LVL_P20 ? 20 : (lvl - ESP_PWR_LVL_N0) * 3;
}

bool linkUp() {
  if (bleServer && bleServer->getConnectedCount() > 0) { connected = true; return true; }
  return connected;
}

// If advertising stops while nobody is connected, start it again.
// Do not stop and restart on a timer: that used to run whenever `connected`
// was false, including after the Serial Monitor reset the shoe, and it cut
// a live laptop off the notifications. The page then sat on the last sample.
void keepAdvertising(uint32_t now) {
  static uint32_t lastCheck = 0;
  if (now - lastCheck < 2000) return;
  lastCheck = now;
  if (linkUp()) { connected = true; return; }
  if (!advertising()) {
    BLEDevice::startAdvertising();
    Serial.println(F("# bluetooth: advertising had stopped, restarted it"));
  }
}

const char *resetReason() {
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON:  return "power on";
    case ESP_RST_SW:       return "restart";
    case ESP_RST_PANIC:    return "CRASH (code error)";
    case ESP_RST_INT_WDT:
    case ESP_RST_TASK_WDT:
    case ESP_RST_WDT:      return "WATCHDOG (code froze)";
    case ESP_RST_BROWNOUT: return "BROWNOUT (power dipped: power bank or wiring)";
    case ESP_RST_USB:      return "USB";
    default:               return "other";
  }
}

void sendBluetooth() {
  // Serial keys (including 7) do not gate this. A missed onConnect used to
  // leave `connected` false, so USB kept printing new numbers and Bluetooth
  // sent nothing. The page then sat on the last sample.
  if (!linkUp()) return;
  allowNotify();
  // The stack drops the whole notify when it is longer than the link allows.
  // It does not shorten it. Distance, pitch and roll sit in the first 20 bytes,
  // which is all a default link can carry. The rest follows once the laptop
  // agrees a larger size.
  size_t n = sizeof(pkt);
  uint16_t mtu = peerMtu;
  if (mtu < 23) mtu = 23;
  size_t cap = (size_t)mtu - 3;
  if (n > cap) n = cap;
  static size_t told = 0;
  if (n != told) {
    told = n;
    Serial.print(F("# bluetooth sending ")); Serial.print(n);
    Serial.print(F(" bytes (link MTU ")); Serial.print(mtu); Serial.println(')');
  }
  dataChar->setValue((uint8_t *)&pkt, n);
  dataChar->notify();
  notifications++;
}

// ---------------------------------------------------------------------
void printHelp() {
  Serial.println(F("# ---- Sound Effect Shoes: debug keys (type, then Enter) ----"));
  Serial.println(F("# 0 app line | 1 distance | 2 gyro | 3 steps | 4 spin | 5 state | 6 Bluetooth | 7 movements"));
  Serial.println(F("# c re-measure gyro offset and flat (shoe flat and still) | q quiet | h help"));
  Serial.println(F("# Opening the Serial Monitor resets this shoe and drops Bluetooth. Close it before trusting the web page."));
#if DEMO_MODE
  Serial.println(F("# DEMO MODE: sensors not read, made-up movement (DEMO_MODE in config.h)"));
#endif
  if (!pose.axisOk) Serial.println(F("# WARNING: FORWARD_AXIS points up/down when flat, using the next axis. Fix FORWARD_AXIS in config.h"));
  Serial.print(F("# parts: gyro ")); Serial.print(USE_IMU ? (imu.ok ? F("on") : F("NOT FOUND (check D4 SDA / D5 SCL / VCC / GND)")) : F("OFF"));
  Serial.print(F(", distance ")); Serial.print(USE_TOF ? (tof.ok ? F("on (VL53L1X 0x29, XSHUT D3)") : F("NOT FOUND (check VIN 3.3V / GND / D4 SDA / D5 SCL / XSHUT D3; leave the TCS34725 unplugged)")) : F("OFF"));
  Serial.println(F(", steps from the distance sensor"));
  Serial.print(F("# Bluetooth name ")); Serial.print(bleName());
  Serial.print(F(", address ")); Serial.print(BLEDevice::getAddress().toString().c_str());
  Serial.print(F(", power ")); Serial.print(txPowerDbm()); Serial.print(F(" dBm"));
  Serial.print(F(", last reset: ")); Serial.println(resetReason());
}

void calibrateGyro() {
#if USE_IMU && !DEMO_MODE
  if (!imu.ok) { Serial.println(F("# gyro not found, can't calibrate")); return; }
  Serial.println(F("# measuring gyro offset, keep the shoe still..."));
  imu.calibrate();
  Serial.print(F("# gyro offset x/y/z: "));
  Serial.print(imu.biasX, 2); Serial.print(' ');
  Serial.print(imu.biasY, 2); Serial.print(' ');
  Serial.println(imu.biasZ, 2);
  pose.setFlat(imu.restAx, imu.restAy, imu.restAz);
  gravity.x = imu.restAx; gravity.y = imu.restAy; gravity.z = imu.restAz;
  Serial.print(F("# flat = up is x/y/z: "));
  Serial.print(imu.restAx, 2); Serial.print(' ');
  Serial.print(imu.restAy, 2); Serial.print(' ');
  Serial.println(imu.restAz, 2);
  if (!pose.axisOk) Serial.println(F("# WARNING: FORWARD_AXIS points up/down, fix it in config.h"));
#endif
}

void handleSerial() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\r' || c == '\n' || c == ' ') continue;
    if (c == 'h' || c == '?') printHelp();
    else if (c == 'c') calibrateGyro();
    else if ((c >= '0' && c <= '7') || c == 'q') {
      mode = c;
      Serial.print(F("# mode ")); Serial.println(c);
    } else {
      Serial.print(F("# unknown key '")); Serial.print(c); Serial.println(F("', type h for help"));
    }
  }
}

// ---------------------------------------------------------------------
void readSensors(uint32_t now, float dt) {
  steps.beginSample();

#if USE_IMU
  static uint8_t imuMiss = 0;
  if (imu.ok && imu.read()) {
    imuMiss = 0;
    gravity.update(imu.ax, imu.ay, imu.az);
    yawDps = gravity.yawRate(imu.gx, imu.gy, imu.gz);
    spin.update(now, yawDps, dt);
    pose.update(now, gravity.x, gravity.y, gravity.z, imu.gx, imu.gy, imu.gz);
    sideG = pose.sideG(imu.ax - gravity.x, imu.ay - gravity.y, imu.az - gravity.z);
    if (fabsf(sideG) >= fabsf(sidePeak)) sidePeak = sideG;
    peakG = fmaxf(peakG, imu.accelG());
    air.update(now, imu.accelG());
    events.update(now, motion.state, steps, pose, gravity, imu.ax, imu.ay, imu.az, imu.gyroDps(), yawDps);
  } else if (imu.ok) {
    if (++imuMiss >= 25) { imu.ok = false; imuMiss = 0; }   // ~250 ms of misses, then it counts as unplugged
  } else if (now - lastImuRetry > 2000) {
    lastImuRetry = now;          // unplugged? keep trying
    if (imu.begin()) Serial.println(F("# gyro found again"));
  }
#endif

#if USE_TOF
  if (tof.ok) {
    tof.poll(now);
    if (tof.ok) rangeAir.update(now, tof.mm, tof.valid);
    else rangeAir.sensorLost(now);
  } else if (now - lastTofRetry > 2000) {
    lastTofRetry = now;
    if (tof.begin(TOF_XSHUT, TOF_ADDR)) Serial.println(F("# distance sensor found again"));
  }
#endif

  motion.update(now, steps, spin);
  moves.update(now, rangeAir.clear, rangeAir.landed, rangeAir.lastAirMs, air.airborne);
}

void fillPacket(uint32_t now) {
  if (motion.state == STATE_SPIN) pkt.state = STATE_SPIN;
  else if (moves.move == MOVE_RUN) pkt.state = STATE_RUN;
  else if (moves.move == MOVE_WALK) pkt.state = STATE_WALK;
  else pkt.state = STATE_STILL;
  pkt.spins   = spin.spins;
  pkt.spinPct = spin.progressPct();
  pkt.push    = (int8_t)constrain(sidePeak * PUSH_PER_G, -127.0f, 127.0f);
  pkt.steps   = moves.steps;
  pkt.step10  = moves.intervalMs / 10 > 255 ? 255 : (uint8_t)(moves.intervalMs / 10);
  pkt.pitch   = (int8_t)constrain(pose.pitch, -127.0f, 127.0f);
  pkt.roll    = (int8_t)constrain(pose.roll, -127.0f, 127.0f);
  pkt.peakG   = (uint8_t)constrain(peakG * 16, 0.0f, 255.0f);
  pkt.gyro    = imu.ok ? (uint8_t)constrain(imu.gyroDps() / 8, 0.0f, 255.0f) : 0;
  pkt.yaw8    = imu.ok ? (int8_t)constrain(yawDps / YAW_PER_UNIT, -127.0f, 127.0f) : 0;
  pkt.flip    = (uint8_t)constrain(pose.flip, 0.0f, 180.0f);
  pkt.event   = events.last;
  pkt.events  = events.count;
  pkt.pose    = pose.pose;
  sidePeak = 0;
  pkt.air10   = (uint8_t)min(air.lastAirMs / 10, 255);
  pkt.move    = moves.move;
  // A missed sample used to publish 0 while tofUp stayed set, because the
  // laser keeps "foot up" across a gap. Send the live reading, or the last
  // distance that counted, so the number does not drop out from under tofUp.
  if (tof.ok && tof.valid && tof.mm) pkt.distMm = tof.mm;
  else if (tof.ok && rangeAir.mm) pkt.distMm = rangeAir.mm;
  else pkt.distMm = 0;
  uint32_t lift = rangeAir.clear ? rangeAir.airFor(now) : rangeAir.lastAirMs;
  if (lift > 60000) lift = 60000;
  pkt.liftMs = (uint16_t)lift;
  bool onFloor = tof.ok && tof.valid && !rangeAir.clear;
  pkt.flags   = (imu.ok ? FLAG_IMU_OK : 0) | (onFloor ? FLAG_FOOT_DOWN : 0) | FLAG_XIAO_OK |
                (air.airborne ? FLAG_AIRBORNE : 0) |
                (tof.ok ? FLAG_TOF_OK : 0) | (rangeAir.clear ? FLAG_TOF_UP : 0);
  peakG = 0;
}

#if DEMO_MODE
// Every 3 seconds: STILL, WALK, RUN, SPIN, then each pose and each event once.
void makeDemoPacket(uint32_t now) {
  static uint8_t lastPhase = 0xFF;
  static uint32_t lastStep = 0;
  uint8_t phase = (now / 3000) % 12;
  bool newPhase = phase != lastPhase;
  lastPhase = phase;
  pkt.state = phase < 4 ? phase : STATE_STILL;
  uint16_t stepEvery = phase == 1 ? 1100 : 700;
  if ((phase == 1 || phase == 2) && now - lastStep > stepEvery) {
    lastStep = now; pkt.steps++; pkt.step10 = stepEvery / 10; pkt.air10 = 40;
  }
  if (phase == 3 && newPhase) pkt.spins++;
  pkt.spinPct = phase == 3 ? 100 : 0;
  const uint8_t poses[] = {POSE_FLAT, POSE_FLAT, POSE_FLAT, POSE_FLAT, POSE_TIPTOE, POSE_HEEL, POSE_SIDE, POSE_SKY};
  pkt.pose = phase < 8 ? poses[phase] : POSE_FLAT;
  pkt.pitch = pkt.pose == POSE_TIPTOE ? -30 : pkt.pose == POSE_HEEL ? 30 : pkt.pose == POSE_SKY ? 80 : 0;
  pkt.roll = pkt.pose == POSE_SIDE ? 30 : 0;
  if (phase >= 8 && newPhase) { pkt.event = EVENT_STOMP + (phase - 8); pkt.events++; }
  bool down = (phase == 1 || phase == 2) ? (now - lastStep < 300) : pkt.pose != POSE_SKY;
  pkt.move = phase == 1 ? MOVE_WALK : phase == 2 ? MOVE_RUN : MOVE_STILL;
  pkt.distMm = down ? 45 : 260;
  pkt.liftMs = down ? 0 : 220;
  pkt.peakG = 16;
  pkt.yaw8 = phase == 3 ? (int8_t)(500 / YAW_PER_UNIT) : 0;
  pkt.flip = pkt.pose == POSE_SKY ? 140 : (uint8_t)(pkt.pitch < 0 ? 0 : pkt.pitch);
  pkt.push = 0;
  pkt.gyro = phase == 3 ? 60 : 0;
  pkt.flags = FLAG_IMU_OK | FLAG_XIAO_OK | FLAG_TOF_OK | (down ? FLAG_FOOT_DOWN : FLAG_TOF_UP);
}
#endif

// ---------------------------------------------------------------------
// Output for each debug mode. "name:value" pairs work in the Serial Plotter.
const char *shoeTag() {
  if (PLAYER == 2) return FOOT == 'L' ? "L2" : "R2";
  return FOOT == 'L' ? "L" : "R";
}

void printAppLine() {
  // tag,state,spins,push,steps,stepMs,pitch,roll,peakG,yawDps,gyro,flags,event,events,pose,air10,move,distMm,liftMs,flip
  // tag is L, R, L2, or R2. push is the signed byte (PUSH_PER_G counts per g). yawDps is degrees per second.
  Serial.printf("%s,%u,%u,%d,%u,%u,%d,%d,%u,%d,%u,%u,%u,%u,%u,%u,%u,%u,%u,%u\n", shoeTag(),
                pkt.state, pkt.spins, pkt.push, pkt.steps, (unsigned)pkt.step10 * 10,
                pkt.pitch, pkt.roll, pkt.peakG, (int)pkt.yaw8 * YAW_PER_UNIT, pkt.gyro, pkt.flags,
                pkt.event, pkt.events, pkt.pose, pkt.air10, pkt.move, pkt.distMm, pkt.liftMs, pkt.flip);
}

void printDebug(uint32_t now) {
  switch (mode) {
    case MODE_APP: printAppLine(); break;
    case MODE_DIST:
      Serial.print(F("dist:"));     Serial.print(tof.ok && tof.valid ? tof.mm : 0);
      Serial.print(F(",liftMs:"));  Serial.print(rangeAir.clear ? rangeAir.airFor(now) : rangeAir.lastAirMs);
      Serial.print(F(",tofUp:"));   Serial.println(rangeAir.clear ? 1 : 0);
      break;
    case MODE_IMU:
      Serial.print(F("ax:"));    Serial.print(imu.ax, 2);
      Serial.print(F(",ay:"));   Serial.print(imu.ay, 2);
      Serial.print(F(",az:"));   Serial.print(imu.az, 2);
      Serial.print(F(",g:"));    Serial.print(imu.accelG(), 2);
      Serial.print(F(",gx:"));   Serial.print(imu.gx, 0);
      Serial.print(F(",gy:"));   Serial.print(imu.gy, 0);
      Serial.print(F(",gz:"));   Serial.print(imu.gz, 0);
      Serial.print(F(",yaw:"));  Serial.print(yawDps, 0);
      Serial.print(F(",found:"));Serial.println(imu.ok ? 1 : 0);
      break;
    case MODE_STEPS:
      Serial.print(F("dist:"));     Serial.print(tof.ok && tof.valid ? tof.mm : 0);
      Serial.print(F(",tofUp:"));   Serial.print(rangeAir.clear ? 1 : 0);
      Serial.print(F(",steps:"));   Serial.print(moves.steps);
      Serial.print(F(",stepMs:"));  Serial.print(moves.intervalMs);
      Serial.print(F(",avgMs:"));   Serial.println(moves.avgMs);
      break;
    case MODE_SPIN:
      Serial.print(F("yaw:"));      Serial.print(yawDps, 0);
      Serial.print(F(",angle:"));   Serial.print(spin.angle, 0);
      Serial.print(F(",pct:"));     Serial.print(spin.progressPct());
      Serial.print(F(",spins:"));   Serial.println(spin.spins);
      break;
    case MODE_STATE:
      Serial.print(F("state:"));    Serial.print(motion.state);
      Serial.print(F(",avgStepMs:"));Serial.print(moves.avgMs);
      Serial.print(F(",runBelow:"));Serial.print(RUN_STEP_MS);
      Serial.print(F(",stillInMs:"));Serial.print(motion.stillIn(now, steps));
      Serial.print(F(",spinPct:")); Serial.print(spin.progressPct());
      Serial.print(F("  "));        Serial.println(stateName(motion.state));
      break;
    case MODE_BLE:
      if (now - lastSlow < 1000) break;
      lastSlow = now;
      Serial.print(F("# bluetooth ")); Serial.print(bleName());
      Serial.print(connected ? F(": connected") : advertising() ? F(": advertising, waiting for the laptop") : F(": NOT advertising"));
      Serial.print(F("  address ")); Serial.print(BLEDevice::getAddress().toString().c_str());
      Serial.print(F("  power ")); Serial.print(txPowerDbm()); Serial.print(F(" dBm"));
      Serial.print(F("  sent:")); Serial.print(notifications);
      Serial.print(F("  state=")); Serial.println(stateName(pkt.state));
      break;
    case MODE_MOVES:
      Serial.print(F("pitch:"));    Serial.print(pose.pitch, 0);
      Serial.print(F(",roll:"));    Serial.print(pose.roll, 0);
      Serial.print(F(",flip:"));    Serial.print(pose.flip, 0);
      Serial.print(F(",side:"));    Serial.print(sideG, 2);
      Serial.print(F(",pitchRate:"));Serial.print(pose.pitchRate, 0);
      Serial.print(F(",g10:"));     Serial.print(imu.accelG() * 10, 0);
      Serial.print(F(",gyro:"));    Serial.print(imu.gyroDps(), 0);
      Serial.print(F(",push100:")); Serial.print(events.push * 100, 0);
      Serial.print(F(",airMs:"));   Serial.print(air.lastAirMs);
      Serial.print(F(",inAir:"));   Serial.print(air.airborne ? 1 : 0);
      Serial.print(F(",dist:"));    Serial.print(tof.ok && tof.valid ? tof.mm : 0);
      Serial.print(F(",liftMs:"));  Serial.print(rangeAir.clear ? rangeAir.airFor(now) : rangeAir.lastAirMs);
      Serial.print(F(",tofUp:"));   Serial.print(rangeAir.clear ? 1 : 0);
      Serial.print(F(",move:"));    Serial.print(moves.move);
      Serial.print(F("  "));        Serial.print(poseName(pose.pose));
      Serial.print(' ');            Serial.println(moveName(moves.move));
      break;
  }
}

void printEvents() {
  if (steps.stepped && mode == MODE_STEPS) {
    Serial.print(F("# step ")); Serial.print(steps.count);
    Serial.print(F(" (")); Serial.print(steps.intervalMs); Serial.println(F(" ms)"));
  }
  bool showEvents = mode == MODE_APP || mode == MODE_SPIN || mode == MODE_STATE || mode == MODE_MOVES;
  if (spin.spun && showEvents) {
    Serial.print(F("# ")); Serial.print(FOOT);
    Serial.print(F(" SPIN #")); Serial.println(spin.spins);
  }
  bool showMoves = mode == MODE_APP || mode == MODE_STATE || mode == MODE_MOVES;
  if (events.fired && showMoves) {
    Serial.print(F("# ")); Serial.print(FOOT); Serial.print(' ');
    Serial.print(eventName(events.last));
    Serial.print(F(" (")); Serial.print(events.info, 1); Serial.println(')');
  }
  if (pose.pose != lastPose) {
    if (showMoves && lastPose != 0xFF) {
      Serial.print(F("# ")); Serial.print(FOOT);
      Serial.print(F(" pose ")); Serial.print(poseName(pose.pose));
      Serial.print(F(" (pitch ")); Serial.print(pose.pitch, 0);
      Serial.print(F(", roll ")); Serial.print(pose.roll, 0); Serial.println(')');
    }
    lastPose = pose.pose;
  }
  if (air.landed && mode == MODE_MOVES) {
    Serial.print(F("# ")); Serial.print(FOOT);
    Serial.print(F(" landed after ")); Serial.print(air.lastAirMs); Serial.println(F(" ms in the air (accelerometer)"));
  }
  if (rangeAir.landed && mode == MODE_MOVES) {
    Serial.print(F("# ")); Serial.print(FOOT);
    Serial.print(F(" laser: back on the floor after ")); Serial.print(rangeAir.lastAirMs); Serial.println(F(" ms"));
  }
  if (moves.move != lastMove) {
    if (mode == MODE_MOVES && lastMove != 0xFF) {
      Serial.print(F("# ")); Serial.print(FOOT);
      Serial.print(' '); Serial.println(moveName(moves.move));
    }
    lastMove = moves.move;
  }
  if (motion.state != lastState) {
    if (showEvents) {
      Serial.print(F("# ")); Serial.print(FOOT);
      Serial.print(F(" state ")); Serial.println(stateName(motion.state));
    }
    lastState = motion.state;
  }
}

// ---------------------------------------------------------------------
void setup() {
  Serial.begin(115200);
  Serial.setTxTimeoutMs(0);   // never wait on USB: with no Serial Monitor open, printing would stall
#if USE_TOF && !DEMO_MODE
  pinMode(TOF_XSHUT, OUTPUT);          // hold the VL53L1X in reset until the bus is up
  digitalWrite(TOF_XSHUT, LOW);
#endif
#if (USE_IMU || USE_TOF) && !DEMO_MODE
  Wire.begin(SDA_PIN, SCL_PIN);
  Wire.setClock(100000);               // same clock the gyro already used
  Wire.setTimeOut(100);                // the distance sensor holds the clock; a short wait drops the reading
#endif
#if USE_IMU && !DEMO_MODE
  imu.begin();
#endif
#if USE_TOF && !DEMO_MODE
  tof.begin(TOF_XSHUT, TOF_ADDR);
#endif
  startBluetooth();
  delay(300);
  Serial.print(F("# Sound Effect Shoes, XIAO foot ")); Serial.println(FOOT);
  calibrateGyro();
  printHelp();
  lastSample = millis();
}

void loop() {
  handleSerial();

  uint32_t now = millis();
  keepAdvertising(now);
  if (now - lastSample < 1000 / SAMPLE_HZ) return;
  float dt = (now - lastSample) / 1000.0f;
  lastSample = now;

#if DEMO_MODE
  makeDemoPacket(now);
#else
  readSensors(now, dt);
  printEvents();
#endif

  if (now - lastSend >= 1000 / SEND_HZ) {
    lastSend = now;
#if !DEMO_MODE
    fillPacket(now);
#endif
    sendBluetooth();
    if (Serial.availableForWrite() >= 64) printDebug(now);   // skip if nobody is reading USB
  }
}
