'use strict';
// An open diff belongs to its session, not to the page that shows it first: a
// move, a reload and a closed window neither lose it nor bring an answered one
// back. Main's half is the real mcp-bridge.js with a real connection and a home
// folder of its own; the page's half is public/file-panel.js with a fake editor.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { once } = require('events');
const WebSocket = require('ws');

const { cut, load } = require('../test-support/source-cut');
const DiffDraft = require('../public/diff-draft');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-pending-diffs-'));
process.env.HOME = process.env.USERPROFILE = TMP; // before the bridge asks for the home folder
const bridge = require('../mcp-bridge');
test.after(() => { bridge.shutdownAll(); fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

const log = { debug() {}, info() {}, warn() {}, error() {} };

/** A window. diffs() is what its page shows now, going by what it was sent. */
function fakeWindow() {
  let destroyed = false;
  const open = new Map();
  return {
    isDestroyed: () => destroyed,
    destroy() { destroyed = true; },
    webContents: {
      send(channel, sessionId, diffId, data) {
        if (channel === 'mcp-open-diff') open.set(diffId, { sessionId, ...data });
        if (channel === 'mcp-close-tab') open.delete(diffId);
        if (channel === 'mcp-close-all-diffs') open.clear();
      },
    },
    diffs: () => [...open.values()].map((d) => d.newContent),
    ids: () => [...open.keys()],
    first: () => [...open.values()][0],
  };
}

let sessions = 0;
/** A session with its CLI connected. call() resolves with the texts of the answer. */
async function cli(win) {
  const id = 'session-' + ++sessions;
  const { port, authToken } = await bridge.startMcpServer(id, [TMP], win, log);
  const connect = async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, 'mcp', { headers: { 'x-claude-code-ide-authorization': authToken } });
    const answers = new Map();
    ws.on('message', (raw) => { const m = JSON.parse(raw); answers.get(m.id)?.(m.error ? m.error.message : m.result.content.map((c) => c.text)); });
    await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
    let calls = 0;
    const call = (name, args = {}) => new Promise((resolve) => {
      answers.set(++calls, resolve);
      ws.send(JSON.stringify({ jsonrpc: '2.0', id: calls, method: 'tools/call', params: { name, arguments: args } }));
    });
    /** Asks for a diff and comes back when the bridge has it. */
    const openDiff = async (name) => {
      const answer = call('openDiff', { old_file_path: path.join(TMP, name), new_file_path: name, new_file_contents: 'new ' + name, tab_name: name });
      let answered = false;
      answer.then(() => { answered = true; });
      await call('getDiagnostics');
      return { answer, answered: () => answered };
    };
    return { ws, call, openDiff };
  };
  return { id, server: { port, authToken }, connect, ...(await connect()) };
}

test('the window that opens the session gets its open diffs, and its answer reaches the CLI', async () => {
  const [a, b] = [fakeWindow(), fakeWindow()];
  const s = await cli(a);
  const one = await s.openDiff('one');
  const two = await s.openDiff('two');
  const ids = a.ids();
  bridge.setMcpWindow(s.id, b);
  assert.deepEqual(b.diffs(), ['new one', 'new two'], 'in the order they came');
  assert.deepEqual(b.ids(), ids);
  assert.equal(one.answered() || two.answered(), false);
  bridge.resolvePendingDiff(s.id, ids[0], 'reject', null);
  bridge.resolvePendingDiff(s.id, ids[1], 'accept-edited', 'mine');
  assert.deepEqual(await one.answer, ['DIFF_REJECTED']);
  assert.deepEqual(await two.answer, ['FILE_SAVED', 'mine']);
});

test('a diff that was answered or closed does not come back, nor stay in a page that still has it', async () => {
  const [a, b] = [fakeWindow(), fakeWindow()];
  const s = await cli(a);
  await s.openDiff('answered');
  await s.openDiff('closed');
  const left = await s.openDiff('left');
  bridge.resolvePendingDiff(s.id, a.ids()[0], 'accept', null);
  bridge.setMcpWindow(s.id, b);
  await s.call('close_tab', { tab_name: 'closed' });
  assert.deepEqual(a.diffs(), ['new answered', 'new closed', 'new left'], 'the old page was told nothing');
  bridge.setMcpWindow(s.id, a); // back in the first window
  assert.deepEqual(a.diffs(), ['new left']);
  await s.call('closeAllDiffTabs');
  assert.deepEqual(await left.answer, ['TAB_CLOSED']);
  bridge.setMcpWindow(s.id, b);
  assert.deepEqual(b.diffs(), []);
});

test('the app ends: a diff of a session that goes on gets no answer that nobody gave', async () => {
  const s = await cli(fakeWindow());
  const open = await s.openDiff('open');
  const closed = new Promise((resolve) => { s.ws.on('close', resolve); });
  bridge.shutdownAll((id) => id === s.id);
  await closed;
  assert.equal(open.answered(), false);
});

test('a diff that comes while no window shows the session waits for the one that opens it', async () => {
  const [a, b] = [fakeWindow(), fakeWindow()];
  const s = await cli(a);
  a.destroy();
  const diff = await s.openDiff('one');
  assert.equal(diff.answered(), false, 'nobody has rejected it');
  bridge.setMcpWindow(s.id, b);
  assert.deepEqual(b.diffs(), ['new one']);
});

test('what the user typed into a diff goes along, and the proposal stays what it was', async () => {
  const [a, b] = [fakeWindow(), fakeWindow()];
  const s = await cli(a);
  await s.openDiff('one');
  assert.equal(a.first().draft, undefined);
  bridge.keepDiffDraft(s.id, a.ids()[0], 'half typed');
  bridge.keepDiffDraft(s.id, 'no such diff', 'x');
  bridge.keepDiffDraft(null, a.ids()[0], 'from a page that does not show it');
  bridge.setMcpWindow(s.id, b);
  assert.equal(b.first().draft, 'half typed');
  assert.equal(b.first().newContent, 'new one');
});

test('the diffs of a connection that broke are over: no answer could reach the CLI', async () => {
  const [a, b] = [fakeWindow(), fakeWindow()];
  const s = await cli(a);
  await s.openDiff('one');
  const again = await s.connect(); // the bridge closes the first connection
  if (s.ws.readyState !== WebSocket.CLOSED) await new Promise((resolve) => s.ws.on('close', resolve));
  await again.openDiff('two');
  assert.deepEqual(a.diffs(), ['new two']);
  bridge.setMcpWindow(s.id, b);
  assert.deepEqual(b.diffs(), ['new two']);
});

// --- main.js: who may answer ---

test('only the window that shows the session answers its diffs, also under the id it had a moment ago', () => {
  const calls = [];
  const listeners = new Map();
  load(cut('main.js', '/** The id the session has now, when the page that sent this shows it.', '// --- IPC: terminal file links ---'), {
    file: 'main.js',
    globals: {
      ipcMain: { on: (channel, fn) => listeners.set(channel, fn) },
      registry: { windowIdOf: (event) => event.window, isOwner: (id, windowId) => id === 'now' && windowId === 2 },
      sessionTransitions: { resolveInputSession: (id) => (id === 'now' || id === 'before' ? { id: 'now' } : null) },
      resolvePendingDiff: (...args) => calls.push(['answer', ...args]),
      keepDiffDraft: (...args) => calls.push(['draft', ...args]),
    },
  });
  const answer = listeners.get('mcp-diff-response');
  answer({ window: 1 }, 'now', 'd', 'reject', null);   // the page that let it go
  answer({ window: 2 }, 'gone', 'd', 'reject', null);
  answer({ window: 2 }, 'before', 'd', 'accept-edited', 'text');
  listeners.get('mcp-diff-draft')({ window: 1 }, 'now', 'd', 'text');
  listeners.get('mcp-diff-draft')({ window: 2 }, 'now', 'd', 'text');
  assert.deepEqual(calls, [
    ['answer', null, 'd', 'reject', null], ['answer', null, 'd', 'reject', null],
    ['answer', 'now', 'd', 'accept-edited', 'text'],
    ['draft', null, 'd', 'text'], ['draft', 'now', 'd', 'text'],
  ]);
});

// --- The page ---

/** An editor that holds a text; type() changes it the way a key does. */
function fakeEditor(text) {
  const on = new Map();
  const side = { state: { doc: { toString: () => text } } };
  return {
    ...side, b: side, destroyed: false,
    dom: { addEventListener: (name, fn) => on.set(name, [...(on.get(name) || []), fn]), focus() {} },
    destroy() { this.destroyed = true; },
    type(next) { text = next; for (const fn of on.get('keyup') || []) fn(); },
    click() { for (const fn of on.get('click') || []) fn(); },
    /** Reject on one chunk: the text has changed when its click reaches the editor. */
    rejectChunk(next) { text = next; for (const fn of on.get('click') || []) fn(); },
  };
}

const settled = () => new Promise((resolve) => { setImmediate(resolve); });

function page() {
  const element = () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild(c) { this.children.push(c); }, children: [], addEventListener(_n, fn) { this.click = fn; }, querySelector: () => null });
  const sent = [];
  const editors = [];
  const timers = [];
  const make = (_parent, _old, text) => { const e = fakeEditor(text); editors.push(e); return e; };
  const actions = element();
  const ctx = load(
    'let filePanelEl = null, currentPanelSessionId = "s", mcpIndicatorEl = null, filesToggleEl = null, diffMode = "inline";'
      + ' const filePanelState = new Map(), DEFAULT_PANEL_WIDTH = 1;'
      + ' let shownTab = null;'
      + cut('public/file-panel.js', 'function answerDiff(tab, action,', 'function handleClose() {')
      + cut('public/file-panel.js', 'function sendDraft(tab, draft) {', 'async function handleDiffSave() {')
      + cut('public/file-panel.js', 'function getSessionState(sessionId) {', 'function openFileTab(sessionId, data) {')
      + cut('public/file-panel.js', 'function closeDiffs(sessionId, wanted) {', '// ── Panel Show/Hide')
      + cut('public/file-panel.js', 'function sayWhatCloseDoes(state) {', '/** The first diff of the window')
      + 'const isUnanswered = tab => tab.type === "diff" && !tab.resolved, filePanelContentEl = { querySelectorAll: () => [closeBtn] };'
      + cut('public/file-panel.js', 'function renderDiffContent(tab) {', '// ── IDE emulation Indicator')
      + 'function basename(file) { return file; }'
      + ' function renderPanel() { const { active } = getSessionState("s").tabs; if (active) renderDiffContent(active); }',
    { file: 'public/file-panel.js', globals: { switchPanel() {}, diffFollow: { newerText: async () => null }, // diff-follow.js: test/file-panel-unsaved.test.js
      createPanelTabs: require('../public/panel-tabs').createPanelTabs,
      DiffDraft: { ...DiffDraft, watchDiffDraft: (tab, send) => DiffDraft.watchDiffDraft(tab, send, (fn) => timers.push(fn)) },
      document: { createElement: element },
      closeBtn: { title: '' }, diffBodyEl: element(), diffToolbar: { setTitle() {}, setPath() {}, setNav() {} }, showPath() {}, historyState: () => ({}), diffActionsEl: actions,
      window: {
        RecentFiles: { rekey() {} },
        TextBase: require('../public/text-base'),
        createUnifiedMergeViewer: make, createMergeViewer: make,
        api: {
          mcpDiffResponse: (...args) => sent.push(['answer', ...args]),
          mcpDiffDraft: (...args) => sent.push(['draft', ...args]),
        },
      },
    } });
  return { ctx, sent, editors, actions, tick: () => { for (const fn of timers.splice(0)) fn(); } };
}

test('the page tells main the changed text once per change, and nothing while it is unchanged', async () => {
  const p = page();
  p.ctx.openDiffTab('s', 'd', { oldFilePath: 'f', oldContent: 'old', newContent: 'new' });
  p.editors[0].click();
  p.tick();
  assert.deepEqual(p.sent, []);
  p.editors[0].type('n');
  p.editors[0].type('ne!');
  p.tick();
  p.editors[0].click();
  p.tick();
  assert.deepEqual(p.sent, [['draft', 's', 'd', 'ne!']]);
  p.editors[0].type('last');
  p.actions.children[0].click();
  await settled();
  p.tick();
  assert.deepEqual(p.sent.slice(1), [['answer', 's', 'd', 'accept-edited', 'last']], 'no draft after the answer');
});

test('a chunk rejected inside the diff is told to main too', () => {
  const p = page();
  p.ctx.openDiffTab('s', 'd', { oldFilePath: 'f', oldContent: 'old', newContent: 'new' });
  p.editors[0].rejectChunk('old');
  p.tick();
  assert.deepEqual(p.sent, [['draft', 's', 'd', 'old']]);
});

test('the next page shows the changed text, and Accept there gives it to the CLI', async () => {
  const p = page();
  p.ctx.openDiffTab('s', 'd', { oldFilePath: 'f', oldContent: 'old', newContent: 'new', draft: 'mine' });
  p.actions.children[0].click();
  await settled();
  assert.deepEqual(p.sent, [['answer', 's', 'd', 'accept-edited', 'mine']]);
});

test('a page that lets a session go closes its diff without an answer', () => {
  const release = cut('public/app.js', 'window.api.onReleaseSession((sessionId) => {', 'window.api.onSessionOwnerChanged(');
  const p = page();
  p.ctx.openDiffTab('s', 'd', { oldFilePath: 'f', oldContent: 'old', newContent: 'new' });
  load(release, { file: 'public/app.js', globals: {
    window: { api: { onReleaseSession: (fn) => fn('s') } },
    forgetActivity() {}, openSessions: new Map([['s', {}]]), sessionOwners: new Map(), activeSessionId: null,
    releaseSessionView() {}, refreshSidebar() {}, updateRunningIndicators() {}, closeAllDiffs: p.ctx.closeAllDiffs,
  } });
  assert.deepEqual([...p.ctx.getSessionState('s').tabs.tabs], []);
  assert.equal(p.editors[0].destroyed, true);
  assert.deepEqual(p.sent, []);
});

test('what is typed in a diff after its session got a new id is told under that id', () => {
  const p = page();
  p.ctx.openDiffTab('s', 'd', { oldFilePath: 'f', oldContent: 'old', newContent: 'new' });
  p.ctx.rekeyFilePanelState('s', 's-new');
  p.editors[0].type('typed');
  p.tick();
  assert.deepEqual(p.sent, [['draft', 's-new', 'd', 'typed']]);
});

test('a diff of a file that was renamed meanwhile goes to the next window with the new name', async () => {
  const [a, b] = [fakeWindow(), fakeWindow()];
  const s = await cli(a);
  await s.openDiff(path.join('docs', 'one'));
  await s.openDiff(path.join('docs-old', 'two'));
  bridge.moveDiffFiles(path.join(TMP, 'docs'), path.join(TMP, 'text'));
  const files = () => { const seen = []; b.webContents.send = (channel, _id, _diff, data) => { if (data) seen.push(data.oldFilePath); }; bridge.setMcpWindow(s.id, b); return seen; };
  assert.deepEqual(files(), [path.join(TMP, 'text', 'one'), path.join(TMP, 'docs-old', 'two')]);
  bridge.moveDiffFiles(path.join(TMP, 'text', 'one'), path.join(TMP, 'text', 'uno'));
  assert.equal(files()[0], path.join(TMP, 'text', 'uno'));
});

test('a server whose lock file cannot be written does not go on listening', async (t) => {
  const { WebSocketServer } = require('ws');
  const closed = [];
  const close = WebSocketServer.prototype.close;
  t.mock.method(WebSocketServer.prototype, 'close', function (...args) { closed.push(this); return close.apply(this, args); });
  t.mock.method(fs, 'writeFileSync', () => { throw new Error('ENOSPC'); });
  await assert.rejects(bridge.startMcpServer('no-lock', [TMP], null, log), /ENOSPC/);
  assert.equal(closed.length, 1);
});

const lockOf = (port) => path.join(os.homedir(), '.claude', 'ide', `${port}.lock`);
const until = async (ask) => { while (!ask()) await new Promise((resolve) => setTimeout(resolve, 5)); };
/** A window that notes what it is told of a lost connection. */
const lostWindow = () => { const w = { told: [], isDestroyed: () => false, webContents: { send: (channel, ...args) => { if (channel === 'mcp-lost') w.told.push(args); } } }; return w; };

test('a session that went on without the app finds its server again: same port, same token, a lock file of this process', async (t) => {
  const s = await cli(fakeWindow());
  const { port, authToken } = JSON.parse(JSON.stringify(s.server));
  bridge.shutdownAll(() => true);
  await once(s.ws, 'close');
  assert.equal(fs.existsSync(lockOf(port)), false);
  const made = await bridge.takeBackMcpServer(s.id, [TMP], log, { port, authToken });
  assert.deepEqual(made, { port, authToken });
  assert.equal(JSON.parse(fs.readFileSync(lockOf(port), 'utf8')).pid, process.pid);
  // The clearing up of the start has read the file of the app that crashed, and this one takes its place.
  const mine = fs.readFileSync(lockOf(port), 'utf8');
  fs.writeFileSync(lockOf(port), JSON.stringify({ ideName: 'Switchboard', pid: 99999999 }));
  const read = fs.promises.readFile;
  t.mock.method(fs.promises, 'readFile', async (...args) => { const text = await read(...args); if (args[0] === lockOf(port)) fs.writeFileSync(lockOf(port), mine); return text; });
  await bridge.removeDeadLocks();
  assert.equal(fs.readFileSync(lockOf(port), 'utf8'), mine);
  const win = fakeWindow();
  bridge.setMcpWindow(s.id, win);
  const again = await s.connect();
  await again.openDiff('again');
  assert.deepEqual(win.diffs(), ['new again']);
  bridge.shutdownMcpServer(s.id);
});

test('where Claude Code does not connect again the window is told, also a later one; and that it is over when it does', async () => {
  const s = await cli(fakeWindow());
  bridge.shutdownAll(() => true);
  await once(s.ws, 'close');
  const first = lostWindow();
  const back = bridge.takeBackMcpServer(s.id, [TMP], log, s.server, 1);
  assert.equal(bridge.setMcpWindow(s.id, first), true, 'a window that is quicker than the port is not forgotten');
  await back;
  await until(() => first.told.length);
  const second = lostWindow();
  bridge.setMcpWindow(s.id, second);
  assert.deepEqual([first.told, second.told], [[[s.id, true]], [[s.id, true]]]);
  await s.connect();
  assert.deepEqual(second.told, [[s.id, true], [s.id, false]]);
  bridge.shutdownMcpServer(s.id);
});

test('a port that somebody else has by now: the session goes on without, and its lock file is left alone', async () => {
  const other = await cli(fakeWindow());
  const lock = fs.readFileSync(lockOf(other.server.port), 'utf8');
  const win = lostWindow();
  const back = bridge.takeBackMcpServer('late', [TMP], log, { port: other.server.port, authToken: 'x' });
  bridge.setMcpWindow('late', win);
  assert.equal(await back, null);
  assert.deepEqual(win.told, [['late', 'closed']]);
  assert.equal(fs.readFileSync(lockOf(other.server.port), 'utf8'), lock);
  bridge.shutdownMcpServer('late');
  assert.deepEqual(win.told.at(-1), ['late', false]);
  assert.equal(fs.readFileSync(lockOf(other.server.port), 'utf8'), lock);
  bridge.shutdownMcpServer(other.id);
});

test('a session that ends before its port answers leaves no server behind', async () => {
  const s = await cli(fakeWindow());
  bridge.shutdownAll(() => true);
  await once(s.ws, 'close');
  const back = bridge.takeBackMcpServer(s.id, [TMP], log, s.server);
  bridge.shutdownMcpServer(s.id);
  assert.equal(await back, null);
  assert.equal(bridge.setMcpWindow(s.id, null), false);
  assert.equal(fs.existsSync(lockOf(s.server.port)), false);
});

test('a file on a share that does not answer is not read: the CLI is told, and no diff says that all of the file is new', { timeout: 5000 }, async (t) => {
  const folderAccess = require('../folder-access');
  let answer;
  t.mock.method(folderAccess, 'answers', () => new Promise((resolve) => { answer = resolve; }));
  t.mock.method(folderAccess, 'whyNot', () => 'share cannot be reached');
  const read = t.mock.method(fs, 'readFileSync');
  const win = fakeWindow();
  const s = await cli(win);
  const args = { old_file_path: '//server/share/a.js', new_file_contents: 'new', tab_name: 'a' };
  for (const [tool, given] of [['openDiff', args], ['openFile', { filePath: args.old_file_path }]]) {
    const said = s.call(tool, given);
    await s.call('getDiagnostics');
    answer(false);
    assert.equal(await said, 'share cannot be reached');
  }
  assert.deepEqual([win.diffs(), read.mock.calls.filter((c) => String(c.arguments[0]).includes('share'))], [[], []]);
  // Answered in the terminal meanwhile.
  const said = s.call('openDiff', args);
  await s.call('close_tab', { tab_name: 'a' });
  answer(true);
  assert.deepEqual(await said, ['TAB_CLOSED']);
  assert.deepEqual(win.diffs(), []);
});

test('the port in the file is the one the server has, and the file of another app beside it stays', async () => {
  const dir = path.join(TMP, '.claude', 'ide');
  const theirs = path.join(dir, '1.lock');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(theirs, 'theirs');
  const made = await Promise.all(['port-a', 'port-b'].map((id) => bridge.startMcpServer(id, [TMP], fakeWindow(), log)));
  for (const { port, authToken } of made) {
    assert.ok(port > 0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, `${port}.lock`), 'utf8')).authToken, authToken);
  }
  for (const id of ['port-a', 'port-b']) bridge.shutdownMcpServer(id);
  assert.ok(made.every(({ port }) => !fs.existsSync(path.join(dir, `${port}.lock`))));
  assert.equal(fs.readFileSync(theirs, 'utf8'), 'theirs');
});
