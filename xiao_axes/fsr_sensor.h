#pragma once
// Pressure sensor (FSR). The ball and the heel use the same tab and the same circuit.
// Wiring: one leg -> + rail (3.3 V), other leg -> the pin, 10k resistor from that pin -> - rail.
// Ball is D0 (FSR_PIN). Heel is D1 (HEEL_PIN).
#include <Arduino.h>
#include "config.h"

class FsrSensor {
public:
  uint16_t value = 0;   // 0..4095, higher = more pressure

  FsrSensor(uint8_t pin = FSR_PIN) : pin(pin) {}

  void begin() { analogReadResolution(12); }

  uint16_t read() {
    uint32_t sum = 0;
    for (int i = 0; i < 4; i++) sum += analogRead(pin);
    value = (uint16_t)(sum / 4);
    return value;
  }

private:
  uint8_t pin;
};
