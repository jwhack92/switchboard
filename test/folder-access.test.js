'use strict';
// Which folders the main thread may look at: a share that does not answer holds
// it for half a minute, so that is found out in the background.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createFolderAccess, TRUST_MS, FRESH_MS, RETRY_MS, RETRY_MAX_MS, WAIT_MS, MAX_CWD } = require('../folder-access');

const settle = () => new Promise(setImmediate);

/** share: what a look at a root says, by root: a real path, an error code, or nothing yet (undefined). */
function boot(shares, platform = 'win32') {
  let clock = 1000;
  const looks = [];
  const syncLooks = [];
  const timers = [];
  const access = createFolderAccess({
    platform, home: 'C:\\Users\\someone', now: () => clock,
    later: (fn, ms) => { timers.push({ fn, at: clock + ms }); return () => { timers.splice(0, timers.length, ...timers.filter((x) => x.fn !== fn)); }; },
    behind: (root) => {
      looks.push(root);
      const says = shares[root];
      if (says === undefined) return new Promise((resolve) => { shares[root + ' later'] = resolve; });
      return says.includes('\\') ? Promise.resolve(says) : Promise.reject(Object.assign(new Error(says), { code: says }));
    },
    realpathSync: (p) => { syncLooks.push(p); return p.toUpperCase(); },
  });
  /** The clock goes on, with every timer that is due on the way. */
  const pass = async (ms) => {
    const end = clock + ms;
    for (let due; (due = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0]);) {
      timers.splice(timers.indexOf(due), 1);
      clock = due.at;
      due.fn();
      await settle();
    }
    clock = end;
  };
  return { access, looks, syncLooks, timers, pass, skip: (ms) => { clock += ms; } };
}
const DEAD = '\\\\server\\share\\work\\demo';

test('the drive of the home, and any path on another system, is never asked', () => {
  const win = boot({});
  assert.equal(win.access.mayLook('C:\\work'), true);
  assert.equal(win.access.mayLook('c:/work'), true);
  const linux = boot({}, 'linux');
  assert.equal(linux.access.mayLook('/mnt/share'), true);
  assert.equal(linux.access.realPath('/mnt/share'), '/MNT/SHARE');
  assert.deepEqual([...win.looks, ...linux.looks], []);
});

test('a share that does not answer is never looked at by main, and asked once at a time', async () => {
  const { access, looks, syncLooks } = boot({});
  assert.equal(access.mayLook(DEAD), false);
  assert.equal(access.mayLook(DEAD + '\\other'), false);
  assert.equal(access.realPath(DEAD), DEAD);
  assert.equal(await access.answers(DEAD, 5), false);
  assert.deepEqual([looks, syncLooks], [['\\\\server\\share\\'], []]);
});

test('one that was silent: a click tries again at once, a list does not', async () => {
  const shares = { '\\\\server\\share\\': 'UNKNOWN' };
  const { access, looks, skip } = boot(shares);
  await assert.rejects(access.mustAnswer(DEAD), { code: 'NOT_REACHABLE', message: '\\\\server\\share cannot be reached. Check the network and try again.' });
  skip(1000);
  assert.deepEqual(await access.reachable([DEAD]), []);
  assert.equal(access.mayLook(DEAD), false);
  assert.equal(looks.length, 1);
  shares['\\\\server\\share\\'] = '\\\\server\\share\\';
  assert.equal(await access.answers(DEAD), true);
  skip(RETRY_MS - 1000);
  assert.equal(await access.answers(DEAD), true);
});

test('nobody has to ask for a silent share to be found again: it is asked by itself, less and less often', async () => {
  const shares = { '\\\\server\\share\\': 'UNKNOWN' };
  const { access, looks, timers, pass } = boot(shares);
  const told = [];
  access.onAnswer((root) => told.push(root));
  assert.equal(await access.answers(DEAD), false);
  await pass(RETRY_MS);
  assert.equal(looks.length, 2);
  await pass(60 * 60 * 1000);
  assert.ok(looks.length > 10 && looks.length < 20, `${looks.length} looks in an hour`);
  assert.deepEqual(told, []);
  shares['\\\\server\\share\\'] = '\\\\server\\share\\';
  await pass(RETRY_MAX_MS);
  assert.deepEqual(told, ['\\\\server\\share\\']);
  assert.equal(timers.length, 0);
});

test('after the end of the app no share is asked any more', async () => {
  const { access, timers } = boot({ '\\\\server\\share\\': 'UNKNOWN' });
  await access.answers(DEAD);
  assert.equal(timers.length, 1);
  access.end();
  assert.equal(timers.length, 0);
});

test('one look is waited for once: who comes while it is out waits only for the rest of the time', async () => {
  const { access, skip } = boot({});
  assert.equal(access.mayLook(DEAD), false);
  skip(WAIT_MS);
  const before = performance.now();
  assert.equal(await access.answers(DEAD), false);
  assert.ok(performance.now() - before < WAIT_MS / 2);
});

test('a share that answers too late for a click is told of when it does', async () => {
  const shares = { '\\\\server\\share\\': '\\\\server\\share\\' };
  const { access, skip } = boot(shares);
  await access.answers(DEAD);
  let told = 0;
  access.onAnswer(() => told++);
  delete shares['\\\\server\\share\\'];
  skip(FRESH_MS);
  assert.equal(await access.answers(DEAD, 5), false);
  shares['\\\\server\\share\\ later']('\\\\server\\share\\');
  await settle();
  assert.equal(told, 1);
});

test('several paths at once: the first that does not answer is named', async () => {
  const { access } = boot({ 'd:\\': 'D:\\', '\\\\server\\share\\': 'UNKNOWN' });
  await access.mustAnswer('D:\\work', null, undefined, 'C:\\');
  await assert.rejects(access.mustAnswer('D:\\work', DEAD), { message: /^\\\\server\\share cannot be reached/ });
});

test('a list that was refused while a healthy share was asked again is told when it answers', async () => {
  const { access, looks, skip } = boot({ '\\\\server\\share\\': '\\\\server\\share\\' });
  let told = 0;
  access.onAnswer(() => told++);
  await access.answers(DEAD);
  access.realPath(DEAD);
  assert.equal(told, 1);
  skip(TRUST_MS);
  assert.equal(access.mayLook(DEAD), false);
  await settle();
  assert.deepEqual([told, access.mayLook(DEAD)], [2, true]);
  // Nobody missed anything: the last real path was known, or the caller said so.
  skip(TRUST_MS);
  access.realPath(DEAD);
  assert.equal(access.mayLook(DEAD, { tell: false }), false);
  await settle();
  assert.deepEqual([told, looks.length], [2, 3]);
});

test('a share that went away while it was in use: a click asks it first, though it answered a moment ago', async () => {
  const shares = { '\\\\server\\share\\': '\\\\server\\share\\' };
  const { access, looks, skip } = boot(shares);
  await access.answers(DEAD);
  await access.answers(DEAD);
  assert.equal(looks.length, 1, 'once for one click');
  shares['\\\\server\\share\\'] = 'UNKNOWN';
  skip(FRESH_MS);
  assert.equal(await access.answers(DEAD), false);
  assert.equal(access.mayLook(DEAD), false);
});

test('a share that answers may be looked at for a while; then its last real path is used until it has answered again', async () => {
  const shares = { '\\\\server\\share\\': '\\\\server\\share\\' };
  const { access, looks, syncLooks, skip } = boot(shares);
  const told = [];
  access.onAnswer((root) => told.push(root));
  assert.equal(await access.answers(DEAD), true);
  assert.equal(access.mayLook(DEAD), true);
  assert.equal(access.realPath(DEAD), DEAD.toUpperCase());
  shares['\\\\server\\share\\'] = 'UNKNOWN';
  skip(TRUST_MS);
  assert.equal(access.realPath(DEAD), DEAD.toUpperCase());
  assert.deepEqual([looks.length, syncLooks.length], [2, 1]);
  await settle();
  assert.equal(access.mayLook(DEAD), false);
  shares['\\\\server\\share\\'] = '\\\\server\\share\\';
  skip(RETRY_MS);
  access.mayLook(DEAD);
  await settle();
  assert.deepEqual(told, ['\\\\server\\share\\', '\\\\server\\share\\'], 'told at the first answer, and when it was back');
});

test('a drive letter: a local one is asked once, a mapped one is a share, one that is not there is a quick answer', async () => {
  const { access, looks, skip } = boot({ 'd:\\': 'D:\\', 'n:\\': '\\\\server\\share', 'q:\\': 'ENOENT' });
  for (const p of ['D:\\work', 'N:\\work', 'Q:\\work']) assert.equal(await access.answers(p), true);
  skip(TRUST_MS);
  assert.deepEqual(['D:\\work', 'N:\\work', 'Q:\\work'].map((p) => access.mayLook(p)), [true, false, true]);
  assert.deepEqual(looks, ['d:\\', 'n:\\', 'q:\\', 'n:\\']);
});

test('what is wrong with the folder of a session', () => {
  const dir = { isDirectory: () => true };
  const there = new Set(['C:\\', 'C:\\a.txt']);
  const access = createFolderAccess({
    platform: 'win32', home: 'C:\\',
    statSync: (p) => {
      if (p.length > 200) return dir;
      if (!there.has(p)) throw new Error('ENOENT');
      return { isDirectory: () => p === 'C:\\' };
    },
  });
  assert.equal(access.whatIsWrong('C:\\'), null);
  assert.equal(access.whatIsWrong('C:\\gone'), 'This folder no longer exists: C:\\gone');
  assert.equal(access.whatIsWrong('C:\\a.txt'), 'This is not a folder: C:\\a.txt');
  assert.equal(access.whatIsWrong('X:\\work'), 'Drive X: is not there. Connect it and try again: X:\\work');
  assert.equal(access.whatIsWrong('C:\\' + 'x'.repeat(MAX_CWD - 3)), null);
  assert.match(access.whatIsWrong('C:\\' + 'x'.repeat(MAX_CWD - 2)), /has 259 characters. Windows can start a program only in one of at most 258/);
});

test('names Windows changes: a program must not start in "work" when the folder is "work."', () => {
  const access = createFolderAccess({ platform: 'win32', home: 'C:\\', statSync: () => ({ isDirectory: () => true }) });
  for (const p of ['C:\\w\\dot.', 'C:\\w\\dot.\\sub', 'C:\\w\\space ', 'C:\\w\\a..']) {
    assert.match(access.whatIsWrong(p), /Windows cannot start a program in this folder, because a name in its path ends with a dot or a space: /, p);
  }
  for (const p of ['C:\\w\\.git', 'C:\\w\\v1.2', 'C:\\w\\a b\\sub', 'C:\\w\\dots..\\sub', 'C:\\']) assert.equal(access.whatIsWrong(p), null, p);
  // Some versions of Windows can: said only when it failed.
  for (const p of ['C:\\w\\aux', 'C:\\w\\COM1.txt']) {
    assert.equal(access.whatIsWrong(p), null, p);
    assert.match(access.whatIsWrong(p, { failed: true }), /Windows cannot start a program in this folder, because it keeps its name for a device: /, p);
  }
  for (const p of ['C:\\w\\com0', 'C:\\w\\auxiliary', 'C:\\w\\work']) assert.equal(access.whatIsWrong(p, { failed: true }), null, p);
  const linux = createFolderAccess({ platform: 'linux', statSync: () => ({ isDirectory: () => true }) });
  assert.equal(linux.whatIsWrong('/w/dot.', { failed: true }), null);
});

test('on Windows itself: every folder this module lets through is the one a program stands in', { skip: process.platform !== 'win32' }, (t) => {
  const access = createFolderAccess();
  const base = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'sb-names-'));
  t.after(() => fs.rmSync('\\\\?\\' + base, { recursive: true, force: true }));
  for (const name of ['dot', 'dot.', 'space', 'space ', 'com0', "it's", '100% %OS%', 'a & b']) {
    const folder = base + '\\' + name;
    fs.mkdirSync('\\\\?\\' + folder);
    if (access.whatIsWrong(folder)) continue;
    const ran = spawnSync('cmd', ['/d', '/c', 'cd'], { cwd: folder, encoding: 'utf8' });
    assert.equal(ran.stdout.trim(), folder);
  }
});

test('an error of a file in a folder that is gone names the folder; any other stays as it is', () => {
  const access = createFolderAccess();
  const enoent = Object.assign(new Error('ENOENT: lstat'), { code: 'ENOENT' });
  assert.match(access.explain(enoent, __dirname + '-gone'), /^This folder no longer exists: /);
  assert.equal(access.explain(enoent, __dirname), 'ENOENT: lstat');
  assert.equal(access.explain(new Error('too large'), __dirname + '-gone'), 'too large');
});

test('the real file system: this folder, and one that is gone', () => {
  const access = createFolderAccess();
  assert.equal(access.whatIsWrong(__dirname), null);
  assert.match(access.whatIsWrong(__dirname + '-gone'), /no longer exists/);
  assert.equal(access.realPath(__dirname), fs.realpathSync(__dirname));
});

test('a share that has just let a click wait is not looked at by the lists either, however short ago it answered', async () => {
  for (const before of ['\\\\server\\share\\', 'ENOENT']) {
    const shares = { '\\\\server\\share\\': before };
    const { access, skip } = boot(shares);
    await access.answers(DEAD);
    skip(RETRY_MS - 1);
    if (before !== 'ENOENT') await access.answers(DEAD);
    delete shares['\\\\server\\share\\'];
    skip(FRESH_MS);
    const click = access.answers(DEAD, 5);
    assert.equal(access.mayLook(DEAD), true, 'the question has only just been asked');
    skip(FRESH_MS);
    assert.equal(await click, false);
    assert.equal(access.mayLook(DEAD), false, before);
    shares['\\\\server\\share\\ later']('\\\\server\\share\\');
    await settle();
    assert.equal(access.mayLook(DEAD), true, 'it is back');
  }
});

test('a folder that did not answer, or may not be opened, is never called gone', () => {
  const says = (code, platform = 'win32', root = null) => createFolderAccess({
    platform, home: 'C:\\', statSync: (p) => { if (root && p === root) return { isDirectory: () => true }; throw Object.assign(new Error(code), { code }); },
  });
  for (const code of ['UNKNOWN', 'ETIMEDOUT', 'EHOSTUNREACH', 'EIO']) {
    assert.equal(says(code).whatIsWrong(DEAD), '\\\\server\\share cannot be reached. Check the network and try again.', code);
    assert.equal(says(code).noAnswer(DEAD), '\\\\server\\share cannot be reached. Check the network and try again.', code);
  }
  assert.equal(says('ENOTCONN', 'linux').whatIsWrong('/mnt/share/work'), '/mnt/share/work cannot be reached. Check the network and try again.');
  for (const root of [null, '\\\\server\\share\\']) assert.equal(says('EACCES', 'win32', root).whatIsWrong(DEAD), `This folder cannot be opened (EACCES): ${DEAD}`);
  assert.equal(says('ENOENT', 'win32', '\\\\server\\share\\').whatIsWrong(DEAD), `This folder no longer exists: ${DEAD}`);
  assert.equal(says('ENOENT').noAnswer(DEAD), null);
});

test('asynchronous looks: a silent share is not looked at, and one that goes away meanwhile holds two threads, not all four', async () => {
  const shares = { '\\\\server\\share\\': '\\\\server\\share\\' };
  let clock = 0;
  const out = [];
  const access = createFolderAccess({
    platform: 'win32', home: 'C:\\', now: () => clock, later: () => () => {},
    behind: async (root) => { if (shares[root] === 'UNKNOWN') throw Object.assign(new Error('x'), { code: 'UNKNOWN' }); return shares[root] || 'D:\\'; },
    promises: { stat: (p) => new Promise((resolve, reject) => out.push({ p, resolve, reject })) },
  });
  const said = Promise.allSettled([1, 2, 3, 4, 5].map((n) => access.fsp.stat(`${DEAD}\\${n}`)));
  await settle();
  assert.deepEqual(out.map(({ p }) => p), [`${DEAD}\\1`, `${DEAD}\\2`]);
  for (const p of ['C:\\a', 'C:\\b']) access.fsp.stat(p);
  assert.equal(out.length, 4, 'the drive of the home waits for no turn');
  shares['\\\\server\\share\\'] = 'UNKNOWN';
  clock += 27000;
  for (const { reject } of out.slice(0, 2)) reject(Object.assign(new Error('UNKNOWN'), { code: 'UNKNOWN' }));
  assert.deepEqual((await said).map(({ reason }) => reason.code), ['UNKNOWN', 'UNKNOWN', 'NOT_REACHABLE', 'NOT_REACHABLE', 'NOT_REACHABLE']);
  assert.equal(out.length, 4, 'the others were asked again first');
  shares['\\\\server\\share\\'] = '\\\\server\\share\\';
  const back = access.fsp.stat(DEAD);
  await settle();
  out[4].resolve('stat');
  assert.equal(await back, 'stat', 'the turns are given back');
});
