'use strict';
// The page's half of how pull requests stand (public/pull-checks.js): the words, the
// mark, the menu and the message for the session, and which sessions are on screen.

const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('../test-support/source-cut');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../public/pull-checks');

const ONE = 'https://github.com/acme/boats/pull/12';
const TWO = 'https://github.com/acme/boats/pull/13';
const pull = (more) => ({ state: 'open', checks: '', failed: [], more: 0, changes: false, comments: 0, ...more });
const failing = pull({ checks: 'failed', failed: ['lint', 'test (22)'] });

test('the words say all of it, the sign what calls for the user most', () => {
  for (const [one, words, kind] of [
    [pull(), 'open', 'open'],
    [pull({ checks: 'passed' }), 'open, checks passed', 'passed'],
    [pull({ state: 'draft', checks: 'running', comments: 1 }), 'draft, checks running, 1 new comment', 'comments'],
    [pull({ checks: 'failed', failed: ['lint'], changes: true, comments: 3 }), 'open, 1 check failed, changes asked for, 3 new comments', 'failed'],
    [pull({ state: 'merged', checks: 'failed', failed: ['lint'], changes: true }), 'merged', 'merged'],
  ]) assert.deepEqual([C.wordsOf(one), C.kindOf(one)], [words, kind]);
  assert.match(C.wordsOf(pull({ checks: 'passed', oldMs: new Date(2026, 11, 3, 10, 7).getTime() })), /^open, checks passed, as of .*3.*10.07/);
  const of = (...pulls) => C.foremost(pulls.map((one) => ({ pull: one }))).pull;
  assert.equal(of(pull({ state: 'merged' }), pull({ checks: 'passed' }), failing), failing);
  assert.equal(of(pull({ state: 'merged' }), pull({ state: 'closed' })).state, 'merged', 'the newest, when none is open');
});

test('the message has the number and the names, in one line', () => {
  assert.equal(C.messageFor(12, pull({ failed: ['lint'] })), 'The check "lint" failed on pull request #12. Look at why and repair it.');
  assert.equal(C.messageFor(12, failing), '2 checks failed on pull request #12: lint and test (22). Look at why and repair them.');
  assert.equal(C.messageFor(12, pull({ failed: ['a', 'b'], more: 3 })), '5 checks failed on pull request #12: a, b and 3 more. Look at why and repair them.');
});

async function page({ on = true, pulls = { [ONE]: failing }, why = '', sessions = [['a', { pulls: JSON.stringify([ONE]) }], ['b', {}]] } = {}) {
  const h = { watched: [], typed: [], notes: [], menus: [], opened: [], header: [], why, events: {}, timers: [], draws: 0 };
  const element = () => ({ dataset: {}, attributes: {}, children: [], listeners: {},
    setAttribute(name, value) { this.attributes[name] = value; }, removeAttribute(name) { delete this.attributes[name]; },
    addEventListener(type, f) { this.listeners[type] = f; }, prepend(el) { this.children.unshift(el); }, append(el) { this.children.push(el); } });
  const rows = sessions.map(([id], i) => ({ dataset: { sessionId: id }, getBoundingClientRect: () => ({ top: i * 30, bottom: i * 30 + 30, height: 30 }) }));
  h.box = { width: 300, height: 100, top: 0, bottom: 100 };
  h.document = { hidden: false, createElement: element, addEventListener: (name, f) => { h.events[name] = f; },
    getElementById: (id) => (id === 'sidebar-content' ? { addEventListener() {}, getBoundingClientRect: () => h.box, querySelectorAll: () => rows } : { prepend: (el) => h.header.push(el) }) };
  const window = { addEventListener() {}, api: {
    pullChecks: async () => ({ on, trouble: null, pulls }), onPullChecks: (f) => { h.take = f; }, onPullChecksNews: (f) => { h.news = f; },
    pullChecksWatch: (ids) => h.watched.push([...ids]), pullChecksOpened: (url) => h.opened.push(url), pullChecksGh: async () => h.gh ?? null,
    openExternal: async () => {},
  }, PromptTyping: { whyNot: () => h.why, typeSlashCommand: async (_target, text) => { h.typed.push(text); return { typed: true }; } } };
  h.sessions = new Map(sessions);
  const globals = { window, document: h.document, sessionMap: h.sessions, activeSessionId: null, PICONS: { open: () => 'icon' },
    openSessions: new Map([['a', { session: { sessionId: 'a' } }]]), refreshSidebar: () => { h.draws++; }, openSessionHere: async () => {},
    showCopyNote: (text) => h.notes.push(text), showContextMenu: (items) => h.menus.push(items), setTimeout: (f) => h.timers.push(f), clearTimeout() {}, console };
  for (const file of ['pull-requests.js', 'pull-checks.js']) load(fs.readFileSync(path.join(__dirname, '../public', file), 'utf8'), { file: `public/${file}`, globals });
  h.window = window;
  h.events.DOMContentLoaded();
  await new Promise(setImmediate);
  return h;
}

test('off, there is no mark and no word of it, and nothing is said to main', async () => {
  const h = await page({ on: false });
  h.window.PullChecks.shown();
  assert.deepEqual([h.window.PullChecks.buildMark('a'), h.watched, h.timers.length, h.draws], [null, [], 0, 0]);
  const [item, ...rest] = h.window.PullRequests.menuItems('a');
  assert.deepEqual([item.label, item.hint, rest.length], ['Open pull request #12', '', 0]);
});

test('main is told which sessions with a pull request are on screen, and none while the window is hidden', async () => {
  const h = await page();
  assert.deepEqual(h.watched, [['a']]);
  h.window.PullChecks.shown();
  h.timers.at(-1)();
  assert.equal(h.watched.length, 1, 'the same as before');
  h.sessions.set('b', { pulls: JSON.stringify([TWO]) });
  h.window.PullChecks.shown();
  h.timers.at(-1)();
  h.document.hidden = true;
  h.events.visibilitychange();
  h.document.hidden = false;
  h.box = { ...h.box, width: 0 };
  h.events.visibilitychange();
  assert.deepEqual(h.watched.slice(1).map((ids) => ids.join()), ['a,b', ''], 'nor with the sidebar closed');
});

test('mark, header, card and menu say it; the message goes to the prompt and is not sent', async () => {
  const h = await page();
  const mark = h.window.PullChecks.buildMark('a');
  assert.deepEqual([mark.dataset.kind, mark.title, mark.attributes['aria-label']], ['failed', 'Pull request #12: open, 2 checks failed', mark.title]);
  assert.equal(h.window.PullChecks.buildMark('b'), null);
  assert.equal(h.window.PullRequests.cardLinks('a')[0].text, '#12 open, 2 checks failed');
  const items = h.window.PullRequests.menuItems('a');
  assert.deepEqual([...items.map((item) => [item.label, !!item.disabled].join())], ['Open pull request #12,false', 'Failed: lint and test (22),true', 'Ask the session to repair it,false', 'Show the log,false']);
  await items[2].onClick();
  assert.deepEqual(h.typed, [C.messageFor(12, failing)]);
  assert.match(h.notes[0], /Press Enter/);
  await items[0].onClick();
  assert.deepEqual(h.opened, [ONE]);
  h.window.PullRequests.showInHeader('a');
  assert.equal(h.header[0].attributes['aria-haspopup'], 'menu');
  h.header[0].listeners.click();
  assert.equal(h.menus[0].length, 4);
  h.take({ on: true, trouble: null, pulls: { [ONE]: pull({ checks: 'passed' }) } });
  await items[2].onClick();
  assert.deepEqual([h.typed.length, /no check/.test(h.notes.at(-1))], [1, true], 'the menu was open for a while');
});

test('a state from long ago is marked as one, in the row and in the header', async () => {
  const h = await page({ pulls: { [ONE]: { ...failing, oldMs: Date.now() } } });
  const mark = h.window.PullChecks.buildMark('a');
  assert.equal(mark.dataset.old, 'true');
  assert.match(mark.title, /as of/);
  const [first, when] = h.window.PullRequests.menuItems('a');
  assert.equal(first.hint, 'open, 2 checks failed', 'no room for more beside the name');
  assert.deepEqual([/^As of .*\d/.test(when.label), when.disabled], [true, true]);
  h.window.PullRequests.showInHeader('a');
  assert.equal(h.header[0].children[0].dataset.old, 'true');
  h.take({ on: true, trouble: null, pulls: { [ONE]: failing } });
  assert.equal(h.window.PullChecks.buildMark('a').dataset.old, undefined);
});

test('a session that cannot take the message says why', async () => {
  const h = await page({ why: 'The session has ended.' });
  const ask = h.window.PullRequests.menuItems('a')[2];
  assert.deepEqual([ask.disabled, ask.title], [true, 'The session has ended.']);
});
