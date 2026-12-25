'use strict';
// projects-watcher.js: which file events lead to what, how long a burst may hold work back, and
// what happens when the watch fails, reports no name, or the app quits.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const { watchProjects } = require('../projects-watcher');
const { goneName } = require('../test-support/folder-gone');

const at = (...parts) => parts.join(path.sep);
/** For a real folder: a quiet of half a second is a tenth of that. How long it is: the tests with a clock moved by hand. */
const sooner = (fn, ms) => setTimeout(fn, ms === 500 ? 50 : ms);

/** The module with a clock moved by hand, a watch whose events the test sends, and notes of every call. */
function boot({ known = ['F', 'G'], noteTranscript, refresh = () => true, recover = () => false, watch, exists = () => true, changedAt } = {}) {
  const h = {
    ms: 0, timers: new Map(), watches: [], calls: [], logged: [], known: new Set(known), exists,
    of: (name) => h.calls.filter((c) => c[0] === name),
    send: (filename, type = 'change') => h.watches.at(-1).onEvent(type, filename),
    advance(ms) {
      const end = h.ms + ms;
      for (;;) {
        const due = [...h.timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        h.timers.delete(due[0]);
        h.ms = Math.max(h.ms, due[1].at);
        due[1].fn();
      }
      h.ms = end;
    },
  };
  let nextId = 1;
  const note = (name, answer = () => undefined) => (...args) => { h.calls.push([name, ...args]); return answer(...args); };
  const logAt = (level) => (...args) => h.logged.push([level, ...args]);
  h.watcher = watchProjects({
    dir: '/projects',
    log: { info: logAt('info'), warn: logAt('warn'), error: logAt('error') },
    report: note('report'),
    hasProjectPath: (folder) => h.known.has(folder),
    noteTranscript: note('noteTranscript', noteTranscript),
    refresh: note('refresh', refresh),
    notify: note('notify'),
    reindexMemory: note('reindexMemory'),
    recover: note('recover', recover),
    watch: watch ? () => watch(h) : ((dir, options, onEvent) => {
      const w = new EventEmitter();
      w.close = () => { w.closed = true; };
      w.onEvent = onEvent;
      h.watches.push(w);
      return w;
    }),
    exists: () => h.exists(),
    ...(changedAt && { changedAt }),
    now: () => h.ms,
    setTimer: (fn, ms) => { h.timers.set(nextId, { fn, at: h.ms + ms }); return nextId++; },
    clearTimer: (id) => h.timers.delete(id),
  });
  return h;
}

const refreshed = (h) => h.of('refresh').map(([, folder, ids]) => [folder, ids && [...ids]]);

test('a changed transcript is refreshed by its id, once per burst', () => {
  const h = boot();
  h.send(at('F', 's1.jsonl'), 'rename');
  h.send(at('F', 's1.jsonl'));
  h.send(at('F', 's2.jsonl'));
  h.send(at('G', 's3.jsonl'));
  h.advance(499);
  assert.deepEqual(refreshed(h), []);
  h.advance(1);
  assert.deepEqual(refreshed(h), [['F', ['s1', 's2']], ['G', ['s3']]]);
  assert.deepEqual(h.of('notify'), [['notify', 'sessions']]);
  h.advance(10000);
  assert.equal(h.of('refresh').length, 2, 'the longest-wait timer went with the burst');
});

test('many folders at once: a break after each slice, and the windows are told once at the end', () => {
  const folders = ['A', 'B', 'C', 'D', 'E'];
  let h;
  const order = [];
  h = boot({ known: folders, refresh: (folder) => { h.ms += 5; order.push(folder); return folder === 'A'; } });
  for (const folder of folders) h.send(at(folder, 's.jsonl'));
  h.timers.set('typing', { fn: () => order.push('typing'), at: 501 });
  h.advance(600);
  assert.deepEqual(order, ['A', 'B', 'typing', 'C', 'D', 'E']);
  assert.equal(h.of('notify').length, 1);
  h.send(at('B', 's.jsonl'));
  h.advance(600);
  assert.equal(h.of('notify').length, 1, 'only for a batch with a change');
});

test('a quit between two slices ends the work', () => {
  let h;
  h = boot({ refresh: () => { h.ms += 20; h.watcher.close(); return true; } });
  h.send(at('F', 's1.jsonl'));
  h.send(at('G', 's2.jsonl'));
  h.advance(5000);
  assert.equal(h.of('refresh').length, 1);
});

test('nothing is broadcast when no refresh changed the list', () => {
  const h = boot({ refresh: () => false });
  h.send(at('F', 's1.jsonl'));
  h.advance(500);
  assert.equal(h.of('refresh').length, 1);
  assert.equal(h.of('notify').length, 0);
});

test('subagent transcripts reach the token store only, and hold nothing back', () => {
  const h = boot();
  const nested = at('F', 's1', 'subagents', 'agent-1.jsonl');
  h.send(at('F', 's1.jsonl'));
  for (let i = 0; i < 10; i++) { h.advance(50); h.send(nested); }
  assert.deepEqual(refreshed(h), [['F', ['s1']]], '500 ms after the main transcript, not after the last subagent write');
  assert.equal(h.of('noteTranscript').length, 11);
  assert.deepEqual(h.of('noteTranscript').at(-1), ['noteTranscript', nested]);
  h.advance(5000);
  assert.equal(h.of('refresh').length, 1);
});

test('a token store that throws does not cost the refresh', () => {
  const h = boot({ noteTranscript: () => { throw new Error('store is off'); } });
  assert.doesNotThrow(() => h.send(at('F', 's1.jsonl')));
  h.advance(500);
  assert.equal(h.of('refresh').length, 1);
});

test('a subagent transcript does refresh a folder whose project is not known yet', () => {
  const h = boot({ known: [] });
  h.send(at('N', 's1', 'subagents', 'agent-1.jsonl'));
  h.advance(500);
  assert.deepEqual(refreshed(h), [['N', null]]);
});

test('sessions that never pause are refreshed every 2 seconds', () => {
  const h = boot();
  for (let i = 0; i < 60; i++) { h.send(at('F', `s${i % 3}.jsonl`)); h.advance(100); }
  assert.ok(h.of('refresh').length >= 2 && h.of('refresh').length <= 3, String(h.of('refresh').length));
});

test('a folder that comes or goes is looked at whole; a known folder that only changed inside is not', () => {
  const h = boot();
  h.send('F', 'change');
  h.advance(500);
  assert.deepEqual(refreshed(h), []);
  h.send(at('F', 's1.jsonl'));
  h.send('F', 'rename');
  h.send(at('F', 's2.jsonl'));
  h.send('N', 'change');
  h.send('.git', 'rename');
  h.advance(500);
  assert.deepEqual(refreshed(h), [['F', null], ['N', null]]);
});

test('a folder without a known project is looked at when something came or went in it, not because it was listed', () => {
  // Windows sends 'change' when the time of the last access is written, at most once an hour: the
  // hourly walk of the token store lists every folder.
  let time = 1000;
  const h = boot({ known: [], changedAt: (dir) => { assert.equal(dir, path.join('/projects', 'N')); return time; } });
  const count = () => { h.advance(500); return h.of('refresh').length; };
  h.send('N');
  assert.equal(count(), 1, 'the first time');
  h.send('N');
  assert.equal(count(), 1, 'listed');
  time = 2000;
  h.send('N');
  assert.equal(count(), 2, 'something came');
  h.send('N', 'rename');
  assert.equal(count(), 3, 'made, renamed or deleted');
  time = null; // gone, or it cannot be asked
  h.send('N');
  h.send('N');
  assert.equal(count(), 4);
  h.send('N');
  assert.equal(count(), 5, 'looked at each time then');
});

test('memory files are indexed on their own slower timer, and only where the index reads them', () => {
  const h = boot();
  h.send(at('F', 's1', 'handoff', 'notes.md'));
  h.send(at('F', 's1', 'tool-results', 'x.txt'));
  h.advance(20000);
  assert.equal(h.of('reindexMemory').length, 0);

  h.send(at('F', 'memory', 'MEMORY.md'));
  h.send(at('F', 'notes.md'));
  h.advance(1999);
  assert.equal(h.of('reindexMemory').length, 0);
  h.advance(1);
  assert.equal(h.of('reindexMemory').length, 1);
  for (let i = 0; i < 16; i++) { h.send(at('F', 'memory', 'a.md')); h.advance(1000); }
  assert.equal(h.of('reindexMemory').length, 2, 'at the latest 15 s after the first change');
  assert.equal(h.of('refresh').length, 0);
  assert.equal(h.of('notify').length, 0);
});

test('one folder that fails does not stop the others, and is looked at whole next time', () => {
  let broken = true;
  const h = boot({ refresh: (folder) => { if (folder === 'F' && broken) throw new Error('locked'); return false; } });
  h.send(at('F', 's1.jsonl'));
  h.send(at('G', 's2.jsonl'));
  h.advance(500);
  assert.deepEqual(refreshed(h), [['F', ['s1']], ['G', ['s2']]]);
  assert.equal(h.logged.filter(([level]) => level === 'error').length, 1);
  assert.equal(h.of('notify').length, 1, 'it may have written part of the change');
  h.advance(60000);
  assert.equal(h.of('refresh').length, 2, 'no retry of its own');

  broken = false;
  h.send(at('F', 's3.jsonl'));
  h.advance(500);
  assert.deepEqual(refreshed(h).at(-1), ['F', null]);
});

test('events without a name lead to one check of everything per burst', () => {
  const h = boot({ recover: () => true });
  for (let i = 0; i < 20; i++) h.send(null);
  assert.equal(h.of('recover').length, 0);
  h.advance(1000);
  assert.equal(h.of('recover').length, 1);
  assert.deepEqual(h.of('notify'), [['notify', 'sessions']]);
  h.advance(2000);
  assert.equal(h.of('reindexMemory').length, 1);
});

test('burst after burst is one check in ten seconds, and the last one is not lost', () => {
  const h = boot();
  for (let i = 0; i < 30; i++) { h.send(null); h.advance(1500); }
  const { length } = h.of('recover');
  assert.ok(length >= 4 && length <= 5, String(length));
  h.advance(20000);
  assert.ok(h.of('recover').length <= length + 1);
  h.send(null);
  h.advance(1000);
  const last = h.of('recover').length;
  assert.ok(last > length, 'after a rest it is checked at once');
  h.send(null);
  h.advance(11000);
  assert.equal(h.of('recover').length, last + 1);
  h.advance(60000);
  assert.equal(h.of('recover').length, last + 1);
});

test('a watch that fails is replaced and everything is checked; its late events and errors do not count', () => {
  const h = boot();
  const first = h.watches[0];
  assert.equal(h.watcher.running(), true);
  first.emit('error', new Error('EPERM'));
  assert.equal(first.closed, true);
  assert.equal(h.watcher.running(), false);
  assert.equal(h.watches.length, 1);
  h.advance(1000);
  assert.equal(h.watcher.running(), true);
  assert.equal(h.watches.length, 2);
  assert.equal(h.of('recover').length, 1);
  assert.equal(h.of('notify').length, 0, 'the check found nothing');
  first.emit('error', new Error('late'));
  h.advance(5000);
  assert.equal(h.watches.length, 2);
  h.send(at('F', 's1.jsonl'));
  h.advance(500);
  assert.equal(h.of('refresh').length, 1);
  assert.equal(h.of('report').length, 0);
});

test('a projects folder that is deleted is no longer watched, and is again when it is back', () => {
  const h = boot();
  h.exists = () => false;
  for (let i = 0; i < 100; i++) h.watches[0].onEvent('rename', goneName('/projects'));
  assert.deepEqual([h.watches[0].closed, h.watcher.running(), h.timers.size], [true, false, 1]);
  h.advance(30000);
  assert.equal(h.watches.length, 1);
  assert.equal(h.logged.filter(([level]) => level === 'error').length, 1);
  assert.equal(h.of('report').length, 0);
  h.exists = () => true;
  h.advance(60000);
  assert.deepEqual([h.watches.length, h.watcher.running(), h.of('recover').length], [2, true, 1]);
});

test('failures in a row wait longer each time up to a minute, and are reported once', () => {
  const starts = [];
  const h = boot({ watch: ({ ms }) => { starts.push(ms); throw new Error('ENOSPC'); } });
  h.advance(400000);
  const gaps = starts.slice(1).map((ms, i) => ms - starts[i]);
  assert.deepEqual(gaps.slice(0, 9), [1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000]);
  assert.equal(h.of('report').length, 1);
});

test('a watch that ran for a minute starts a new count', () => {
  const h = boot();
  for (const ran of [0, 0, 60000]) {
    h.advance(ran);
    h.watches.at(-1).emit('error', new Error('x'));
    h.advance(2000);
  }
  assert.equal(h.watches.length, 4);
  assert.equal(h.of('report').length, 0);
});

test('a projects folder that does not exist yet is waited for', () => {
  const h = boot({ exists: () => false });
  h.advance(5000);
  assert.equal(h.watches.length, 0);
  assert.deepEqual(h.logged.map(([level]) => level), ['info'], 'said once, and not as an error');
  h.exists = () => true;
  h.advance(60000);
  assert.equal(h.watches.length, 1);
  assert.equal(h.of('recover').length, 1);
});

test('nothing runs after close', () => {
  const h = boot();
  h.send(at('F', 's1.jsonl'));
  h.send(at('F', 'memory', 'a.md'));
  h.send(null);
  h.watcher.close();
  assert.equal(h.watches[0].closed, true);
  assert.equal(h.timers.size, 0);
  h.send(at('F', 's1.jsonl'));
  h.watches[0].emit('error', new Error('late'));
  h.advance(100000);
  assert.deepEqual(h.calls.map((c) => c[0]), ['noteTranscript']);

  const failed = boot();
  failed.watches[0].emit('error', new Error('x'));
  failed.watcher.close();
  failed.advance(100000);
  assert.equal(failed.watches.length, 1, 'a waiting restart is dropped too');
});

test('with a real folder watch, a new and a grown transcript are reported by id', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-watch-'));
  fs.mkdirSync(path.join(dir, 'F'));
  const seen = [];
  let wake = () => {};
  const w = watchProjects({
    dir, log: { info() {}, warn() {}, error() {} }, report() {},
    hasProjectPath: () => true, noteTranscript() {},
    refresh: (folder, ids) => { seen.push([folder, ids && [...ids]]); if (ids) wake(); return false; },
    notify() {}, reindexMemory() {}, recover: () => false, setTimer: sooner,
  });
  t.after(() => { w.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  const next = () => new Promise((resolve) => { wake = resolve; });
  await new Promise((resolve) => setTimeout(resolve, 200));
  for (const text of ['one\n', 'two\n']) {
    const done = next();
    seen.length = 0;
    fs.appendFileSync(path.join(dir, 'F', 's1.jsonl'), text);
    await done;
    assert.deepEqual(seen.find(([, ids]) => ids), ['F', ['s1']]);
  }
});

test('a fork and a /clear are followed while subagents write without a pause, on a real folder', async (t) => {
  const transitions = require('../session-transitions');
  const id = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-watch-'));
  const agents = path.join(dir, 'F', id(1), 'subagents');
  fs.mkdirSync(agents, { recursive: true });
  const write = (n, o) => fs.appendFileSync(path.join(dir, 'F', id(n) + '.jsonl'), JSON.stringify(o) + '\n');
  write(1, { type: 'user', sessionId: id(1), message: { content: 'hi' } });

  const session = { projectFolder: 'F', hostToken: id(9), knownJsonlFiles: new Set([id(1) + '.jsonl']) };
  const activeSessions = new Map([[id(1), session]]);
  const notes = new Map();
  let moved = () => {};
  transitions.init({
    PROJECTS_DIR: dir, activeSessions, log: { info() {}, warn() {}, debug() {} }, rekeyMcpServer() {},
    readClearOrigin: (sid) => notes.get(sid) || null, setTimer: () => 1, clearTimer() {},
    sendToOwner: (sid, channel, from, to, reason) => moved([from, to, reason]),
  });
  const w = watchProjects({
    dir, log: { info() {}, warn() {}, error() {} }, report() {}, hasProjectPath: () => true, noteTranscript() {},
    refresh: (folder) => { transitions.detectSessionTransitions(folder); return false; },
    notify() {}, reindexMemory() {}, recover: () => false, setTimer: sooner,
  });
  const busy = setInterval(() => fs.appendFileSync(path.join(agents, 'agent-1.jsonl'), '{}\n'), 50);
  t.after(() => { clearInterval(busy); w.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  const next = () => new Promise((resolve) => { moved = resolve; });
  await new Promise((resolve) => setTimeout(resolve, 200));

  let move = next();
  write(2, { type: 'user', sessionId: id(2), forkedFrom: { sessionId: id(1) }, message: { content: 'hi' } });
  assert.deepEqual(await move, [id(1), id(2), undefined]);

  move = next();
  notes.set(id(3), { v: 1, session_id: id(3), source: 'clear', cleared_from: id(2), host_token: id(9), ts: Date.now() / 1000 });
  write(3, { type: 'user', sessionId: id(3), message: { content: '<command-name>/clear</command-name>' } });
  assert.deepEqual(await move, [id(2), id(3), 'clear']);
  assert.deepEqual([...activeSessions.keys()], [id(3)]);
});

test('main.js: transitions are looked for before the folder is refreshed, and again in every live session\'s folder after missed changes, which the token store is told of too', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const from = src.indexOf("const { watchProjects } = require('./projects-watcher');");
  const to = src.indexOf('// --- IPC: app version ---', from);
  assert.ok(from > 0 && to > from, 'the watcher block of main.js');
  const calls = [];
  const note = (name, answer) => (...args) => { calls.push([name, ...args]); return answer; };
  let options = null;
  const context = vm.createContext({
    require: () => ({ watchProjects: (o) => { options = o; return { close() {} }; } }),
    mainStall: { named: (_name, fn) => fn },
    PROJECTS_DIR: '/projects', log: {}, mainFaults: { report: note('report') },
    getFolderMeta: (folder) => ({ F: { projectPath: '/p' }, N: { projectPath: null } })[folder] || null,
    tokenUsage: { noteChanged: note('noteChanged'), catchUp: note('catchUp') },
    searchStore: { changed: note('searchChanged'), check: note('searchCheck') },
    sessionFiles: { noteTranscript: note('noteTranscript'), recheck: note('recheck') },
    sessionWork: { noteTranscript() {}, recheck() {} }, cardTexts: { noteTranscript() {} }, compactPoints: { noteTranscript() {} }, sessionKeep: { noteTranscript() {} }, sessionTasks: { noteTranscript() {}, recheck() {} }, agentsPage: { noteTranscript() {}, recheck() {} }, sessionModel: { noteTranscript() {} },
    sessionLinks: { changed: (ids) => calls.push(['links', ids]) }, getCachedSession() {},
    workflowScanner: { noteChanged: note('workflows') },
    detectSessionTransitions: note('detect'), refreshFolder: note('refreshFolder', true),
    notifyRendererProjectsChanged: note('notify'), memoryIndex: { refresh: note('memories') },
    sessionCache: { recheckInBackground: note('recheckInBackground') },
    activeSessions: new Map([['a', { projectFolder: 'F' }], ['b', { projectFolder: 'F' }], ['c', { projectFolder: null }], ['d', { projectFolder: 'G' }]]),
  });
  vm.runInContext(src.slice(from, to) + '\nstartProjectsWatcher();', context);
  assert.equal(options.dir, '/projects');
  assert.deepEqual(['F', 'N', 'X'].map(options.hasProjectPath), [true, false, false]);

  const ids = new Set(['s1']);
  assert.equal(options.refresh('F', ids), true);
  options.noteTranscript('F/s1.jsonl');
  assert.equal(options.recover(), false, 'the check goes on in the background and tells the windows');
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [
    ['searchChanged', 'F', {}], ['detect', 'F'], ['refreshFolder', 'F', {}], ['links', {}],
    ['workflows', 'F/s1.jsonl'], ['noteChanged', 'F/s1.jsonl'], ['noteTranscript', 'F/s1.jsonl'],
    ['workflows', null], ['searchCheck'], ['catchUp'], ['recheck'], ['detect', 'F'], ['detect', 'G'], ['recheckInBackground'],
  ]);
  assert.equal(calls[0][2], ids);
  assert.equal(calls[2][2], ids);
});

test('a change the watch did not tell of goes the same way, and nothing does after the end', () => {
  const h = boot();
  h.watcher.missed(at('F', 'a.jsonl'));
  assert.deepEqual(h.of('noteTranscript'), [['noteTranscript', at('F', 'a.jsonl')]]);
  h.advance(500);
  assert.deepEqual(h.of('refresh').map(([, folder, ids]) => [folder, [...ids]]), [['F', ['a']]]);
  h.watcher.close();
  h.watcher.missed(at('F', 'a.jsonl'));
  assert.equal(h.of('noteTranscript').length, 1);
});

test('sessions that were only used: the windows are told that, unless a list changed in the same burst', () => {
  for (const [answers, wanted] of [[{ F: 'activity', G: false }, 'activity'], [{ F: 'activity', G: true }, 'sessions'], [{ F: true, G: 'activity' }, 'sessions']]) {
    const h = boot({ refresh: (folder) => answers[folder] });
    h.send(at('F', 's1.jsonl'));
    h.send(at('G', 's2.jsonl'));
    h.advance(600);
    assert.deepEqual(h.of('notify'), [['notify', wanted]]);
  }
});
