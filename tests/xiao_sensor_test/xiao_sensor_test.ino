/*
  XIAO-only sensor test (no Minima).

  Board: XIAO_ESP32C6.  Tools > USB CDC On Boot: Enabled.
  Serial Monitor: 115200 baud.

  Wiring, all on 3.3 V, nothing on the 5V pin:
    ball FSR on D0, 10k to GND
    heel FSR on D1, 10k to GND (the two tabs are identical)
    MPU-6050 and VL53L1X share D4 SDA / D5 SCL
    VL53L1X VIN 3.3 V, GND, XSHUT D3, GPIO1 unconnected, address 0x29
    Leave the TCS34725 unplugged. It is also address 0x29.

  Every 10 seconds (or when you type c and press Enter) it prints a CHECK block:
    I2C bus     which devices answer on D4 (SDA) / D5 (SCL)
    GYRO        MPU-6050 at 0x68: identity, and about 1 g while the shoe sits still
    DISTANCE    VL53L1X at 0x29: chip id, and a distance in millimetres
    BALL        FSR on D0: needs to see "released" and "pressed" once to pass
    HEEL        FSR on D1: the same check
  In between, a live line twice a second: ball, heel, distance, tilt and spin.
*/
#include <Wire.h>
#include "../../xiao_foot/tof.h"

const uint8_t FSR_PIN = D0;
const uint8_t HEEL_PIN = D1;
const uint8_t SDA_PIN = D4;
const uint8_t SCL_PIN = D5;
const uint8_t GYRO_ADDR = 0x68;
const uint8_t TOF_ADDR_TEST = 0x29;

const uint16_t FSR_RELEASED_MAX = 200;    // below this = foot off the sensor
const uint16_t FSR_PRESSED_MIN = 1000;    // above this = a real press

uint16_t fsrMin = 4095, fsrMax = 0, heelMin = 4095, heelMax = 0;
bool gyroReady = false;
Vl53l1x distance;
unsigned long lastLine = 0, lastCheck = 0;

bool answers(uint8_t addr) {
  Wire.beginTransmission(addr);
  return Wire.endTransmission() == 0;
}

uint8_t readReg(uint8_t addr, uint8_t reg) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return 0xFF;
  if (Wire.requestFrom(addr, (uint8_t)1) != 1) return 0xFF;
  return Wire.read();
}

void writeReg(uint8_t addr, uint8_t reg, uint8_t val) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  Wire.write(val);
  Wire.endTransmission();
}

int scan(bool print) {
  int n = 0;
  for (uint8_t a = 1; a < 127; a++) {
    if (!answers(a)) continue;
    n++;
    if (print) {
      Serial.print(" 0x"); if (a < 16) Serial.print('0'); Serial.print(a, HEX);
      if (a == GYRO_ADDR) Serial.print(" (gyro)");
      else if (a == 0x69) Serial.print(" (gyro with AD0 high)");
      else if (a == TOF_ADDR_TEST) Serial.print(" (distance sensor, or a TCS34725 that must stay unplugged)");
    }
  }
  return n;
}

void startGyro() {
  writeReg(GYRO_ADDR, 0x6B, 0x00);   // wake up
  delay(50);
  writeReg(GYRO_ADDR, 0x1A, 0x03);   // ~44 Hz filter
  writeReg(GYRO_ADDR, 0x1B, 0x18);   // +/-2000 deg/s
  writeReg(GYRO_ADDR, 0x1C, 0x10);   // +/-8 g
  gyroReady = true;
}

// accel in g, gyro in deg/s. false = no answer
bool readGyro(float &ax, float &ay, float &az, float &gx, float &gy, float &gz) {
  Wire.beginTransmission(GYRO_ADDR);
  Wire.write(0x3B);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(GYRO_ADDR, (uint8_t)14) != 14) return false;
  int16_t v[7];
  for (int i = 0; i < 7; i++) { uint8_t hi = Wire.read(), lo = Wire.read(); v[i] = (int16_t)((hi << 8) | lo); }
  ax = v[0] / 4096.0f; ay = v[1] / 4096.0f; az = v[2] / 4096.0f;
  gx = v[4] / 16.4f; gy = v[5] / 16.4f; gz = v[6] / 16.4f;
  return true;
}

uint16_t readPin(uint8_t pin) {
  uint32_t sum = 0;
  for (int i = 0; i < 4; i++) sum += analogRead(pin);
  return sum / 4;
}

void result(const char *name, bool pass, const String &detail) {
  Serial.print(pass ? "  PASS  " : "  FAIL  ");
  Serial.print(name);
  Serial.print("  ");
  Serial.println(detail);
}

void checkPressure(const char *name, uint16_t now, uint16_t lo, uint16_t hi, const char *pinName) {
  bool sawReleased = lo <= FSR_RELEASED_MAX, sawPressed = hi >= FSR_PRESSED_MIN;
  String d = "now " + String(now) + " (lowest " + String(lo) + ", highest " + String(hi) + "). ";
  if (lo >= 4000) d += String("Always at the top: the 10k resistor to the - rail is missing, or ") + pinName + " touches 3.3V directly.";
  else if (!sawPressed) d += String("Press this tab hard with your thumb to pass. If the number never rises, check its wires and ") + pinName + ".";
  else if (!sawReleased) d += "Let go of this tab to pass.";
  else d += "Released and pressed both seen.";
  result(name, sawReleased && sawPressed && lo < 4000, d);
}

void check() {
  Serial.println();
  Serial.println("==================== CHECK ====================");

  // I2C bus
  Serial.print("  I2C devices found:");
  int n = scan(true);
  if (n == 0) {
    Serial.println(" none");
    // try the wires the other way round to spot a swap
    Wire.end(); Wire.begin(SCL_PIN, SDA_PIN);
    int swapped = scan(false);
    Wire.end(); Wire.begin(SDA_PIN, SCL_PIN); Wire.setClock(100000);
    if (swapped) result("I2C bus", false, "SDA and SCL are SWAPPED. Gyro SDA must go to D4 and SCL to D5.");
    else result("I2C bus", false, "nothing answers. Check gyro VCC -> + rail (3.3V), GND -> - rail, SDA -> D4, SCL -> D5.");
  } else {
    Serial.println();
    result("I2C bus", true, String(n) + " device(s) answer on D4/D5");
  }

  // Gyro
  if (answers(GYRO_ADDR)) {
    if (!gyroReady) startGyro();
    uint8_t who = readReg(GYRO_ADDR, 0x75);
    float ax, ay, az, gx, gy, gz;
    if (readGyro(ax, ay, az, gx, gy, gz)) {
      float g = sqrtf(ax * ax + ay * ay + az * az);
      String id = "id 0x" + String(who, HEX) + (who == 0x68 ? " (MPU-6050)" : " (a compatible clone, fine)");
      result("GYRO    ", g > 0.8f && g < 1.2f,
             id + ", gravity " + String(g, 2) + " g" + (g > 0.8f && g < 1.2f ? " (good: should be about 1.00 when still)" : " (should be about 1.00 while still: keep the shoe still and re-check)"));
    } else {
      result("GYRO    ", false, "answers but readings fail. Push the SDA/SCL wires in firmly.");
    }
  } else if (answers(0x69)) {
    result("GYRO    ", false, "found at 0x69: its AD0 pin is connected. Leave AD0 empty.");
  } else {
    gyroReady = false;
    result("GYRO    ", false, "not found at 0x68. Check its VCC, GND, SDA (D4) and SCL (D5) wires.");
  }

  // Distance sensor. The TCS34725 must stay unplugged: it uses this same address.
  if (!distance.ok) distance.begin(D3, TOF_ADDR_TEST);
  if (distance.ok) {
    distance.poll(millis());
    String detail = distance.valid
      ? "VL53L1X found at 0x29, " + String(distance.mm) + " mm (aim it and the number should change)"
      : "VL53L1X found at 0x29, no target yet (aim it at something 4 cm to 4 m away)";
    result("DISTANCE", true, detail);
  } else if (answers(TOF_ADDR_TEST)) {
    result("DISTANCE", false, "something is at 0x29 but it is not a VL53L1X. Unplug the TCS34725 color sensor; it uses this address and cannot move.");
  } else {
    result("DISTANCE", false, "VL53L1X not found at 0x29. Check VIN -> 3.3V, GND, SDA -> D4, SCL -> D5, XSHUT -> D3. GPIO1 stays empty.");
  }

  // Ball and heel. Same tab, same 10k-to-GND circuit, different pin.
  checkPressure("BALL    ", readPin(FSR_PIN), fsrMin, fsrMax, "D0");
  checkPressure("HEEL    ", readPin(HEEL_PIN), heelMin, heelMax, "D1");
  Serial.println("================================================");
  Serial.println("  Type c + Enter to check again. Live: ball, heel (0-4095) | distance mm | gravity g | spin deg/s");
  Serial.println();
}

void setup() {
  Serial.begin(115200);
  unsigned long t0 = millis();
  while (!Serial && millis() - t0 < 3000) delay(10);
  delay(300);
  Serial.println();
  Serial.println("# XIAO sensor test. Ball FSR D0, heel FSR D1, gyro + VL53L1X on D4/D5, XSHUT D3.");
  analogReadResolution(12);
  pinMode(FSR_PIN, INPUT);
  pinMode(HEEL_PIN, INPUT);
  Wire.begin(SDA_PIN, SCL_PIN);
  Wire.setClock(100000);
  distance.begin(D3, TOF_ADDR_TEST);
  delay(100);
  distance.poll(millis());
  fsrMin = fsrMax = readPin(FSR_PIN);
  heelMin = heelMax = readPin(HEEL_PIN);
  check();
  lastCheck = millis();
}

void loop() {
  uint16_t f = readPin(FSR_PIN);
  uint16_t h = readPin(HEEL_PIN);
  if (f < fsrMin) fsrMin = f;
  if (f > fsrMax) fsrMax = f;
  if (h < heelMin) heelMin = h;
  if (h > heelMax) heelMax = h;
  distance.poll(millis());

  while (Serial.available()) {
    char c = Serial.read();
    if (c == 'c' || c == 'C') { check(); lastCheck = millis(); }
  }

  if (millis() - lastLine >= 500) {
    lastLine = millis();
    Serial.print("ball ");
    Serial.print(f);
    Serial.print(f >= FSR_PRESSED_MIN ? " (pressed) " : f <= FSR_RELEASED_MAX ? " (released)" : " (light)   ");
    Serial.print(" heel ");
    Serial.print(h);
    Serial.print(h >= FSR_PRESSED_MIN ? " (pressed)" : h <= FSR_RELEASED_MAX ? " (released)" : " (light)   ");
    Serial.print(" | distance ");
    if (distance.ok && distance.valid) { Serial.print(distance.mm); Serial.print(" mm"); }
    else Serial.print(distance.ok ? "no target" : "not found");
    float ax, ay, az, gx, gy, gz;
    if (gyroReady && readGyro(ax, ay, az, gx, gy, gz)) {
      Serial.print(" | gravity "); Serial.print(sqrtf(ax * ax + ay * ay + az * az), 2);
      Serial.print(" g  x "); Serial.print(ax, 2); Serial.print(" y "); Serial.print(ay, 2); Serial.print(" z "); Serial.print(az, 2);
      Serial.print(" | spin "); Serial.print(sqrtf(gx * gx + gy * gy + gz * gz), 0); Serial.println(" deg/s");
    } else {
      Serial.println(" | gyro: no answer");
    }
  }

  if (millis() - lastCheck >= 10000) { check(); lastCheck = millis(); }
  delay(20);
}
