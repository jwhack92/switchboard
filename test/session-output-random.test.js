'use strict';
// Sessions that print while anything happens to them: another one becomes the active one, a terminal
// goes to another window, a page is loaded again or crashes, an id changes, a session ends. Main holds
// some of the output back (session-output.js). Afterwards every terminal has, letter for letter, what
// its session printed: nothing lost, doubled or in another order. With the real parts of main, in the
// order in which main.js calls them, and messages that are on their way for a while.

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { createSessionOutput } = require('../session-output');
const { createSessionHandover } = require('../session-handover');
const { keepPiece } = require('../resize-redraw');

function loadRegistry(windows) {
  const { _load } = Module;
  Module._load = (name, ...rest) => (name === 'electron' ? { BrowserWindow: { fromId: (id) => windows.get(id) || null, getAllWindows: () => [...windows.values()], fromWebContents: () => null } } : _load(name, ...rest));
  try { delete require.cache[require.resolve('../window-registry')]; return require('../window-registry'); } finally { Module._load = _load; }
}

const randomOf = (seed) => () => { // mulberry32
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** One day of three sessions in two windows. isHeld: false sends each piece at once. */
function play(seed, { isHeld = true, steps = 120 } = {}) {
  const random = randomOf(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const wins = new Map();
  const registry = loadRegistry(wins);
  registry.init?.({ log: { info() {}, warn() {}, debug() {} } });
  let time = 0, count = 0;
  const timers = new Map();
  const active = new Map();
  const handover = createSessionHandover({ platform: 'linux' });
  const out = createSessionOutput({
    send: (id, data, mark) => registry.sendToOwner(id, 'terminal-data', id, data, mark),
    isActive: (id) => !isHeld || !active.get(registry.ownerId(id)) || active.get(registry.ownerId(id)) === id,
    setTimer: (fn, ms) => { timers.set(++count, { fn, at: time + ms }); return count; }, clearTimer: (n) => timers.delete(n), now: () => time,
  });
  registry.onBeforeSend(out.flushAll);

  // A page: its terminals, and the messages that are on their way to it.
  const ends = [];
  for (const id of [1, 2]) {
    const win = { id, inbox: [], terminals: new Map(), isDestroyed: () => false, webContents: { send: (...message) => win.inbox.push(message) } };
    wins.set(id, win);
    registry.register(win);
  }
  const read = (win, most = Infinity) => {
    for (; win.inbox.length && most > 0; most--) {
      const [channel, id, ...rest] = win.inbox.shift();
      const terminal = win.terminals.get(id);
      if (channel === 'history-begins') win.terminals.set(id, { text: '', mark: 0 });
      else if (channel === 'terminal-data' && terminal) { terminal.text += rest[0]; if (rest[1]) terminal.mark = rest[1]; }
      else if (channel === 'forked' && terminal) { win.terminals.delete(id); win.terminals.set(rest[0], terminal); }
      else if (channel === 'release-session') win.terminals.delete(id);
      else if (channel === 'process-exited' && terminal) ends.push([id, terminal.text]);
      else if (channel === 'history-sent') { const session = sessions.find((s) => s.id === id); if (session) handover.isIn(session, rest[0]); }
    }
  };

  const sessions = ['a', 'b', 'c'].map((id) => ({ id, said: '', n: 0, outputBuffer: [], outputBufferSize: 0, isPlainTerminal: true, rendererAttached: false }));
  const everyone = [...sessions];
  const print = (session) => {
    const data = `${session.id[0]}${++session.n}${'.'.repeat(Math.floor(random() * 5))} `;
    session.said += data;
    keepPiece(session, data, 1e6, 1e6);
    out.printed(session, session.id, data, handover.note(session, data));
  };
  const open = (session, win) => { // openTerminal of main.js
    const before = registry.setOwner(session.id, win.id);
    if (before != null) registry.sendTo(before, 'release-session', session.id);
    win.webContents.send('history-begins', session.id);
    out.drop(session);
    const messages = handover.attach(session);
    for (const message of messages) win.webContents.send('terminal-data', session.id, ...message);
    win.webContents.send('history-sent', session.id, session.given?.round);
    registry.broadcast('session-owner-changed', session.id);
  };
  const shownIn = (session) => wins.get(registry.ownerId(session.id));
  const snapshotOf = (win, id) => { const t = win.terminals.get(id); return t && t.mark ? { text: t.text, mark: t.mark, isHalf: false } : null; };
  const looksAt = (win, id) => { active.set(win.id, id); out.flushAll(); };
  for (const [i, session] of sessions.entries()) open(session, wins.get(1 + i % 2));

  const acts = {
    print: () => { for (let i = 0; i < 1 + random() * 4; i++) print(pick(sessions)); },
    wait: () => {
      time += random() * 60;
      for (const [n, { fn, at }] of [...timers]) if (at <= time) { timers.delete(n); fn(); }
    },
    read: () => read(pick([...wins.values()]), 1 + random() * 6),
    look: () => { const win = pick([...wins.values()]); looksAt(win, pick([null, ...registry.sessionsOwnedBy(win.id)])); },
    signal: () => registry.sendToOwner(pick(sessions).id, 'cli-busy-state', true),
    size: () => out.hurry(),
    move: () => { // hold-output, the snapshot, the move
      const session = pick(sessions), from = shownIn(session);
      if (!from) return;
      out.flush(session);
      handover.hold(session);
      if (random() < 0.8) read(from);
      if (random() < 0.5) print(session);
      const to = pick([...wins.values()]);
      handover.begin(session, { sessionId: session.id, windowId: to.id, snapshot: snapshotOf(from, session.id) });
      from.terminals.delete(session.id);
      if (random() < 0.5) print(session);
      open(session, to);
    },
    reload: (hasLeft = true) => { // leave-text of each terminal, then another page
      const win = pick([...wins.values()]);
      const own = sessions.filter((s) => shownIn(s) === win);
      if (hasLeft) for (const session of own) { const snapshot = snapshotOf(win, session.id); if (snapshot && handover.isShown(session)) handover.leave(session, snapshot); }
      if (random() < 0.5) acts.print();
      win.inbox.length = 0;
      win.terminals.clear();
      handover.pageGone(win.id, own);
      if (random() < 0.5) acts.print();
      for (const session of own) open(session, win);
    },
    crash: () => acts.reload(false),
    fork: () => {
      const session = pick(sessions), id = `${session.id[0]}${++count}`;
      const old = session.id;
      registry.rekeyOwner(old, id);
      session.id = id;
      for (const [win, one] of active) if (one === old) active.set(win, id);
      registry.sendToOwner(id, 'forked', old, id);
    },
    end: () => {
      if (sessions.length < 2 || random() < 0.8) return;
      const session = pick(sessions);
      print(session);
      out.flush(session);
      session.exited = true;
      registry.broadcast('process-exited', session.id);
      registry.clearOwner(session.id);
      sessions.splice(sessions.indexOf(session), 1);
    },
  };
  const names = ['print', 'print', 'print', 'print', 'wait', 'wait', 'read', 'read', 'look', 'signal', 'size', 'move', 'reload', 'crash', 'fork', 'end'];
  for (let i = 0; i < steps; i++) acts[pick(names)]();
  time += 1000;
  for (const { fn } of [...timers.values()]) fn();
  for (const win of wins.values()) read(win);

  for (const session of sessions) {
    const has = shownIn(session)?.terminals.get(session.id)?.text;
    if (has !== session.said) return { session: session.id, said: session.said, has };
  }
  for (const [id, text] of ends) { // whoever hears of the end has the last words by then
    const { said } = everyone.find((one) => one.exited && one.id === id);
    if (said !== text) return { ended: id, said, has: text };
  }
  return null;
}

test('whatever happens meanwhile, every terminal has what its session printed', () => {
  for (let seed = 0; seed < 3000; seed++) {
    const found = play(seed);
    assert.equal(found, null, `seed ${seed}: ${JSON.stringify(found)}`);
  }
});
