#pragma once

// ============================================================================
// UNIHIKER K10 Agent Monitor - Wi-Fi & LAN Server Configuration Template
// Copy this file to `secrets.h` and fill in your own 2.4GHz Wi-Fi & PC LAN IP.
// ============================================================================
// NOTE: UNIHIKER K10 (ESP32-S3) ONLY supports 2.4GHz Wi-Fi (or dual-band merged).

#define WIFI_SSID     "YOUR_24G_WIFI_SSID"
#define WIFI_PASSWORD "YOUR_WIFI_PASSWORD"

// Your PC's LAN IP address running server/server.js
#define SERVER_HOST   "192.168.1.100"
#define SERVER_PORT   8765
