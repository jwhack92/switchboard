const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { repoWebUrl, registerRepoWebUrl } = require('../repo-web-url');
const { originUrl } = require('../git');
const { initRepo, configure } = require('../test-support/git-repo');

// "Open the repository in the browser": which address is made from a remote, and
// how the menu gets it.

test('every way to write a remote on the three hosts gives the page', () => {
  const pages = {
    'https://github.com/owner/name.git': 'https://github.com/owner/name',
    'https://github.com/owner/name/': 'https://github.com/owner/name',
    'http://www.github.com/owner/name': 'https://github.com/owner/name',
    'git@github.com:owner/name.git': 'https://github.com/owner/name',
    'github.com:owner/name': 'https://github.com/owner/name',
    'git@GitHub.com:/owner/name.git': 'https://github.com/owner/name',
    'ssh://git@github.com/owner/name.git': 'https://github.com/owner/name',
    'ssh://git@ssh.github.com:443/owner/name.git': 'https://github.com/owner/name',
    'git+ssh://git@github.com/owner/my.site.git': 'https://github.com/owner/my.site',
    'git://github.com/owner/name': 'https://github.com/owner/name',
    'https://gitlab.com/group/sub/deeper/name.git': 'https://gitlab.com/group/sub/deeper/name',
    'git@bitbucket.org:team/name.git': 'https://bitbucket.org/team/name',
  };
  for (const [remote, page] of Object.entries(pages)) assert.equal(repoWebUrl(remote), page, remote);
});

test('no user name, password or token gets into the address', () => {
  for (const remote of ['https://miller:hunter2@github.com/owner/name.git', 'https://ghp_secret@github.com/owner/name', 'ssh://miller:hunter2@github.com:22/owner/name',
    'https://github.com/owner/name?token=ghp_secret#hunter2', 'miller@github.com:owner/name']) {
    assert.equal(repoWebUrl(remote), 'https://github.com/owner/name', remote);
  }
});

test('anything else has no page', () => {
  for (const remote of ['', null, undefined, 7, 'https://git.example.com/owner/name', 'https://github.com.evil.example/owner/name', 'https://evil.example/github.com/owner/name',
    'https://github.com@evil.example/owner/name', 'git@github.com-work:owner/name', 'C:\\work\\name', 'c:/work/name', '/srv/git/name.git', '../name', 'file:///srv/name',
    'https://github.com/', 'https://github.com/owner', 'https://github.com/owner/name/tree/main', 'https://github.com/../name', 'git@github.com:owner/..',
    'git@github.com:owner/na me', 'git@github.com:owner/name"onclick=', 'https://github.com/owner/%2e%2e%2fx', 'javascript:alert(1)//github.com/a/b', 'constructor:a/b', 'x'.repeat(3000)]) {
    assert.equal(repoWebUrl(remote), null, String(remote).slice(0, 80));
  }
});

test('git says the remote, the user\'s own short forms included, and a folder without one is no error', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-origin-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const repo = initRepo(path.join(dir, 'repo'));
  let handler;
  registerRepoWebUrl({ ipcMain: { handle: (_channel, fn) => { handler = fn; } }, originOf: originUrl });
  assert.equal(await handler(null, repo), null, 'no remote');
  configure(repo, { 'remote.origin.url': 'gh:owner/name.git', 'url.https://ghp_secret@github.com/.insteadOf': 'gh:' });
  fs.mkdirSync(path.join(repo, 'src'));
  assert.equal(await handler(null, path.join(repo, 'src')), 'https://github.com/owner/name');
  assert.equal(await handler(null, dir), null, 'no repository');
  assert.equal(await handler(null, path.join(dir, 'gone')), null);
  assert.equal(await handler(null, { evil: 1 }), null);
});

// --- The menu ---

function page(answers) {
  const menus = [];
  const opened = [];
  const timers = [];
  const context = vm.createContext({
    window: { api: { getRepoWebUrl: (folder) => answers(folder), openExternal: (url) => opened.push(url), openPath() {} } },
    showContextMenu: (items, position) => menus.push({ labels: Array.from(items, (i) => i.label + (i.hint ? ` (${i.hint})` : '')), items, position }),
    PICONS: { open: () => '', folder: () => '' }, pathBasename: (p) => p.split('/').pop(), copyText() {},
    setTimeout: (fn) => timers.push(fn),
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'repo-link.js'), 'utf8'), context);
  return { context, menus, opened, timers };
}
const settled = () => new Promise((resolve) => setImmediate(resolve));
const ROW = 'Open the repository in the browser';

test('the menu of a folder has the row, and it opens the page', async () => {
  const p = page(async () => 'https://github.com/owner/name');
  const header = {};
  p.context.bindFolderMenu(header, '/work/name');
  let prevented = 0;
  header.oncontextmenu({ preventDefault: () => prevented++, clientX: 3, clientY: 4 });
  await settled();
  assert.equal(prevented, 1);
  assert.deepEqual(p.menus[0].labels, [ROW, 'Open the folder', 'Copy the path']);
  assert.deepEqual({ ...p.menus[0].position }, { x: 3, y: 4 });
  p.menus[0].items[0].onClick();
  assert.deepEqual(p.opened, ['https://github.com/owner/name']);
  // Known now: the menu does not wait, and an address that has changed is there the next time.
  p.context.window.api.getRepoWebUrl = async () => null;
  header.oncontextmenu({ preventDefault() {}, clientX: 0, clientY: 0 });
  assert.equal(p.menus.length, 2, 'at once');
  await settled();
  header.oncontextmenu({ preventDefault() {}, clientX: 0, clientY: 0 });
  assert.deepEqual(p.menus[2].labels, ['Open the folder', 'Copy the path']);
});

test('a slow git does not hold the menu up; of two quick clicks one menu comes', async () => {
  const p = page(() => new Promise(() => {}));
  const items = (repo) => [...repo, { label: 'Rename' }];
  p.context.showMenuWithRepo(['/a'], items, { x: 1, y: 1 });
  p.context.showMenuWithRepo(['/b'], items, { x: 2, y: 2 });
  await settled();
  assert.equal(p.menus.length, 0);
  for (const fire of p.timers) fire();
  await settled();
  assert.deepEqual(p.menus.map((m) => [m.labels.join(), m.position.x]), [['Rename', 2]]);
});

test('a project with several repositories has a row for each, and one for two checkouts of the same', async () => {
  const urls = { '/w/shop': 'https://github.com/o/shop', '/w/shop-2': 'https://github.com/o/shop', '/w/site': 'https://gitlab.com/o/site', '/w/notes': null };
  const p = page(async (folder) => { if (!(folder in urls)) throw new Error('no'); return urls[folder]; });
  p.context.showMenuWithRepo(['/w/shop', '/w/shop-2', '/w/site', '/w/notes', '/w/shop', undefined, '/w/odd'], (repo) => repo, { x: 0, y: 0 });
  await settled();
  assert.deepEqual(p.menus[0].labels, [`${ROW} (shop)`, `${ROW} (site)`]);
});
