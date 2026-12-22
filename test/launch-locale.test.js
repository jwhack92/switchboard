'use strict';
// launch-locale.js: git's locale name from a small file, renewed by asking locale.exe.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { localeFile, readLocale, refreshLocale, renewLocaleAfterStart } = require('../launch-locale');

function setUp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'launch-locale-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const exe = path.join(dir, 'locale.exe');
  fs.writeFileSync(exe, 'v1');
  return { dir, exe, file: path.join(dir, 'launch-locale.json') };
}
const answering = (text) => async () => Buffer.from(text);

test('launch-locale: nothing is kept before the first answer; the answer is trimmed, given back and read by the next start', async (t) => {
  const { dir, exe, file } = setUp(t);
  assert.equal(readLocale(exe, { file }), null);
  const calls = [];
  const exec = async (...args) => { calls.push(args); return Buffer.from('en_US.UTF-8\r\n'); };
  assert.equal(await refreshLocale(exe, { file, exec }), 'en_US.UTF-8');
  assert.deepEqual(calls, [[exe, ['-uU']]]);
  assert.equal(readLocale(exe, { file }), 'en_US.UTF-8');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['launch-locale.json', 'locale.exe'], 'no temporary file stays');
});

test('launch-locale: the kept answer belongs to one locale.exe: another path, time or size does not use it', async (t) => {
  const { dir, exe, file } = setUp(t);
  await refreshLocale(exe, { file, exec: answering('en_US.UTF-8') });
  const other = path.join(dir, 'other.exe');
  fs.copyFileSync(exe, other);
  assert.equal(readLocale(other, { file }), null, 'path');
  const { atime, mtime } = fs.statSync(exe);
  fs.utimesSync(exe, atime, new Date(mtime.getTime() + 60000));
  assert.equal(readLocale(exe, { file }), null, 'time');
  fs.writeFileSync(exe, 'version 2');
  fs.utimesSync(exe, atime, mtime);
  assert.equal(readLocale(exe, { file }), null, 'size');
  fs.rmSync(exe);
  assert.equal(readLocale(exe, { file }), null, 'gone');
});

test('launch-locale: a broken file, or one that holds no name, reads as nothing kept', (t) => {
  const { exe, file } = setUp(t);
  const { mtimeMs, size } = fs.statSync(exe);
  for (const text of ['', '{', 'null', '[]', JSON.stringify({ exe, mtimeMs, size }), JSON.stringify({ exe, mtimeMs, size, locale: 7 })]) {
    fs.writeFileSync(file, text);
    assert.equal(readLocale(exe, { file }), null, text);
  }
});

test('launch-locale: a changed answer replaces the kept one, the same answer writes nothing, a failed or empty one keeps it', async (t) => {
  const { exe, file } = setUp(t);
  await refreshLocale(exe, { file, exec: answering('en_US.UTF-8') });
  await refreshLocale(exe, { file, exec: answering('nl_NL.UTF-8') });
  assert.equal(readLocale(exe, { file }), 'nl_NL.UTF-8');
  const noWrite = { ...fs, writeFileSync: () => assert.fail('written') };
  assert.equal(await refreshLocale(exe, { fs: noWrite, file, exec: answering('nl_NL.UTF-8') }), 'nl_NL.UTF-8');
  await assert.rejects(refreshLocale(exe, { file, exec: async () => { throw new Error('timed out'); } }), /timed out/);
  await assert.rejects(refreshLocale(exe, { file, exec: answering('\n') }), /gave no name/);
  await assert.rejects(refreshLocale(exe + '.none', { file, exec: () => assert.fail('asked') }), /no locale\.exe/);
  assert.equal(readLocale(exe, { file }), 'nl_NL.UTF-8');
});

test('launch-locale: renewLocaleAfterStart asks 5 s after the start and hands on the facts with the answer; a failure is one warning; without a localeExe nothing is asked', async () => {
  const boot = (facts, refresh) => {
    const timers = [];
    const applied = [];
    const lines = [];
    const log = { info: (line) => lines.push('info ' + line), warn: (line) => lines.push('warn ' + line) };
    renewLocaleAfterStart(facts, { log, refresh, apply: (f) => applied.push(f), setTimer: (fn, ms) => timers.push({ fn, ms }) });
    return { timers, applied, lines };
  };
  const facts = { localeExe: 'C:\\Git\\usr\\bin\\locale.exe', locale: null, intl: 'en-US' };
  const asked = [];
  const good = boot(facts, async (exe) => { asked.push(exe); return 'nl_NL.UTF-8'; });
  assert.deepEqual(asked, [], 'nothing is asked while the app starts');
  assert.deepEqual(good.timers.map((t) => t.ms), [5000]);
  await good.timers[0].fn();
  assert.deepEqual(asked, [facts.localeExe]);
  assert.deepEqual(good.applied, [{ ...facts, locale: 'nl_NL.UTF-8' }]);
  assert.deepEqual(good.lines, ['info [launch-env] git locale=nl_NL.UTF-8 was=not kept']);

  const bad = boot(facts, async () => { throw new Error('timed out'); });
  await bad.timers[0].fn();
  assert.deepEqual(bad.applied, []);
  assert.deepEqual(bad.lines, ['warn [launch-env] git locale not renewed: timed out']);

  for (const none of [null, { localeExe: null }]) assert.equal(boot(none, () => assert.fail('asked')).timers.length, 0);
});

test('launch-locale: the file is beside the database, under SWITCHBOARD_DATA_DIR when that is set', () => {
  assert.equal(localeFile({ SWITCHBOARD_DATA_DIR: os.tmpdir() }), path.join(path.resolve(os.tmpdir()), 'launch-locale.json'));
  assert.equal(localeFile({}), path.join(os.homedir(), '.switchboard', 'launch-locale.json'));
});
