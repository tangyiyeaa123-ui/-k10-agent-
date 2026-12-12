# UNIHIKER K10 · Real-Time LAN Agent Status Dashboard (Antigravity + Codex)

<p align="center">
  <a href="README.md">简体中文</a> | <strong>English</strong>
</p>

A purely local-network (LAN) desktop AI Agent status display built for the **DFRobot UNIHIKER K10 (ESP32-S3)**.  
Using its 2.8-inch 320×240 landscape color LCD and 3 onboard RGB LEDs, it displays real-time status for both **Antigravity** and **Codex**—including live thinking/reasoning snippets, active tool calls and commands, elapsed time, tool counts, and final completion summaries.

It also includes a **100% support-free, screwless snap-fit 3D-printable landscape enclosure** specifically engineered to cradle and clamp a **detached 2.8" LCD panel** (when only the FPC ribbon cable remains attached) with zero glue, zero tape, and zero strain on the ribbon cable.

| Landscape Front (68° Stand) | Screwless Rear Shell | Exploded Assembly | Snap-Fit & LCD Cradle Section |
| :---: | :---: | :---: | :---: |
| ![Front](enclosure/previews/02_assembled_front_stand.png) | ![Back](enclosure/previews/03_assembled_back_stand.png) | ![Exploded](enclosure/previews/01_exploded_assembly.png) | ![Section](enclosure/previews/04_snap_clip_section.png) |

---

## Features

- **Dual-Agent Real-Time Monitoring (LAN-Only, No Cloud Required)**
  - **Antigravity**: Combines global lifecycle hooks (`~/.gemini/config/hooks.json`) with real-time incremental `transcript.jsonl` tailing to capture thinking summaries, tool names/arguments, elapsed time, and final responses.
  - **Codex**: Non-invasively watches active `~/.codex/sessions/` JSONL logs (compatible with both Codex Desktop App and CLI) for reasoning, shell/MCP tool executions, user confirmation prompts, and completion messages.
  - **Extensible HTTP API**: Any custom script or other AI agent can update the screen via a simple `POST /api/event`.
- **320×240 Landscape Dashboard + Ambient RGB LED Sync**
  - **Primary Card**: Displays the active agent's large status pill, current phase/tool action, tool count, elapsed time, and **5 wide lines of rich detail text**.
  - **Secondary Strip**: Compact bottom bar simultaneously tracks the other agent.
  - **RGB LED Mapping**: Idle (soft green), Thinking (breathing blue), Running Tool (pulsing amber), Waiting for Input (breathing purple), Done (emerald green), Error (flashing red). When both agents run simultaneously, the 3 LEDs split to show Antigravity (left), focused agent (center), and Codex (right).
  - **Onboard Buttons**: **Button A** cycles view modes (`Auto-focus` / `Lock Antigravity` / `Lock Codex`); **Button B** forces an immediate refresh or Wi-Fi reconnect.
  - **Untethered Desktop Use**: Once flashed, unplug the K10 from your PC and power it from any USB charger or power bank anywhere on the same 2.4GHz Wi-Fi LAN.
- **Zero-Dependency PC Bridge Server + Web Preview**
  - Uses only built-in Node.js modules (no `npm install`).
  - Open `http://<PC_LAN_IP>:8765/` in a browser for a live mirror and one-click state simulation buttons.
  - Includes silent Windows logon auto-start script (`start-server-hidden.vbs`).
- **3D-Printable Screwless Landscape Enclosure**
  - Modeled to millimeter precision from DFRobot's official `DFR0992_STL.stl`.
  - Includes 4 watertight, manifold, **support-free** STL files (front bezel, 4-clip snap-fit rear shell, 68° desktop stand, captive top A/B button caps) plus the parametric Blender Python script.

---

## Project Structure

```text
k10-agent-monitor/
├── firmware/
│   └── k10_agent_monitor/
│       ├── k10_agent_monitor.ino   # UNIHIKER K10 landscape dashboard + RGB firmware
│       └── secrets.example.h       # Wi-Fi & LAN server template (copy to secrets.h)
├── server/
│   ├── server.js                   # Zero-dependency Node.js LAN bridge + web preview
│   ├── agy-hook.js                 # Antigravity lifecycle hook reporter
│   ├── hooks.example.json          # Antigravity global hooks.json template
│   ├── start-server.cmd            # Foreground launcher (debugging)
│   ├── start-server-hidden.vbs     # Silent background launcher for Windows Startup
│   └── stop-server.cmd             # Stop background server script
├── enclosure/
│   ├── stl/                        # 4 ready-to-slice, support-free STL files
│   │   ├── 01_front_bezel.stl      # Front bezel + detached-LCD cradle + FPC relief
│   │   ├── 02_rear_shell.stl       # Rear shell + 4 cantilever snap arms + PCB clamping pads
│   │   ├── 03_desk_stand.stl       # 68° tilted landscape desktop stand
│   │   └── 04_buttons_ab.stl       # Captive top Button A & B caps (pair)
│   ├── previews/                   # 3D assembly & cross-section renders
│   └── build_enclosure.py          # Parametric Blender 5.x CAD generator
└── LICENSE
```

---

## Quick Start

### 1. Start the Local LAN Status Bridge

Requires Node.js 18+ (no npm packages needed).

```bash
cd server
node server.js
```

The server prints your PC's LAN URL (e.g., `http://192.168.1.100:8765/`). Open it in your browser to preview live status or click the test buttons.

- **Antigravity Hooks (Recommended)**: Copy `server/hooks.example.json` into `~/.gemini/config/hooks.json` and replace `<PATH_TO_REPO>` with your local repo path.
- **Codex Monitoring**: Works automatically out-of-the-box by tailing `~/.codex/sessions/`.
- **Windows Auto-Start**: Press `Win + R`, run `shell:startup`, and create a shortcut targeting `wscript.exe "<PATH_TO_REPO>\server\start-server-hidden.vbs"`.

### 2. Build & Flash the UNIHIKER K10 Firmware

1. Copy the config template and fill in your **2.4GHz Wi-Fi** credentials (ESP32-S3 does not support 5GHz-only Wi-Fi) and your PC's LAN IP:
   ```bash
   cp firmware/k10_agent_monitor/secrets.example.h firmware/k10_agent_monitor/secrets.h
   ```
2. Install the UNIHIKER K10 board package with `arduino-cli`:
   ```bash
   arduino-cli config add board_manager.additional_urls https://downloadcd.dfrobot.com.cn/UNIHIKER/package_unihiker_index.json
   arduino-cli core update-index
   arduino-cli core install UNIHIKER:esp32
   ```
3. Compile and flash (replace `COM3` with your serial port):
   ```bash
   arduino-cli compile --fqbn UNIHIKER:esp32:k10 firmware/k10_agent_monitor
   arduino-cli upload -p COM3 --fqbn UNIHIKER:esp32:k10 firmware/k10_agent_monitor
   ```
   > To flip the landscape orientation 180°, change `SCREEN_DIR` at the top of `k10_agent_monitor.ino` between `1` and `3`.

### 3. 3D Print the Screwless Enclosure (100% Support-Free)

Drop all 4 files from `enclosure/stl/` directly into Bambu Studio, OrcaSlicer, or Cura (all parts are pre-oriented flat on `Z = 0`):

- **Filament**: PLA / PLA+ / PETG (PETG recommended for extra snap-clip toughness)
- **Layer Height**: `0.20 mm` (`0.16 mm` recommended for `04_buttons_ab.stl`)
- **Walls**: `3–4` perimeters (makes the 1.8 mm cantilever snap arms solid), `15%–20%` infill
- **Supports**: **OFF** (none needed)

#### Assembly Order (Detached-Screen Safe)
1. Place the rear shell face-up and drop the two T-shaped A/B button caps into the top slots (wide flange inside).
2. Lay the front bezel face-down on a flat surface and gently place the detached 2.8" LCD glass face-down into the recessed screen cradle (FPC ribbon side facing the 3 RGB light slots).
3. Keeping the FPC ribbon cable gently curved, lower the K10 PCB into the PCB recess (USB-C aligned with the left cutout, tactile A/B switches on top).
4. Align the rear shell onto the stepped perimeter rim and press straight down until all 4 snap clips click shut. To reopen later, gently push the side snap barbs inward through the recessed side windows with a fingernail or pick.

---

## Custom HTTP Event API

Push updates from any custom agent or local script via `POST /api/event`:

```bash
curl -X POST http://127.0.0.1:8765/api/event \
  -H "Content-Type: application/json" \
  -d '{
    "agent": "antigravity",
    "state": "tool",
    "action": "Tool: Build Firmware",
    "detail": "Running arduino-cli compile --fqbn UNIHIKER:esp32:k10",
    "resetTimer": true
  }'
```

Supported states: `idle` | `thinking` | `tool` | `waiting` | `done` | `error`.

---

## License

[MIT](LICENSE)
