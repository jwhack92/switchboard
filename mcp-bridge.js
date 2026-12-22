/**
 * mcp-bridge.js — Per-session WebSocket MCP server for Switchboard.
 *
 * Each Claude CLI PTY gets its own MCP server so the CLI can send
 * openDiff / openFile / closeAllDiffTabs / getDiagnostics calls
 * to Switchboard's file panel instead of a VS Code extension.
 */

const { WebSocketServer } = require('ws');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const { readTextFile } = require('./text-file');

const IDE_DIR = path.join(os.homedir(), '.claude', 'ide');

/** Claude Code was seen to connect again by itself for about this long after its server had gone. */
const RECONNECT_MS = 20 * 1000;

// sessionId → ServerEntry
const servers = new Map();

// ── Helpers ──────────────────────────────────────────────────────────

function ensureIdeDir() {
  fs.mkdirSync(IDE_DIR, { recursive: true });
}

/** Get a random free port from the OS. */
function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

/** Build the JSON-RPC 2.0 response envelope. */
function rpcResult(id, result) {
  return JSON.stringify({ jsonrpc: '2.0', id, result });
}

function rpcError(id, code, message) {
  return JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } });
}

// ── MCP Tool Schemas ─────────────────────────────────────────────────

const MCP_TOOLS = [
  {
    name: 'openDiff',
    description: 'Open a diff view for a file edit',
    inputSchema: {
      type: 'object',
      properties: {
        old_file_path: { type: 'string' },
        new_file_path: { type: 'string' },
        new_file_contents: { type: 'string' },
        tab_name: { type: 'string' },
      },
      required: ['old_file_path', 'new_file_path', 'new_file_contents', 'tab_name'],
    },
  },
  {
    name: 'openFile',
    description: 'Open a file in the editor',
    inputSchema: {
      type: 'object',
      properties: {
        filePath: { type: 'string' },
        preview: { type: 'boolean' },
        startText: { type: 'string' },
        endText: { type: 'string' },
        selectToEndOfLine: { type: 'boolean' },
        makeFrontmost: { type: 'boolean' },
      },
      required: ['filePath'],
    },
  },
  {
    name: 'close_tab',
    description: 'Close a specific diff tab by name',
    inputSchema: {
      type: 'object',
      properties: { tab_name: { type: 'string' } },
      required: ['tab_name'],
    },
  },
  {
    name: 'closeAllDiffTabs',
    description: 'Close all open diff tabs',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'getDiagnostics',
    description: 'Get diagnostics for a file',
    inputSchema: {
      type: 'object',
      properties: { uri: { type: 'string' } },
    },
  },
];

// ── JSON-RPC Message Handler ─────────────────────────────────────────

function handleMessage(entry, raw, log) {
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch {
    log.warn('[mcp] Received invalid JSON');
    return;
  }

  const { id, method, params } = msg;

  // Notifications (no id) — fire-and-forget
  if (id === undefined || id === null) {
    if (method === 'notifications/initialized') {
      log.info(`[mcp] session=${entry.sessionId} CLI initialized`);
    }
    return;
  }

  // Requests (have id) — must respond
  switch (method) {
    case 'initialize':
      return sendResult(entry, id, {
        protocolVersion: '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'Switchboard', version: '1.0.0' },
      });

    case 'tools/list':
      return sendResult(entry, id, { tools: MCP_TOOLS });

    case 'tools/call':
      return handleToolCall(entry, id, params, log);

    default:
      log.debug(`[mcp] session=${entry.sessionId} unhandled method: ${method}`);
      return sendError(entry, id, -32601, `Method not found: ${method}`);
  }
}

function sendResult(entry, id, result) {
  if (entry.ws && entry.ws.readyState === 1) {
    entry.ws.send(rpcResult(id, result));
  }
}

function sendError(entry, id, code, message) {
  if (entry.ws && entry.ws.readyState === 1) {
    entry.ws.send(rpcError(id, code, message));
  }
}

// ── Tool Call Dispatch ───────────────────────────────────────────────

async function handleToolCall(entry, rpcId, params, log) {
  const toolName = params?.name;
  const args = params?.arguments || {};

  switch (toolName) {
    case 'openDiff':
      return handleOpenDiff(entry, rpcId, args, log);
    case 'openFile':
      return handleOpenFile(entry, rpcId, args, log);
    case 'close_tab':
      return handleCloseTab(entry, rpcId, args, log);
    case 'closeAllDiffTabs':
      return handleCloseAllDiffTabs(entry, rpcId, log);
    case 'getDiagnostics':
      return handleGetDiagnostics(entry, rpcId);
    default:
      return sendError(entry, rpcId, -32602, `Unknown tool: ${toolName}`);
  }
}

/** Gives the page of the session's window an open diff. False when there is no window. */
function showDiff(entry, diffId) {
  if (!entry.mainWindow || entry.mainWindow.isDestroyed()) return false;
  entry.mainWindow.webContents.send('mcp-open-diff', entry.sessionId, diffId, entry.pendingDiffs.get(diffId).data);
  return true;
}

/** The connection a diff came over is gone, so nobody can be given the answer any more. */
function dropDiffsOf(entry, ws) {
  for (const [diffId, pending] of entry.pendingDiffs) {
    if (pending.ws !== ws) continue;
    entry.pendingDiffs.delete(diffId);
    if (entry.mainWindow && !entry.mainWindow.isDestroyed()) {
      entry.mainWindow.webContents.send('mcp-close-tab', entry.sessionId, diffId);
    }
  }
}

async function handleOpenDiff(entry, rpcId, args, log) {
  const { old_file_path, new_file_contents, tab_name } = args;

  // Read the current file from disk
  let oldContent = '';
  try {
    oldContent = fs.readFileSync(old_file_path, 'utf8');
  } catch {
    log.debug(`[mcp] Could not read ${old_file_path} — treating as new file`);
  }

  const diffId = crypto.randomUUID();

  // Kept until the user answers it or the CLI closes it. A session with no
  // window (its window was closed, or it is on its way to another one) is a
  // normal state: whichever page opens the session is given the diff then
  // (setMcpWindow). Till then the question waits, as one in the terminal does.
  const diffPromise = new Promise((resolve) => {
    entry.pendingDiffs.set(diffId, {
      resolve, rpcId, tabName: tab_name, ws: entry.ws,
      data: { oldFilePath: old_file_path, oldContent, newContent: new_file_contents, tabName: tab_name },
    });
  });
  if (!showDiff(entry, diffId)) log.info(`[mcp] openDiff for ${entry.sessionId} waits: no window shows the session`);

  // Await user action
  const result = await diffPromise;

  // Send JSON-RPC response back to Claude CLI
  if (result.action === 'accept-edited') {
    // User accepted with edits — return FILE_SAVED + new content
    sendResult(entry, rpcId, {
      content: [
        { type: 'text', text: 'FILE_SAVED' },
        { type: 'text', text: result.content },
      ],
    });
  } else if (result.action === 'accept') {
    // User closed tab (accept as-is)
    sendResult(entry, rpcId, {
      content: [{ type: 'text', text: 'TAB_CLOSED' }],
    });
  } else {
    // User rejected
    sendResult(entry, rpcId, {
      content: [{ type: 'text', text: 'DIFF_REJECTED' }],
    });
  }
}

async function handleOpenFile(entry, rpcId, args, log) {
  const { filePath, preview, startText, endText } = args;

  let text = { content: '' };
  try {
    text = readTextFile(filePath);
  } catch (err) {
    log.debug(`[mcp] Could not read ${filePath}: ${err.message}`);
  }

  if (entry.mainWindow && !entry.mainWindow.isDestroyed()) {
    entry.mainWindow.webContents.send('mcp-open-file', entry.sessionId, {
      filePath,
      ...text,
      preview: preview ?? false,
      startText: startText || '',
      endText: endText || '',
    });
  }

  sendResult(entry, rpcId, {
    content: [{ type: 'text', text: 'ok' }],
  });
}

async function handleCloseTab(entry, rpcId, args, log) {
  const { tab_name } = args;
  log.debug(`[mcp] session=${entry.sessionId} close_tab: ${tab_name}`);

  // Find the pending diff by tab_name
  for (const [diffId, pending] of entry.pendingDiffs) {
    if (pending.tabName === tab_name) {
      entry.pendingDiffs.delete(diffId);
      pending.resolve({ action: 'accept' });

      // Notify renderer to close the tab
      if (entry.mainWindow && !entry.mainWindow.isDestroyed()) {
        entry.mainWindow.webContents.send('mcp-close-tab', entry.sessionId, diffId);
      }
      break;
    }
  }

  sendResult(entry, rpcId, {
    content: [{ type: 'text', text: 'ok' }],
  });
}

async function handleCloseAllDiffTabs(entry, rpcId, log) {
  log.debug(`[mcp] session=${entry.sessionId} closeAllDiffTabs`);

  // Resolve all pending diffs as TAB_CLOSED
  for (const [diffId, pending] of entry.pendingDiffs) {
    pending.resolve({ action: 'accept' });
  }
  entry.pendingDiffs.clear();

  if (entry.mainWindow && !entry.mainWindow.isDestroyed()) {
    entry.mainWindow.webContents.send('mcp-close-all-diffs', entry.sessionId);
  }

  sendResult(entry, rpcId, {
    content: [{ type: 'text', text: 'ok' }],
  });
}

async function handleGetDiagnostics(entry, rpcId) {
  sendResult(entry, rpcId, {
    content: [{ type: 'text', text: '[]' }],
  });
}

// ── Public API ───────────────────────────────────────────────────────

/**
 * Start an MCP WebSocket server for a session.
 * known: { port, authToken } its program already has; rejects when that port is taken.
 * @returns {{ port: number, authToken: string }}
 */
async function startMcpServer(sessionId, workspaceFolders, mainWindow, log, known = null) {
  ensureIdeDir();

  const port = known ? known.port : await findFreePort();
  const authToken = known ? known.authToken : crypto.randomUUID();

  const wss = new WebSocketServer({
    port,
    host: '127.0.0.1',
    handleProtocols: (protocols) => {
      if (protocols.has('mcp')) return 'mcp';
      return false;
    },
  });

  // Before the lock file: that of a port somebody else has is not ours to write.
  if (known) await new Promise((resolve, reject) => { wss.once('listening', resolve); wss.once('error', reject); });

  const lockFilePath = path.join(IDE_DIR, `${port}.lock`);
  const lockData = JSON.stringify({
    pid: process.pid,
    workspaceFolders,
    ideName: 'Switchboard',
    transport: 'ws',
    runningInWindows: false,
    authToken,
  });
  // Create lockfile only readable by user (it contains the MCP auth token)
  try {
    fs.writeFileSync(lockFilePath, lockData, { encoding: 'utf8', mode: 0o600 });
  } catch (err) {
    // Nobody gets to know this server, so nobody would ever end it.
    wss.on('error', () => {});
    wss.close();
    try { fs.unlinkSync(lockFilePath); } catch {}
    throw err;
  }

  const entry = {
    sessionId,
    wss,
    port,
    authToken,
    lockFilePath,
    mainWindow,
    ws: null,
    pendingDiffs: new Map(),
  };

  wss.on('connection', (ws, req) => {
    // Validate auth
    const headerAuth = req.headers['x-claude-code-ide-authorization'];
    if (headerAuth !== authToken) {
      log.warn(`[mcp] session=${sessionId} rejected connection: bad auth`);
      ws.close(4001, 'Unauthorized');
      return;
    }

    log.info(`[mcp] session=${sessionId} CLI connected on port ${port}`);

    // Close any previous connection
    if (entry.ws) {
      try { entry.ws.close(); } catch {}
    }
    entry.ws = ws;
    setLost(entry, false);

    ws.on('message', (data) => {
      handleMessage(entry, data.toString(), log);
    });

    ws.on('close', () => {
      if (entry.ws === ws) entry.ws = null;
      dropDiffsOf(entry, ws);
      log.debug(`[mcp] session=${sessionId} CLI disconnected`);
    });

    ws.on('error', (err) => {
      log.debug(`[mcp] session=${sessionId} ws error: ${err.message}`);
    });
  });

  wss.on('error', (err) => {
    log.error(`[mcp] session=${sessionId} server error: ${err.message}`);
  });

  servers.set(sessionId, entry);
  log.info(`[mcp] session=${sessionId} server started on port ${port}`);

  return { port, authToken };
}

/** Tells the page whether its session has lost the connection to the app for good. */
function setLost(entry, lost) {
  if (!!entry.lost === lost) return;
  entry.lost = lost;
  if (entry.mainWindow && !entry.mainWindow.isDestroyed()) entry.mainWindow.webContents.send('mcp-lost', entry.sessionId, lost);
}

/**
 * The server of a session that went on without the app, where its program looks for
 * it. Claude Code connects again by itself, but only for a while. Where it does not,
 * or the port has been taken, the session goes on without diffs and files in the app.
 * Resolves to what startMcpServer() gives, or null.
 */
async function takeBackMcpServer(sessionId, workspaceFolders, log, known, waitMs = RECONNECT_MS) {
  // There from the start: a window can open the session, and the session can end, before the port answers.
  const early = { sessionId, pendingDiffs: new Map(), mainWindow: null, lost: false };
  servers.set(sessionId, early);
  let made;
  try {
    made = await startMcpServer(sessionId, workspaceFolders, null, log, known);
  } catch (err) {
    log.info(`[mcp] session=${sessionId} goes on without the app's files and diffs: ${err.message}`);
    setLost(early, true);
    return null;
  }
  if (early.over) { shutdownMcpServer(sessionId); return null; }
  const entry = servers.get(sessionId);
  entry.mainWindow = early.mainWindow;
  setTimeout(() => {
    if (entry.ws || entry.over) return;
    log.info(`[mcp] session=${entry.sessionId} did not connect again`);
    setLost(entry, true);
  }, waitMs).unref();
  return made;
}

/**
 * Shut down the MCP server for a session.
 */
function shutdownMcpServer(sessionId) {
  const entry = servers.get(sessionId);
  if (!entry) return;
  entry.over = true;
  setLost(entry, false); // one that is started again has a new server

  // Resolve all pending diffs
  for (const [, pending] of entry.pendingDiffs) {
    pending.resolve({ action: 'accept' });
  }
  entry.pendingDiffs.clear();

  // Close WebSocket
  if (entry.ws) {
    try { entry.ws.close(); } catch {}
  }

  // Close server
  try { entry.wss.close(); } catch {}

  // Delete lock file
  try { fs.unlinkSync(entry.lockFilePath); } catch {}

  servers.delete(sessionId);
}

/**
 * Shut down all MCP servers (app quit). goesOn(sessionId): its program outlives
 * the app. A diff that waits there gets no answer from here, for nobody has given one.
 */
function shutdownAll(goesOn = () => false) {
  for (const [sessionId, entry] of servers) {
    if (goesOn(sessionId)) entry.pendingDiffs.clear();
    shutdownMcpServer(sessionId);
  }
}

/**
 * Resolve a pending diff from the renderer.
 * @param {string} action - 'accept' | 'accept-edited' | 'reject'
 * @param {string|null} editedContent - modified content (for accept-edited)
 */
function resolvePendingDiff(sessionId, diffId, action, editedContent) {
  const entry = servers.get(sessionId);
  if (!entry) return;

  const pending = entry.pendingDiffs.get(diffId);
  if (!pending) return;

  entry.pendingDiffs.delete(diffId);
  pending.resolve({ action, content: editedContent });
}

/**
 * What the user has made of an open diff so far. The page that opens the
 * session next shows it: a move and a reload do not cost what was typed.
 */
function keepDiffDraft(sessionId, diffId, text) {
  const pending = servers.get(sessionId)?.pendingDiffs.get(diffId);
  if (pending && typeof text === 'string') pending.data.draft = text;
}

/**
 * A file or a folder was renamed. The page follows in what it shows
 * (public/file-renames.js); the one that is given an open diff next has to get
 * the new name too, or Save there finds no file.
 */
function moveDiffFiles(from, to) {
  const key = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  for (const { pendingDiffs } of servers.values()) {
    for (const { data } of pendingDiffs.values()) {
      if (!data.oldFilePath) continue;
      const file = path.resolve(data.oldFilePath);
      if (key(file) === key(from) || key(file).startsWith(key(from + path.sep))) data.oldFilePath = to + file.slice(from.length);
    }
  }
}

/**
 * Re-key a server entry when session ID changes (e.g. fork).
 */
function rekeyMcpServer(oldId, newId) {
  const entry = servers.get(oldId);
  if (!entry) return;

  servers.delete(oldId);
  entry.sessionId = newId;
  servers.set(newId, entry);
}

/**
 * Point a session's IDE messages at a different window.
 *
 * `entry.mainWindow` was captured once when the PTY spawned and never refreshed,
 * so after a session moved windows its diffs kept going to the window it came
 * from — and were silently dropped by the isDestroyed() guards if that window
 * had closed. Called on every attach, so the diff panel always opens where the
 * session actually is.
 *
 * The page is a new one, or has not shown the session for a while. So it first
 * drops what it may still have, which can be answered by now, and then gets
 * every diff that is still open.
 */
function setMcpWindow(sessionId, win) {
  const entry = servers.get(sessionId);
  if (!entry) return false;
  entry.mainWindow = win || null;
  if (win && !win.isDestroyed()) {
    win.webContents.send('mcp-close-all-diffs', entry.sessionId);
    if (entry.lost) win.webContents.send('mcp-lost', entry.sessionId, true);
    for (const diffId of entry.pendingDiffs.keys()) showDiff(entry, diffId);
  }
  return true;
}

module.exports = {
  startMcpServer,
  takeBackMcpServer,
  shutdownMcpServer,
  shutdownAll,
  resolvePendingDiff,
  keepDiffDraft,
  moveDiffFiles,
  rekeyMcpServer,
  setMcpWindow,
};
