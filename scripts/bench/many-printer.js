'use strict';

// Stands in for claude in the scene of many sessions (many.js): the stand-in of the smoke check, and the typed
// line `toil <seconds>` makes it work as a real session does, in turns of about 40 s and a rest of 6 s:
//   its last lines are drawn anew ten times a second, its title changes every second, some output every 1.5 s;
//   its transcript gets a call and a result every 3 s; two agents write to theirs every 1.5 s, and others take
//   their place with each turn; every fifth session has a workflow; a file of its folder changes every 5 s, and
//   is committed at the end of a turn.
// Which fifth, and where in a turn it begins, comes from the id of the session.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { encodeProjectPath } = require('../../encode-project-path');
const { agentWriter } = require('../smoke/agents-page');
require('../smoke/claude-standin');

const args = process.argv.slice(4);
const sessionId = args[args.indexOf('--resume') + 1];
const number = parseInt(sessionId.slice(0, 6), 16);
const cwd = process.cwd();
const statusFile = path.join(os.homedir(), '.claude', 'sessions', `${process.pid}.json`);
const transcript = path.join(os.homedir(), '.claude', 'projects', encodeProjectPath(cwd), `${sessionId}.jsonl`);
const TICK_MS = 100, WORK = 400, REST = 60;
const SPINNER = ['\u2802', '\u2810'], IDLE = '\u2733';
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));

const git = (...list) => new Promise((resolve) => execFile('git', ['-c', 'user.name=Bench', '-c', 'user.email=bench@example.invalid', ...list], { cwd, env }, resolve));
const text = (size) => 'the invented boat unloads its crates and leaves again; '.repeat(Math.ceil(size / 55)).slice(0, size);

function tell(status) {
  fs.writeFileSync(statusFile, JSON.stringify({ pid: process.pid, sessionId, cwd, startedAt: Date.now() - Math.round(process.uptime() * 1000), status, statusUpdatedAt: Date.now() }));
}

function toil(seconds) {
  const w = agentWriter({ home: os.homedir(), cwd, session: sessionId });
  const until = Date.now() + seconds * 1000;
  let tick = number % (WORK + REST), turn = 0, line = 0, calls = 0;
  let agents = [], flow = null;
  const say = (type, content, usage) => fs.appendFileSync(transcript, JSON.stringify({
    isSidechain: false, sessionId, cwd, type, uuid: `${sessionId}-${process.pid}-${++calls}`, timestamp: new Date().toISOString(),
    message: { role: type, content, ...(type === 'assistant' && { id: `msg_${sessionId}_${process.pid}_${calls}`, model: 'claude-invented-1', usage: { input_tokens: 5, output_tokens: 300, cache_read_input_tokens: 20000, cache_creation_input_tokens: 900 } }) }, ...usage,
  }) + '\n');

  function begin() {
    turn++;
    tell('busy');
    say('user', `Question ${turn} about the harbor`);
    agents = [0, 1].map((n) => `${sessionId.slice(0, 6)}${process.pid}t${turn}n${n}`);
    for (const id of agents) {
      say('assistant', w.call(`toolu_${id}`, 'Agent', { description: `Count the masts ${id}`, prompt: 'Count', run_in_background: true }));
      w.begin({ id, name: `Count the masts ${id}`, task: 'Count', ms: Date.now() });
    }
    if (number % 5 === 0) {
      flow = { run: `wf_${process.pid}_${turn}`, entries: [] };
      w.begin({ id: `${agents[0]}w`, run: flow.run, name: 'buoy', phase: 'Look', task: 'Look', ms: Date.now() });
    }
  }
  function end() {
    for (const id of agents) say('user', [{ type: 'tool_result', tool_use_id: `toolu_${id}`, content: 'Counted.' }]);
    say('assistant', [{ type: 'text', text: `Answer ${turn}. ${text(600)}` }]);
    process.stdout.write(`\x1b]0;${IDLE} Invented task\x07`);
    tell('idle');
    git('commit', '-q', '-a', '-m', `Turn ${turn}`);
  }

  let drawn = 0;
  /** What is typed shows at once, as Claude does it. */
  const draw = redraw = (above = '') => {
    const erase = drawn ? `\r\x1b[${drawn}A\x1b[J` : '';
    drawn = 4;
    process.stdout.write(`\x1b[?2026h${erase}${above}\x1b[38;5;174m\u2722 Harboring\u2026\x1b[39m \x1b[2m(${Math.round(tick / 10)}s \u00b7 \u2193 ${tick * 37} tokens)\x1b[22m\r\n\x1b[2m${'\u2500'.repeat(60)}\x1b[22m\r\n> ${box}\r\n\x1b[2m${'\u2500'.repeat(60)}\x1b[22m\r\n\x1b[?2026l`);
  };

  begin();
  const timer = setInterval(() => {
    if (Date.now() > until) {
      clearInterval(timer);
      end();
      process.stdout.write('\r\ntoiled\r\n> ');
      return;
    }
    tick = (tick + 1) % (WORK + REST);
    if (tick === 0) begin();
    if (tick === WORK) end();
    if (tick >= WORK) return;
    let above = '';
    if (tick % 15 === 0) above = Array.from({ length: 12 }, () => `\x1b[3${1 + (++line % 6)}m\u25cf\x1b[0m ${line} the invented boat unloads \x1b[1mcrate ${line % 977}\x1b[0m and leaves again\x1b[K\r\n`).join('');
    draw(above);
    if (tick % 10 === 0) process.stdout.write(`\x1b]0;${SPINNER[tick / 10 % 2]} Invented task\x07`);
    if (tick % 30 === 0) {
      const id = `toolu_${process.pid}_${calls}`;
      say('assistant', w.call(id, 'Read', { file_path: path.join(cwd, 'README.md') }));
      say('user', [{ type: 'tool_result', tool_use_id: id, content: text(4000) }]);
    }
    agents.forEach((id, n) => {
      if (tick % 15 !== n * 7) return;
      w.add(id, w.line('assistant', w.call(`t${tick}`, 'Grep', { pattern: 'tide' }), Date.now()) + w.line('user', [{ type: 'tool_result', tool_use_id: `t${tick}`, content: text(2500) }], Date.now()));
    });
    if (flow && tick % 50 === 25) {
      flow.entries.push({ type: 'started', key: `k${tick}` }, ...(tick > 50 ? [{ type: 'result', key: `k${tick - 50}` }] : []));
      w.journal(flow.run, flow.entries);
    }
    if (tick % 50 === 40) fs.appendFileSync(path.join(cwd, `work-${number % 7}.md`), `Line of turn ${turn} at ${tick}\n`);
  }, TICK_MS);
}

let typed = '', box = '', redraw = null;
process.stdin.on('data', (chunk) => {
  for (const ch of String(chunk)) {
    if (ch !== '\r') {
      typed += ch;
      if (redraw && ch >= ' ') { box = box.length < 30 ? box + ch : ch; redraw(); }
      continue;
    }
    const [, seconds] = /toil (\d+)$/.exec(typed) || [];
    typed = '';
    if (seconds) toil(Number(seconds));
  }
});
