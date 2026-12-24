'use strict';
// The status files of Claude Code (cli-status.js), on a real folder with the real watcher.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createCliStatus, createStatusEffects } = require('../cli-status');
const { createSessionSignals } = require('../session-signals');
const { cut, load, peek } = require('../test-support/source-cut');

const LOG = { debug() {}, error(...a) { throw new Error(a.join(' ')); } };
const until = async (fn, what) => {
  for (const end = Date.now() + 10_000; Date.now() < end;) { if (fn()) return; await new Promise((r) => setTimeout(r, 10)); }
  assert.fail('timed out: ' + what);
};
const quiet = () => new Promise((r) => setTimeout(r, 250));

function setup(t, { folder = true, ...options } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-status-'));
  const dir = path.join(root, 'sessions');
  if (folder) fs.mkdirSync(dir);
  const sessions = new Map(), said = [], outsiders = [], remotes = [];
  const status = createCliStatus({
    dir, sessions, log: LOG, onOutsiders: () => outsiders.push(1), ...options,
    idOf: (record) => { for (const [id, r] of sessions) if (r === record) return id; return null; },
    onRemote: (id, _record, remote) => remotes.push([id, remote]),
    onStatus: (id, _record, state, why) => said.push([id, state, why].filter(Boolean).join(' ')),
  });
  t.after(() => { status.stop(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  let at = 0;
  return {
    dir, sessions, said, status, outsiders, remotes,
    open: (id, extra) => { const r = { pty: { pid: 1 }, exited: false, isPlainTerminal: false, _openedAt: Date.now(), ...extra }; sessions.set(id, r); return r; },
    put: (pid, sessionId, state, extra) => fs.writeFileSync(path.join(dir, pid + '.json'), JSON.stringify({ pid, sessionId, startedAt: Date.now(), status: state, statusUpdatedAt: ++at, ...extra })),
    says: (what) => until(() => said.at(-1) === what, `${what}, had ${said}`),
  };
}

test('busy, waiting and idle are told as they change, by the session id in the file', async (t) => {
  const s = setup(t);
  const a = s.open('A'), b = s.open('B');
  s.status.watch();
  s.put(700, 'A', 'idle'); await s.says('A idle');
  s.put(701, 'B', 'busy'); await s.says('B busy');
  s.put(700, 'A', 'busy'); await s.says('A busy');
  s.put(700, 'A', 'waiting', { waitingFor: 'permission prompt' }); await s.says('A waiting permission prompt');
  assert.ok(s.status.knows(a) && s.status.knows(b));
  const n = s.said.length;
  fs.writeFileSync(path.join(s.dir, '700.json'), fs.readFileSync(path.join(s.dir, '700.json')));
  await quiet();
  assert.equal(s.said.length, n, 'the same status again is no change');
});

test('the id a program has now is known, also before its terminal has it', async (t) => {
  const s = setup(t);
  const a = s.open('A');
  assert.equal(s.status.idInProgram(a), null);
  s.status.watch();
  s.put(700, 'A', 'idle'); await s.says('A idle');
  assert.equal(s.status.idInProgram(a), 'A');
  s.put(700, 'cleared', 'idle');
  await until(() => s.status.idInProgram(a) === 'cleared', 'the new id');
});

test('what the file says at this moment, before its event has come', async (t) => {
  const s = setup(t);
  const a = s.open('A');
  const same = { startedAt: Date.now() };
  assert.equal(await s.status.statusNow(a), null, 'no file is known yet');
  s.status.watch();
  s.put(700, 'A', 'busy', same); await s.says('A busy');
  s.put(700, 'A', 'waiting', { ...same, waitingFor: 'permission prompt' });
  assert.equal(await s.status.statusNow(a), 'waiting');
  await s.says('A waiting permission prompt');
  s.put(700, 'A', 'busy', { startedAt: same.startedAt + 1 });
  // Read at once, as the event can come while the disk is slow, and the new program is known then.
  const text = fs.readFileSync(path.join(s.dir, '700.json'), 'utf8');
  t.mock.method(fs.promises, 'readFile', async () => text, { times: 1 });
  assert.equal(await s.status.statusNow(a), null, 'another program with the same number');
});

test('the word itself: a command in the background is not the same as nothing', async (t) => {
  const s = setup(t);
  const a = s.open('A');
  assert.equal(await s.status.wordNow(a), null);
  s.status.watch();
  s.put(700, 'A', 'busy'); await s.says('A busy');
  s.put(700, 'A', 'shell'); await s.says('A idle');
  assert.equal(await s.status.wordNow(a), 'shell');
  t.mock.method(fs.promises, 'readFile', async () => '{"half', { times: 1 });
  assert.equal(await s.status.wordNow(a), '');
});

test('a menu the user opened is no question', async (t) => {
  const s = setup(t);
  s.open('A');
  s.status.watch();
  s.put(700, 'A', 'busy'); await s.says('A busy');
  s.put(700, 'A', 'waiting', { waitingFor: 'dialog open' }); await s.says('A idle dialog open');
  s.put(700, 'A', 'waiting', { waitingFor: 'permission prompt' }); await s.says('A waiting permission prompt');
});

// A real folder and its real watch each. Most of the time is waited for what must not come: several at a time.
test.describe('the word of the file', { concurrency: 8 }, () => {

test('a turn that leaves a command running in the background is over', async (t) => {
  const s = setup(t);
  s.open('A', { _titleBusy: false });
  s.status.watch();
  s.put(700, 'A', 'busy'); await s.says('A busy');
  s.put(700, 'A', 'shell'); await s.says('A idle');
});

test('a terminal that has ended is let go, though its file stays', async (t) => {
  const s = setup(t);
  const a = s.open('A');
  s.status.watch();
  s.put(700, 'A', 'busy'); await s.says('A busy');
  a.exited = true; s.sessions.delete('A'); s.status.ended(a);
  assert.equal(a._cli, null);
  await new Promise((r) => setTimeout(r, 150));
  const again = s.open('A');
  s.status.titleSaid(again, 'busy'); await quiet();
  assert.equal(s.status.knows(again), false, 'the file of the one before');
  s.put(701, 'A', 'waiting'); await s.says('A waiting');
});

test('a file that is locked for a moment is read as soon as it is free: no other event comes for a question', async (t) => {
  let locked = 0;
  const readFile = (...args) => (locked-- > 0 ? Promise.reject(Object.assign(new Error('EBUSY'), { code: 'EBUSY' })) : fs.promises.readFile(...args));
  const s = setup(t, { fs: { watch: fs.watch, promises: { readdir: fs.promises.readdir, readFile } } });
  s.open('A');
  s.status.watch();
  s.put(700, 'A', 'busy'); await s.says('A busy');
  await quiet();
  // Every event of the one write (Linux and Windows report two or three) meets the lock.
  locked = 3;
  s.put(700, 'A', 'waiting', { waitingFor: 'permission prompt' });
  await s.says('A waiting permission prompt');
});

});

test('the folder is taken away and made again', async (t) => {
  let closed = false;
  const watch = (...args) => { const w = fs.watch(...args); const { close } = w; w.close = () => { closed = true; close.call(w); }; return w; };
  const s = setup(t, { fs: { watch, promises: fs.promises } });
  const a = s.open('A');
  s.status.watch();
  s.put(700, 'A', 'busy'); await s.says('A busy');
  fs.rmSync(s.dir, { recursive: true, maxRetries: 10, retryDelay: 200 });
  await until(() => closed, 'the end of the watch on the folder that is gone');
  const cpu = process.cpuUsage(); await quiet();
  assert.ok(process.cpuUsage(cpu).user < 150000, 'the watcher does not spin');
  s.status.titleSaid(a, 'idle'); await until(() => !s.status.knows(a), 'file gone');
  // On Windows the name is free a moment after the watch has ended.
  await until(() => { try { fs.mkdirSync(s.dir); return true; } catch { return false; } }, 'the folder again');
  s.put(700, 'A', 'waiting'); s.status.titleSaid(a, 'idle'); await s.says('A waiting');
  s.put(700, 'A', 'busy'); await s.says('A busy');
});

// A real folder and its real watch each. Most of the time is waited for what must not come: several at a time.
test.describe('the word of the file, and who it is of', { concurrency: 8 }, () => {

test('/clear and a fork change the id in the file, and the terminal is still followed', async (t) => {
  const s = setup(t);
  const a = s.open('A');
  s.status.watch();
  s.put(700, 'A', 'busy'); await s.says('A busy');
  s.put(700, 'NEW', 'idle'); await s.says('A idle');
  s.sessions.delete('A'); s.sessions.set('NEW', a);
  s.put(700, 'NEW', 'busy'); await s.says('NEW busy');
});

test('a fork that waits for its id is known by its process, or as soon as it has the id', async (t) => {
  const s = setup(t);
  s.open('tmp-1', { pty: { pid: 800 } });
  const behindShell = s.open('tmp-2', { pty: { pid: 5 } });
  s.status.watch();
  s.put(800, 'F1', 'busy'); await s.says('tmp-1 busy');
  s.put(801, 'F2', 'busy'); await quiet();
  assert.equal(s.status.knows(behindShell), false);
  behindShell.realSessionId = 'F2';
  s.status.titleSaid(behindShell, 'busy');
  await s.says('tmp-2 busy');
});

test('a file that a dead or a foreign process left marks nothing', async (t) => {
  const s = setup(t);
  s.put(700, 'A', 'waiting', { startedAt: Date.now() - 60000 });
  s.put(701, 'nobody', 'waiting');
  s.put(702, 'P', 'waiting');
  s.put(703, 'E', 'waiting');
  s.put(704, 'Q', 'waiting', { startedAt: undefined });
  s.open('A'); s.open('P', { isPlainTerminal: true }); s.open('E', { exited: true }); s.open('Q', { pty: { pid: 704 } });
  s.status.watch();
  await quiet();
  assert.deepEqual(s.said, []);
  s.put(710, 'A', 'busy'); await s.says('A busy');
  s.put(711, 'A', 'waiting'); await quiet();
  assert.equal(s.said.at(-1), 'A busy', 'the same session started elsewhere does not speak for this terminal');
});

test('without a file, or with a status that is not known, the terminal decides', async (t) => {
  const s = setup(t);
  const a = s.open('A');
  s.status.watch();
  s.put(700, 'A', 'busy'); await s.says('A busy');
  s.put(700, 'A', 'something new'); await s.says('A idle');
  assert.equal(s.status.knows(a), false);
  s.put(700, 'A', 'waiting'); await s.says('A waiting');
  a._titleBusy = true;
  s.put(700, 'A', 'something new'); await s.says('A busy');
  a._titleBusy = false;
  s.put(700, 'A', undefined); await quiet();
  assert.equal(s.status.knows(a), false);
  s.put(700, 'A', 'idle'); await s.says('A idle');
  fs.rmSync(path.join(s.dir, '700.json')); await until(() => !s.status.knows(a), 'file gone');
  s.put(705, 'A', 'busy'); await s.says('A busy');
});

test('a half written or broken file does no harm', async (t) => {
  const s = setup(t);
  const a = s.open('A');
  s.status.watch();
  s.put(700, 'A', 'busy'); await s.says('A busy');
  fs.writeFileSync(path.join(s.dir, '700.json'), '{"pid":700,"ses'); await quiet();
  assert.equal(s.status.knows(a), true);
  for (const text of ['null', '[]', '7', '']) fs.writeFileSync(path.join(s.dir, '701.json'), text);
  fs.writeFileSync(path.join(s.dir, 'x.json'), 'x');
  s.put(700, 'A', 'idle'); await s.says('A idle');
});

test('the folder may come later, and a title is a reason to look', async (t) => {
  const s = setup(t, { folder: false });
  const a = s.open('A');
  s.status.watch();
  fs.mkdirSync(s.dir);
  s.put(700, 'A', 'waiting');
  s.status.titleSaid(a, 'idle');
  await s.says('A waiting');
});

test('a title that contradicts the file has it read again', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-status-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  let event = null, reads = 0;
  const deaf = { // a watcher that misses every change
    watch: (_dir, fn) => { event = fn; return { on() {}, close() {} }; },
    promises: { readdir: fs.promises.readdir, readFile: (...x) => { reads++; return fs.promises.readFile(...x); } },
  };
  const record = { pty: { pid: 1 }, _openedAt: 0 }, said = [];
  const status = createCliStatus({ dir: root, sessions: new Map([['A', record]]), idOf: () => 'A', log: LOG, fs: deaf, onStatus: (_id, _r, state) => said.push(state) });
  const put = (state, at) => fs.writeFileSync(path.join(root, '9.json'), JSON.stringify({ sessionId: 'A', startedAt: 5, status: state, statusUpdatedAt: at }));
  put('busy', 1);
  status.watch();
  await until(() => said.length === 1, 'the first scan');
  fs.writeFileSync(path.join(root, '8.json'), '{"broken');
  event('change', '8.json');
  await until(() => reads === 3, 'the second try');
  await quiet();
  assert.equal(reads, 3, 'a broken file is tried twice, not for ever');
  reads = 1;
  status.titleSaid(record, 'busy');
  await quiet();
  assert.equal(reads, 1, 'they agree, nothing is read');
  put('idle', 2);
  status.titleSaid(record, 'idle');
  await until(() => said.at(-1) === 'idle', 'read again');
  put('busy', 3);
  for (let i = 0; i < 50; i++) event('change', '9.json');
  await until(() => said.at(-1) === 'busy', 'events');
  assert.ok(reads <= 5, `many events at once are few reads: ${reads}`);
});

// --- What a status does ---

function effects() {
  const record = {}, out = [];
  const sessions = new Map([['A', record]]);
  const signals = createSessionSignals({ activeSessions: sessions, stopStateOf: () => 'none', faults: () => [] });
  const told = { ...signals };
  for (const name of ['noteNeedsYou', 'noteAnswered', 'noteBusy']) {
    told[name] = (...args) => { const had = String(signals.waitingIds()); signals[name](...args); if (String(signals.waitingIds()) !== had) out.push('waiting:' + signals.waitingIds()); };
  }
  const changed = createStatusEffects({ signals: told, send: (_id, channel, _same, value, notice) => out.push(channel === 'cli-busy-state' ? 'busy:' + value : `${notice.kind}:${value}`) });
  return { out, record, to: (status, why) => { out.length = 0; changed('A', record, status, why); return out.slice(); } };
}

test('a question goes out ahead of the end of work, so it is not taken for a finished turn, and its signals ahead of both', () => {
  const s = effects();
  assert.deepEqual(s.to('busy'), ['busy:true']);
  assert.ok(Math.abs(Date.now() - s.record._busySince) < 5000, 'when the work began, for a window that gets the session later');
  assert.deepEqual(s.to('waiting', 'permission prompt'), ['waiting:A', 'attention:Claude needs your permission', 'busy:false']);
  assert.deepEqual(s.to('busy'), ['busy:true', 'waiting:']);
  assert.deepEqual(s.to('waiting', 'input needed'), ['waiting:A', 'attention:Claude has a question for you', 'busy:false']);
  assert.deepEqual(s.to('idle'), ['waiting:'], 'dismissed');
  assert.deepEqual(s.to('busy'), ['busy:true']);
  assert.deepEqual(s.to('idle'), ['busy:false']);
  assert.equal(s.to('waiting', 'something new')[1], 'attention:Claude Code needs your attention');
  assert.equal(s.record._cliBusy, false);
});

test('the files of other programs are told apart, by the process and not by the id', async (t) => {
  const s = setup(t);
  const out = () => s.status.outsiders().map(([pid, data]) => `${pid} ${data.sessionId}`).sort();
  const are = (...list) => until(() => String(out()) === String(list), `${list}, had ${out()}`);
  s.put(600, 'A', 'idle', { startedAt: Date.now() - 60000 });
  s.put(601, 'X', 'idle');
  const a = s.open('A');
  s.status.watch();
  const startedAt = Date.now();
  s.put(700, 'A', 'busy', { startedAt });
  await until(() => s.status.knows(a), 'the file of A'); // before the next one takes its place
  await are('600 A', '601 X');
  s.put(700, 'A2', 'busy', { startedAt });           // /clear in ours
  await quiet();
  await are('600 A', '601 X');
  a.exited = true;
  s.status.ended(a);
  await are('600 A', '601 X');        // its file can outlive it
  fs.rmSync(path.join(s.dir, '601.json'));
  await are('600 A');
  s.put(700, 'Z', 'idle', { startedAt: Date.now() + 5000 }); // the number again, another process
  await are('600 A', '700 Z');
});

test('a session that went to the background from a terminal here is still told of when that terminal has ended', async (t) => {
  const s = setup(t);
  const out = () => s.status.outsiders().map(([pid, data]) => `${pid} ${data.status}`).sort();
  const are = (...list) => until(() => String(out()) === String(list), `${list}, had ${out()}`);
  const a = s.open('A');
  s.status.watch();
  const startedAt = Date.now();
  s.put(700, 'A', 'busy', { startedAt, kind: 'interactive' }); await s.says('A busy');
  fs.rmSync(path.join(s.dir, '700.json')); await s.says('A idle');
  s.put(701, 'A', 'busy', { startedAt, kind: 'bg' }); await s.says('A busy'); // the terminal shows it, so its row says what it does
  await are('701 busy');
  a.exited = true;
  s.status.ended(a);
  await are('701 busy');
});

test('the status of an outsider is told only for one in the background', async (t) => {
  const s = setup(t);
  s.status.watch();
  const startedAt = Date.now();
  s.put(600, 'X', 'busy', { startedAt, kind: 'interactive' });
  s.put(601, 'Y', 'busy', { startedAt, kind: 'bg' });
  await until(() => s.status.outsiders().length === 2, 'both files');
  await quiet();
  const before = s.outsiders.length;
  s.put(600, 'X', 'idle', { startedAt, kind: 'interactive' });
  await quiet();
  assert.equal(s.outsiders.length, before);
  s.put(601, 'Y', 'waiting', { startedAt, kind: 'bg', waitingFor: 'permission prompt' });
  await until(() => s.outsiders.length > before, 'the new status');
});

test('a text of the terminal is no second question while the file decides', () => {
  const status = createCliStatus({ dir: 'none', sessions: new Map(), log: LOG });
  const asks = { kind: 'attention', text: 'x' }, reminds = { kind: 'idle', text: 'y' };
  assert.equal(status.weigh({ _cli: { status: 'idle' } }, asks).kind, null);
  assert.equal(status.weigh({ _cli: { status: 'idle' } }, reminds).kind, 'idle');
  assert.equal(status.weigh({ _cli: { status: 'busy' } }, reminds).kind, null, 'a late reminder does not end the next turn');
  assert.equal(status.weigh({ _cli: { status: null } }, asks).kind, 'attention');
  assert.equal(status.weigh({}, asks).kind, 'attention');
});

test('main.js: what the file says reaches the signals every window draws from', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-status-'));
  fs.mkdirSync(path.join(root, 'sessions'));
  const record = { pty: { pid: 1 }, exited: false, isPlainTerminal: false, _openedAt: Date.now() };
  const activeSessions = new Map([['A', record]]);
  const signals = createSessionSignals({ activeSessions, stopStateOf: () => 'none', faults: () => [] });
  const main = load(cut('main.js', "const { createCliStatus, createStatusEffects } = require('./cli-status');", '/**\n * Find a live session by an id that may be STALE.'), {
    file: 'main.js', modules: { './cli-status': null, './terminal-pids': null },
    globals: {
      path, log: LOG, activeSessions, CLAUDE_DIR: root, sessionSignals: signals, keysFirst: { program() {} }, sessionElsewhere: { changed() {} }, cloudSessions: { idSaid() {} },
      sessionTransitions: { keyOf: () => 'A' },
      registry: { sendToOwner() {}, ownerWindow: () => null },
    },
  });
  const status = peek(main, 'cliStatus');
  t.after(() => { status.stop(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  let at = 0;
  const put = (state, extra) => fs.writeFileSync(path.join(root, 'sessions', '700.json'), JSON.stringify({ sessionId: 'A', startedAt: Date.now(), status: state, statusUpdatedAt: ++at, ...extra }));
  const shows = (busy, needsYou) => until(() => { const e = signals.entry('A'); return e.busy === busy && e.needsYou === needsYou; }, `busy ${busy}, needs you ${needsYou}, had ${JSON.stringify(signals.entry('A'))}`);
  status.watch();
  put('busy'); await shows(true, false);
  put('waiting', { waitingFor: 'permission prompt' }); await shows(false, true);
  put('busy'); await shows(true, false);
  put('idle'); await shows(false, false);
  put('waiting', { waitingFor: 'permission prompt' }); await shows(false, true);
  put('idle'); await shows(false, false); // dismissed: no new turn begins
});

test('the first read: when it is over every file that was there has been told, also of a session known only by its process', async (t) => {
  const s = setup(t);
  s.open('A');
  s.open('new', { cliPid: 701 });
  s.put(700, 'A', 'busy');
  s.put(701, 'after-a-clear', 'waiting', { waitingFor: 'permission prompt' });
  await s.status.whenRead();
  assert.deepEqual([...s.said].sort(), ['A busy', 'new waiting permission prompt']);
});

test('the first read: without the folder it is over at once', async (t) => {
  const s = setup(t, { folder: false });
  await s.status.whenRead();
  assert.deepEqual(s.said, []);
});

test('main.js: a session taken over is found by the processes in its terminal', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-status-'));
  fs.mkdirSync(path.join(root, 'sessions'));
  const ids = [];
  const main = load(cut('main.js', "const { createCliStatus, createStatusEffects } = require('./cli-status');", '/**\n * Find a live session by an id that may be STALE.'), {
    file: 'main.js',
    globals: {
      require: (name) => (name === './terminal-pids' ? { pidsInTerminal: async (pid) => new Set(pid === 1 ? [700] : []) } : { createCliStatus, createStatusEffects }),
      path, log: LOG, CLAUDE_DIR: root, keysFirst: { program() {} }, sessionElsewhere: { changed() {} }, cloudSessions: { idSaid: (...args) => ids.push([args[0], args[2]]) },
      activeSessions: new Map([['A', { pty: { pid: 1 }, exited: false, isPlainTerminal: false, _openedAt: Date.now(), takesOver: 'A' }]]),
      sessionSignals: { noteBusy() {}, noteNeedsYou() {}, noteAnswered() {}, noteRemote() {} }, sessionTransitions: { keyOf: () => 'A' },
      registry: { sendToOwner() {}, ownerWindow: () => null },
    },
  });
  const status = peek(main, 'cliStatus');
  t.after(() => { status.stop(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  status.watch();
  fs.writeFileSync(path.join(root, 'sessions', '700.json'), JSON.stringify({ sessionId: 'theirs', startedAt: Date.now() }));
  await until(() => ids.length, 'the id it said');
  assert.deepEqual(ids[0], ['A', 'theirs']);
});

test('versionOf: what the file of the terminal says, if it looks like a version', async (t) => {
  const s = setup(t);
  const a = s.open('A');
  assert.equal(s.status.versionOf(a), null);
  s.status.watch();
  s.put(700, 'A', 'idle', { version: '2.1.355' }); await s.says('A idle');
  assert.equal(s.status.versionOf(a), '2.1.355');
  s.put(700, 'A', 'busy', { version: 'x\ny' }); await s.says('A busy');
  assert.equal(s.status.versionOf(a), null);
});

test('Remote Control: told when it is connected, once, and when it is not any more', async (t) => {
  const s = setup(t);
  const a = s.open('A'), old = s.open('OLD');
  s.status.watch();
  s.put(700, 'OLD', 'idle'); await s.says('OLD idle');
  assert.equal(s.status.knowsRemote(old), false, 'an older version does not say it');
  s.put(701, 'A', 'idle', { bridgeSessionId: null }); await s.says('A idle');
  assert.equal(s.status.knowsRemote(a), true);
  s.put(701, 'A', 'busy', { bridgeSessionId: 'session_x1' }); await s.says('A busy');
  s.put(701, 'A', 'idle', { bridgeSessionId: 'session_x1' }); await s.says('A idle');
  // Nothing else changes in the file.
  const file = path.join(s.dir, '701.json');
  const { bridgeSessionId, ...rest } = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...rest, bridgeSessionId: null }));
  await until(() => s.remotes.at(-1)[1] === null && s.remotes.length === 3, `the end of ${bridgeSessionId}`);
  assert.deepEqual(s.remotes, [['A', null], ['A', 'session_x1'], ['A', null]]);
});

test('a session taken over behind a shell is found by the processes in its terminal, asked once', async (t) => {
  const askedFor = [], ids = [];
  const s = setup(t, { onId: (id, _record, said) => ids.push([id, said]), pidsInTerminal: async (pid) => { askedFor.push(pid); return new Set(pid === 21 ? [30, 700] : [31]); } });
  s.open('other', { pty: { pid: 20 }, takesOver: 'other' });
  const mine = s.open('ours', { pty: { pid: 21 }, takesOver: 'ours' });
  s.status.watch();
  s.put(700, 'chosen by teleport', 'idle'); await s.says('ours idle');
  assert.deepEqual([...new Set(ids.map(String))], ['ours,chosen by teleport']);
  assert.equal(s.status.idInProgram(mine), 'chosen by teleport');
  assert.deepEqual(s.status.outsiders(), [], 'it does not run elsewhere');
  const startedAt = Date.now();
  s.put(701, 'of somebody else', 'idle', { startedAt });
  await until(() => askedFor.length === 3, 'the question about the other program');
  s.put(701, 'of somebody else', 'busy', { startedAt });
  await quiet();
  assert.deepEqual(askedFor, [20, 21, 20], 'each program is looked for once');
  assert.equal(s.status.outsiders().length, 1);
});

test('a terminal that cannot be read does not keep the next one from its answer', async (t) => {
  const s = setup(t, { log: { ...LOG, warn() {} }, pidsInTerminal: async (pid) => { if (pid === 20) throw new Error('it closes'); return new Set([700]); } });
  s.open('closing', { pty: { pid: 20 }, takesOver: 'closing' });
  s.open('ours', { pty: { pid: 21 }, takesOver: 'ours' });
  s.status.watch();
  s.put(700, 'chosen by teleport', 'idle'); await s.says('ours idle');
});

test('of two programs in a terminal the first is the one that was taken over, also when only the second asks', async (t) => {
  let fails = true;
  const s = setup(t, { log: { ...LOG, warn() {} }, setTimeout: (fn, ms) => (ms < 1000 ? setTimeout(fn, ms) : null), pidsInTerminal: async () => { if (fails) throw new Error('no helper'); return new Set([700, 701]); } });
  const ours = s.open('ours', { takesOver: 'ours' });
  s.status.watch();
  const startedAt = Date.now();
  s.put(700, 'the first', 'idle', { startedAt });
  await until(() => s.outsiders.length, 'the first file to be read');
  await quiet();
  fails = false;
  s.put(701, 'started by the first', 'busy', { startedAt: startedAt + 500 }); await s.says('ours idle');
  assert.equal(s.status.idInProgram(ours), 'the first');
});

test('a terminal that ends while its processes are read gets no session', async (t) => {
  let go;
  const s = setup(t, { pidsInTerminal: () => new Promise((resolve) => { go = resolve; }) });
  const ours = s.open('ours', { takesOver: 'ours' });
  s.status.watch();
  s.put(700, 'theirs', 'busy');
  await until(() => go, 'the question');
  ours.exited = true;
  go(new Set([700]));
  await quiet();
  assert.deepEqual(s.said, []);
  assert.equal(s.status.outsiders().length, 1);
});

test('without a session that is taken over nobody asks for the processes, and one in the background is no answer', async (t) => {
  let questions = 0;
  const s = setup(t, { pidsInTerminal: async () => { questions++; return new Set([700, 701]); } });
  s.open('A');
  s.status.watch();
  s.put(700, 'unknown', 'idle');
  await until(() => s.outsiders.length, 'the file to be read');
  // Well after the first one, whose file may be read once more: only being in the background speaks against the second.
  const later = Date.now() + 60_000;
  s.open('B', { takesOver: 'B', _openedAt: later });
  const told = s.outsiders.length;
  s.put(701, 'unknown too', 'idle', { kind: 'bg', startedAt: later });
  await until(() => s.outsiders.length > told, 'the second file to be read');
  await quiet();
  assert.equal(questions, 0);
  assert.deepEqual(s.said, []);
});

test('processes that cannot be read are asked for again, three times at most, and one that has ended meanwhile is left alone', async (t) => {
  const warned = [];
  let questions = 0;
  let answer = async () => { throw new Error('no helper'); };
  // It asks again after a second. Here that is a tenth of it, and what is waited for afterwards too.
  const seconds = [];
  const later = (fn, ms) => { if (ms !== 1000) return setTimeout(fn, ms); seconds.push(ms); return setTimeout(fn, 100); };
  const s = setup(t, { log: { ...LOG, warn: (text) => warned.push(text) }, setTimeout: later, pidsInTerminal: (pid) => { questions++; return answer(pid); } });
  s.open('ours', { takesOver: 'ours' });
  s.status.watch();
  const startedAt = Date.now();
  s.put(700, 'theirs', 'idle', { startedAt });
  await until(() => warned.length === 3, 'the third warning, without another word in the file');
  s.put(700, 'theirs', 'busy', { startedAt });
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.deepEqual([questions, seconds], [3, [1000, 1000]]);
  let go;
  answer = () => new Promise((resolve) => { go = resolve; });
  s.put(701, 'theirs', 'busy');
  await until(() => go, 'the question about the next one');
  for (const pid of [700, 701]) fs.rmSync(path.join(s.dir, `${pid}.json`));
  await until(() => !s.status.outsiders().length, 'the file to be gone');
  go(new Set([701]));
  await quiet();
  assert.deepEqual(s.said, []);
});

test('a session that went on without the app: one that its program left meanwhile, or just before, is followed', async (t) => {
  const moves = [];
  const s = setup(t, { onMoved: (_record, id) => moves.push(id) });
  s.open('A', { cliPid: 700, cliOn: 'A' });
  s.open('B', { cliPid: 701 });
  s.put(700, 'after-a-clear', 'idle');
  s.put(701, 'of a resume', 'idle');
  await s.status.whenRead();
  assert.deepEqual(moves, ['after-a-clear'], 'of the other nobody knows what it was on');
});

test('the process of each Claude Code is named once: of a start, behind a shell, and of a session that came back', async (t) => {
  const programs = [];
  const s = setup(t, { onProgram: (pid) => programs.push(pid) });
  s.open('started', { pty: { pid: 700 } });
  s.open('behind a shell', { pty: { pid: 1 } });
  s.open('came back', { cliPid: 702 });
  s.open('terminal', { isPlainTerminal: true, pty: { pid: 703 } });
  s.open('of the service');
  s.put(700, 'started', 'idle');
  s.put(701, 'behind a shell', 'idle');
  s.put(702, 'after-a-clear', 'idle');
  s.put(703, 'terminal', 'idle');
  s.put(704, 'elsewhere', 'busy');
  s.put(705, 'of the service', 'busy', { kind: 'bg' });
  await s.status.whenRead();
  assert.deepEqual([...programs].sort(), [700, 701, 702]);
  s.put(700, 'started', 'busy'); await s.says('started busy');
  assert.equal(programs.length, 3);
});

/** fs whose watch says nothing, as on a network drive. */
const silent = { ...fs, watch: () => ({ on() {}, close() {} }) };

test('what a silent watch did not tell is found by reading all again: a change, a new file, one that is gone', async (t) => {
  const s = setup(t, { fs: silent });
  const a = s.open('A');
  s.status.watch();
  await quiet();
  s.put(700, 'A', 'waiting', { waitingFor: 'permission prompt' });
  s.put(701, 'elsewhere', 'busy');
  await quiet();
  assert.deepEqual(s.said, []);
  s.status.readAgain();
  await s.says('A waiting permission prompt');
  await until(() => s.status.outsiders().length === 1, 'the one that runs elsewhere');
  const n = s.said.length;
  s.status.readAgain();
  await quiet();
  assert.equal(s.said.length, n, 'nothing is told twice');
  fs.rmSync(path.join(s.dir, '700.json'));
  s.status.readAgain();
  await until(() => !s.status.knows(a), 'the file to be gone');
});

test('reading again looks whether a program elsewhere still runs, and starts the watch when the folder came later', async (t) => {
  const s = setup(t, { folder: false });
  s.open('A');
  s.status.readAgain();
  fs.mkdirSync(s.dir);
  s.put(700, 'A', 'busy');
  s.status.readAgain();
  await s.says('A busy');
  s.put(700, 'A', 'idle');
  await s.says('A idle');
  await quiet();
  const n = s.outsiders.length;
  s.status.readAgain();
  await until(() => s.outsiders.length > n, 'the question whether they run');
});

test('a notice of a question is a reason to read a file that says nothing of one', async (t) => {
  const s = setup(t, { fs: silent });
  const a = s.open('A');
  s.put(700, 'A', 'busy');
  s.status.watch(); await s.says('A busy');
  s.put(700, 'A', 'waiting', { waitingFor: 'permission prompt' });
  assert.equal(s.status.weigh(a, { kind: 'attention', text: 'Claude needs your permission' }).kind, null, 'the file decides');
  await s.says('A waiting permission prompt');
});

test('a folder that does not answer is asked once, however often it is to be read again', async (t) => {
  let asks = 0;
  const s = setup(t, { fs: { ...silent, promises: { ...fs.promises, readdir: () => { asks += 1; return new Promise(() => {}); } } } });
  s.status.watch();
  for (let i = 0; i < 5; i++) s.status.readAgain();
  assert.equal(asks, 2, 'by the watch, and once more');
});

});
