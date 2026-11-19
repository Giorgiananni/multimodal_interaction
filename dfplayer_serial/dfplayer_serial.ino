// DFPlayer Mini on an Arduino Uno, controlled by text commands over USB serial (9600 baud).
// The website sends these through the MQTT -> serial bridge in frontend/server/serial-bridge.js,
// but you can also type them in the Serial Monitor (line ending: Newline).
//
// Commands (one per line):
//   play <n>   play track n from the SD card (a bare number "3" works too)
//   loop <n>   repeat track n until stop. Needs "alive" at least every 1.5 s, otherwise it stops by
//              itself (failsafe for a lost "stop", e.g. the browser tab closed mid-stroke)
//   alive      heartbeat while looping (no reply)
//   stop | pause | resume | next | prev
//   vol <0-30> set the volume
//
// Replies (one per line), read by the bridge:
//   ready          DFPlayer initialised, accepting commands
//   ok <command>   command executed
//   done <n>       track n finished
//   err <reason>   bad command or DFPlayer problem (at startup it keeps retrying until the DFPlayer answers)
//
// Wiring as in dfplayer_example.ino: DFPlayer TX -> pin 10, DFPlayer RX -> pin 11 (via 1k resistor).
//
// Why 9600 baud to the PC: SoftwareSerial (the DFPlayer link) blocks interrupts for ~1 ms per byte.
// At 115200 the PC's characters arrive faster than that and get dropped ("stop" arrives as "st").

#include "Arduino.h"
#include "DFRobotDFPlayerMini.h"
#include <SoftwareSerial.h>

SoftwareSerial softSerial(/*rx =*/10, /*tx =*/11);
DFRobotDFPlayerMini player;

const uint8_t DEFAULT_VOLUME = 20;   // 0-30
const unsigned long PC_BAUD = 9600;  // must match baudRate in frontend/serial-bridge.js
const unsigned long LOOP_TIMEOUT_MS = 1500;

bool looping = false;
unsigned long lastAlive = 0;

char line[32];
uint8_t lineLen = 0;

void setup() {
  softSerial.begin(9600);
  Serial.begin(PC_BAUD);

  // The DFPlayer can be slow to wake up after power-on, so keep trying instead of giving up.
  while (!player.begin(softSerial, /*isACK =*/true, /*doReset =*/true)) {
    Serial.println(F("err dfplayer not found (check wiring and SD card), retrying"));
    delay(2000);
  }
  player.volume(DEFAULT_VOLUME);
  Serial.println(F("ready"));
}

void loop() {
  // Collect characters until newline, then run the command.
  while (Serial.available() > 0) {
    char c = Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      line[lineLen] = '\0';
      if (lineLen > 0) runCommand(line);
      lineLen = 0;
    } else if (lineLen < sizeof(line) - 1) {
      line[lineLen++] = tolower(c);
    }
  }

  if (looping && millis() - lastAlive > LOOP_TIMEOUT_MS) {
    player.stop();
    looping = false;
    Serial.println(F("err heartbeat lost, stopped loop"));
  }

  if (player.available()) reportPlayer(player.readType(), player.read());
}

// Returns the number after the first space, or -1 if there is none.
int argument(const char* cmd) {
  const char* space = strchr(cmd, ' ');
  return space ? atoi(space + 1) : -1;
}

bool startsWith(const char* cmd, const char* word) {
  size_t n = strlen(word);
  return strncmp(cmd, word, n) == 0 && (cmd[n] == '\0' || cmd[n] == ' ');
}

void runCommand(const char* cmd) {
  if (startsWith(cmd, "alive")) { lastAlive = millis(); return; }   // heartbeat: no reply, keeps the line quiet

  if (startsWith(cmd, "loop")) {
    int n = argument(cmd);
    if (n < 1) { Serial.println(F("err track must be 1 or higher")); return; }
    player.loop(n);
    looping = true;
    lastAlive = millis();
    Serial.print(F("ok "));
    Serial.println(cmd);
    return;
  }
  if (!startsWith(cmd, "vol")) looping = false;   // play/stop/pause/... end loop mode, volume changes don't

  int track = -1;
  if (isdigit(cmd[0])) track = atoi(cmd);
  else if (startsWith(cmd, "play")) track = argument(cmd);

  if (track >= 0) {
    if (track < 1) { Serial.println(F("err track must be 1 or higher")); return; }
    player.play(track);
  } else if (startsWith(cmd, "stop")) {
    player.stop();
  } else if (startsWith(cmd, "pause")) {
    player.pause();
  } else if (startsWith(cmd, "resume")) {
    player.start();
  } else if (startsWith(cmd, "next")) {
    player.next();
  } else if (startsWith(cmd, "prev")) {
    player.previous();
  } else if (startsWith(cmd, "vol")) {
    int v = argument(cmd);
    if (v < 0 || v > 30) { Serial.println(F("err volume must be 0-30")); return; }
    player.volume(v);
  } else {
    Serial.print(F("err unknown command: "));
    Serial.println(cmd);
    return;
  }
  Serial.print(F("ok "));
  Serial.println(cmd);
}

void reportPlayer(uint8_t type, int value) {
  switch (type) {
    case DFPlayerPlayFinished:
      Serial.print(F("done "));
      Serial.println(value);
      break;
    case DFPlayerCardRemoved:
      Serial.println(F("err sd card removed"));
      break;
    case DFPlayerError:
      Serial.print(F("err dfplayer "));
      switch (value) {
        case Busy:             Serial.println(F("card not found")); break;
        case Sleeping:         Serial.println(F("sleeping")); break;
        case SerialWrongStack: Serial.println(F("wrong stack")); break;
        case CheckSumNotMatch: Serial.println(F("checksum mismatch")); break;
        case FileIndexOut:     Serial.println(F("track number out of range")); break;
        case FileMismatch:     Serial.println(F("file not found")); break;
        default:               Serial.println(value); break;
      }
      break;
    default:
      break;
  }
}
