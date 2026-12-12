'use strict';

// Ultra-fast Antigravity lifecycle hook reporter.
// Reads hook JSON payload from stdin, posts it to the local K10 monitor server
// with a short timeout (so it NEVER blocks or slows down Antigravity), and prints
// a valid empty protojson response on stdout.

const http = require('http');

const PORT = Number(process.env.K10_MONITOR_PORT || 8765);
const TIMEOUT_MS = 350;

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  input += chunk;
});

function finish() {
  // Always return empty JSON object so we never alter tool permissions or stop behavior.
  process.stdout.write('{}');
  process.exit(0);
}

process.stdin.on('end', () => {
  let payload = {};
  try {
    payload = input.trim() ? JSON.parse(input) : {};
  } catch {
    process.stdout.write('{}');
    process.exit(0);
    return;
  }

  const eventName = payload.hookEventName || '';
  const body = JSON.stringify({
    hookEventName: eventName,
    conversationId: payload.conversationId || '',
    cwd: payload.cwd || '',
    workspacePaths: payload.workspacePaths || [],
    modelName: payload.modelName || '',
    lastUserInput: payload.lastUserInput || '',
    invocationNum: payload.invocationNum,
    toolCall: payload.toolCall ? {
      name: payload.toolCall.name || '',
      args: payload.toolCall.args ? {
        toolSummary: payload.toolCall.args.toolSummary,
        Path: payload.toolCall.args.Path,
      } : undefined,
    } : undefined,
    error: payload.error || '',
    terminationReason: payload.terminationReason || '',
  });

  const req = http.request(
    {
      hostname: '127.0.0.1',
      port: PORT,
      path: '/api/event',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
      timeout: TIMEOUT_MS,
    },
    (res) => {
      res.resume();
      res.on('end', () => finish(eventName));
    }
  );

  req.on('timeout', () => {
    req.destroy();
    finish(eventName);
  });

  req.on('error', () => {
    finish(eventName);
  });

  req.write(body);
  req.end();
});
