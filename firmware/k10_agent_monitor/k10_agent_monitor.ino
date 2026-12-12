#include <WiFi.h>
#include <HTTPClient.h>
#include "unihiker_k10.h"
#include "secrets.h"

// ============================================================================
// UNIHIKER K10 - Landscape (320x240) Agent Status & Detail Dashboard
// ============================================================================

UNIHIKER_K10 k10;

// Screen orientation: 1 = landscape, 3 = landscape flipped 180 deg
static const uint8_t SCREEN_DIR = 1;
static const int SCREEN_W = 320;
static const int SCREEN_H = 240;

// Theme Colors (24-bit RGB hex)
static const uint32_t COL_BG          = 0x0D1117;
static const uint32_t COL_CARD        = 0x161B22;
static const uint32_t COL_BORDER      = 0x30363D;
static const uint32_t COL_TEXT        = 0xE6EDF3;
static const uint32_t COL_SUBTEXT     = 0xD0D7DE;
static const uint32_t COL_MUTED       = 0x8B949E;
static const uint32_t COL_CYAN        = 0x79C0FF;

// State Accent Colors
static const uint32_t COL_IDLE        = 0x3FB950;
static const uint32_t COL_DONE        = 0x2EA043;
static const uint32_t COL_THINKING    = 0x58A6FF;
static const uint32_t COL_TOOL        = 0xF0883E;
static const uint32_t COL_WAITING     = 0xBC8CFF;
static const uint32_t COL_ERROR       = 0xF85149;

// State Pill Backgrounds
static const uint32_t BG_IDLE         = 0x153022;
static const uint32_t BG_DONE         = 0x123824;
static const uint32_t BG_THINKING     = 0x132C4E;
static const uint32_t BG_TOOL         = 0x45270C;
static const uint32_t BG_WAITING      = 0x321B4E;
static const uint32_t BG_ERROR        = 0x4A161B;

struct AgentInfo {
  String id;
  String name;
  String state;
  String action;
  String detail;
  int tools;
  int elapsed;
  int age;
};

AgentInfo agy = {"antigravity", "Antigravity", "idle", "待命中", "等待新任务", 0, 0, 0};
AgentInfo cdx = {"codex",       "Codex",       "idle", "待命中", "等待新任务", 0, 0, 0};

String serverTimeStr = "--:--:--";
String activeAgentId = "antigravity";

bool wifiConnected = false;
bool serverOnline  = false;
int  httpFailCount = 0;

// View Mode: 0 = AUTO, 1 = LOCK AGY, 2 = LOCK CDX
volatile uint8_t viewMode = 0;
volatile bool btnAPressedFlag = false;
volatile bool btnBPressedFlag = false;

unsigned long lastPollMs   = 0;
unsigned long lastRgbMs    = 0;
unsigned long lastWifiTry  = 0;
uint8_t animStep = 0;
String lastRenderHash = "";

const unsigned long POLL_INTERVAL_MS = 550;
const unsigned long RGB_INTERVAL_MS  = 70;

void onButtonAPressed() { btnAPressedFlag = true; }
void onButtonBPressed() { btnBPressedFlag = true; }

// ============================================================================
// Helpers
// ============================================================================
bool isBusyState(const String &s) {
  return (s == "thinking" || s == "tool" || s == "waiting" || s == "error");
}

uint32_t stateAccentColor(const String &s) {
  if (s == "thinking") return COL_THINKING;
  if (s == "tool")     return COL_TOOL;
  if (s == "waiting")  return COL_WAITING;
  if (s == "error")    return COL_ERROR;
  if (s == "done")     return COL_DONE;
  return COL_IDLE;
}

uint32_t statePillBg(const String &s) {
  if (s == "thinking") return BG_THINKING;
  if (s == "tool")     return BG_TOOL;
  if (s == "waiting")  return BG_WAITING;
  if (s == "error")    return BG_ERROR;
  if (s == "done")     return BG_DONE;
  return BG_IDLE;
}

uint32_t stateRgbHex(const String &s) {
  if (s == "thinking") return 0x1E90FF;
  if (s == "tool")     return 0xFF7700;
  if (s == "waiting")  return 0xAA33FF;
  if (s == "error")    return 0xFF1010;
  if (s == "done")     return 0x00EE55;
  return 0x00AA44;
}

String stateLabelBig(const String &s, uint8_t dots) {
  String d = "";
  for (uint8_t i = 0; i < (dots % 3); i++) d += ".";
  if (s == "thinking") return String("思考中") + d;
  if (s == "tool")     return "调用工具";
  if (s == "waiting")  return "等待确认";
  if (s == "error")    return "运行出错";
  if (s == "done")     return "已完成";
  return "空闲待命";
}

String stateLabelSmall(const String &s) {
  if (s == "thinking") return "思考中";
  if (s == "tool")     return "工具中";
  if (s == "waiting")  return "等确认";
  if (s == "error")    return "出错!";
  if (s == "done")     return "已完成";
  return "空闲";
}

String formatDuration(int sec) {
  if (sec < 0) sec = 0;
  if (sec < 60) return String(sec) + "s";
  int m = sec / 60;
  int s = sec % 60;
  char buf[16];
  snprintf(buf, sizeof(buf), "%d:%02d", m, s);
  return String(buf);
}

String formatAge(int sec) {
  if (sec < 0) sec = 0;
  if (sec < 60) return String(sec) + "s前";
  if (sec < 3600) return String(sec / 60) + "m前";
  return String(sec / 3600) + "h前";
}

// Truncate UTF-8 string safely by display columns (CJK = 2 cols, ASCII = 1 col)
String fitCols(const String &src, int maxCols) {
  String out;
  int cols = 0;
  int i = 0;
  int len = src.length();
  while (i < len) {
    uint8_t c = (uint8_t)src[i];
    int charBytes = 1, charCols = 1;
    if ((c & 0x80) == 0)         { charBytes = 1; charCols = 1; }
    else if ((c & 0xE0) == 0xC0) { charBytes = 2; charCols = 2; }
    else if ((c & 0xF0) == 0xE0) { charBytes = 3; charCols = 2; }
    else if ((c & 0xF8) == 0xF0) { charBytes = 4; charCols = 2; }
    if (i + charBytes > len) break;
    if (cols + charCols > maxCols) {
      out += "~";
      break;
    }
    out += src.substring(i, i + charBytes);
    cols += charCols;
    i += charBytes;
  }
  return out;
}

// Wrap UTF-8 string cleanly into N lines by display columns
int wrapUtf8Lines(const String &src, int colsPerLine, int maxLines, String linesOut[]) {
  for (int k = 0; k < maxLines; k++) linesOut[k] = "";
  int lineIdx = 0;
  int cols = 0;
  int i = 0;
  int len = src.length();

  while (i < len && lineIdx < maxLines) {
    uint8_t c = (uint8_t)src[i];
    int charBytes = 1, charCols = 1;
    if ((c & 0x80) == 0)         { charBytes = 1; charCols = 1; }
    else if ((c & 0xE0) == 0xC0) { charBytes = 2; charCols = 2; }
    else if ((c & 0xF0) == 0xE0) { charBytes = 3; charCols = 2; }
    else if ((c & 0xF8) == 0xF0) { charBytes = 4; charCols = 2; }
    if (i + charBytes > len) break;

    if (cols + charCols > colsPerLine) {
      if (lineIdx == maxLines - 1) {
        linesOut[lineIdx] += "~";
        break;
      }
      lineIdx++;
      cols = 0;
    }
    linesOut[lineIdx] += src.substring(i, i + charBytes);
    cols += charCols;
    i += charBytes;
  }
  return lineIdx + 1;
}

// ============================================================================
// Network & Polling
// ============================================================================
void startWiFiConnect() {
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  lastWifiTry = millis();
}

void parseK10Payload(const String &body) {
  int start = 0;
  int len = body.length();
  while (start < len) {
    int nl = body.indexOf('\n', start);
    if (nl < 0) nl = len;
    String line = body.substring(start, nl);
    line.trim();
    start = nl + 1;

    int eq = line.indexOf('=');
    if (eq <= 0) continue;
    String k = line.substring(0, eq);
    String v = line.substring(eq + 1);

    if (k == "time")             serverTimeStr = v;
    else if (k == "active")      activeAgentId = v;
    else if (k == "agy_state")   agy.state   = v;
    else if (k == "agy_action")  agy.action  = v;
    else if (k == "agy_detail")  agy.detail  = v;
    else if (k == "agy_tools")   agy.tools   = v.toInt();
    else if (k == "agy_elapsed") agy.elapsed = v.toInt();
    else if (k == "agy_age")     agy.age     = v.toInt();
    else if (k == "cdx_state")   cdx.state   = v;
    else if (k == "cdx_action")  cdx.action  = v;
    else if (k == "cdx_detail")  cdx.detail  = v;
    else if (k == "cdx_tools")   cdx.tools   = v.toInt();
    else if (k == "cdx_elapsed") cdx.elapsed = v.toInt();
    else if (k == "cdx_age")     cdx.age     = v.toInt();
  }
}

bool pollServer() {
  if (WiFi.status() != WL_CONNECTED) {
    wifiConnected = false;
    serverOnline = false;
    return false;
  }
  wifiConnected = true;

  HTTPClient http;
  String url = String("http://") + SERVER_HOST + ":" + String(SERVER_PORT) + "/api/k10";
  http.setConnectTimeout(1200);
  http.setTimeout(1500);
  if (!http.begin(url)) {
    httpFailCount++;
    if (httpFailCount >= 2) serverOnline = false;
    return false;
  }

  int code = http.GET();
  if (code == 200) {
    String payload = http.getString();
    parseK10Payload(payload);
    serverOnline = true;
    httpFailCount = 0;
    http.end();
    return true;
  }

  http.end();
  httpFailCount++;
  if (httpFailCount >= 2) serverOnline = false;
  return false;
}

// ============================================================================
// RGB LED Ambient Sync
// ============================================================================
const AgentInfo& getFocusedAgent() {
  if (viewMode == 1) return agy;
  if (viewMode == 2) return cdx;
  return (activeAgentId == "codex") ? cdx : agy;
}

const AgentInfo& getSecondaryAgent() {
  if (viewMode == 1) return cdx;
  if (viewMode == 2) return agy;
  return (activeAgentId == "codex") ? agy : cdx;
}

void updateRgbLeds() {
  static uint8_t phase = 0;
  phase++;

  if (!wifiConnected || !serverOnline) {
    uint8_t br = (phase % 20 < 10) ? 2 : 0;
    k10.rgb->brightness(br);
    k10.rgb->write(0, 0x000000);
    k10.rgb->write(1, wifiConnected ? 0xFF4400 : 0xFF0000);
    k10.rgb->write(2, 0x000000);
    return;
  }

  const AgentInfo &primary = getFocusedAgent();
  bool bothBusy = isBusyState(agy.state) && isBusyState(cdx.state);

  uint8_t tri = phase % 16;
  if (tri > 8) tri = 16 - tri;

  uint8_t br = 2;
  if (primary.state == "thinking") {
    br = 1 + tri;
  } else if (primary.state == "tool") {
    uint8_t fast = (phase * 2) % 14;
    if (fast > 7) fast = 14 - fast;
    br = 2 + fast;
  } else if (primary.state == "waiting") {
    uint8_t slow = (phase / 2) % 14;
    if (slow > 7) slow = 14 - slow;
    br = 2 + slow;
  } else if (primary.state == "error") {
    br = (phase % 8 < 4) ? 8 : 1;
  } else if (primary.state == "done") {
    br = 4;
  } else {
    br = 1;
  }

  k10.rgb->brightness(br);
  if (bothBusy) {
    k10.rgb->write(0, stateRgbHex(agy.state));
    k10.rgb->write(1, stateRgbHex(primary.state));
    k10.rgb->write(2, stateRgbHex(cdx.state));
  } else {
    k10.rgb->write(-1, stateRgbHex(primary.state));
  }
}

// ============================================================================
// Landscape Dashboard Rendering (320 x 240)
// ============================================================================
void drawBootScreen(const String &line1, const String &line2) {
  k10.canvas->canvasSetLineWidth(0);
  k10.canvas->canvasRectangle(0, 0, SCREEN_W, SCREEN_H, COL_BG, COL_BG, true);

  k10.canvas->canvasSetLineWidth(2);
  k10.canvas->canvasRectangle(20, 34, 280, 172, COL_THINKING, COL_CARD, true);

  k10.canvas->canvasText("AGENT MONITOR", 62, 54, COL_TEXT, Canvas::eCNAndENFont24, 50, false);
  k10.canvas->canvasText("Antigravity + Codex (横屏版)", 62, 88, COL_THINKING, Canvas::eCNAndENFont16, 50, false);
  k10.canvas->canvasText(fitCols(line1, 38), 36, 126, COL_SUBTEXT, Canvas::eCNAndENFont16, 50, false);
  k10.canvas->canvasText(fitCols(line2, 38), 36, 154, COL_MUTED, Canvas::eCNAndENFont16, 50, false);

  k10.canvas->updateCanvas();
}

void renderDashboard(bool force) {
  const AgentInfo &pri = getFocusedAgent();
  const AgentInfo &sec = getSecondaryAgent();

  bool anyBusy = isBusyState(pri.state) || isBusyState(sec.state);
  uint8_t dots = anyBusy ? (animStep % 3) : 0;

  String hash = String(wifiConnected ? "1" : "0") + "|" +
                String(serverOnline ? "1" : "0") + "|" +
                String(viewMode) + "|" +
                serverTimeStr + "|" +
                pri.id + "|" + pri.state + "|" + pri.action + "|" + pri.detail + "|" + String(pri.tools) + "|" + String(pri.elapsed) + "|" +
                sec.id + "|" + sec.state + "|" + sec.action + "|" + sec.detail + "|" +
                String(dots);

  if (!force && hash == lastRenderHash) {
    return;
  }
  lastRenderHash = hash;

  // 1. Full dark background (320 x 240)
  k10.canvas->canvasSetLineWidth(0);
  k10.canvas->canvasRectangle(0, 0, SCREEN_W, SCREEN_H, COL_BG, COL_BG, true);

  // 2. Top Header Bar (y: 0..26)
  k10.canvas->canvasRectangle(0, 0, SCREEN_W, 26, COL_CARD, COL_CARD, true);
  uint32_t netDot = (wifiConnected && serverOnline) ? COL_IDLE : (wifiConnected ? COL_TOOL : COL_ERROR);
  k10.canvas->canvasSetLineWidth(1);
  k10.canvas->canvasCircle(12, 13, 4, netDot, netDot, true);
  k10.canvas->canvasText("AGENT 看板", 22, 6, COL_TEXT, Canvas::eCNAndENFont16, 50, false);

  String modeTag = (viewMode == 0) ? "[自动聚焦]" : (viewMode == 1 ? "[锁定AGY]" : "[锁定CDX]");
  k10.canvas->canvasText(modeTag, 130, 6, COL_MUTED, Canvas::eCNAndENFont16, 50, false);
  k10.canvas->canvasText(serverTimeStr, 250, 6, COL_MUTED, Canvas::eCNAndENFont16, 50, false);

  // 3. Primary Agent Card (x=6, y=30, w=308, h=152 -> bottom 182)
  uint32_t priCol  = serverOnline ? stateAccentColor(pri.state) : COL_ERROR;
  uint32_t priPill = serverOnline ? statePillBg(pri.state)      : BG_ERROR;

  k10.canvas->canvasSetLineWidth(2);
  k10.canvas->canvasRectangle(6, 30, 308, 152, priCol, COL_CARD, true);
  // Top accent strip
  k10.canvas->canvasSetLineWidth(0);
  k10.canvas->canvasRectangle(8, 32, 304, 4, priCol, priCol, true);

  // Row 1: Agent Name (left) + Status Pill (middle) + Elapsed/Age (right)
  k10.canvas->canvasText(pri.name, 14, 41, COL_TEXT, Canvas::eCNAndENFont24, 50, false);

  k10.canvas->canvasSetLineWidth(1);
  k10.canvas->canvasRectangle(150, 39, 110, 28, priCol, priPill, true);
  String bigStatus = serverOnline ? stateLabelBig(pri.state, dots)
                                  : (wifiConnected ? "服务离线" : "重连WiFi");
  k10.canvas->canvasText(bigStatus, 156, 41, priCol, Canvas::eCNAndENFont24, 50, false);

  String priRight = isBusyState(pri.state)
      ? formatDuration(pri.elapsed)
      : (pri.state == "done" && pri.elapsed > 0 ? formatDuration(pri.elapsed) : formatAge(pri.age));
  k10.canvas->canvasText(priRight, 268, 46, priCol, Canvas::eCNAndENFont16, 50, false);

  // Row 2: Action line (left) + Tool count badge (right)
  String actionLine = "";
  if (!serverOnline) {
    actionLine = String("目标: ") + SERVER_HOST + ":" + String(SERVER_PORT);
  } else if (pri.action.length() > 0) {
    actionLine = pri.action;
  } else {
    actionLine = "等待新任务";
  }
  int actionCols = (serverOnline && pri.tools > 0) ? 35 : 43;
  k10.canvas->canvasText(fitCols(actionLine, actionCols), 14, 73, COL_CYAN, Canvas::eCNAndENFont16, 50, false);

  if (serverOnline && pri.tools > 0) {
    String tBadge = String(pri.tools) + "工具";
    k10.canvas->canvasText(tBadge, 268, 73, COL_TOOL, Canvas::eCNAndENFont16, 50, false);
  }

  // Thin divider line (y=90)
  k10.canvas->canvasSetLineWidth(1);
  k10.canvas->canvasLine(14, 90, 306, 90, COL_BORDER);

  // Rows 3-7: 5 Wide Rich Detail Lines (y = 95, 111, 127, 143, 159)
  String detailSrc = serverOnline
      ? pri.detail
      : (wifiConnected ? "请确认电脑端 server.js 已在运行" : String("正在连接 Wi-Fi: ") + WIFI_SSID);
  String dLines[5];
  int lineCount = wrapUtf8Lines(detailSrc, 44, 5, dLines);
  for (int i = 0; i < lineCount; i++) {
    uint32_t col = (i < 3) ? COL_SUBTEXT : COL_MUTED;
    k10.canvas->canvasText(dLines[i], 14, 95 + i * 16, col, Canvas::eCNAndENFont16, 50, false);
  }

  // 4. Secondary Agent Compact Strip (x=6, y=186, w=308, h=32 -> bottom 218)
  uint32_t secCol    = stateAccentColor(sec.state);
  uint32_t secPill   = statePillBg(sec.state);
  uint32_t secBorder = isBusyState(sec.state) ? secCol : COL_BORDER;

  k10.canvas->canvasSetLineWidth(2);
  k10.canvas->canvasRectangle(6, 186, 308, 32, secBorder, COL_CARD, true);

  k10.canvas->canvasText(sec.name, 14, 195, COL_TEXT, Canvas::eCNAndENFont16, 50, false);

  k10.canvas->canvasSetLineWidth(1);
  k10.canvas->canvasRectangle(92, 192, 54, 20, secCol, secPill, true);
  k10.canvas->canvasText(stateLabelSmall(sec.state), 98, 195, secCol, Canvas::eCNAndENFont16, 50, false);

  String secLine = sec.detail.length() > 0 ? sec.detail : sec.action;
  if (sec.action.length() > 0 && sec.state != "idle") {
    secLine = sec.action + " · " + sec.detail;
  }
  k10.canvas->canvasText(fitCols(secLine, 24), 152, 195, COL_MUTED, Canvas::eCNAndENFont16, 50, false);

  // 5. Bottom Footer Bar (y: 222..240)
  k10.canvas->canvasSetLineWidth(0);
  k10.canvas->canvasRectangle(0, 222, SCREEN_W, 18, COL_CARD, COL_CARD, true);
  k10.canvas->canvasText("A:切换视角   B:刷新/重连", 10, 224, COL_MUTED, Canvas::eCNAndENFont16, 50, false);

  String netText = serverOnline ? "LAN 在线" : (wifiConnected ? "服务离线" : "Wi-Fi断开");
  uint32_t netTextCol = serverOnline ? COL_IDLE : (wifiConnected ? COL_TOOL : COL_ERROR);
  k10.canvas->canvasText(netText, 246, 224, netTextCol, Canvas::eCNAndENFont16, 50, false);

  k10.canvas->updateCanvas();
}

// ============================================================================
// Setup & Main Loop
// ============================================================================
void setup() {
  Serial.begin(115200);
  k10.begin();
  k10.initScreen(SCREEN_DIR);
  k10.creatCanvas();
  k10.setScreenBackground(COL_BG);

  k10.rgb->brightness(3);
  k10.rgb->write(-1, 0x1E90FF);

  k10.buttonA->setPressedCallback(onButtonAPressed);
  k10.buttonB->setPressedCallback(onButtonBPressed);

  drawBootScreen(String("Wi-Fi: ") + WIFI_SSID, "正在连接局域网...");
  startWiFiConnect();

  unsigned long t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 12000) {
    delay(250);
    animStep++;
    k10.rgb->brightness(2 + (animStep % 6));
    k10.rgb->write(-1, 0x1E90FF);
  }

  if (WiFi.status() == WL_CONNECTED) {
    wifiConnected = true;
    drawBootScreen(String("IP: ") + WiFi.localIP().toString(),
                   String("连接 ") + SERVER_HOST + ":" + String(SERVER_PORT));
    pollServer();
  } else {
    wifiConnected = false;
    drawBootScreen("Wi-Fi 连接超时", String("将自动重试: ") + WIFI_SSID);
  }

  renderDashboard(true);
}

void loop() {
  unsigned long now = millis();

  if (btnAPressedFlag) {
    btnAPressedFlag = false;
    viewMode = (viewMode + 1) % 3;
    renderDashboard(true);
    updateRgbLeds();
  }

  if (btnBPressedFlag) {
    btnBPressedFlag = false;
    if (WiFi.status() != WL_CONNECTED) {
      startWiFiConnect();
    } else {
      pollServer();
    }
    renderDashboard(true);
    updateRgbLeds();
  }

  if (WiFi.status() != WL_CONNECTED && now - lastWifiTry >= 10000) {
    wifiConnected = false;
    serverOnline = false;
    startWiFiConnect();
    renderDashboard(false);
  }

  if (now - lastPollMs >= POLL_INTERVAL_MS) {
    lastPollMs = now;
    animStep++;
    pollServer();
    renderDashboard(false);
  }

  if (now - lastRgbMs >= RGB_INTERVAL_MS) {
    lastRgbMs = now;
    updateRgbLeds();
  }

  delay(15);
}
