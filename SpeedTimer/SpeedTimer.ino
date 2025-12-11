#include <WiFi.h>
#include <WebSocketsServer.h>
#include <LittleFS.h>
#include <WebServer.h>
#include <Adafruit_NeoPixel.h>
#include <ArduinoJson.h>
#include <Wire.h>
#include <Adafruit_VL53L0X.h>
#include <LiquidCrystal_I2C.h>

// constants
#define LED_PIN 5
#define NUMPIXELS 3

#define FINISH_DISTANCE_CM 120       // distance to trigger race finish
#define FINISH_DELAY_MS 2000         // time to show blue after finish
#define WS_BLINK_INTERVAL 500        // blink interval when no WS clients

#define AP_SSID "ESP32_Speed"
#define AP_PASSWORD "12345678"

#define SDA_PIN 4
#define SCL_PIN 15


WebSocketsServer webSocket = WebSocketsServer(81);
WebServer server(80);

Adafruit_NeoPixel pixels(NUMPIXELS, LED_PIN, NEO_GRB + NEO_KHZ800);

bool raceStarted = false;
unsigned long startTime = 0;
unsigned long finishDelayStart = 0;
bool finishDelayActive = false;


unsigned long lastBlink = 0;
bool ledRedOn = false;

// VL53L0X sensor
Adafruit_VL53L0X lox = Adafruit_VL53L0X();
VL53L0X_RangingMeasurementData_t measure;
long distanceCM = -1;

// LCD 16x2 I2C
LiquidCrystal_I2C lcd(0x27, 16, 2);
unsigned long lastLCDUpdate = 0;  // for 0.5s updates

// LED strip helper
void setColor(uint8_t r, uint8_t g, uint8_t b) {
  for (int i = 0; i < NUMPIXELS; i++) {
    pixels.setPixelColor(i, pixels.Color(r, g, b));
  }
  pixels.show();
}

// WebSocket events
void webSocketEvent(uint8_t num, WStype_t type, uint8_t* payload, size_t length) {
  if (type == WStype_TEXT) {
    String msg = String((char*)payload);
    Serial.println("[WS] Received: " + msg);

    if (msg.indexOf("start") >= 0) {
      raceStarted = true;
      startTime = millis();
      finishDelayActive = false;
      setColor(0, 255, 0);
      webSocket.broadcastTXT("{\"type\":\"start\"}");
      Serial.println("[Race] Started");
    }
    else if (msg.indexOf("cancel") >= 0) {
      raceStarted = false;
      finishDelayActive = false;
      setColor(255, 0, 0);
      webSocket.broadcastTXT("{\"type\":\"canceled\"}");
      Serial.println("[Race] Canceled");
    }
    else if (msg.indexOf("finish") >= 0) {
      raceStarted = false;
      finishDelayActive = false;
      setColor(255, 0, 0);
      webSocket.broadcastTXT("{\"type\":\"finished\"}");
      Serial.println("[Race] Finished via web");
    }
  }
}

// HTTP Handlers
void handleRoot() {
  Serial.println("[HTTP] / requested");
  if (LittleFS.exists("/index.html")) {
    File f = LittleFS.open("/index.html", "r");
    server.streamFile(f, "text/html");
    f.close();
  } else {
    server.send(404, "text/plain", "index.html not found");
  }
}

void handleGetGroups() {
  Serial.println("[HTTP] /groups.json GET requested");
  if (LittleFS.exists("/groups.json")) {
    File f = LittleFS.open("/groups.json", "r");
    server.streamFile(f, "application/json");
    f.close();
  } else {
    server.send(200, "application/json", "{}");
  }
}

void handleSetGroups() {
  Serial.println("[HTTP] /groups.json POST requested");
  if (server.hasArg("plain")) {
    String body = server.arg("plain");
    Serial.println("[HTTP] Body: " + body);
    File f = LittleFS.open("/groups.json", "w");
    if (!f) {
      server.send(500, "text/plain", "Failed to open groups.json for writing");
      Serial.println("[HTTP] Failed to open groups.json");
      return;
    }
    f.print(body);
    f.close();
    server.send(200, "application/json", "{\"status\":\"ok\"}");
    Serial.println("[HTTP] Groups saved");
  } else {
    server.send(400, "text/plain", "No body received");
  }
}

void handleSetWiFi() {
  Serial.println("[HTTP] /setWiFi POST requested");
  
  if (!server.hasArg("plain")) {
    server.send(400, "text/plain", "No body received");
    return;
  }

  String body = server.arg("plain");
  Serial.println("[HTTP] Body: " + body);

  StaticJsonDocument<200> doc;
  DeserializationError error = deserializeJson(doc, body);
  if (error) {
    server.send(400, "text/plain", "Invalid JSON");
    Serial.println("[HTTP] JSON parse error");
    return;
  }

  const char* ssid = doc["ssid"];
  const char* password = doc["password"];
  if (!ssid || strlen(ssid) == 0) {
    server.send(400, "text/plain", "SSID missing");
    return;
  }

  WiFi.mode(WIFI_STA);
  WiFi.setAutoConnect(true);
  WiFi.setAutoReconnect(true);
  WiFi.begin(ssid, password);

  server.send(200, "application/json", "{\"status\":\"ok\"}");
  Serial.println("[WiFi] Connecting to SSID: " + String(ssid));

  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 5000) {
    delay(200);
    Serial.print(".");
  }
  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("[WiFi] Connected! STA IP: " + WiFi.localIP().toString());
    if (WiFi.softAPgetStationNum() > 0 || WiFi.softAPIP()) {
      WiFi.softAPdisconnect(true);
      Serial.println("[WiFi] AP stopped, now in STA only mode.");
    }
  } else {
    Serial.println("[WiFi] Failed to connect to STA. AP must be active for configuration.");
    if (!WiFi.softAPIP()) {
      WiFi.mode(WIFI_AP);
      WiFi.softAP(AP_SSID, AP_PASSWORD);
      Serial.println("[WiFi] AP started! IP: " + WiFi.softAPIP().toString());
    }
  }
}

void handleGetIP() {
  String staIP = (WiFi.status() == WL_CONNECTED) ? WiFi.localIP().toString() : "not connected";
  server.send(200, "text/plain", staIP);
}

// Serve static files (for css, js and json) 
void handleFileServe() {
  String path = server.uri();
  Serial.println("[HTTP] Serving file: " + path);
  if (LittleFS.exists(path)) {
    String contentType = "text/plain";
    if (path.endsWith(".html")) contentType = "text/html";
    else if (path.endsWith(".css")) contentType = "text/css";
    else if (path.endsWith(".js")) contentType = "application/javascript";
    else if (path.endsWith(".json")) contentType = "application/json";
    else if (path.endsWith(".png")) contentType = "image/png";
    else if (path.endsWith(".jpg") || path.endsWith(".jpeg")) contentType = "image/jpeg";
    else if (path.endsWith(".ico")) contentType = "image/x-icon";

    File f = LittleFS.open(path, "r");
    server.streamFile(f, contentType);
    f.close();
  } else {
    server.send(404, "text/plain", "File Not Found");
  }
}

void setup() {
  Serial.begin(115200);

  // I2C
  Wire.begin(SDA_PIN, SCL_PIN);

  // NeoPixel
  pixels.begin();
  setColor(255, 0, 0);

  // LCD init
  lcd.init();
  lcd.backlight();
  String ip = WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : WiFi.softAPIP().toString();
  lcd.setCursor(0, 0);
  lcd.print("IP:");
  lcd.setCursor(3, 0);
  lcd.print(ip);

  // File system
  if (!LittleFS.begin(true)) {
    Serial.println("LittleFS Mount Failed!");
    return;
  }

  // Wi-Fi STA attempt
  WiFi.mode(WIFI_STA);
  WiFi.setAutoConnect(true);
  WiFi.setAutoReconnect(true);

  Serial.println("[WiFi] Attempting to connect to saved network...");
  WiFi.begin();

  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 5000) {
      delay(200);
      Serial.print(".");
  }
  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
      Serial.println("[WiFi] Connected! STA IP: " + WiFi.localIP().toString());
  } else {
      Serial.println("[WiFi] Failed to connect. Starting AP for configuration.");
      WiFi.mode(WIFI_AP); // AP-only fallback
      WiFi.softAP(AP_SSID, AP_PASSWORD);
      Serial.println("[WiFi] AP started! IP: " + WiFi.softAPIP().toString());
  }

  // HTTP & WS handlers
  server.on("/", handleRoot);
  server.on("/groups.json", HTTP_GET, handleGetGroups);
  server.on("/groups.json", HTTP_POST, handleSetGroups);
  server.on("/setWiFi", HTTP_POST, handleSetWiFi);
  server.on("/ip", HTTP_GET, handleGetIP);
  server.onNotFound(handleFileServe);
  server.begin();

  webSocket.begin();
  webSocket.onEvent(webSocketEvent);

  // VL53L0X init
  if (!lox.begin()) {
    Serial.println("Failed to initialize VL53L0X sensor!");
    lcd.setCursor(0, 1);
    lcd.print("Sensor ERROR   ");
    while (1);
  }
  lox.setMeasurementTimingBudgetMicroSeconds(33000);
}

// ----------------------------
// Loop
// ----------------------------
void loop() {
  server.handleClient();
  webSocket.loop();

  unsigned long now = millis();

  // Fast reading
  lox.rangingTest(&measure, false);
  distanceCM = measure.RangeMilliMeter / 10;
  bool isDistanceValid = measure.RangeStatus != 4;

if (isDistanceValid) { 
    if (raceStarted && distanceCM > 0 && distanceCM < FINISH_DISTANCE_CM) {
        raceStarted = false;
        unsigned long elapsed = now - startTime;

        setColor(0, 0, 255);
        float elapsedSeconds = elapsed / 1000.0;

        webSocket.broadcastTXT("{\"type\":\"finish\",\"time\":" + String(elapsedSeconds, 1) + "}");

        finishDelayStart = now;
        finishDelayActive = true;

        // LCD final time
        lcd.setCursor(0, 1);
        lcd.print("                ");
        lcd.setCursor(0, 1);
        lcd.print("Finished ");
        lcd.print(elapsedSeconds, 1);
        lcd.print("s");
    }
}


  // Finish delay timer
  if (finishDelayActive && now - finishDelayStart >= FINISH_DELAY_MS) {
    finishDelayActive = false;
    setColor(255, 0, 0);
    Serial.println("[Race] Reset to idle");
  }

  // WS connection LED
  if (webSocket.connectedClients() == 0) {
    if (now - lastBlink >= WS_BLINK_INTERVAL) {
      lastBlink = now;
      ledRedOn = !ledRedOn;
      setColor(ledRedOn ? 255 : 0, 0, 0);
    }
  } else {
    if (!raceStarted && !finishDelayActive) setColor(255, 0, 0);
  }

  if (now - lastLCDUpdate >= 500) {
    lastLCDUpdate = now;
    static String lastIP = "";
    String currentIP = WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : WiFi.softAPIP().toString();
    if (currentIP != lastIP) {
      lastIP = currentIP;
      lcd.setCursor(0, 0);
      lcd.print("                ");
      lcd.setCursor(0, 0);
      lcd.print("IP:");
      lcd.setCursor(3, 0);
      lcd.print(currentIP);
    }
  }
}
