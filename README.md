# UNIHIKER K10 · Agent 实时状态看板（Antigravity + Codex）

<p align="center">
  <strong>简体中文</strong> | <a href="README.en.md">English</a>
</p>

一款纯局域网运行的桌面 AI Agent 实时状态显示器，基于 **DFRobot 行空板 K10（UNIHIKER K10 / ESP32-S3）**。  
通过 2.8 寸 320×240 横屏彩屏 + 板载 3 颗 RGB 氛围灯，实时展示本机 **Antigravity** 和 **Codex** 的思考思路、正在调用的工具与命令、耗时、工具计数以及完成后的结果摘要——并附带一套 **100% 免支撑、纯免螺丝卡扣式 3D 打印外壳**（专为屏幕脱落后仅靠排线连接的情况设计了免胶三明治夹持与排线避让结构）。

| 横版桌面正面 | 极简免螺丝背面 | 爆炸装配图 | 卡扣与屏幕限位剖面 |
| :---: | :---: | :---: | :---: |
| ![Front](enclosure/previews/02_assembled_front_stand.png) | ![Back](enclosure/previews/03_assembled_back_stand.png) | ![Exploded](enclosure/previews/01_exploded_assembly.png) | ![Section](enclosure/previews/04_snap_clip_section.png) |

---

## 核心特性

- **双 Agent 实时监控（纯局域网，无需云端）**
  - **Antigravity**：支持全局生命周期 Hooks（`~/.gemini/config/hooks.json`）+ 实时增量监听 `transcript.jsonl`，完整提取思考内容、工具名称/参数、耗时与回复摘要。
  - **Codex**：无侵入实时监听 `~/.codex/sessions/` 活跃会话日志（同时兼容 Codex 桌面端与 CLI），实时捕捉推理、命令/MCP 调用、等待确认及完成回复。
  - **通用扩展接口**：开放 `POST /api/event`，任何脚本或其他 Agent 发个 HTTP POST 即可接入。
- **320×240 横屏仪表盘 + RGB 氛围灯联动**
  - 主卡片展示活跃 Agent 的大字中文状态、阶段动作、累计工具数与 **5 行宽幅正文详情（约 105 个汉字）**；底部紧凑条同步显示另一个 Agent。
  - **RGB 灯光映射**：空闲（柔和绿）、思考中（呼吸蓝）、调用工具（脉冲橙）、等待确认（呼吸紫）、已完成（翠绿）、运行出错（闪烁红）；当双 Agent 同时活跃时，左/中/右 3 颗灯分区指示。
  - **板载实体按键**：**A 键** 切换视角（自动聚焦 / 锁定 Antigravity / 锁定 Codex），**B 键** 强制刷新或重连 Wi-Fi。
  - **脱离电脑独立摆放**：烧录完成后可拔掉电脑数据线，用任意 USB 充电头/充电宝供电，只要在同一局域网 Wi-Fi 下即持续实时刷新。
- **零依赖电脑端服务 + Web 预览面板**
  - 仅依赖 Node.js 内置模块（无需 `npm install`），支持浏览器访问 `http://<电脑局域网IP>:8765/` 预览状态与一键模拟测试。
  - 内置 Windows 后台静默启动脚本，方便加入开机启动项。
- **3D 打印横版外壳（免螺丝卡扣 · 免支撑 · 脱落屏幕保护）**
  - 基于官方 `DFR0992_STL.stl` 毫米级尺寸建模，内含 4 个可直接切片的闭合流形 STL 文件（前框、4 卡扣后盖、68° 桌面底座、顶部 A/B 实体按键帽）及 Blender 参数化建模源码。

---

## 目录结构

```text
k10-agent-monitor/
├── firmware/
│   └── k10_agent_monitor/
│       ├── k10_agent_monitor.ino   # 行空板 K10 横屏仪表盘 + RGB 联动固件
│       └── secrets.example.h       # Wi-Fi 与电脑 IP 配置模板（复制为 secrets.h）
├── server/
│   ├── server.js                   # 零依赖 Node.js 局域网桥接服务 + Web 预览面板
│   ├── agy-hook.js                 # Antigravity 生命周期 Hook 上报脚本
│   ├── hooks.example.json          # Antigravity 全局 hooks.json 配置示例
│   ├── start-server.cmd            # 前台启动脚本（调试用）
│   ├── start-server-hidden.vbs     # Windows 后台静默启动脚本（适合开机自启）
│   └── stop-server.cmd             # 停止后台服务脚本
├── enclosure/
│   ├── stl/                        # 可直接导入切片软件的 4 个免支撑 STL 文件
│   │   ├── 01_front_bezel.stl      # 前框 + 屏幕限位槽 + 排线避让通道
│   │   ├── 02_rear_shell.stl       # 后盖 + 4组长悬臂弹性卡扣 + 主板顶压柱
│   │   ├── 03_desk_stand.stl       # 68° 横版桌面底座
│   │   └── 04_buttons_ab.stl       # 顶部 A/B 独立按键帽 ×2
│   ├── previews/                   # 3D 渲染预览图与卡扣剖面图
│   └── build_enclosure.py          # Blender 5.x 参数化 CAD 生成脚本
└── LICENSE
```

---

## 快速开始

### 1. 启动电脑端局域网桥接服务

环境要求：Node.js 18+（无需安装任何 npm 依赖）。

```bash
cd server
node server.js
```

启动后终端会打印本机局域网地址，例如 `http://192.168.1.100:8765/`。  
打开浏览器访问该地址即可看到实时预览与状态模拟测试按钮。

- **配置 Antigravity Hooks（推荐）**：参考 `server/hooks.example.json`，将内容合并到 `~/.gemini/config/hooks.json` 并把 `<PATH_TO_REPO>` 替换为你的本地项目路径。
- **Codex 监控**：无需任何配置，服务会自动监听 `~/.codex/sessions/`。
- **Windows 开机静默自启**：按 `Win + R` 输入 `shell:startup`，在启动文件夹中创建指向 `wscript.exe "<你的路径>\server\start-server-hidden.vbs"` 的快捷方式即可。

### 2. 编译并烧录行空板 K10 固件

1. 复制配置模板并填写你的 **2.4GHz Wi-Fi**（ESP32-S3 不支持纯 5GHz）与电脑局域网 IP：
   ```bash
   cp firmware/k10_agent_monitor/secrets.example.h firmware/k10_agent_monitor/secrets.h
   ```
2. 使用 `arduino-cli` 安装行空板 K10 开发板支持包：
   ```bash
   arduino-cli config add board_manager.additional_urls https://downloadcd.dfrobot.com.cn/UNIHIKER/package_unihiker_index.json
   arduino-cli core update-index
   arduino-cli core install UNIHIKER:esp32
   ```
3. 编译并烧录（将 `COM3` 替换为你的实际串口号）：
   ```bash
   arduino-cli compile --fqbn UNIHIKER:esp32:k10 firmware/k10_agent_monitor
   arduino-cli upload -p COM3 --fqbn UNIHIKER:esp32:k10 firmware/k10_agent_monitor
   ```
   > 如需将横屏旋转 180°，修改 `k10_agent_monitor.ino` 顶部的 `SCREEN_DIR`（`1` ↔ `3`）重新烧录即可。

### 3. 3D 打印外壳（全部免支撑、免螺丝）

直接将 `enclosure/stl/` 下的 4 个 STL 拖入 Bambu Studio / OrcaSlicer / Cura（均已按最佳打印朝向放平在 `Z = 0`）：

- **耗材**：PLA / PLA+ / PETG（PETG 卡扣韧性最佳）
- **层高**：`0.20 mm`（按键帽 `04_buttons_ab.stl` 推荐 `0.16 mm`）
- **墙层数**：`3 ~ 4` 层（确保 1.8 mm 悬臂卡扣实心成型），填充 `15% ~ 20%`
- **支撑**：全部关闭

#### 装机顺序（屏幕脱落排线保护）
1. 后盖背面朝下，将两颗 T 型按键帽放入顶部槽位（宽边在内）。
2. 前框正面朝下，将脱落的 2.8 寸屏幕玻璃面朝下平放入屏幕限位沉槽（排线端朝向 3 条 RGB 透光槽一侧）。
3. 保持排线自然顺弯，将 K10 主板对准 PCB 槽平稳放下（Type-C 对准左侧开孔，A/B 侧键朝向顶部）。
4. 将后盖对准阶梯止口垂直压下，听到 4 处卡扣“咔哒”扣紧即可（日后如需拆卸，用指甲或翘片轻压左右侧释放窗中的卡扣即可无损打开）。

---

## 自定义 HTTP 状态上报 API

任意外部程序/Agent 均可通过 `POST /api/event` 推送实时状态到 K10 屏幕：

```bash
curl -X POST http://127.0.0.1:8765/api/event \
  -H "Content-Type: application/json" \
  -d '{
    "agent": "antigravity",
    "state": "tool",
    "action": "工具: 编译固件",
    "detail": "正在运行 arduino-cli compile --fqbn UNIHIKER:esp32:k10",
    "resetTimer": true
  }'
```

支持的状态枚举：`idle` | `thinking` | `tool` | `waiting` | `done` | `error`。

---

## License

[MIT](LICENSE)
