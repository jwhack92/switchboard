'use strict';
// The lost link of a session comes back without stopping it (link-again.js, mcp-bridge.js,
// public/link-again.js). The bridge and its connection are real; the page is a fake one.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { once } = require('node:events');
const WebSocket = require('ws');
const { Element } = require('../test-support/fake-page');
const { createMessageAll, NOTICE_MS, LOOK_EVERY_MS } = require('../message-all');
const { lineOf, readAnswer } = require('../public/model-words');
const { messageCopyText } = require('../public/message-all-view');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-link-again-'));
process.env.HOME = process.env.USERPROFILE = TMP; // before the bridge asks for the home folder
const bridge = require('../mcp-bridge');
const { createLinkAgain, LINK, ARRIVE_MS } = require('../link-again');
test.after(() => { bridge.shutdownAll(); fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

const log = { debug() {}, info() {}, warn() {}, error() {} };
const until = async (ask) => { while (!ask()) await new Promise((resolve) => setTimeout(resolve, 5)); };

/** A window that keeps what it is told: of the lost link, and the diffs. */
function fakeWindow() {
  const w = { told: [], diffs: [], isDestroyed: () => false };
  w.webContents = { send: (channel, ...args) => { if (channel === 'mcp-lost') w.told.push(args[1]); if (channel === 'mcp-open-diff') w.diffs.push(args[2].newContent); } };
  return w;
}

/** As Claude Code does it: a connection, and then "initialize". */
async function connect({ port, authToken }) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, 'mcp', { headers: { 'x-claude-code-ide-authorization': authToken } });
  await once(ws, 'open');
  const ask = async (id, method, params) => {
    ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    if (method === 'initialize') return JSON.parse((await once(ws, 'message'))[0]);
    return null;
  };
  return { ws, ask };
}

/** A session whose app was away, and whose Claude Code did not connect again. */
async function lost(id) {
  const server = await bridge.startMcpServer(id, [TMP], null, log);
  bridge.shutdownAll(() => true);
  const window = fakeWindow();
  await bridge.takeBackMcpServer(id, [TMP], log, server, 1);
  bridge.setMcpWindow(id, window);
  await until(() => window.told.length);
  return { id, server, window };
}

test('a connection that comes after "did not connect again" ends it, and a diff opens in the app', async () => {
  const { id, server, window } = await lost('late');
  assert.deepEqual(window.told, [true]);
  const { ask } = await connect(server);
  assert.equal((await ask(1, 'initialize', {})).result.serverInfo !== undefined, true);
  await until(() => window.told.length === 2);
  assert.deepEqual(window.told, [true, false]);
  ask(2, 'tools/call', { name: 'openDiff', arguments: { old_file_path: path.join(TMP, 'a'), new_file_path: path.join(TMP, 'a'), new_file_contents: 'new text', tab_name: 'a' } });
  await until(() => window.diffs.length);
  assert.deepEqual(window.diffs, ['new text']);
  const later = fakeWindow();
  bridge.setMcpWindow(id, later);
  assert.deepEqual(later.told, [], 'a window that comes later hears nothing of it');
  bridge.shutdownMcpServer(id);
});

test('a try that brought nothing is told as that, also to a later window; a connection still ends it', async () => {
  const { id, server, window } = await lost('failed');
  bridge.noteLinkTry(id, 'failed');
  const later = fakeWindow();
  bridge.setMcpWindow(id, later);
  assert.deepEqual([window.told, later.told], [[true, 'failed'], ['failed']]);
  await connect(server);
  await until(() => later.told.length === 2);
  bridge.noteLinkTry(id, 'failed'); // the timer of the try comes after the connection
  assert.deepEqual(later.told, ['failed', false]);
  bridge.shutdownMcpServer(id);
});

test('a port that is taken by now is no matter for another try', async () => {
  const other = await bridge.startMcpServer('other', [TMP], null, log);
  const window = fakeWindow();
  const back = bridge.takeBackMcpServer('closed', [TMP], log, { port: other.port, authToken: 'x' });
  bridge.setMcpWindow('closed', window);
  assert.equal(await back, null);
  bridge.noteLinkTry('closed', 'failed');
  assert.deepEqual(window.told, ['closed']);
  bridge.shutdownMcpServer('closed');
  bridge.shutdownMcpServer('other');
});

// --- Main: the line, and what became of it ---

/** The real message-all.js with sessions 'a' and 'b' that are idle at an empty prompt. */
function rig({ isAuto = false } = {}) {
  const r = { isAuto, t: 1000000, writes: [], timers: [], lost: { a: true, b: true }, told: [] };
  const session = () => ({ _titleBusy: false, _idleSince: r.t - 60000, outputMark: 5 });
  r.sessions = new Map([['a', session()], ['b', session()]]);
  const clock = {
    now: () => r.t,
    setTimer: (fn, ms) => { const timer = { fn, ms }; r.timers.push(timer); return timer; },
    clearTimer: (timer) => { r.timers = r.timers.filter((one) => one !== timer); },
  };
  const idOf = (one) => [...r.sessions].find(([, held]) => held === one)?.[0] ?? null;
  r.all = createMessageAll({
    resolve: (id) => r.sessions.get(id) || null, idOf, ownerOf: () => 1, stopStateOf: () => 'none',
    write: (one, data) => { r.writes.push([idOf(one), data]); return true; },
    onChange: (list) => r.link.listChanged(list), log, ...clock,
  });
  // As the bridge does it.
  const set = (id, value) => { if (r.lost[id] === value) return; r.lost[id] = value; r.told.push([id, value]); r.link.lostChanged(id, value); };
  r.link = createLinkAgain({
    isAuto: () => r.isAuto, choose: (...args) => r.all.choose(...args),
    list: () => r.all.snapshot(), cancel: (...args) => r.all.cancel(...args),
    findSession: (id) => ({ session: r.sessions.get(id) || null }), idOf,
    noteTry: (id, value) => { if (r.lost[id]) set(id, value); }, ...clock,
  });
  r.connected = (id) => set(id, false);
  r.loses = (id = 'a') => { r.lost[id] = false; set(id, true); };
  r.click = (id = 'a') => r.all.choose(LINK, [id]);
  r.offer = (id = 'a', screen = 'empty') => r.all.offer(1, id, screen, 5);
  r.type = (id = 'a', outcome = 'sent') => {
    const { copyId } = r.offer(id);
    assert.equal(r.all.enter(1, copyId, 5), 'entered');
    r.all.done(1, copyId, outcome);
  };
  r.states = () => r.all.snapshot().flatMap(({ copies }) => copies.map(({ state }) => state));
  r.arrive = () => { const due = r.timers.filter(({ ms }) => ms === ARRIVE_MS); r.timers = r.timers.filter((one) => !due.includes(one)); for (const { fn } of due) fn(); };
  return r;
}

test('the line is this one alone, and no answer to it is taken for a change of the model', () => {
  assert.equal(lineOf(LINK), '/mcp reconnect ide');
  for (const value of ['', 'other', 'connect\r', null]) assert.equal(lineOf({ what: 'ide', value }), '');
  assert.deepEqual(readAnswer('ide', 'Reconnected to ide'), { took: null, now: '' });
  assert.deepEqual(readAnswer('ide', 'It was not found'), { took: null, now: '' }, 'its words for a failure are not known');
});

test('it is typed only at an empty prompt of a session at rest; a draft, a question and work hold it', () => {
  const r = rig();
  r.click();
  const a = r.sessions.get('a');
  assert.equal(r.offer('a', 'draft').reason, 'draft');
  assert.equal(r.offer('a', 'question').reason, 'question');
  a._titleBusy = true;
  assert.equal(r.offer('a', 'working').reason, 'turn');
  Object.assign(a, { _titleBusy: false, _idleSince: r.t });
  assert.equal(r.offer().reason, 'settling');
  assert.deepEqual(r.writes, []);
  r.t += NOTICE_MS;
  r.type();
  assert.deepEqual(r.writes, [['a', '\x1b[200~/mcp reconnect ide\x1b[201~'], ['a', '\r']]);
});

test('a try has failed when no connection came some seconds after the line, not when one did', () => {
  const r = rig();
  r.click();
  r.type();
  assert.deepEqual(r.told, []);
  r.arrive();
  assert.deepEqual(r.told, [['a', 'failed']]);
  r.click(); // the next one begins anew
  assert.deepEqual(r.told.at(-1), ['a', true]);
  r.type();
  r.connected('a');
  r.arrive();
  assert.equal(r.lost.a, false);
});

test('one typed and not confirmed has failed too; one that was not typed has not been tried', () => {
  const r = rig();
  r.click();
  r.type('a', 'stuck');
  r.arrive();
  assert.equal(r.lost.a, 'failed');
  r.click('b');
  r.all.cancel(r.all.snapshot().at(-1).id);
  r.arrive();
  assert.equal(r.lost.b, true);
});

test('the time of an older try does not end a newer one, and an id that changed is followed', () => {
  const r = rig();
  r.click();
  r.type();
  r.click();
  r.arrive();
  assert.equal(r.lost.a, true);
  r.type();
  r.sessions.set('c', r.sessions.get('a')); // /clear
  r.sessions.delete('a');
  r.lost.c = true;
  r.arrive();
  assert.equal(r.lost.c, 'failed');
});

test('when Claude Code connects by itself the line that waits is taken back, and only that one', () => {
  const r = rig();
  r.click('a');
  r.click('b');
  r.all.choose({ what: 'model', value: 'opus' }, ['a']);
  r.connected('a');
  assert.deepEqual(r.states(), ['canceled', 'waiting', 'waiting']);
  assert.ok(r.timers.some(({ ms }) => ms === LOOK_EVERY_MS));
});

// --- By itself, with the setting ---

test('with the setting off nothing is typed by itself, with it on the line waits like any other', () => {
  const off = rig();
  off.loses();
  assert.deepEqual(off.states(), []);
  const r = rig({ isAuto: true });
  r.sessions.get('a')._titleBusy = true;
  r.loses();
  assert.equal(r.offer('a', 'working').reason, 'turn');
  assert.equal(r.offer('a', 'question').reason, 'question');
  Object.assign(r.sessions.get('a'), { _titleBusy: false, _idleSince: r.t - NOTICE_MS });
  assert.equal(r.offer('a', 'draft').reason, 'draft');
  assert.deepEqual(r.writes, []);
  r.type();
  assert.deepEqual(r.writes.map(([, data]) => data), ['\x1b[200~/mcp reconnect ide\x1b[201~', '\r']);
});

test('by itself once: not again when it brought nothing, was taken back, or the link is lost anew', () => {
  for (const end of [(r) => { r.type(); r.arrive(); }, (r) => r.all.cancel(r.all.snapshot()[0].id), (r) => r.connected('a')]) {
    const r = rig({ isAuto: true });
    r.loses();
    end(r);
    r.loses();
    assert.equal(r.states().length, 1);
  }
  const r = rig({ isAuto: true });
  r.loses();
  r.type();
  r.arrive();
  r.click(); // by hand it can be tried again
  assert.deepEqual(r.states(), ['sent', 'waiting']);
});

test('none for a port that is taken; the setting turned off takes back what waits by itself, not what was clicked', () => {
  const r = rig({ isAuto: true });
  r.link.lostChanged('b', 'closed');
  assert.deepEqual(r.states(), []);
  r.loses('a');
  r.click('b');
  r.link.settingsSaved({ look: 'dark' });
  assert.deepEqual(r.states(), ['waiting', 'waiting']);
  r.link.settingsSaved({ connectAgain: false });
  assert.deepEqual(r.states(), ['canceled', 'waiting']);
});

test('twelve at once: each gets the line once, and none a second time when its link is lost anew', () => {
  const r = rig({ isAuto: true });
  const ids = Array.from({ length: 12 }, (_one, i) => `s${i}`);
  for (const id of ids) r.sessions.set(id, { _titleBusy: false, _idleSince: r.t - 60000, outputMark: 5 });
  for (const id of ids) r.loses(id);
  for (const id of [...ids].reverse()) { r.type(id); r.connected(id); }
  for (const id of ids) { r.loses(id); assert.equal(r.offer(id).typed, false); }
  const lines = r.writes.filter(([, data]) => data.includes('reconnect')).map(([id]) => id);
  assert.deepEqual(lines.sort(), [...ids].sort());
});

test('a /resume while it waits: it is the same Claude Code without a link, so the line goes on waiting there', () => {
  const r = rig({ isAuto: true });
  r.loses();
  const a = r.sessions.get('a');
  r.sessions.delete('a');
  r.sessions.set('other', a);
  r.lost.other = true;
  r.all.left(a, 'a');
  r.all.rekeyed(a);
  assert.deepEqual(r.all.snapshot()[0].copies.map(({ sessionId, state }) => [sessionId, state]), [['other', 'waiting']]);
  r.type('other');
  r.arrive();
  assert.equal(r.lost.other, 'failed');
});

test('a message of the user does not wait behind the line: it may be typed while a turn runs, and the line not', () => {
  const r = rig({ isAuto: true });
  Object.assign(r.sessions.get('a'), { _titleBusy: true });
  r.loses();
  r.all.create('and push it', ['a']);
  assert.equal(r.offer('a', 'working').text, 'and push it');
  assert.deepEqual(r.states(), ['waiting', 'sending']);
});

test('the line that waits is no reason to ask before a stop: with the session it has no use any more', () => {
  const r = rig();
  r.click();
  assert.equal(r.all.goesTo('a'), false);
  r.all.create('and push it', ['a']);
  assert.equal(r.all.goesTo('a'), true);
});

// --- The page ---

function page() {
  const h = { chosen: [], canceled: [], notes: [], left: 0, held: 0, reply: { ok: true, id: 1 }, document: { activeElement: null } };
  h.document.createElement = (tag) => new Element(tag);
  h.ctx = vm.createContext({
    document: h.document, messageAllList: [], messageCopyText, ignoreHeldKey: () => h.held++, showCopyNote: (text) => h.notes.push(text),
    window: { api: {
      sessionModelChoose: async (choice, ids) => { h.chosen.push([choice.what, choice.value, ...ids]); return h.reply; },
      messageAllCancel: (...args) => h.canceled.push(args),
    } },
  });
  const file = path.join(__dirname, '..', 'public', 'link-again.js');
  vm.runInContext(fs.readFileSync(file, 'utf8'), h.ctx, { filename: file });
  h.link = h.ctx.window.LinkAgain;
  h.button = h.link.create({ leave: () => { h.left++; } });
  h.copy = (copy, id = 1) => { h.ctx.messageAllList = [{ id, choice: { what: 'ide', value: 'connect' }, copies: [{ copyId: 9, sessionId: 'a', reason: null, ...copy }] }]; h.link.listChanged(); };
  h.click = async (detail = 1) => { for (const fn of h.button.listeners.click) fn({ detail }); for (let i = 0; i < 5; i++) await new Promise(setImmediate); };
  return h;
}

test('there is no button while all is well, and for a lost link one that says what is missing and what a click does', async () => {
  const h = page();
  h.link.show('a', undefined);
  assert.equal(h.button.hidden, true);
  h.link.show('a', true);
  assert.deepEqual([h.button.tagName.toLowerCase(), h.button.type, h.button.hidden, h.button.textContent], ['button', 'button', false, 'Connect again']);
  assert.match(h.button.title, /do not open here.*\/mcp reconnect ide/s);
  assert.doesNotMatch(h.button.title, /stop the session/i);
  await h.click();
  assert.deepEqual([h.chosen, h.left], [[['ide', 'connect', 'a']], 1]);
  h.link.show('a', false);
  assert.equal(h.button.hidden, true);
});

test('while it waits the button says why, as the others do, and a click takes it back', async () => {
  const h = page();
  h.link.show('a', true);
  await h.click();
  h.copy({ state: 'waiting', reason: 'draft' });
  assert.equal(h.button.textContent, 'Connects later');
  assert.match(h.button.title, /Waiting: text in its input box/);
  assert.equal(h.notes.length, 1);
  assert.match(h.notes[0], /text in its input box/);
  h.copy({ state: 'waiting', reason: 'turn' });
  assert.equal(h.notes.length, 1, 'said once');
  await h.click();
  assert.deepEqual([h.canceled, h.chosen.length], [[[1, 9]], 1]);
  h.copy({ state: 'canceled' });
  assert.deepEqual([h.button.textContent, h.notes.length], ['Connect again', 1]);
});

test('while it is typed and the connection is awaited a click does nothing', async () => {
  const h = page();
  h.link.show('a', true);
  for (const copy of [{ state: 'sending' }, { state: 'sent' }, { state: 'dropped', reason: 'stuck' }]) {
    h.copy(copy);
    assert.deepEqual([h.button.textContent, h.button.attributes['aria-disabled']], ['Connecting\u2026', 'true']);
    await h.click();
  }
  assert.deepEqual([h.chosen, h.canceled], [[], []]);
  h.copy({ state: 'dropped', reason: 'unsent' });
  assert.deepEqual([h.button.textContent, h.button.attributes['aria-disabled']], ['Connect again', 'false']);
});

test('a try that failed is said, and then what is left: stop it and open it again', async () => {
  const h = page();
  h.link.show('a', true);
  await h.click();
  h.copy({ state: 'sent' });
  h.link.show('a', 'failed');
  assert.equal(h.button.textContent, 'Connect again');
  assert.match(h.button.title, /did not work.*stop the session and open it again/is);
  assert.equal(h.notes.length, 1);
  assert.match(h.notes[0], /did not work/);
  h.link.show('b', true);
  h.link.show('a', 'failed');
  assert.equal(h.notes.length, 1, 'not again when it comes back on screen');
});

test('where no connection can come the button types nothing and says what is left', async () => {
  const h = page();
  h.link.show('a', 'closed');
  assert.equal(h.button.textContent, 'No IDE emulation');
  await h.click();
  assert.deepEqual(h.chosen, []);
  assert.match(h.notes[0], /stop the session and open it again/i);
});

test('a refusal is said, and the keyboard goes to the terminal when the button that had it goes', async () => {
  const h = page();
  h.reply = { ok: false, error: 'None of the chosen sessions is running.' };
  h.link.show('a', true);
  await h.click(0); // Enter on the button: a held key must not go on into the terminal
  assert.equal(h.left, 0);
  assert.match(h.notes[0], /None of the chosen sessions is running/);
  h.document.activeElement = h.button;
  h.link.show('a', false);
  assert.equal(h.left, 1);
});

test('one press is one press: the second click of two takes nothing back, and a held key is not pressed again', async () => {
  const h = page();
  h.link.show('a', true);
  await h.click(1);
  h.copy({ state: 'waiting' });
  await h.click(2);
  assert.deepEqual([h.chosen.length, h.canceled], [1, []]);
  assert.equal(h.held, 0);
  await h.click(0);
  assert.equal(h.held, 1, 'its repeats are dropped until it comes up');
});

test('the menu of the header has it too, for a header that is too narrow for the button', async () => {
  const h = page();
  h.link.show('a', false);
  assert.equal(h.link.menuItems().length, 0);
  h.link.show('a', true);
  const [item, ...rest] = h.link.menuItems();
  assert.deepEqual([rest.length, item.label, item.disabled], [0, 'Connect again', false]);
  await item.onClick();
  assert.deepEqual(h.chosen, [['ide', 'connect', 'a']]);
  h.copy({ state: 'waiting' });
  await item.onClick();
  assert.deepEqual([h.chosen.length, h.canceled], [1, []], 'the menu stood open, and the entry still said Connect again');
  h.copy({ state: 'sending' });
  assert.equal(h.link.menuItems()[0].disabled, true);
});
