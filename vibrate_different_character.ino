//open the serial monitor with set 115200baud 

#include <M5Unified.h>

//vibration function (to create patterns) 
// parameters: motor strenght, vibration duration, pause after (default=0)
void pulse(uint8_t strength, uint16_t onMs, uint16_t offMs = 0) {
  M5.Power.setVibration(strength);
  delay(onMs);
  M5.Power.setVibration(0);
  delay(offMs);
}

void setup(void) {
  auto cfg = M5.config();
  M5.begin(cfg);
  Serial.begin(115200);   // must match the baud rate in the Serial Monitor to insert the character to trigger vibration

  M5.Display.setTextDatum(middle_center);
  M5.Display.setTextFont(&fonts::Orbitron_Light_24);
  M5.Display.drawString("Send v, b, c, r", M5.Display.width() / 2, M5.Display.height() / 2);
}


void loop() {
  if (Serial.available() > 0) {
    char c = Serial.read();

    switch (c) {
      case 'v':                       // one long buzz
        pulse(200, 500);
        break;

      case 'b':                       // double short tap
        pulse(200, 100, 100);
        pulse(200, 100);
        break;

      case 't':                       // triple quick tap
        pulse(255, 80, 80);
        pulse(255, 80, 80);
        pulse(255, 80);
        break;

      case 'r':                       // ramp up: weak -> strong
        for (int s = 60; s <= 255; s += 40) {
          pulse(s, 120);
        }
        break;

      default:                        // ignore other chars 
        break;
    }
  }
}
