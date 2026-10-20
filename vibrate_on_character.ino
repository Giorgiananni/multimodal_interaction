//opening the serial monitor with set 115200baud typing "v" and pressing enter the M5Core2 vibrates

#include <M5Unified.h>

void setup(void) {
  auto cfg = M5.config();
  M5.begin(cfg);
  Serial.begin(115200);   // must match the baud rate in the Serial Monitor to insert the character to trigger vibration

  M5.Display.setTextDatum(middle_center);
  M5.Display.setTextFont(&fonts::Orbitron_Light_24);
  M5.Display.drawString("Send 'v'", M5.Display.width() / 2, M5.Display.height() / 2);
}

void loop() {
  if (Serial.available() > 0) {      // if the character arrived read it
    char c = Serial.read();          

    if (c == 'v') {
      M5.Power.setVibration(200);    // motor on (0-255)
      delay(500);                   // keep vibrating 
      M5.Power.setVibration(0);      // motor off
    }
  }


}
