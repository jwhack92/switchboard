'use strict';
// Which folders the main thread may look at: a share that does not answer holds
// it for half a minute, so that is found out in the background.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createFolderAccess, TRUST_MS, RETRY_MS, MAX_CWD } = require('../folder-access');

const settle = () => new Promise(setImmediate);

/** share: what a look at a root says, by root: a real path, an error code, or nothing yet (undefined). */
function boot(shares, platform = 'win32') {
  let clock = 1000;
  const looks = [];
  const syncLooks = [];
  const access = createFolderAccess({
    platform, home: 'C:\\Users\\someone', now: () => clock,
    behind: (root) => {
      looks.push(root);
      const says = shares[root];
      if (says === undefined) return new Promise((resolve) => { shares[root + ' later'] = resolve; });
      return says.includes('\\') ? Promise.resolve(says) : Promise.reject(Object.assign(new Error(says), { code: says }));
    },
    realpathSync: (p) => { syncLooks.push(p); return p.toUpperCase(); },
  });
  return { access, looks, syncLooks, pass: (ms) => { clock += ms; } };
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

test('one that was silent is asked again after a while, not at every click', async () => {
  const { access, looks, pass } = boot({ '\\\\server\\share\\': 'UNKNOWN' });
  assert.equal(await access.answers(DEAD), false);
  assert.equal(await access.answers(DEAD), false);
  await assert.rejects(access.mustAnswer(DEAD), { code: 'NOT_REACHABLE', message: '\\\\server\\share cannot be reached. Check the network and try again.' });
  assert.equal(looks.length, 1);
  pass(RETRY_MS);
  assert.equal(access.mayLook(DEAD), false);
  await settle();
  assert.equal(looks.length, 2);
});

test('a share that answers may be looked at for a while; then its last real path is used until it has answered again', async () => {
  const shares = { '\\\\server\\share\\': '\\\\server\\share\\' };
  const { access, looks, syncLooks, pass } = boot(shares);
  const told = [];
  access.onAnswer((root) => told.push(root));
  assert.equal(await access.answers(DEAD), true);
  assert.equal(access.mayLook(DEAD), true);
  assert.equal(access.realPath(DEAD), DEAD.toUpperCase());
  shares['\\\\server\\share\\'] = 'UNKNOWN';
  pass(TRUST_MS);
  assert.equal(access.realPath(DEAD), DEAD.toUpperCase());
  assert.deepEqual([looks.length, syncLooks.length], [2, 1]);
  await settle();
  assert.equal(access.mayLook(DEAD), false);
  shares['\\\\server\\share\\'] = '\\\\server\\share\\';
  pass(RETRY_MS);
  access.mayLook(DEAD);
  await settle();
  assert.deepEqual(told, ['\\\\server\\share\\', '\\\\server\\share\\'], 'told at the first answer, and when it was back');
});

test('a drive letter: a local one is asked once, a mapped one is a share, one that is not there is a quick answer', async () => {
  const { access, looks, pass } = boot({ 'd:\\': 'D:\\', 'n:\\': '\\\\server\\share', 'q:\\': 'ENOENT' });
  for (const p of ['D:\\work', 'N:\\work', 'Q:\\work']) assert.equal(await access.answers(p), true);
  pass(TRUST_MS);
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
  assert.equal(access.whatIsWrong('C:\\gone'), 'This folder does not exist any more: C:\\gone');
  assert.equal(access.whatIsWrong('C:\\a.txt'), 'This is not a folder: C:\\a.txt');
  assert.equal(access.whatIsWrong('X:\\work'), 'Drive X: is not there. Connect it and try again: X:\\work');
  assert.equal(access.whatIsWrong('C:\\' + 'x'.repeat(MAX_CWD - 3)), null);
  assert.match(access.whatIsWrong('C:\\' + 'x'.repeat(MAX_CWD - 2)), /has 259 characters. Windows can start a program only in one of at most 258/);
});

test('the real file system: this folder, and one that is gone', () => {
  const access = createFolderAccess();
  assert.equal(access.whatIsWrong(__dirname), null);
  assert.match(access.whatIsWrong(__dirname + '-gone'), /does not exist any more/);
  assert.equal(access.realPath(__dirname), fs.realpathSync(__dirname));
});
