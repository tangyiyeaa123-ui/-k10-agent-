'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = Number(process.env.K10_MONITOR_PORT || 8765);
const HOST = '0.0.0.0';
const CODEX_SESSIONS_DIR = path.join(os.homedir(), '.codex', 'sessions');
const AGY_BRAIN_DIR = path.join(os.homedir(), '.gemini', 'antigravity', 'brain');

// Keep completion details visible for 5 minutes before cooling down to idle
const DONE_TO_IDLE_MS = 300 * 1000;
const STALE_BUSY_MS = 180 * 1000;

const META_TOOLS = new Set(['update_focus', 'update_steps']);

function nowMs() {
  return Date.now();
}

function stripMarkdownAndTags(str) {
  if (!str) return '';
  let s = String(str);
  // Extract inner text if wrapped in <USER_REQUEST>...</USER_REQUEST>
  const urMatch = s.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
  if (urMatch) s = urMatch[1];
  s = s
    .replace(/<ADDITIONAL_METADATA>[\s\S]*$/i, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/```[\s\S]*?```/g, ' [code] ')
    .replace(/[`*_#>]/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

function cleanText(str, maxLen = 110) {
  const s = stripMarkdownAndTags(str);
  if (!s) return '';
  if (s.length > maxLen) return s.slice(0, maxLen - 1) + '…';
  return s;
}

function unquote(v) {
  return String(v || '').replace(/^"+|"+$/g, '').trim();
}

function formatClock(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function formatDurShort(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m${String(s).padStart(2, '0')}s`;
}

function getLanIps() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal && !net.address.startsWith('169.254.')) {
        ips.push({ iface: name, ip: net.address });
      }
    }
  }
  return ips;
}

function makeDefaultAgent(id, displayName) {
  return {
    id,
    name: displayName,
    state: 'idle',        // idle | thinking | tool | waiting | done | error
    action: '',           // Single-line header: e.g. "工具: run_command" / "思考: 规划方案" / "完成: 用时12s · 3工具"
    detail: '等待新任务', // Rich multi-line detail (thinking snippet / tool args / completion summary)
    task: 'Ready',        // Current user prompt / task title
    workspace: '',
    model: '',
    toolsCount: 0,
    lastDurationSec: 0,
    startedAt: 0,
    updatedAt: 0,
    lastEvent: 'init',
    eventsCount: 0,
  };
}

const agents = {
  antigravity: makeDefaultAgent('antigravity', 'Antigravity'),
  codex: makeDefaultAgent('codex', 'Codex'),
};

const recentLogs = [];
let k10Client = { ip: '', lastSeenAt: 0, polls: 0 };

function pushLog(agentId, state, detail) {
  recentLogs.unshift({
    time: formatClock(),
    agent: agentId,
    state,
    detail: cleanText(detail, 72),
  });
  if (recentLogs.length > 30) recentLogs.length = 30;
}

function setAgentState(agentId, patch) {
  const key = agentId === 'codex' ? 'codex' : 'antigravity';
  const a = agents[key];
  const prevState = a.state;
  const t = patch.timestampMs || nowMs();

  // Do not let older replayed lines overwrite fresher live updates
  if (patch.timestampMs && patch.timestampMs < a.updatedAt - 1000 && a.eventsCount > 0) {
    return;
  }

  if (patch.resetTurn) {
    a.toolsCount = 0;
    a.lastDurationSec = 0;
    a.startedAt = t;
  }
  if (patch.incTool) {
    a.toolsCount += 1;
  }
  if (patch.state) a.state = patch.state;
  if (patch.action !== undefined) a.action = cleanText(patch.action, 44);
  if (patch.detail !== undefined && patch.detail !== '') a.detail = cleanText(patch.detail, 200);
  if (patch.task !== undefined && patch.task !== '') a.task = cleanText(patch.task, 48);
  if (patch.workspace !== undefined && patch.workspace !== '') a.workspace = cleanText(patch.workspace, 24);
  if (patch.model !== undefined && patch.model !== '') a.model = cleanText(patch.model, 24);
  if (patch.durationSec !== undefined) a.lastDurationSec = Math.max(0, Math.round(patch.durationSec));
  if (patch.lastEvent) a.lastEvent = patch.lastEvent;

  const isBusy = a.state === 'thinking' || a.state === 'tool' || a.state === 'waiting';
  const wasBusy = prevState === 'thinking' || prevState === 'tool' || prevState === 'waiting';

  if (isBusy && !wasBusy && !patch.resetTurn) {
    a.startedAt = t;
  } else if (a.state === 'done' && a.startedAt > 0 && patch.durationSec === undefined) {
    a.lastDurationSec = Math.max(1, Math.round((t - a.startedAt) / 1000));
  } else if (a.state === 'idle') {
    a.startedAt = 0;
  }

  a.updatedAt = t;
  a.eventsCount += 1;

  pushLog(key, a.state, [a.action, a.detail].filter(Boolean).join(' | ') || a.lastEvent);
}

// ============================================================================
// 1. Antigravity Hook Payload Handler
// ============================================================================
function handleAntigravityHook(payload) {
  const event = payload.hookEventName || '';
  const cwd = payload.cwd || (Array.isArray(payload.workspacePaths) ? payload.workspacePaths[0] : '') || '';
  const wsName = cwd ? path.basename(cwd) : '';
  const userTask = cleanText(payload.lastUserInput || '', 48);
  const model = payload.modelName || '';

  if (event === 'SessionStart') {
    setAgentState('antigravity', {
      state: 'idle',
      action: '新会话就绪',
      detail: wsName ? `工作区: ${wsName}` : '等待输入指令',
      task: wsName || 'New session',
      workspace: wsName,
      model,
      lastEvent: event,
    });
    return;
  }

  if (event === 'PreInvocation') {
    const isNewTurn = Number(payload.invocationNum || 0) === 0;
    const prev = agents.antigravity;
    setAgentState('antigravity', {
      state: 'thinking',
      action: isNewTurn ? '思考: 理解新需求' : `思考: 第${Number(payload.invocationNum || 0) + 1}步推理`,
      detail: isNewTurn ? (userTask || '正在分析问题...') : (prev.detail || userTask || '分析工具结果，规划下一步'),
      task: userTask || prev.task || wsName,
      workspace: wsName,
      model,
      resetTurn: isNewTurn,
      lastEvent: event,
    });
    return;
  }

  if (event === 'PostToolUse') {
    const toolName = payload.toolCall?.name || 'tool';
    // Skip internal UI tools so they don't overwrite real running tools
    if (META_TOOLS.has(toolName)) return;

    if (payload.error) {
      setAgentState('antigravity', {
        state: 'error',
        action: `出错: ${toolName}`,
        detail: cleanText(payload.error, 110),
        task: userTask || agents.antigravity.task,
        workspace: wsName,
        model,
        lastEvent: event,
      });
    } else {
      let target = '';
      if (toolName === 'run_command' && payload.toolCall?.args?.toolSummary) {
        target = cleanText(payload.toolCall.args.toolSummary, 32);
      } else if (payload.toolCall?.args?.Path) {
        target = path.basename(String(payload.toolCall.args.Path));
      }
      setAgentState('antigravity', {
        state: 'thinking',
        action: `工具完成: ${toolName}`,
        detail: target ? `已执行 ${target}，正在分析结果并规划下一步…` : `已完成 ${toolName}，正在分析结果…`,
        task: userTask || agents.antigravity.task,
        workspace: wsName,
        model,
        lastEvent: event,
      });
    }
    return;
  }

  if (event === 'Stop') {
    const reason = payload.terminationReason || 'NO_TOOL_CALL';
    const a = agents.antigravity;
    const dur = a.startedAt > 0 ? Math.max(1, Math.round((nowMs() - a.startedAt) / 1000)) : a.lastDurationSec;

    if (reason === 'ERROR' || payload.error) {
      setAgentState('antigravity', {
        state: 'error',
        action: `异常中止 (${formatDurShort(dur)})`,
        detail: cleanText(payload.error || reason, 110),
        durationSec: dur,
        lastEvent: `${event}:${reason}`,
      });
    } else if (reason === 'USER_CANCELED') {
      setAgentState('antigravity', {
        state: 'idle',
        action: '已取消',
        detail: userTask ? `已取消任务: ${userTask}` : '用户手动中断了任务',
        durationSec: dur,
        lastEvent: `${event}:${reason}`,
      });
    } else {
      // Preserve rich final answer summary if transcript already captured it!
      const alreadyHasAnswer = a.lastEvent === 'agy:reply_done' && a.detail && a.detail !== userTask;
      const summaryStats = `完成 · ${formatDurShort(dur)}${a.toolsCount > 0 ? ` · ${a.toolsCount}工具` : ''}`;
      setAgentState('antigravity', {
        state: 'done',
        action: summaryStats,
        detail: alreadyHasAnswer ? a.detail : (userTask ? `已完成: ${userTask}` : '本轮回复已完成'),
        durationSec: dur,
        lastEvent: `${event}:${reason}`,
      });
    }
    return;
  }

  if (payload.state) {
    setAgentState(payload.agent || 'antigravity', {
      state: payload.state,
      action: payload.action ?? payload.tool ?? '',
      detail: payload.detail ?? payload.task ?? '',
      task: payload.task ?? '',
      workspace: payload.workspace ?? wsName,
      model: payload.model ?? model,
      resetTurn: Boolean(payload.resetTimer),
      lastEvent: payload.lastEvent || 'api',
    });
  }
}

// ============================================================================
// 2. Antigravity Live Transcript Watcher (~/.gemini/antigravity/brain/*/transcript.jsonl)
// ============================================================================
const agyTracked = new Map();

function findRecentAgyTranscripts() {
  const results = [];
  if (!fs.existsSync(AGY_BRAIN_DIR)) return results;
  try {
    const entries = fs.readdirSync(AGY_BRAIN_DIR, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const p = path.join(AGY_BRAIN_DIR, ent.name, '.system_generated', 'logs', 'transcript.jsonl');
      if (!fs.existsSync(p)) continue;
      try {
        const st = fs.statSync(p);
        results.push({ full: p, mtimeMs: st.mtimeMs, size: st.size });
      } catch {}
    }
  } catch {}
  results.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return results.slice(0, 4);
}

function summarizeAgyToolCall(tc) {
  const name = typeof tc === 'string' ? tc : (tc?.name || tc?.tool_name || 'tool');
  const args = tc?.args || {};
  if (name === 'run_command') {
    const sum = unquote(args.toolSummary);
    const cmd = unquote(args.CommandLine);
    return {
      action: `工具: ${sum || 'run_command'}`,
      detail: cmd ? `命令: ${cleanText(cmd.replace(/\\"/g, '"'), 180)}` : `执行终端命令: ${sum || 'run_command'}`,
    };
  }
  if (name === 'edit_file' || name === 'write_file' || name === 'read_file') {
    const p = unquote(args.Path);
    const bn = p ? path.basename(p) : '';
    const verb = name === 'read_file' ? '读取' : name === 'write_file' ? '写入' : '修改';
    return {
      action: `工具: ${verb} ${bn || '文件'}`,
      detail: p ? `${name} -> ${cleanText(p, 96)}` : `${verb}文件中…`,
    };
  }
  if (name === 'search_web') {
    const q = unquote(args.query);
    return {
      action: '工具: 联网搜索',
      detail: q ? `搜索: ${cleanText(q, 96)}` : '正在联网检索资料…',
    };
  }
  if (name === 'ask_question') {
    return {
      action: '等待你确认',
      detail: 'Agent 提出了选项问题，请在电脑端选择或回复',
    };
  }
  const argPreview = Object.entries(args)
    .slice(0, 2)
    .map(([k, v]) => `${k}=${unquote(v).slice(0, 32)}`)
    .join(', ');
  return {
    action: `工具: ${name}`,
    detail: argPreview ? `${name}(${cleanText(argPreview, 90)})` : `正在调用 ${name}…`,
  };
}

function applyAgyTranscriptEvent(evt, isReplay) {
  if (!evt || typeof evt !== 'object') return;
  const ts = evt.created_at ? Date.parse(evt.created_at) || nowMs() : nowMs();
  const ageMs = nowMs() - ts;
  if (isReplay && ageMs > DONE_TO_IDLE_MS) return;

  const type = String(evt.type || '');
  const source = String(evt.source || '');

  if (type === 'USER_INPUT' || source === 'USER' || source === 'USER_EXPLICIT') {
    const text = cleanText(evt.content || evt.text || '', 96);
    if (!text) return;
    setAgentState('antigravity', {
      state: 'thinking',
      action: '思考: 收到新消息',
      detail: text,
      task: cleanText(text, 48),
      resetTurn: true,
      timestampMs: ts,
      lastEvent: 'agy:USER_INPUT',
    });
    return;
  }

  if (type === 'PLANNER_RESPONSE') {
    const toolCalls = Array.isArray(evt.tool_calls) ? evt.tool_calls : [];
    const model = evt.model || '';
    const thinkingSnippet = cleanText(evt.thinking || '', 170);
    const replySnippet = cleanText(evt.content || evt.response || '', 190);

    let focusText = '';
    for (const tc of toolCalls) {
      if (tc?.name === 'update_focus' && tc?.args?.focus) {
        focusText = cleanText(unquote(tc.args.focus), 48);
      }
    }

    const realTools = toolCalls.filter((tc) => tc?.name && !META_TOOLS.has(tc.name));

    if (realTools.length > 0) {
      if (isReplay && ageMs > STALE_BUSY_MS) return;
      const primary = realTools[0];
      const tName = primary?.name || 'tool';
      const isWait = tName === 'ask_question';
      const { action, detail } = summarizeAgyToolCall(primary);
      const richDetail = thinkingSnippet
        ? `${detail} | 思路: ${thinkingSnippet}`
        : (focusText ? `${detail} | ${focusText}` : detail);

      setAgentState('antigravity', {
        state: isWait ? 'waiting' : 'tool',
        action: realTools.length > 1 ? `${action} (+${realTools.length - 1})` : action,
        detail: richDetail,
        task: focusText || undefined,
        model,
        incTool: true,
        timestampMs: ts,
        lastEvent: `agy:tool:${tName}`,
      });
    } else if (toolCalls.length === 0) {
      const a = agents.antigravity;
      const dur = a.startedAt > 0 ? Math.max(1, Math.round((ts - a.startedAt) / 1000)) : a.lastDurationSec;
      const doneAction = `完成 · ${formatDurShort(dur)}${a.toolsCount > 0 ? ` · ${a.toolsCount}工具` : ''}`;
      setAgentState('antigravity', {
        state: ageMs > DONE_TO_IDLE_MS ? 'idle' : 'done',
        action: doneAction,
        detail: replySnippet || thinkingSnippet || (a.task ? `已完成: ${a.task}` : '本轮回复已完成'),
        model,
        durationSec: dur,
        timestampMs: ts,
        lastEvent: 'agy:reply_done',
      });
    } else if (thinkingSnippet || focusText) {
      if (isReplay && ageMs > STALE_BUSY_MS) return;
      setAgentState('antigravity', {
        state: 'thinking',
        action: focusText ? `思考: ${cleanText(focusText, 26)}` : '思考推理中',
        detail: thinkingSnippet || focusText,
        model,
        timestampMs: ts,
        lastEvent: 'agy:thinking',
      });
    }
    return;
  }

  if (type === 'ERROR' || evt.status === 'ERROR') {
    setAgentState('antigravity', {
      state: 'error',
      action: '执行报错',
      detail: cleanText(evt.content || evt.error || 'Execution error', 110),
      timestampMs: ts,
      lastEvent: 'agy:error',
    });
    return;
  }

  if (type === 'GENERIC' || type === 'RUN_COMMAND' || type === 'TOOL_RESULT') {
    if (isReplay && ageMs > STALE_BUSY_MS) return;
    const contentStr = String(evt.content || '');
    const isErr = /Encountered error|denied by/i.test(contentStr);
    if (isErr) {
      setAgentState('antigravity', {
        state: 'error',
        action: '工具执行失败',
        detail: cleanText(contentStr, 110),
        timestampMs: ts,
        lastEvent: `agy:${type}:err`,
      });
    }
    // Note: intentionally do NOT overwrite current tool details on every GENERIC result
    // unless PreInvocation fires, so user can clearly see what tool just ran!
  }
}

function pollAgyTranscripts() {
  const recent = findRecentAgyTranscripts();
  for (const file of recent) {
    let tracker = agyTracked.get(file.full);
    const isInitial = !tracker;
    if (!tracker) {
      const startOffset = file.full === recent[0]?.full ? Math.max(0, file.size - 262144) : file.size;
      tracker = { offset: startOffset, partial: '' };
      agyTracked.set(file.full, tracker);
    }
    if (file.size <= tracker.offset) continue;
    try {
      const fd = fs.openSync(file.full, 'r');
      const len = file.size - tracker.offset;
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, tracker.offset);
      fs.closeSync(fd);
      tracker.offset = file.size;

      const chunk = tracker.partial + buf.toString('utf8');
      const lines = chunk.split(/\r?\n/);
      tracker.partial = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          applyAgyTranscriptEvent(JSON.parse(line), isInitial);
        } catch {}
      }
    } catch {}
  }
}

// ============================================================================
// 3. Codex Real-Time Session JSONL Watcher (~/.codex/sessions/YYYY/MM/DD/*.jsonl)
// ============================================================================
const codexTracked = new Map();

function findRecentCodexFiles() {
  const results = [];
  if (!fs.existsSync(CODEX_SESSIONS_DIR)) return results;
  const now = new Date();
  const dates = [now, new Date(now.getTime() - 24 * 3600 * 1000)];
  const pad = (n) => String(n).padStart(2, '0');

  for (const d of dates) {
    const dir = path.join(
      CODEX_SESSIONS_DIR,
      String(d.getFullYear()),
      pad(d.getMonth() + 1),
      pad(d.getDate())
    );
    if (!fs.existsSync(dir)) continue;
    try {
      for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith('.jsonl')) continue;
        const full = path.join(dir, name);
        const st = fs.statSync(full);
        results.push({ full, mtimeMs: st.mtimeMs, size: st.size });
      }
    } catch {}
  }
  results.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return results.slice(0, 5);
}

function extractCodexUserText(content) {
  if (!Array.isArray(content)) return '';
  for (const part of content) {
    if (part && part.type === 'text' && typeof part.text === 'string') {
      const lines = part.text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#') && !l.startsWith('<'));
      if (lines.length) return cleanText(lines[lines.length - 1], 96);
    }
  }
  return '';
}

function extractCodexCommandPreview(item) {
  if (item.parsed_cmd?.[0]?.cmd) return cleanText(item.parsed_cmd[0].cmd, 96);
  if (Array.isArray(item.command) && item.command.length) {
    return cleanText(item.command[item.command.length - 1], 96);
  }
  return 'shell command';
}

function applyCodexEvent(evt, isReplay) {
  if (!evt || typeof evt !== 'object') return;
  const ts = evt.timestamp ? Date.parse(evt.timestamp) || nowMs() : nowMs();
  const ageMs = nowMs() - ts;
  const type = evt.type;
  const p = evt.payload || {};

  if (type === 'turn_context') {
    const ws = p.cwd ? path.basename(String(p.cwd)) : '';
    if (ws) agents.codex.workspace = cleanText(ws, 24);
    if (p.model) agents.codex.model = cleanText(p.model, 24);
    return;
  }

  if (type === 'event_msg') {
    if (p.type === 'task_started') {
      if (isReplay && ageMs > STALE_BUSY_MS) return;
      setAgentState('codex', {
        state: 'thinking',
        action: '思考: 开始新任务',
        detail: agents.codex.task || (agents.codex.workspace ? `项目: ${agents.codex.workspace}` : '正在思考分析…'),
        resetTurn: true,
        timestampMs: ts,
        lastEvent: 'codex:task_started',
      });
    } else if (p.type === 'task_complete') {
      if (isReplay && ageMs > DONE_TO_IDLE_MS) {
        // Still record last completion message for idle preview
        const msg = cleanText(p.last_agent_message || '', 190);
        if (msg) {
          agents.codex.detail = msg;
          agents.codex.action = '上次已完成';
        }
        return;
      }
      const dur = p.duration_ms ? Math.max(1, Math.round(p.duration_ms / 1000)) : agents.codex.lastDurationSec;
      const msg = cleanText(p.last_agent_message || '', 190);
      const stats = `完成 · ${formatDurShort(dur)}${agents.codex.toolsCount > 0 ? ` · ${agents.codex.toolsCount}工具` : ''}`;
      setAgentState('codex', {
        state: ageMs > DONE_TO_IDLE_MS ? 'idle' : 'done',
        action: stats,
        detail: msg || agents.codex.task || 'Codex 任务已完成',
        durationSec: dur,
        timestampMs: ts,
        lastEvent: 'codex:task_complete',
      });
    } else if (p.type === 'turn_aborted') {
      setAgentState('codex', {
        state: 'idle',
        action: `已中止 (${p.reason || 'aborted'})`,
        detail: agents.codex.task || agents.codex.workspace || '任务已中止',
        timestampMs: ts,
        lastEvent: 'codex:turn_aborted',
      });
    } else if (p.type === 'item_completed' && p.item) {
      const it = p.item;
      if (it.type === 'UserMessage') {
        const txt = extractCodexUserText(it.content);
        if (txt) {
          agents.codex.task = cleanText(txt, 48);
          if (!isReplay || ageMs <= STALE_BUSY_MS) {
            agents.codex.detail = txt;
          }
        }
      } else if (it.type === 'CommandExecution') {
        if (isReplay && ageMs > STALE_BUSY_MS) return;
        const cmd = extractCodexCommandPreview(it);
        const failed = it.status === 'failed' || (typeof it.exit_code === 'number' && it.exit_code !== 0);
        setAgentState('codex', {
          state: failed ? 'error' : 'tool',
          action: failed ? '命令执行失败' : '工具: 执行命令',
          detail: cmd,
          incTool: true,
          timestampMs: ts,
          lastEvent: 'codex:CommandExecution',
        });
      } else if (it.type === 'McpToolCall') {
        if (isReplay && ageMs > STALE_BUSY_MS) return;
        const toolLabel = `${it.server || 'mcp'}/${it.tool || 'call'}`;
        setAgentState('codex', {
          state: 'tool',
          action: `MCP: ${it.tool || it.server || 'tool'}`,
          detail: `调用 ${toolLabel}`,
          incTool: true,
          timestampMs: ts,
          lastEvent: 'codex:McpToolCall',
        });
      } else if (it.type === 'Reasoning') {
        if (isReplay && ageMs > STALE_BUSY_MS) return;
        const sumArr = Array.isArray(it.summary_text) ? it.summary_text : [];
        const sumText = cleanText(sumArr.join(' '), 110);
        const ms = (it.completed_at_ms && it.started_at_ms) ? (it.completed_at_ms - it.started_at_ms) : 0;
        setAgentState('codex', {
          state: 'thinking',
          action: ms > 0 ? `思考推理 (${(ms / 1000).toFixed(1)}s)` : '思考推理中',
          detail: sumText || agents.codex.task || '深度推理分析中…',
          timestampMs: ts,
          lastEvent: 'codex:Reasoning',
        });
      } else if (it.type === 'AgentMessage' && Array.isArray(it.content)) {
        const txt = cleanText(it.content.map((c) => c?.text || '').join(' '), 115);
        if (txt && (!isReplay || ageMs <= DONE_TO_IDLE_MS)) {
          agents.codex.detail = txt;
        }
      }
    }
    return;
  }

  if (type === 'response_item') {
    if (isReplay && ageMs > STALE_BUSY_MS) return;
    if (p.type === 'reasoning') {
      const sumArr = Array.isArray(p.summary) ? p.summary.map((s) => s?.text || s) : [];
      const sumText = cleanText(sumArr.join(' '), 110);
      setAgentState('codex', {
        state: 'thinking',
        action: '思考推理中',
        detail: sumText || agents.codex.task || '正在推理分析代码与步骤…',
        timestampMs: ts,
        lastEvent: 'codex:reasoning',
      });
    } else if (p.type === 'function_call' || p.type === 'custom_tool_call') {
      const name = p.name || 'tool';
      const waiting = name === 'request_user_input' || name === 'ask_user';
      let detail = '';
      if (waiting && p.arguments) {
        try {
          const parsed = JSON.parse(p.arguments);
          const q = parsed?.questions?.[0]?.question;
          if (q) detail = cleanText(q, 105);
        } catch {}
      } else if (p.input) {
        detail = cleanText(p.input, 105);
      } else if (p.arguments) {
        detail = cleanText(p.arguments, 105);
      }
      setAgentState('codex', {
        state: waiting ? 'waiting' : 'tool',
        action: waiting ? '等待你确认' : `工具: ${name}`,
        detail: detail || (waiting ? '请在 Codex 中回答确认问题' : `正在调用 ${name}`),
        incTool: !waiting,
        timestampMs: ts,
        lastEvent: `codex:${name}`,
      });
    } else if (p.type === 'function_call_output' || p.type === 'custom_tool_call_output') {
      setAgentState('codex', {
        state: 'thinking',
        action: '思考: 分析工具结果',
        detail: agents.codex.detail || agents.codex.task || '正在消化工具返回内容…',
        timestampMs: ts,
        lastEvent: 'codex:tool_output',
      });
    }
  }
}

function pollCodexSessions() {
  const recent = findRecentCodexFiles();
  for (const file of recent) {
    let tracker = codexTracked.get(file.full);
    const isInitial = !tracker;
    if (!tracker) {
      const startOffset = file.full === recent[0]?.full ? Math.max(0, file.size - 131072) : file.size;
      tracker = { offset: startOffset, partial: '' };
      codexTracked.set(file.full, tracker);
    }
    if (file.size <= tracker.offset) continue;
    try {
      const fd = fs.openSync(file.full, 'r');
      const len = file.size - tracker.offset;
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, tracker.offset);
      fs.closeSync(fd);
      tracker.offset = file.size;

      const chunk = tracker.partial + buf.toString('utf8');
      const lines = chunk.split(/\r?\n/);
      tracker.partial = lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          applyCodexEvent(JSON.parse(line), isInitial);
        } catch {}
      }
    } catch {}
  }
}

// ============================================================================
// Status Snapshot & Auto-Cooldown
// ============================================================================
function computeAgentView(a) {
  const now = nowMs();
  const ageMs = a.updatedAt > 0 ? Math.max(0, now - a.updatedAt) : 0;
  let effectiveState = a.state;

  if (effectiveState === 'done' && ageMs > DONE_TO_IDLE_MS) {
    effectiveState = 'idle';
  } else if (
    (effectiveState === 'thinking' || effectiveState === 'tool') &&
    ageMs > STALE_BUSY_MS
  ) {
    effectiveState = 'idle';
  }

  const isBusy = effectiveState === 'thinking' || effectiveState === 'tool' || effectiveState === 'waiting';
  const elapsed = isBusy && a.startedAt > 0
    ? Math.max(0, Math.floor((now - a.startedAt) / 1000))
    : a.lastDurationSec;

  return {
    name: a.name,
    state: effectiveState,
    action: a.action || (effectiveState === 'idle' ? '待命中' : ''),
    detail: a.detail || a.task || '等待新任务',
    task: a.task || a.workspace || 'Ready',
    workspace: a.workspace || '',
    model: a.model || '',
    toolsCount: a.toolsCount || 0,
    elapsed,
    age: Math.floor(ageMs / 1000),
    updatedAt: a.updatedAt,
  };
}

function buildStatusPayload() {
  const agy = computeAgentView(agents.antigravity);
  const cdx = computeAgentView(agents.codex);

  const busyStates = new Set(['thinking', 'tool', 'waiting', 'error']);
  const agyBusy = busyStates.has(agy.state);
  const cdxBusy = busyStates.has(cdx.state);

  let active = 'antigravity';
  if (agyBusy && !cdxBusy) {
    active = 'antigravity';
  } else if (cdxBusy && !agyBusy) {
    active = 'codex';
  } else {
    active = agy.updatedAt >= cdx.updatedAt ? 'antigravity' : 'codex';
  }

  return {
    ok: true,
    time: formatClock(),
    active,
    antigravity: agy,
    codex: cdx,
  };
}

function buildK10TextPayload() {
  const d = buildStatusPayload();
  const esc = (v) => String(v ?? '').replace(/[\r\n]/g, ' ');
  return [
    `time=${esc(d.time)}`,
    `active=${esc(d.active)}`,
    `agy_state=${esc(d.antigravity.state)}`,
    `agy_action=${esc(d.antigravity.action)}`,
    `agy_detail=${esc(d.antigravity.detail)}`,
    `agy_tools=${d.antigravity.toolsCount}`,
    `agy_elapsed=${d.antigravity.elapsed}`,
    `agy_age=${d.antigravity.age}`,
    `cdx_state=${esc(d.codex.state)}`,
    `cdx_action=${esc(d.codex.action)}`,
    `cdx_detail=${esc(d.codex.detail)}`,
    `cdx_tools=${d.codex.toolsCount}`,
    `cdx_elapsed=${d.codex.elapsed}`,
    `cdx_age=${d.codex.age}`,
  ].join('\n') + '\n';
}

// ============================================================================
// Web Preview Dashboard HTML
// ============================================================================
function renderDashboardHtml() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>K10 Agent Monitor</title>
<style>
  :root { --bg:#0d1117; --card:#161b22; --border:#30363d; --text:#e6edf3; --muted:#8b949e; }
  body { margin:0; font-family:system-ui,-apple-system,Segoe UI,sans-serif; background:var(--bg); color:var(--text); padding:20px; }
  .wrap { max-width:780px; margin:0 auto; }
  h1 { margin:0 0 6px; font-size:22px; }
  .sub { color:var(--muted); font-size:13px; margin-bottom:18px; }
  .grid { display:grid; grid-template-columns:1fr 1fr; gap:14px; }
  .card { background:var(--card); border:2px solid var(--border); border-radius:14px; padding:16px; transition:border-color .2s; }
  .card.active { border-color:#58a6ff; }
  .row { display:flex; justify-content:space-between; align-items:center; margin-bottom:10px; }
  .name { font-weight:700; font-size:17px; }
  .badge { font-size:12px; font-weight:700; padding:4px 10px; border-radius:999px; text-transform:uppercase; }
  .s-idle { background:#1f3d2b; color:#3fb950; }
  .s-done { background:#133a29; color:#2ea043; }
  .s-thinking { background:#132f57; color:#58a6ff; }
  .s-tool { background:#4a2b0d; color:#f0883e; }
  .s-waiting { background:#351d54; color:#bc8cff; }
  .s-error { background:#4c181d; color:#f85149; }
  .action { font-size:13px; color:#79c0ff; font-weight:600; margin:6px 0; }
  .detail { font-size:13px; color:#c9d1d9; margin:8px 0; min-height:42px; line-height:1.45; word-break:break-word; }
  .dim { font-size:12px; color:var(--muted); }
  .btns { margin-top:18px; display:flex; flex-wrap:wrap; gap:8px; }
  button { background:#21262d; color:var(--text); border:1px solid var(--border); padding:7px 12px; border-radius:8px; cursor:pointer; font-size:12px; }
  button:hover { background:#30363d; }
  .logs { margin-top:18px; background:var(--card); border:1px solid var(--border); border-radius:12px; padding:12px; font-family:ui-monospace,Consolas,monospace; font-size:12px; max-height:240px; overflow:auto; }
  .log-item { padding:4px 0; border-bottom:1px solid #21262d; }
</style>
</head>
<body>
<div class="wrap">
  <h1>UNIHIKER K10 · Agent 实时状态与细节看板</h1>
  <div class="sub">K10 状态：<span id="k10-status">检测中...</span> · 时间：<span id="clock">--:--:--</span></div>
  <div class="grid">
    <div class="card" id="card-antigravity">
      <div class="row"><div class="name">Antigravity</div><span class="badge s-idle" id="agy-badge">IDLE</span></div>
      <div class="action" id="agy-action">-</div>
      <div class="detail" id="agy-detail">Ready</div>
      <div class="dim" id="agy-meta">elapsed: 0s</div>
    </div>
    <div class="card" id="card-codex">
      <div class="row"><div class="name">Codex</div><span class="badge s-idle" id="cdx-badge">IDLE</span></div>
      <div class="action" id="cdx-action">-</div>
      <div class="detail" id="cdx-detail">Ready</div>
      <div class="dim" id="cdx-meta">elapsed: 0s</div>
    </div>
  </div>
  <div class="btns">
    <button onclick="sim('antigravity','thinking','思考: 分析日志与排版','正在对比 Antigravity 与 Codex 的事件流结构，优化屏幕细节展示')">模拟思考细节</button>
    <button onclick="sim('antigravity','tool','工具: 编译 K10 固件','命令: arduino-cli compile --fqbn UNIHIKER:esp32:k10')">模拟工具细节</button>
    <button onclick="sim('antigravity','done','完成 · 12s · 3工具','固件已编译并通过 COM3 烧录成功，局域网连接恢复正常')">模拟完成细节</button>
    <button onclick="sim('codex','tool','工具: exec','命令: npm test -- --watch=false')">模拟 Codex 工具</button>
    <button onclick="sim('antigravity','idle','待命中','等待新任务');sim('codex','idle','待命中','等待新任务')">重置为空闲</button>
  </div>
  <div class="logs" id="logs"></div>
</div>
<script>
async function sim(agent, state, action, detail) {
  await fetch('/api/event', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ agent, state, action, detail, resetTimer: state === 'thinking' || state === 'tool' })
  });
  refresh();
}
function renderAgent(prefix, data, isActive) {
  document.getElementById('card-' + (prefix === 'agy' ? 'antigravity' : 'codex')).className = 'card' + (isActive ? ' active' : '');
  const b = document.getElementById(prefix + '-badge');
  b.textContent = data.state.toUpperCase();
  b.className = 'badge s-' + data.state;
  document.getElementById(prefix + '-action').textContent = data.action || '-';
  document.getElementById(prefix + '-detail').textContent = data.detail || 'Ready';
  document.getElementById(prefix + '-meta').textContent = '耗时: ' + data.elapsed + 's · 工具数: ' + (data.toolsCount || 0) + ' · ' + data.age + 's 前更新';
}
async function refresh() {
  try {
    const r = await fetch('/api/status?logs=1');
    const d = await r.json();
    document.getElementById('clock').textContent = d.time;
    const k10El = document.getElementById('k10-status');
    k10El.textContent = d.k10 && d.k10.connected ? ('在线 (' + d.k10.ip + ', 已轮询 ' + d.k10.polls + ' 次)') : '未连接';
    renderAgent('agy', d.antigravity, d.active === 'antigravity');
    renderAgent('cdx', d.codex, d.active === 'codex');
    const logsEl = document.getElementById('logs');
    logsEl.innerHTML = (d.logs || []).map(l => '<div class="log-item">[' + l.time + '] <b>' + l.agent + '</b> (' + l.state + ') ' + l.detail + '</div>').join('');
  } catch (e) {}
}
setInterval(refresh, 700);
refresh();
</script>
</body>
</html>`;
}

// ============================================================================
// HTTP Server
// ============================================================================
const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/k10') {
    k10Client.ip = (req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
    k10Client.lastSeenAt = nowMs();
    k10Client.polls += 1;
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(buildK10TextPayload());
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/status') {
    const data = buildStatusPayload();
    data.k10 = {
      connected: k10Client.lastSeenAt > 0 && (nowMs() - k10Client.lastSeenAt) < 10000,
      ip: k10Client.ip,
      polls: k10Client.polls,
      ageSec: k10Client.lastSeenAt > 0 ? Math.floor((nowMs() - k10Client.lastSeenAt) / 1000) : -1,
    };
    if (url.searchParams.get('logs') === '1') {
      data.logs = recentLogs;
    }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/event') {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 256 * 1024) req.destroy();
    });
    req.on('end', () => {
      try {
        const payload = raw ? JSON.parse(raw) : {};
        if (payload.hookEventName) {
          handleAntigravityHook(payload);
        } else {
          setAgentState(payload.agent || 'antigravity', {
            state: payload.state || 'idle',
            action: payload.action ?? payload.tool ?? '',
            detail: payload.detail ?? payload.task ?? '',
            task: payload.task ?? '',
            workspace: payload.workspace ?? '',
            model: payload.model ?? '',
            resetTurn: Boolean(payload.resetTimer),
            lastEvent: payload.lastEvent || 'http',
          });
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err.message }));
      }
    });
    return;
  }

  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(renderDashboardHtml());
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end('{"ok":false,"error":"not_found"}');
});

// Poll BOTH Antigravity transcripts & Codex sessions every 500ms
pollAgyTranscripts();
pollCodexSessions();
setInterval(() => {
  pollAgyTranscripts();
  pollCodexSessions();
}, 500);

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.log(`[K10 Agent Monitor] Port ${PORT} already in use, exiting.`);
    process.exit(0);
  }
  console.error(err);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`[K10 Agent Monitor] Listening on http://0.0.0.0:${PORT}`);
  for (const item of getLanIps()) {
    console.log(`  LAN (${item.iface}): http://${item.ip}:${PORT}/`);
  }
  console.log(`  Watching Antigravity: ${AGY_BRAIN_DIR}`);
  console.log(`  Watching Codex:       ${CODEX_SESSIONS_DIR}`);
});
