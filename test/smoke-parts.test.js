'use strict';

// The pure parts of the smoke check (scripts/smoke): which folders it refuses,
// what environment the app gets, the invented transcripts, and when a check
// that is known to fail may say so. The check itself needs a screen and is
// started with `npm run smoke`.

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { running } = require('../scripts/smoke/run-folder');
const { realFolders, refuseFolders, smokeEnv } = require('../scripts/smoke/folders');
const { makeTranscript, LONG_BYTES } = require('../scripts/smoke/transcripts');
const { createChecks } = require('../scripts/smoke/checks');
const { trend } = require('../scripts/smoke/measure');
const { LOOK } = require('../scripts/smoke/growth');
const { report } = require('../scripts/smoke/endurance');
const { table } = require('../scripts/smoke/long-day');
const { createLogErrors } = require('../scripts/smoke/log-errors');
const { partOf } = require('../scripts/smoke/parts');

const linux = realFolders({ HOME: '/home/someone' }, ['/home/someone'], 'linux');
const refuse = (root, folders, real = linux) => refuseFolders(root, folders, real, 'linux');

test('smoke folders: a temporary folder is accepted, also one inside the home', () => {
  assert.equal(refuse('/tmp/smoke', { home: '/tmp/smoke/home', data: '/tmp/smoke/data' }), null);
  const real = realFolders({ USERPROFILE: 'C:\\Users\\someone' }, [], 'win32');
  const root = 'C:\\Users\\someone\\AppData\\Local\\Temp\\smoke';
  assert.equal(refuseFolders(root, { home: root + '\\home' }, real, 'win32'), null);
});

test('smoke folders: real data is refused, whether it is the folder, holds it or is in it', () => {
  for (const root of ['/home/someone', '/home', '/', '/home/someone/.claude', '/home/someone/.claude/tmp',
    '/home/someone/.switchboard', '/home/someone/.config', '/home/someone/.config/Switchboard/x']) {
    assert.ok(refuse(root, {}), root);
  }
});

test('smoke folders: a folder outside the temporary one, the same one or a relative one is refused', () => {
  assert.match(refuse('/tmp/smoke', { home: '/home/someone' }), /home is not inside/);
  assert.match(refuse('/tmp/smoke', { data: '/tmp/smoke/../other' }), /data is not inside/);
  assert.match(refuse('/tmp/smoke', { data: '/tmp/smoke' }), /data is not inside/);
  assert.match(refuse('/tmp/smoke', { data: 'data' }), /not an absolute path/);
});

test('smoke folders: a data folder named in the environment is real too', () => {
  const real = realFolders({ CLAUDE_CONFIG_DIR: '/srv/claude', SWITCHBOARD_DATA_DIR: '/srv/board' }, ['/home/someone'], 'linux');
  assert.ok(refuse('/srv/claude/x', {}, real));
  assert.ok(refuse('/srv/board', {}, real));
});

test('smoke folders: Windows paths are compared without case', () => {
  const real = realFolders({ APPDATA: 'C:\\Users\\someone\\AppData\\Roaming' }, ['C:\\Users\\someone'], 'win32');
  assert.ok(refuseFolders('c:\\users\\SOMEONE\\.claude\\x', {}, real, 'win32'));
  assert.ok(refuseFolders('c:\\users\\someone\\appdata\\roaming\\switchboard', {}, real, 'win32'));
});

test('smoke environment: the homes are the temporary one, and nothing real is handed on', () => {
  const env = smokeEnv({
    Path: 'C:\\real', HOME: 'C:\\real', userprofile: 'C:\\real', APPDATA: 'C:\\real', ANTHROPIC_API_KEY: 'x',
    CLAUDE_CONFIG_DIR: 'C:\\real', SWITCHBOARD_HOT_RELOAD: '1', ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '-r x', SystemRoot: 'C:\\Windows',
  }, { home: 'T:\\home', data: 'T:\\data', pathDirs: ['T:\\bin', 'C:\\git'] }, 'win32');
  assert.deepEqual(env, {
    SystemRoot: 'C:\\Windows', HOME: 'T:\\home', USERPROFILE: 'T:\\home', SWITCHBOARD_DATA_DIR: 'T:\\data', PATH: 'T:\\bin;C:\\git',
    APPDATA: 'T:\\home\\AppData\\Roaming', LOCALAPPDATA: 'T:\\home\\AppData\\Local',
  });
});

test('smoke transcripts: every line is a record of the session, and each one follows the last', () => {
  const text = makeTranscript({ sessionId: '11111111-1111-4111-8111-111111111111', cwd: '/work', title: 'First words', startMs: 0 });
  const records = text.trimEnd().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(records.map((r) => r.type), ['user', 'assistant', 'user', 'assistant']);
  assert.equal(records[0].message.content, 'First words');
  assert.ok(records.every((r) => r.cwd === '/work' && r.sessionId.startsWith('11111111')));
  assert.deepEqual(records.slice(1).map((r) => r.parentUuid), records.slice(0, -1).map((r) => r.uuid));
});

test('smoke transcripts: the long one is at least 5 MB', () => {
  const text = makeTranscript({ sessionId: 'x'.repeat(36), cwd: '/work', title: 'Long', startMs: 0, minBytes: LONG_BYTES });
  assert.ok(LONG_BYTES >= 5 * 1024 * 1024 && Buffer.byteLength(text) >= LONG_BYTES);
});

test('smoke: a check that is known to fail prints NOTE for that fault only', async (t) => {
  const lines = [];
  t.mock.method(console, 'log', (line) => lines.push(line));
  const results = [];
  const { check } = createChecks({ run: {}, out: '.', results, on: () => ({}) });
  const fails = (message) => async () => { throw new Error(message); };
  await check('works', async () => {});
  await check('breaks', fails('no reason on screen'));
  await check('known', fails('no reason on screen'), { known: 'reason on screen' });
  await check('another fault', fails('the window closed'), { known: 'reason on screen' });
  await check('mended', async () => {}, { known: 'reason on screen' });
  assert.deepEqual(results.map((r) => r.outcome), ['PASS', 'FAIL', 'NOTE', 'FAIL', 'PASS']);
  assert.match(lines[2], /^NOTE known .*known fault: no reason on screen$/);
  assert.match(lines[4], /take the mark off/);
  await check('a rare one that did not show', async () => {}, { known: 'reason on screen', rare: true });
  assert.doesNotMatch(lines[5], /take the mark off/);
});

test('smoke endurance: growth is told from noise, from one odd round and from a value that settles', () => {
  const rounds = Array.from({ length: 20 }, (_, i) => i);
  const noise = (i) => [0, 3, -2, 1, -3, 2][i % 6];
  assert.equal(trend(rounds.map((i) => 1000 + noise(i))).grows, false);
  assert.equal(trend(rounds.map((i) => (i === 12 ? 5000 : 1000))).grows, false);
  assert.equal(trend(rounds.map((i) => 1000 - 5 * i)).grows, false);
  assert.equal(trend(rounds.map(() => 0)).grows, false);
  const leak = trend(rounds.map((i) => 1000 + 5 * i + noise(i)));
  assert.ok(leak.grows && Math.abs(leak.perRound - 5) < 0.5, JSON.stringify(leak));
  assert.ok(trend(rounds).grows, 'also from nothing');
});

test('smoke endurance: the report is about the last half, and names a list only when it grows', () => {
  const rounds = Array.from({ length: 12 }, (_, i) => ({ round: i + 1, values: {
    'main.heapMB': i < 6 ? 30 + i : 36, // fills a cache, and stops
    'window 1.list sessionMap': 20 + i,
    'window 1.list openSessions': 8,
  } }));
  const { lines, grown } = report(rounds);
  assert.deepEqual(grown, ['window 1.list sessionMap']);
  assert.match(lines[0], /round 1 +round 7 +round 12/);
  assert.equal(lines.length, 3, lines.join('\n'));
});

test('smoke programs: one that has ended is not taken for the program that got its pid', () => {
  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-smoke-'));
  try {
    const record = path.join(runDir, `${process.pid}.json`);
    fs.writeFileSync(record, JSON.stringify({ pid: process.pid, sessionId: 'a' }));
    assert.deepEqual(running({ runDir }).map((p) => p.sessionId), ['a']);
    fs.utimesSync(record, new Date(Date.now() - 60000), new Date(Date.now() - 60000));
    assert.deepEqual(running({ runDir }), [], 'no sign of life for a minute');
  } finally { fs.rmSync(runDir, { recursive: true, force: true }); }
});

test('smoke log: a handler that threw, a promise nobody waited for and a missing function are faults, whatever the pieces', () => {
  const told = [];
  const look = createLogErrors((line) => told.push(line));
  look("12:00 \u203a [startup] fine\nError occurred in handler for 'get-pro");
  look("ject-lists': TypeError: x\n    at one (main.js:1:1)\n");
  look('\x1b[31m12:00 \u203a [main-fault] kind=internal id=f1 origin=unhandledRejection Error: late\x1b[0m\r\n');
  look('12:00 \u203a [schedule] tick failed TypeError: sessions.of is not a function\n');
  look('12:00 \u203a [renderer:1] Uncaught TypeError: x is not a function (index.html:1)\n'); // the page has said it
  look('12:00 \u203a [files] Error: not a folder\n');
  look('(node:7) MaxListenersExceededWarning: Possible EventEmitter memory leak detected. 11 before-quit listeners added\n');
  assert.deepEqual(told, [
    "Error occurred in handler for 'get-project-lists': TypeError: x",
    '12:00 \u203a [main-fault] kind=internal id=f1 origin=unhandledRejection Error: late',
    '12:00 \u203a [schedule] tick failed TypeError: sessions.of is not a function',
    '(node:7) MaxListenersExceededWarning: Possible EventEmitter memory leak detected. 11 before-quit listeners added',
  ]);
});

test('the rounds name a list that got longer at each of three looks, and only that', () => {
  const context = vm.createContext({});
  const [grows, stays, shrinks, starts] = [new Map(), new Set([1, 2]), new Map([[1, 1], [2, 2]]), new Map()];
  let found;
  for (let look = 1; look <= 3; look++) {
    grows.set(`session-${look}`, { title: 'x' });
    if (look === 2) shrinks.clear();
    if (look > 1) starts.set(look, 1); // not known at the first look
    context.all = look > 1 ? [grows, stays, shrinks, starts] : [grows, stays, shrinks];
    found = vm.runInContext(LOOK.replace('KIND', '"Map"'), context);
    if (look < 3) assert.equal(found.length, 0);
  }
  assert.equal(found.length, 1);
  assert.deepEqual([...found[0].sizes], [1, 2, 3]);
  assert.equal(found[0].last, '"session-3" => Object {title}');
});

test('the long day says how much came with every 20 rounds once the caches are full', () => {
  const looks = [10, 40, 60, 62, 64, 66].map((terminals, i) => ({ n: (i + 1) * 10, values: { terminals, open: 8, ...(i > 2 && { late: 1 }) } }));
  const rows = Object.fromEntries(table(looks, 10).map((one) => [one.name, one]));
  assert.deepEqual([rows.terminals.per20, rows.terminals.grows], [4, true]);
  assert.deepEqual([rows.open.per20, rows.open.grows], [0, false]);
  assert.deepEqual(rows.late.values, [0, 0, 0, 1, 1, 1], 'what was not there yet is none');
});

test('smoke parts: together they run each set once, and the first, long one is a part alone', () => {
  const setsOf = (part) => { const isMine = partOf(['--second', '--part', part]); return Array.from({ length: 43 }, (_, i) => i).filter(() => isMine()); };
  for (const parts of [2, 4, 6, 50]) {
    const all = Array.from({ length: parts }, (_, i) => setsOf(`${i + 1}/${parts}`));
    assert.deepEqual(all.flat().sort((a, b) => a - b), Array.from({ length: 43 }, (_, i) => i), `${parts} parts`);
    assert.deepEqual(all[0], [0]);
  }
  assert.equal(partOf(['--second'])(), true);
  for (const wrong of ['0/4', '5/4', '1/1', 'x', undefined]) assert.throws(() => partOf(['--part', wrong]), /--part needs/);
});
