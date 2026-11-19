#include <M5Unified.h>
#include <WiFi.h>
#include <PubSubClient.h>

// ---- EDIT THESE ----
const char* WIFI_SSID = "LAPTOP-KJBGHL23 5905"; // the laptop's Windows mobile hotspot
const char* WIFI_PASS = "64mH803+";              // hotspot password
const char* MQTT_HOST = "192.168.137.1";         // the laptop's own address on its hotspot (Windows always uses this one)
const int   MQTT_PORT = 1883;
// --------------------

const char* DEVICE_ID = "core2-01";     // must match the dropdown value in index.html
String topicVibrate = String("vibration/") + DEVICE_ID + "/trigger";
String topicStatus  = String("vibration/") + DEVICE_ID + "/status"; 

WiFiClient wifiClient;
PubSubClient mqtt(wifiClient);

// Runs every time a message arrives on a subscribed topic
// ---- Vibration patterns ----
// steps = alternating ON, OFF, ON, OFF... durations in ms. 0 ends the pattern.

struct Pattern {
  const char* name;
  const char* label;     // text shown on screen
  uint16_t color;        // background color (RGB565)
  uint8_t intensity;
  uint16_t steps[8];
};

const Pattern PATTERNS[] = {
  {"empty",  "",              TFT_BLACK,     0,   {0}},
  {"short",  "hello", TFT_BLUE,    200, {150, 0}},
  {"long",   "listen to me",     TFT_GREEN,     200, {800, 0}},
  {"double", "psss",      TFT_ORANGE,    200, {120, 120, 120, 0}},
  {"triple", "hurry up",  TFT_YELLOW,    200, {120, 100, 120, 100, 120, 0}},
  {"strong", "URGENT",        TFT_RED,       255, {400, 0}},
};
const int N_PATTERNS = sizeof(PATTERNS) / sizeof(PATTERNS[0]);

// Non-blocking player state
const Pattern* activePattern = nullptr;
uint8_t stepIdx = 0;
uint32_t stepStart = 0;

//hold mode
const uint8_t  HOLD_INTENSITY = 220;
const uint16_t HOLD_MIN_MS    = 70;     // shorter presses are stretched so the motor actually spins up
const uint16_t HOLD_MAX_MS    = 3000;   // failsafe: stop if the "up" message is lost (WiFi drop)

bool     holdActive = false;
uint32_t holdStart  = 0;
uint32_t holdStopAt = 0;                // 0 = no pending stop

void stopHold() {
  M5.Power.setVibration(0);
  holdActive = false;
  holdStopAt = 0;
}

void updateHold() {
  if (!holdActive) return;
  uint32_t now = millis();
  if (holdStopAt && now >= holdStopAt) { stopHold(); return; }
  if (now - holdStart > HOLD_MAX_MS)   { stopHold(); return; }
}

void startPattern(const Pattern& p) {
  activePattern = &p;
  stepIdx = 0;
  stepStart = millis();
  M5.Power.setVibration(p.intensity);   // step 0 is always ON
}

// Call this from loop()
void updateVibration() {
  if (!activePattern) return;
  if (millis() - stepStart < activePattern->steps[stepIdx]) return;

  stepIdx++;
  stepStart = millis();

  if (stepIdx >= 8 || activePattern->steps[stepIdx] == 0) {
    M5.Power.setVibration(0);
    activePattern = nullptr;
    return;
  }
  // even index = ON, odd index = OFF
  M5.Power.setVibration(stepIdx % 2 == 0 ? activePattern->intensity : 0);
}

// ---- Screen ----
const uint32_t SCREEN_HOLD_MS = 3000;   // how long the alert stays up
uint32_t screenShownAt = 0;
bool alertShowing = false;

void drawIdle() {
  M5.Display.setBrightness(40);                 // dim when idle
  M5.Display.fillScreen(TFT_BLACK);
  M5.Display.setTextDatum(middle_center);
  M5.Display.setTextColor(TFT_DARKGREY, TFT_BLACK);
  M5.Display.setTextSize(2);
  M5.Display.drawString(DEVICE_ID, 160, 100);
  M5.Display.setTextSize(1);
  M5.Display.drawString(mqtt.connected() ? "connected" : "offline", 160, 130);
  alertShowing = false;
}

void showAlert(const Pattern& p) {
  M5.Display.setBrightness(200);
  M5.Display.fillScreen(p.color);
  // pick readable text color: black on bright colors, white on dark
  uint16_t fg = (p.color == TFT_BLUE || p.color == TFT_RED || p.color == TFT_DARKCYAN)
                ? TFT_WHITE : TFT_BLACK;
  M5.Display.setTextColor(fg, p.color);
  M5.Display.setTextDatum(middle_center);
  M5.Display.setTextSize(3);
  M5.Display.drawString(p.label, 160, 120);
  screenShownAt = millis();
  alertShowing = true;
}

// Call from loop()
void updateScreen() {
  if (alertShowing && millis() - screenShownAt > SCREEN_HOLD_MS) drawIdle();
}

void onMessage(char* topic, byte* payload, unsigned int length) {
  String msg;
  for (unsigned int i = 0; i < length; i++) msg += (char)payload[i];

  // --- Hold mode: spacebar pressed on the interface ---
  if (msg == "down") {
    activePattern = nullptr;               // cancel any running pattern
    holdActive = true;
    holdStart  = millis();
    holdStopAt = 0;
    M5.Power.setVibration(HOLD_INTENSITY);
    return;                                // skip pattern lookup and screen redraw
  }

  // --- Hold mode: spacebar released ---
  if (msg == "up") {
    if (!holdActive) return;
    uint32_t elapsed = millis() - holdStart;
    if (elapsed >= HOLD_MIN_MS) stopHold();
    else holdStopAt = holdStart + HOLD_MIN_MS;   // very short press: stop slightly later (see updateHold)
    return;
  }

  // --- Normal patterns (your existing code) ---
  holdActive = false;                      // a pattern overrides hold mode

  const Pattern* found = nullptr;
  for (int i = 0; i < N_PATTERNS; i++) {
    if (msg == PATTERNS[i].name) { found = &PATTERNS[i]; break; }
  }
  if (!found) found = &PATTERNS[0];

  if (found != &PATTERNS[0]) showAlert(*found);

  startPattern(*found);
}

void connectMqtt() {
  while (!mqtt.connected()) {
    M5.Display.printf("MQTT -> %s\n", MQTT_HOST);
    // connect(id, user, pass, willTopic, willQos, willRetain, willMessage)
    if (mqtt.connect(DEVICE_ID, nullptr, nullptr, topicStatus.c_str(), 0, true, "offline")) {
      mqtt.subscribe(topicVibrate.c_str());
      mqtt.publish(topicStatus.c_str(), "online", true);   // retained
      M5.Display.println("MQTT OK");
    } else {
      M5.Display.printf("fail rc=%d\n", mqtt.state());
      delay(2000);
    }
  }
}

void setup() {
  auto cfg = M5.config();
  M5.begin(cfg);
  M5.Display.setTextSize(2);

  WiFi.begin(WIFI_SSID, WIFI_PASS);
  while (WiFi.status() != WL_CONNECTED) delay(500);
  M5.Display.printf("WiFi OK\n%s\n", WiFi.localIP().toString().c_str());

  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(onMessage);
  mqtt.setKeepAlive(5);   
  connectMqtt();
  drawIdle();
}

void loop() {
  M5.update();
  if (!mqtt.connected()) connectMqtt();
  mqtt.loop();   // must run constantly, or messages are never rece
  updateVibration(); 
  updateHold();
  updateScreen();
}
