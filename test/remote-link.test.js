'use strict';
// Remote Control of a session: what counts as its sign on the screen of Claude
// Code (public/remote-link.js, on the real xterm), what main holds and opens
// (remote-link.js), and what the menus offer.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Terminal } = require('@xterm/xterm');
const PromptScreen = require('../public/prompt-screen');
const { addressOf } = require('../public/remote-link');
const { registerRemoteLink, remoteOfFile, forLog } = require('../remote-link');
const { createSessionSignals } = require('../session-signals');

const FILE = path.join(__dirname, '..', 'public', 'remote-link.js');
const ADDRESS = 'https://claude.ai/code/session_01AbC-d_9';
const RULE = '\u2500'.repeat(60);
const link = (text, uri = ADDRESS) => `\x1b]8;id=r;${uri}\x07\x1b[2m${text}\x1b[0m\x1b]8;;\x07`;
/** The screen of the program: the conversation, the box with `draft`, the rows under it. */
const screen = (foot, { draft = '', above = '\u25cf done' } = {}) =>
  `\x1b[2J\x1b[H${[above, '', RULE, `\u276f ${draft}\x1b7`, RULE, ...[].concat(foot)].join('\r\n')}\x1b8`;

function page({ cols = 80 } = {}) {
  const terminal = new Terminal({ cols, rows: 14, allowProposedApi: true });
  const entry = { terminal, closed: false, session: { sessionId: 'a', projectPath: '/w' } };
  const h = { terminal, entry, reported: [], notes: [], copied: [], opened: [], typed: [], shown: [], blocked: '', answer: { typed: true, why: '' } };
  h.signals = new Map([['a', { live: true }]]);
  const ctx = {
    console, sessionSignals: h.signals, openSessions: new Map([['a', entry]]), sessionMap: new Map(),
    openSessionHere: async (session) => { h.shown.push(session.sessionId); },
    copyText: async (text) => { h.copied.push(text); return true; },
    showCopyNote: (text) => h.notes.push(text),
    window: {
      PromptScreen,
      PromptTyping: { whyNot: () => h.blocked, typeSlashCommand: async (target, text) => { h.typed.push([target.id, text]); return h.answer; } },
      api: {
        // As main does: the next look finds it held.
        reportRemoteLink: async (id, remote) => {
          h.reported.push(remote && remote.address);
          h.signals.set(id, { live: true, ...(remote && { remote: { ...remote } }) });
        },
        openRemoteLink: async (id) => { h.opened.push(id); return h.canOpen !== false; },
      },
    },
  };
  vm.runInNewContext(fs.readFileSync(FILE, 'utf8'), ctx, { filename: FILE });
  h.remote = ctx.window.RemoteLink;
  h.write = (text) => new Promise((done) => { terminal.write(text, done); });
  h.look = () => {
    const { active } = terminal.buffer;
    const rows = Array.from({ length: terminal.rows }, (_, y) => active.getLine(active.baseY + y).translateToString(true));
    h.remote.look('a', entry, { rows, cursorY: active.cursorY, cursorX: active.cursorX });
    return h.reported.at(-1);
  };
  h.names = () => Array.from(h.remote.actionsFor('a'), (action) => action.name);
  return h;
}

test('an address is a session at claude.ai over https, and nothing that only looks like one', () => {
  assert.equal(addressOf(ADDRESS), ADDRESS);
  assert.equal(addressOf(`${ADDRESS}?m=0&x=1#top`), ADDRESS, 'only the session itself');
  for (const other of ['http://claude.ai/code/session_1', 'https://claude.ai.evil.example/code/session_1', 'https://claude.ai@evil.example/code/session_1',
    'https://user@claude.ai/code/session_1', 'https://claude.ai:8443/code/session_1', 'https://evil.example/https://claude.ai/code/session_1',
    'https://www.claude.ai/code/session_1', 'https://claude.ai/code/', 'https://claude.ai/code', 'https://claude.ai/share/session_1',
    'https://claude.ai/code/../logout', 'https://claude.ai/code/a/b', 'https://claude.ai/code/a%2fb', 'https://claude.ai/code/a b', 'https://claude.ai\\@evil.example/code/a',
    `${ADDRESS}\n`, `${ADDRESS}?a\r\nb`, ` ${ADDRESS}`, 'javascript:alert(1)//https://claude.ai/code/a', `https://claude.ai/code/${'a'.repeat(600)}`, '', null, undefined, 5, {}, [ADDRESS]]) {
    assert.equal(addressOf(other), null, String(other));
  }
});

test('the sign under the box is read with its address, once', async () => {
  for (const foot of [`  ? for shortcuts   ${link('/rc active')}`, `  ${link('/rc')}`, ['  my \u4e2d\u6587 status', `  \u4e2d\u6587 \u00b7 ${link('/rc active')} \u00b7 more`]]) {
    const h = page();
    await h.write(screen(foot));
    assert.equal(h.look(), ADDRESS, JSON.stringify(foot));
    h.look();
    assert.equal(h.reported.length, 1, 'main is told when it is new');
  }
});

test('without a link "/rc active" says that it is connected, and a bare "/rc" says nothing', async () => {
  const h = page();
  await h.write(screen('  /rc active'));
  assert.equal(h.look(), null);
  assert.equal(h.reported.length, 1);
  for (const foot of ['  /rc', '  /rc failed', link('/rc failed'), '  /rc connecting', '  ~/rc active', '  /rcfile active', '  on branch/rc active', link('/rc', 'https://evil.example/code/a')]) {
    const other = page();
    await other.write(screen(foot));
    other.look();
    assert.deepEqual(other.reported, [], JSON.stringify(foot));
  }
  const evil = page();
  await evil.write(screen(link('/rc active', 'https://evil.example/code/session_1')));
  evil.look();
  assert.deepEqual(evil.reported, [null], 'connected, and the address is not taken');
});

test('what stands anywhere but under an empty box is not the sign', async () => {
  const signed = link('/rc active');
  for (const [name, text] of [
    ['the conversation', screen('  status', { above: `\u25cf ${signed}` })],
    ['the list of commands under a half-typed one', screen(`  ${signed}`, { draft: '/r' })],
    ['a question', `\x1b[2J\x1b[H${[RULE, ' Do you want to proceed?', ' \u276f 1. Yes', '   2. No', ' Esc to cancel', `  ${signed}`].join('\r\n')}`],
    ['a full-screen program', `\x1b[?1049h${screen(signed)}`],
    ['a plain shell', `\x1b[2J\x1b[H$ ${signed}`],
  ]) {
    const h = page();
    await h.write(text);
    h.look();
    assert.deepEqual(h.reported, [], name);
  }
});

test('the mark goes when the connection failed, or when the sign is gone at two looks', async () => {
  const connected = async () => {
    const h = page();
    await h.write(screen(link('/rc active')));
    h.look();
    return h;
  };
  let h = await connected();
  await h.write(screen('  /rc failed'));
  h.look();
  assert.deepEqual(h.reported, [ADDRESS, null]);
  assert.equal(h.signals.get('a').remote, undefined);

  h = await connected();
  await h.write(screen('  Press Ctrl-C again to exit'));
  h.look();
  assert.equal(h.reported.length, 1, 'something else can stand there for a moment');
  await h.write(screen(link('/rc active')));
  h.look();
  await h.write(screen('  status'));
  h.look();
  assert.equal(h.reported.length, 1, 'the looks without it are counted anew');
  h.look();
  assert.equal(h.reported.length, 2);
});

test('a terminal that got narrower does not say that it was disconnected, nor does a screen without the box', async () => {
  const h = page();
  await h.write(screen(link('/rc active')));
  h.look();
  h.terminal.resize(62, 14);
  await h.write(screen('  status'));
  for (let i = 0; i < 4; i++) h.look();
  assert.equal(h.reported.length, 1);
  h.terminal.resize(80, 14);
  await h.write('\x1b[2J\x1b[Hthinking');
  for (let i = 0; i < 4; i++) h.look();
  assert.equal(h.reported.length, 1);
});

test('a session that comes from a wider window keeps its mark, and one that goes full screen loses it', async () => {
  const h = page({ cols: 62 });
  h.signals.get('a').remote = { address: ADDRESS, cols: 100 };
  await h.write(screen('  status'));
  for (let i = 0; i < 4; i++) h.look();
  assert.deepEqual(h.reported, []);

  const full = page();
  await full.write(screen(link('/rc active')));
  full.look();
  await full.write(`\x1b[?1049h${screen(link('/rc active'))}`);
  full.look();
  assert.equal(full.reported.length, 1, 'a page that is there for a moment');
  full.look();
  assert.deepEqual(full.reported, [ADDRESS, null], 'from now on nothing says that it is still connected');
});

test('the menus: turn on, or open and copy, or show the link when only the program knows it', async () => {
  const h = page();
  assert.deepEqual(h.names(), ['Turn on Remote Control']);
  h.signals.get('a').remote = { address: null };
  assert.deepEqual(h.names(), ['Show the Remote Control link']);
  h.signals.get('a').remote = { address: ADDRESS };
  assert.deepEqual(h.names(), ['Open in the browser', 'Copy the link']);
  const [open, copy] = h.remote.actionsFor('a');
  await open.run();
  await copy.run();
  assert.deepEqual([h.opened, h.copied], [['a'], [ADDRESS]]);
  h.canOpen = false;
  await open.run();
  assert.match(h.notes.at(-1), /^Not opened/);
  h.signals.delete('a');
  await copy.run();
  assert.match(h.notes.at(-1), /^Not copied/);
  assert.equal(h.copied.length, 1);

  h.entry.session.type = 'terminal';
  assert.deepEqual(h.names(), [], 'a plain terminal');
  delete h.entry.session.type;
  h.entry.closed = true;
  assert.deepEqual(h.names(), [], 'an ended session');
});

test('turning it on types the command, shows the session and leaves Enter to the user', async () => {
  const h = page();
  await h.remote.actionsFor('a')[0].run();
  assert.deepEqual([h.typed, h.shown], [[['a', '/remote-control']], ['a']]);
  assert.match(h.notes[0], /Press Enter/);
  h.answer = { typed: false, why: 'There is text at the prompt already.' };
  await h.remote.actionsFor('a')[0].run();
  assert.equal(h.notes[1], 'Nothing was typed. There is text at the prompt already.');
  assert.equal(h.shown.length, 1);
  h.blocked = 'The session is asking you something.';
  const [item] = h.remote.menuItems('a');
  assert.deepEqual([item.disabled, item.title], [true, h.blocked]);
});

// --- main's half ---

function mainHalf() {
  const h = { handlers: {}, opened: [], changes: [], sessions: new Map([['a', { _openedAt: 1 }]]), owner: 1 };
  const signals = createSessionSignals({ activeSessions: h.sessions, stopStateOf: () => 'none', faults: () => [], onChange: (id, entry) => h.changes.push([id, entry?.remote]) });
  h.entry = () => signals.entry('a');
  registerRemoteLink({
    ipcMain: { handle: (name, run) => { h.handlers[name] = run; } },
    shell: { openExternal: async (url) => { if (h.broken) throw new Error(url); h.opened.push(url); } },
    registry: { windowIdOf: (event) => event.window, isOwner: (_id, window) => window === h.owner },
    findSession: (id) => ({ id, session: h.sessions.get(id) || null }),
    signals,
    fileKnows: () => !!h.fileKnows,
  });
  h.fromFile = (remote) => signals.noteRemote(h.sessions.get('a'), 'a', remoteOfFile(remote));
  h.report = (remote, window = 1) => h.handlers['report-remote-link']({ window }, 'a', remote);
  h.open = (...more) => h.handlers['open-remote-link']({ window: 2 }, 'a', ...more);
  return h;
}

test('main holds what the owner window read, tells every window once, and any window can open it', async () => {
  const h = mainHalf();
  assert.equal(h.report({ address: ADDRESS }, 2), false, 'an old screen in another window');
  assert.equal(await h.open(), false);
  assert.equal(h.report({ address: `${ADDRESS}?m=0`, cols: 90 }), true);
  h.report({ address: ADDRESS });
  assert.deepEqual(h.changes, [['a', { address: ADDRESS, cols: 90 }]]);
  assert.equal(await h.open('https://evil.example/'), true);
  assert.deepEqual(h.opened, [ADDRESS], 'only what main holds');
  h.report(null);
  assert.equal('remote' in h.entry(), false);
  assert.equal(await h.open(), false);
});

test('main takes no other address, and holds none for a session that has ended or a plain terminal', async () => {
  const h = mainHalf();
  h.report({ address: 'https://evil.example/code/a' });
  assert.deepEqual(h.entry().remote, { address: null, cols: 0 });
  assert.equal(await h.open(), false);
  h.report({ address: ADDRESS });
  h.broken = true;
  assert.equal(await h.open(), false, 'the reason, with the address in it, goes nowhere');
  h.sessions.get('a').exited = true;
  h.broken = false;
  assert.equal(h.entry().remote, undefined);
  assert.equal(await h.open(), false);
  h.sessions.set('a', { isPlainTerminal: true });
  h.report({ address: ADDRESS });
  assert.equal(h.entry().remote, undefined);
});

test('the window does not look at the screen of a session whose status file says it', async () => {
  const h = page();
  h.signals.set('a', { live: true, remote: { address: ADDRESS, cols: 0, fromFile: true } });
  await h.write(screen('  /rc failed'));
  h.look();
  assert.deepEqual(h.reported, []);
});

test('what the status file says is held, and no screen changes it', async () => {
  const h = mainHalf();
  h.report({ address: ADDRESS, cols: 90 });
  h.fileKnows = true;
  h.fromFile('session_fromfile1');
  assert.deepEqual(h.entry().remote, { address: 'https://claude.ai/code/session_fromfile1', cols: 0, fromFile: true });
  assert.equal(h.report(null), true);
  assert.equal(await h.open(), true);
  assert.deepEqual(h.opened, ['https://claude.ai/code/session_fromfile1']);
  h.fromFile(null);
  assert.equal(h.report({ address: ADDRESS }), true);
  assert.equal(h.entry().remote, undefined);
  for (const other of ['cse_1', 'session_a/../../b', 'session_a?x=1#y']) assert.ok([null, 'https://claude.ai/code/session_a'].includes(remoteOfFile(other).address), other);
});

test('the log has no address of a session', () => {
  for (const url of [ADDRESS, 'HTTPS://CLAUDE.AI/code/session_1', 'http://claude.ai:80/code/x', 'https://claude.ai?x=session_1']) assert.equal(forLog(url), 'an address at claude.ai', url);
  for (const [url, said] of [['https://example.com/claude.ai/x?token=1', 'an address at example.com'], ['https://me:word@claude.ai.example/x', 'an address at claude.ai.example'], [undefined, 'no web address'], ['file:///x', 'no web address']]) assert.equal(forLog(url), said);
});
