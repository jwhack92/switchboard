'use strict';

// The pull requests a session opened (public/pull-requests.js): what is taken from
// a line of the transcript, how the index keeps it, and the ways to the page.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { load } = require('../test-support/source-cut');
const P = require('../public/pull-requests.js');
const claude = require('../harnesses/claude.js');

const ONE = 'https://github.com/acme/boats/pull/123';
const TWO = 'https://github.com/acme/boats/pull/130';
const line = (url, more) => ({ type: 'pr-link', sessionId: 's', prNumber: 123, prUrl: url, prRepository: 'acme/boats', timestamp: '2026-12-01T10:00:00.000Z', ...more });

test('only an address of a pull request is taken', () => {
  assert.deepEqual(P.linkOf(ONE), { number: 123, url: ONE, repo: 'acme/boats' });
  for (const [url, repo] of [
    ['https://git.example.com:8443/a/b/pull/7', 'a/b'],
    ['https://gitlab.com/group/sub/boats/-/merge_requests/7', 'group/sub/boats'],
    ['https://bitbucket.org/acme/boats/pull-requests/7', 'acme/boats'],
  ]) assert.deepEqual(P.linkOf(url), { number: 7, url, repo }, url);
  for (const url of ['http://github.com/a/b/pull/1', 'https://me:secret@github.com/a/b/pull/1', 'https://github.com/a/b/issues/1', 'https://github.com/pull/1',
    'https://github.com/a/b/pull/1?x=<b>', 'https://github.com/a/b/pull/1 --x', 'file:///a/b/pull/1', 'javascript:alert(1)//pull/1', `https://github.com/${'a/'.repeat(300)}pull/1`, 7, null, {}]) {
    assert.equal(P.linkOf(url), null, String(url));
  }
});

test('the newest comes first, none twice, and not more than 20', () => {
  let kept = null;
  for (const url of [ONE, TWO, ONE]) kept = P.withLine(kept, line(url));
  assert.deepEqual(P.linksOf(kept).map((l) => l.number), [123, 130]);
  assert.equal(P.withLine(kept, line('https://example.com/')), kept);
  assert.equal(P.withLine(kept, { ...line(TWO), type: 'user' }), kept, 'what somebody wrote in a message');
  for (let i = 1; i <= 30; i++) kept = P.withLine(kept, line(`https://github.com/a/b/pull/${i}`));
  assert.deepEqual([P.linksOf(kept).length, P.linksOf(kept)[0].number], [20, 30]);
  for (const odd of [null, '', '{', '{}', '[1,"x"]']) assert.deepEqual(P.linksOf(odd), [], String(odd));
});

test('the index finds them, also in what was written to the transcript since', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-pulls-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 's.jsonl');
  const user = (text) => JSON.stringify({ type: 'user', sessionId: 's', cwd: '/w', timestamp: '2026-12-01T10:00:00.000Z', message: { role: 'user', content: text } }) + '\n';
  // The head has to stay as it is for the rest to be read alone.
  fs.writeFileSync(file, user('x'.repeat(8192)) + JSON.stringify(line(ONE)) + '\n');
  const first = claude.readSessionFile(file, 'f', '/w');
  assert.deepEqual(P.linksOf(first.pulls).map((l) => l.number), [123]);
  fs.appendFileSync(file, JSON.stringify(line(TWO)) + '\n');
  const then = claude.readSessionFile(file, 'f', '/w', first);
  assert.ok(then.bytesRead < fs.statSync(file).size + 4096 && then.pulls);
  assert.deepEqual(P.linksOf(then.pulls).map((l) => l.number), [130, 123]);
  assert.equal(claude.readSessionFile(file, 'f', '/w').pulls, then.pulls);
});

function page(pulls) {
  const h = { opened: [], menus: [], notes: [], added: [] };
  const element = () => ({ dataset: {}, attributes: {}, listeners: {}, hidden: false,
    setAttribute(name, value) { this.attributes[name] = value; }, removeAttribute(name) { delete this.attributes[name]; },
    addEventListener(type, run) { this.listeners[type] = run; } });
  const window = { api: { openExternal: async (url) => { if (h.broken) throw new Error('none'); h.opened.push(url); } } };
  h.sessions = new Map([['a', { pulls }], ['b', {}]]);
  load(fs.readFileSync(path.join(__dirname, '../public/pull-requests.js'), 'utf8'), { file: 'public/pull-requests.js', globals: {
    window, sessionMap: h.sessions, PICONS: { open: () => 'icon' }, showCopyNote: (text) => h.notes.push(text),
    showContextMenu: (items) => h.menus.push(items),
    document: { createElement: element, getElementById: () => ({ prepend: (el) => h.added.push(el) }) },
  } });
  h.api = window.PullRequests;
  return h;
}

test('the header shows the newest, one click opens it, and with more a menu has them all', async () => {
  const h = page(JSON.stringify([ONE]));
  h.api.showInHeader('b');
  assert.deepEqual(h.added, [], 'no button for a session without one');
  h.api.showInHeader('a');
  const [button] = h.added;
  assert.deepEqual([button.textContent, button.hidden, button.title], ['#123', false, 'Open pull request #123 of acme/boats in the browser']);
  button.listeners.click();
  assert.deepEqual(h.opened, [ONE]);
  h.sessions.get('a').pulls = JSON.stringify([ONE, TWO]);
  h.api.showInHeader('a');
  assert.deepEqual([button.textContent, button.attributes['aria-haspopup']], ['#130 +1', 'menu']);
  button.listeners.click();
  assert.deepEqual([...h.menus[0].map((item) => item.label)], ['Open pull request #130', 'Open pull request #123']);
  h.api.showInHeader(null);
  assert.equal(button.hidden, true);
});

test('the menu of a session has one line, and a browser that does not open is said', async () => {
  const h = page(JSON.stringify([ONE, 'https://github.com/acme/ropes/pull/123']));
  const [only] = h.api.menuItems('a');
  assert.equal(h.api.menuItems('b').length, 0);
  assert.deepEqual([only.label, ...only.submenu.map((item) => item.hint)], ['Open pull request', 'acme/ropes', 'acme/boats']);
  h.broken = true;
  await only.submenu[0].onClick();
  assert.equal(h.notes.length, 1);
});

test('an address names the place it leads to: another site is said, and none leads elsewhere by its dots', () => {
  for (const url of ['https://github.com/acme/boats/../../other/repo/pull/1', 'https://github.com/./acme/boats/pull/1', 'https://github.com/acme/..//pull/1']) assert.equal(P.linkOf(url), null, url);
  assert.equal(P.linkOf('https://github.com/acme/.github/pull/1').repo, 'acme/.github');
  const h = page(JSON.stringify(['https://git.example.com/acme/boats/pull/7']));
  h.api.showInHeader('a');
  const title = 'Open pull request #7 of acme/boats on git.example.com in the browser';
  assert.deepEqual([h.added[0].title, h.api.cardLinks('a')[0].title, h.api.menuItems('a')[0].hint], [title, title, 'acme/boats on git.example.com']);
  const two = page(JSON.stringify([ONE, ONE.replace('github.com', 'git.example.com')]));
  assert.deepEqual([...two.api.menuItems('a')[0].submenu.map((item) => item.hint)], ['acme/boats on git.example.com', 'acme/boats']);
});

test('a fork has the lines of its source as well: those are not of its own pull requests', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-pulls-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'fork.jsonl');
  const user = { type: 'user', sessionId: 'fork', cwd: '/w', timestamp: '2026-12-01T10:00:00.000Z', message: { role: 'user', content: 'x' } };
  fs.writeFileSync(file, [user, line(ONE), line(TWO, { sessionId: 'fork' })].map((one) => JSON.stringify(one) + '\n').join(''));
  assert.deepEqual(P.linksOf(claude.readSessionFile(file, 'f', '/w').pulls).map((l) => l.number), [130]);
});
