/*
  Pressure sensor test (XIAO ESP32-C6, board XIAO_ESP32C6)
  The two tabs are identical.
  Ball: one leg -> + rail (3.3 V), other leg -> D0, 10k resistor from D0 -> - rail.
  Heel: one leg -> + rail (3.3 V), other leg -> D1, 10k resistor from D1 -> - rail.

  Open Serial Monitor or Serial Plotter at 115200.
  Expect: near 0 with nothing on it, climbing when you press, high when you stand on it.
  Stuck at 0: that tab's + rail leg or its pin wire is loose. Stuck near 4095: its resistor to GND is missing.
*/

void setup() {
  Serial.begin(115200);
  pinMode(D0, INPUT);
  pinMode(D1, INPUT);
  analogReadResolution(12);   // 0..4095
}

void loop() {
  static uint16_t lo = 4095, hi = 0, hlo = 4095, hhi = 0;
  uint16_t v = analogRead(D0), h = analogRead(D1);
  if (v < lo) lo = v;
  if (v > hi) hi = v;
  if (h < hlo) hlo = h;
  if (h > hhi) hhi = h;
  Serial.print("ball:"); Serial.print(v);
  Serial.print(",heel:"); Serial.print(h);
  Serial.print(",ballLowest:"); Serial.print(lo);
  Serial.print(",ballHighest:"); Serial.print(hi);
  Serial.print(",heelLowest:"); Serial.print(hlo);
  Serial.print(",heelHighest:"); Serial.println(hhi);
  delay(40);
}
