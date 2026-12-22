'use strict';

// The pure parts of the smoke check (scripts/smoke): which folders it refuses,
// what environment the app gets, the invented transcripts, and when a check
// that is known to fail may say so. The check itself needs a screen and is
// started with `npm run smoke`.

const test = require('node:test');
const assert = require('node:assert/strict');
const { realFolders, refuseFolders, smokeEnv } = require('../scripts/smoke/folders');
const { makeTranscript, LONG_BYTES } = require('../scripts/smoke/transcripts');
const { createChecks } = require('../scripts/smoke/checks');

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
