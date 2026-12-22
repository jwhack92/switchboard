'use strict';

// The busy side of the stand-in for claude, for `npm run smoke -- --endurance`.
// claude-standin.js hands over to it when SMOKE_LIVE is set.
//
// It behaves like a session at work, in turns of a fixed length: a status line
// that is drawn anew several times a second, a title that changes, bursts of
// output, a transcript that grows by a question and an answer, then a quiet
// time. What is typed shows at once between two redraws.
//
// Some typed words make it do more:
//   diff    asks the app to show a change of README.md, as Claude does before an edit
//   clear   goes on under a new id, as /clear does

const fs = require('fs');
const os = require('os');
const path = require('path');
const { randomUUID } = require('crypto');
const WebSocket = require('ws');

const TICK_MS = 120;
const WORK_TICKS = 60;   // about 7 s
const QUIET_TICKS = 40;  // about 5 s
const BURST_LINES = 40;
// More than a terminal keeps (10,000 lines), so that no later line makes it larger.
const FIRST_LINES = 10500;
const SPINNER = ['\u2802', '\u2810']; // the two frames of Claude's title while it works
const IDLE = '\u2733';

/** remember and tellStatus are the ones of claude-standin.js. */
function live({ word, sessionId, remember, tellStatus }) {
  let id = sessionId;
  let typed = '';
  let drawn = 0; // lines of the block at the bottom that is on screen now
  let line = 0;
  let turn = 0;
  // Each one at another point of its turn, so that they do not all work at once.
  let tick = process.pid * 7 % (WORK_TICKS + QUIET_TICKS);

  const text = (n) => `${String(n).padStart(7)}  the invented harbor log goes on: a boat came in and unloaded its crates, number ${n * 31 % 997}`;
  const erase = () => (drawn ? `\r${drawn > 1 ? `\x1b[${drawn - 1}A` : ''}\x1b[J` : '');
  const block = (status) => { drawn = 3; return `${status}\r\n> ${typed}\r\n  invented model | context ${turn % 100}% | ${tick}`; };
  const status = () => (tick < WORK_TICKS ? `\x1b[33m* Working\u2026\x1b[0m (${Math.round(tick * TICK_MS / 1000)}s, ${turn * 37 + tick} tokens)` : `* Done, turn ${turn}`);
  /** Everything between the two marks is drawn at once (DECSET 2026). */
  const draw = (above = '') => process.stdout.write(`\x1b[?2026h${erase()}${above}${block(status())}\x1b[?2026l`);
  const lines = (count) => Array.from({ length: count }, () => text(++line)).join('\r\n') + '\r\n';
  const title = (sign) => process.stdout.write(`\x1b]0;${sign} Invented task ${turn}\x07`);

  function step() {
    tick = (tick + 1) % (WORK_TICKS + QUIET_TICKS);
    if (tick === 0) { turn++; tellStatus('busy', undefined, id); }
    if (tick > WORK_TICKS) return; // quiet: nothing is drawn
    if (tick === WORK_TICKS) {
      remember(`Question ${turn}`, id);
      title(IDLE);
      tellStatus('idle', undefined, id);
    } else if (tick % 8 === 0) title(SPINNER[tick / 8 % 2]);
    draw(tick % 20 === 10 ? lines(BURST_LINES) : '');
  }

  /** What Claude sends before it edits a file, over the connection the app made for it. */
  function showDiff() {
    const port = process.env.CLAUDE_CODE_SSE_PORT;
    const lock = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'ide', `${port}.lock`), 'utf8'));
    const file = path.join(process.cwd(), 'README.md');
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, 'mcp', { headers: { 'x-claude-code-ide-authorization': lock.authToken } });
    ws.on('open', () => ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'openDiff', arguments: {
      old_file_path: file, new_file_path: file, tab_name: 'README.md', new_file_contents: fs.readFileSync(file, 'utf8') + 'One more line.\n',
    } } })));
    ws.on('message', (data) => { draw(`diff: ${JSON.parse(data).result.content[0].text}\r\n`); ws.close(); });
    ws.on('error', (err) => draw(`diff: ${err.message}\r\n`));
  }

  /** The transcript of the new id, with the note of the hook that says which terminal it belongs to. */
  function clear() {
    const from = id;
    id = randomUUID();
    const notes = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'claude-ctx');
    fs.mkdirSync(notes, { recursive: true });
    fs.writeFileSync(path.join(notes, `${id}.origin.json`), JSON.stringify({
      v: 1, session_id: id, source: 'clear', cleared_from: from, prior: [], host_token: process.env.SWITCHBOARD_TERMINAL_ID, ts: Date.now() / 1000,
    }));
    remember('after the clear', id);
    tellStatus(tick < WORK_TICKS ? 'busy' : 'idle', undefined, id);
    draw(`cleared: ${id}\r\n`);
  }

  // The real program takes its status file away when its terminal closes.
  process.on('SIGHUP', () => { tellStatus(null); process.exit(0); });
  process.stdout.write(`${lines(FIRST_LINES)}stand-in ready ${word}\r\n`);
  tellStatus(tick < WORK_TICKS ? 'busy' : 'idle', undefined, id);
  title(tick < WORK_TICKS ? SPINNER[0] : IDLE);
  draw();
  setInterval(step, TICK_MS);
  process.stdin.on('data', (chunk) => {
    for (const ch of String(chunk)) {
      if (ch !== '\r') { typed += ch; continue; }
      const said = typed;
      typed = '';
      draw(`heard: ${said}\r\n`);
      if (said === 'diff') showDiff();
      if (said === 'clear') clear();
    }
    draw();
  });
}

module.exports = { live };
