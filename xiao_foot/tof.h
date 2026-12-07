#pragma once
// VL53L1X time-of-flight distance sensor, read with plain Wire calls.
// Wiring: VIN -> + rail (3.3 V), GND -> - rail, SDA -> XIAO D4, SCL -> XIAO D5
// (the same two wires as the MPU-6050), XSHUT -> XIAO D3. GPIO1 stays unconnected.
// Address 0x29. Leave the TCS34725 off this bus: it is also 0x29 and cannot move.
// Wire.begin() is called in xiao_foot.ino before begin().
//
// The init sequence and the ranging math are the long-distance, low-power-auto
// setup from ST's VL53L1X API (BSD-3-Clause, Copyright (c) 2017 STMicroelectronics),
// via the Pololu VL53L1X library (Copyright (c) 2018-2022 Pololu Corporation).
// https://www.pololu.com/product/3415
#include <Arduino.h>
#include <Wire.h>

class Vl53l1x {
public:
  bool ok = false;          // init succeeded and the sensor is ranging
  bool valid = false;       // the latest reading is a real distance
  uint16_t mm = 0;          // last good distance, millimetres. 0 when valid is false

  // Pulse XSHUT, check the chip id, load the long-range config, start ranging.
  // periodMs is how often a new measurement is started (the budget below is 50 ms).
  bool begin(uint8_t xshutPin, uint8_t i2cAddr = 0x29) {
    xshut = xshutPin;
    addr = i2cAddr;
    ok = false;
    valid = false;
    mm = 0;
    calibrated = false;
    pinMode(xshut, OUTPUT);
    digitalWrite(xshut, LOW);
    delay(10);
    digitalWrite(xshut, HIGH);
    delay(10);          // the sensor can take about 1.2 ms to boot after XSHUT rises
    if (readReg16(0x010F) != 0xEACC) return false;   // model id + module type

    writeReg(0x0000, 0x00);          // soft reset
    delayMicroseconds(100);
    writeReg(0x0000, 0x01);
    delay(1);
    if (!waitBoot()) return false;

    // I/O at 2.8 V so the 3.3 V bus can talk to the sensor (it wakes in 1.8 V mode).
    writeReg(0x002E, readReg(0x002E) | 0x01);
    fastOsc = readReg16(0x0006);
    oscCal = readReg16(0x00DE);
    if (lastStatus != 0 || fastOsc == 0) return false;

    writeStaticConfig();
    writeLongDistanceMode();
    if (!setBudget(50000)) return false;
    // The API applies this once ranging starts. Assumes MM1 and MM2 are off.
    writeReg16(0x001E, readReg16(0x0022) * 4);

    startContinuous(50);
    ok = lastStatus == 0;
    return ok;
  }

  // Read one finished measurement, if the sensor has one. Does not wait.
  void poll(uint32_t now) {
    if (!ok) { valid = false; return; }
    // GPIO__TIO_HV_STATUS bit 0 is low when a measurement is ready.
    if (readReg(0x0031) & 0x01) {
      if (lastStatus != 0) { softFail(); return; }
      misses = 0;
      if (lastGoodMs && now - lastGoodMs > 300) valid = false;
      return;
    }
    if (lastStatus != 0) { softFail(); return; }
    readResult();
    if (lastStatus != 0) { softFail(); return; }
    misses = 0;
    if (rangeValid) { mm = rangeMm; valid = true; lastGoodMs = now; }
    else { valid = false; mm = 0; lastGoodMs = now; }
  }

private:
  uint8_t xshut = 0, addr = 0x29, lastStatus = 0, misses = 0;
  uint8_t savedVhvInit = 0, savedVhvTimeout = 0;
  uint16_t fastOsc = 0, oscCal = 0;
  uint16_t rangeMm = 0;
  bool rangeValid = false;
  bool calibrated = false;
  uint32_t lastGoodMs = 0;
  // Result block starting at RESULT__RANGE_STATUS (0x0089), 17 bytes.
  uint8_t rangeStatus = 0, streamCount = 0;
  uint16_t spadCount = 0, ambient = 0, rawMm = 0, peak = 0;

  static const uint32_t TimingGuard = 4528;
  static const uint16_t TargetRate = 0x0A00;

  // A few missed reads are a bus glitch. Only give up after they pile up,
  // so one bad sample does not take the distance sensor offline.
  void softFail() {
    if (++misses < 25) return;
    ok = false;
    valid = false;
    misses = 0;
  }

  bool waitBoot() {
    uint32_t start = millis();
    while (millis() - start < 150) {
      uint8_t s = readReg(0x00E5);
      if (lastStatus == 0 && (s & 0x01)) return true;
      delay(2);
    }
    return false;
  }

  void writeStaticConfig() {
    writeReg16(0x0024, TargetRate);
    writeReg(0x0031, 0x02);
    writeReg(0x0036, 8);
    writeReg(0x0037, 16);
    writeReg(0x0039, 0x01);
    writeReg(0x003E, 0xFF);
    writeReg(0x003F, 0);
    writeReg(0x0040, 2);
    writeReg16(0x0050, 0x0000);
    writeReg16(0x0052, 0x0000);
    writeReg(0x0057, 0x38);
    writeReg16(0x0064, 360);
    writeReg16(0x0066, 192);
    writeReg(0x0071, 0x01);
    writeReg(0x007C, 0x01);
    writeReg(0x007E, 2);
    writeReg(0x0082, 0x00);
    writeReg(0x0077, 1);
    writeReg(0x0081, 0x8B);          // VHV, PHASECAL, DSS1, RANGE
    writeReg16(0x0054, 200 << 8);
    writeReg(0x004F, 2);             // requested effective SPADs
  }

  void writeLongDistanceMode() {
    writeReg(0x0060, 0x0F);          // VCSEL period A
    writeReg(0x0063, 0x0D);          // VCSEL period B
    writeReg(0x0069, 0xB8);          // valid phase high
    writeReg(0x0078, 0x0F);          // WOI SD0
    writeReg(0x0079, 0x0D);          // WOI SD1
    writeReg(0x007A, 14);
    writeReg(0x007B, 14);
  }

  bool setBudget(uint32_t budgetUs) {
    if (budgetUs <= TimingGuard) return false;
    uint32_t rangeUs = budgetUs - TimingGuard;
    if (rangeUs > 1100000) return false;
    rangeUs /= 2;
    uint32_t macroA = macroPeriod(readReg(0x0060));
    uint32_t phase = usToMclks(1000, macroA);
    if (phase > 0xFF) phase = 0xFF;
    writeReg(0x004B, (uint8_t)phase);
    writeReg16(0x005A, encodeTimeout(usToMclks(1, macroA)));
    writeReg16(0x005E, encodeTimeout(usToMclks(rangeUs, macroA)));
    uint32_t macroB = macroPeriod(readReg(0x0063));
    writeReg16(0x005C, encodeTimeout(usToMclks(1, macroB)));
    writeReg16(0x0061, encodeTimeout(usToMclks(rangeUs, macroB)));
    return lastStatus == 0;
  }

  void startContinuous(uint32_t periodMs) {
    writeReg32(0x006C, periodMs * oscCal);
    writeReg(0x0086, 0x01);          // clear interrupt
    writeReg(0x0087, 0x40);          // timed ranging
  }

  void readResult() {
    Wire.beginTransmission(addr);
    Wire.write((uint8_t)0x00);
    Wire.write((uint8_t)0x89);
    lastStatus = Wire.endTransmission();
    if (lastStatus != 0 || Wire.requestFrom((uint8_t)addr, (uint8_t)17) != 17) {
      lastStatus = 1; rangeValid = false; return;
    }
    rangeStatus = Wire.read();
    Wire.read();                     // report status, unused
    streamCount = Wire.read();
    spadCount = ((uint16_t)Wire.read() << 8) | Wire.read();
    Wire.read(); Wire.read();        // peak rate, unused
    ambient = ((uint16_t)Wire.read() << 8) | Wire.read();
    Wire.read(); Wire.read();        // sigma, unused
    Wire.read(); Wire.read();        // phase, unused
    rawMm = ((uint16_t)Wire.read() << 8) | Wire.read();
    peak = ((uint16_t)Wire.read() << 8) | Wire.read();

    if (!calibrated) { manualCalibration(); calibrated = true; }
    updateDss();

    rangeMm = (uint16_t)(((uint32_t)rawMm * 2011 + 0x0400) / 0x0800);
    // Raw status 9 is "range complete". 8 is clipped to the minimum, still a distance.
    // streamCount 0 on the first result has no wrap check; the distance is still usable.
    rangeValid = rangeStatus == 9 || rangeStatus == 8;

    writeReg(0x0086, 0x01);          // clear the interrupt so the next one can complete
  }

  void manualCalibration() {
    savedVhvInit = readReg(0x000B);
    savedVhvTimeout = readReg(0x0008);
    writeReg(0x000B, savedVhvInit & 0x7F);
    writeReg(0x0008, (savedVhvTimeout & 0x03) + (3 << 2));
    writeReg(0x004D, 0x01);
    writeReg(0x0047, readReg(0x00D8));
  }

  void updateDss() {
    if (spadCount != 0) {
      uint32_t total = (uint32_t)peak + ambient;
      if (total > 0xFFFF) total = 0xFFFF;
      total <<= 16;
      total /= spadCount;
      if (total != 0) {
        uint32_t need = ((uint32_t)TargetRate << 16) / total;
        if (need > 0xFFFF) need = 0xFFFF;
        writeReg16(0x0054, (uint16_t)need);
        return;
      }
    }
    writeReg16(0x0054, 0x8000);
  }

  uint32_t macroPeriod(uint8_t vcselPeriod) {
    uint32_t pll = ((uint32_t)0x01 << 30) / fastOsc;
    uint8_t pclks = (vcselPeriod + 1) << 1;
    uint32_t macro = (uint32_t)2304 * pll;
    macro >>= 6;
    macro *= pclks;
    macro >>= 6;
    return macro;
  }

  static uint32_t usToMclks(uint32_t timeoutUs, uint32_t macroUs) {
    if (macroUs == 0) return 0;
    return (((uint32_t)timeoutUs << 12) + (macroUs >> 1)) / macroUs;
  }

  static uint16_t encodeTimeout(uint32_t mclks) {
    if (mclks == 0) return 0;
    uint32_t ls = mclks - 1;
    uint16_t ms = 0;
    while ((ls & 0xFFFFFF00) > 0) { ls >>= 1; ms++; }
    return (ms << 8) | (ls & 0xFF);
  }

  void writeReg(uint16_t reg, uint8_t val) {
    Wire.beginTransmission(addr);
    Wire.write((uint8_t)(reg >> 8));
    Wire.write((uint8_t)reg);
    Wire.write(val);
    lastStatus = Wire.endTransmission();
  }
  void writeReg16(uint16_t reg, uint16_t val) {
    Wire.beginTransmission(addr);
    Wire.write((uint8_t)(reg >> 8));
    Wire.write((uint8_t)reg);
    Wire.write((uint8_t)(val >> 8));
    Wire.write((uint8_t)val);
    lastStatus = Wire.endTransmission();
  }
  void writeReg32(uint16_t reg, uint32_t val) {
    Wire.beginTransmission(addr);
    Wire.write((uint8_t)(reg >> 8));
    Wire.write((uint8_t)reg);
    Wire.write((uint8_t)(val >> 24));
    Wire.write((uint8_t)(val >> 16));
    Wire.write((uint8_t)(val >> 8));
    Wire.write((uint8_t)val);
    lastStatus = Wire.endTransmission();
  }
  uint8_t readReg(uint16_t reg) {
    Wire.beginTransmission(addr);
    Wire.write((uint8_t)(reg >> 8));
    Wire.write((uint8_t)reg);
    lastStatus = Wire.endTransmission();
    if (lastStatus != 0 || Wire.requestFrom((uint8_t)addr, (uint8_t)1) != 1) { lastStatus = 1; return 0; }
    return Wire.read();
  }
  uint16_t readReg16(uint16_t reg) {
    Wire.beginTransmission(addr);
    Wire.write((uint8_t)(reg >> 8));
    Wire.write((uint8_t)reg);
    lastStatus = Wire.endTransmission();
    if (lastStatus != 0 || Wire.requestFrom((uint8_t)addr, (uint8_t)2) != 2) { lastStatus = 1; return 0; }
    uint16_t hi = Wire.read();
    return (hi << 8) | Wire.read();
  }
};
