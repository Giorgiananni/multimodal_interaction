#include <M5Unified.h>
#include <WiFi.h>
#include <PubSubClient.h>

// ---- EDIT THESE ----
const char* WIFI_SSID = "Redmi Note";
const char* WIFI_PASS = "12345678";
const char* MQTT_HOST = "10.236.12.92";   // laptop IP 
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
  uint8_t intensity;     // 0-255
  uint16_t steps[8];
};

const Pattern PATTERNS[] = {
  {"empty",       0, {0}},
  {"short",     200, {150, 0}},
  {"long",      200, {800, 0}},
  {"double",    200, {120, 120, 120, 0}},
  {"triple",    200, {120, 100, 120, 100, 120, 0}},
  {"strong",    255, {400, 0}},
};
const int N_PATTERNS = sizeof(PATTERNS) / sizeof(PATTERNS[0]);

// Non-blocking player state
const Pattern* activePattern = nullptr;
uint8_t stepIdx = 0;
uint32_t stepStart = 0;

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

void onMessage(char* topic, byte* payload, unsigned int length) {
  String msg;
  for (unsigned int i = 0; i < length; i++) msg += (char)payload[i];

  const Pattern* found = nullptr;
  for (int i = 0; i < N_PATTERNS; i++) { //look for known patterns
    if (msg == PATTERNS[i].name) { found = &PATTERNS[i]; break; }
  }
  if (!found) found = &PATTERNS[0];   // unknown payload (e.g. "1") -> short

  M5.Display.clear();
  M5.Display.setCursor(0, 20);
  M5.Display.printf("%s\n%s", topic, msg.c_str());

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
}

void loop() {
  M5.update();
  if (!mqtt.connected()) connectMqtt();
  mqtt.loop();   // must run constantly, or messages are never rece
  updateVibration(); 
}