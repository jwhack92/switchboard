const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { dialogKeys } = require('../test-support/dialog-page');
const { cut } = require('../test-support/source-cut');

const { computeGitGraphLayout } = require('../public/git-graph-layout');
const { gitGraphDate, gitGraphRows, gitGraphEdge, gitGraphLines, gitGraphFind, gitGraphDiffLines } = require('../public/git-graph-render');

// The History view (public/git-graph-render.js, git-graph-view.js,
// git-graph-panel.js and the Git tab's switch in project-git-view.js). The
// files run whole in a vm context against a small fake page whose innerHTML
// throws. Some cases are those of doctly/switchboard fedffd5
// test/project-git-graph-view.test.js, on this fork's code.
// What this cannot show, and the app has to: how it looks, and that Chromium's
// IntersectionObserver reports a hidden view.

const PUBLIC = path.join(__dirname, '..', 'public');
const read = (file) => fs.readFileSync(path.join(PUBLIC, file), 'utf8');
const hash = (c) => c.repeat(40);
const [A, B, C, D] = ['a', 'b', 'c', 'd'].map(hash);
const EVIL = '"><img src=x onerror=alert(1)>\u202e';

function commitOf(h, parents, more = {}) {
  return { hash: h, parents, subject: 'subject ' + h[0], authorName: 'Ann', authorDate: '2026-11-02T10:00:00Z', commitDate: '2026-11-02T10:00:00Z', ...more };
}

// --- Rows, lanes, text ---

test('rows: git\'s order stays, a stash goes above its commit, open changes on top', () => {
  const at = (day) => `2026-11-${day}T00:00:00Z`;
  const commits = [
    commitOf(C, [B], { commitDate: at('09'), authorDate: at('01') }), // rebased: written before its parent
    commitOf(B, [A], { commitDate: at('08'), authorDate: at('05') }),
    commitOf(A, [], { commitDate: at('02') }),
  ];
  const stash = (index, baseHash, date) => ({ hash: hash(String(index)), index, baseHash, date, message: 'wip' });
  const rows = gitGraphRows({ commits, head: C, uncommitted: { count: 3 }, stashes: [stash(0, B, at('10')), stash(1, A, at('01')), stash(2, D, at('10'))] });
  assert.deepEqual(rows.map(r => r.kind === 'commit' ? r.hash[0] : r.kind + (r.stashIndex ?? '')),
    ['uncommitted', 'stash0', 'c', 'b', 'stash1', 'a'], 'the stash of a commit that is not loaded waits');
  assert.deepEqual(rows[0].parents, [C]);
  assert.match(rows[0].subject, /\(3\)/);
  assert.equal(rows[2].isHead, true);
});

test('rows: open changes are left out where HEAD is not, and shown in a repository without commits', () => {
  assert.equal(gitGraphRows({ commits: [commitOf(A, [])], head: B, uncommitted: { count: 1 } }).length, 1);
  const rows = gitGraphRows({ commits: [], head: null, uncommitted: { count: 5, more: true } });
  assert.deepEqual([rows.length, rows[0].parents], [1, []]);
  assert.match(rows[0].subject, /5\+/);
});

test('an edge bends only next to its ends', () => {
  assert.equal(gitGraphEdge(9, 14, 9, 42, 9), 'M9 14 L9 42');
  assert.equal(gitGraphEdge(9, 14, 9, 126, 23), 'M9 14 C9 28, 23 28, 23 42 L23 98 C23 112, 9 112, 9 126');
  assert.doesNotMatch(gitGraphEdge(9, 126, 9, 14, 9), /NaN|undefined/, 'a parent above its child (clock skew, git\'s own order)');
});

test('the lines of the graph know which rows they pass', () => {
  const rows = gitGraphRows({ commits: [commitOf(D, [C, B]), commitOf(C, [A]), commitOf(B, [hash('9')])], head: D });
  const { width, lines } = gitGraphLines(rows, computeGitGraphLayout(rows));
  assert.equal(width, 2 * 14 + 4, 'two lanes');
  // Parents that are not loaded: past the last row.
  assert.deepEqual(lines.map(line => [line.first, line.last]), [[0, 1], [0, 2], [1, 3], [2, 3]]);
});

test('dates, search and diff lines', () => {
  assert.match(gitGraphDate('2026-11-02T10:05:00Z'), /^\d{1,2} Nov 2026 \d\d:\d\d$/);
  assert.equal(gitGraphDate(''), '');
  assert.equal(gitGraphDate('rubbish'), '');
  const rows = [commitOf(A, [], { subject: 'Fix Login' }), commitOf(B, [])];
  const refs = new Map([[B, [{ name: 'feat/x' }]]]);
  assert.deepEqual(gitGraphFind(rows, refs, 'login'), [0]);
  assert.deepEqual(gitGraphFind(rows, refs, ' FEAT '), [1]);
  assert.deepEqual(gitGraphFind(rows, refs, 'bbbb'), [1]);
  assert.deepEqual(gitGraphFind(rows, refs, 'ann'), [0, 1]);
  assert.deepEqual(gitGraphFind(rows, refs, '.*'), [], 'text, not a pattern');
  assert.deepEqual(gitGraphFind(rows, refs, '  '), []);
  assert.deepEqual(gitGraphDiffLines('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n--- a removed comment\n+++ added\n same\n').map(l => l.kind),
    ['header', 'header', 'header', 'hunk', 'remove', 'add', '']);
});

// --- A fake page ---

function fakePage() {
  const heard = {};
  const doc = {
    activeElement: null,
    hidden: false,
    hasFocus: () => true,
    addEventListener(type, fn) { (heard[type] ||= []).push(fn); },
    removeEventListener(type, fn) { heard[type] = (heard[type] || []).filter(f => f !== fn); },
    listeners: () => Object.values(heard).flat().length,
    getElementById: (id) => doc.body.all().find(el => el.id === id) || null,
  };
  class El {
    constructor(tag) {
      Object.assign(this, { tag, className: '', textContent: '', value: '', id: '', title: '', children: [], attrs: {}, heard: {}, parent: null, scrollTop: 0, clientHeight: 100, scrollHeight: 100_000 });
      this.style = { setProperty(k, v) { this[k] = v; } };
    }
    get classList() {
      const names = () => this.className.split(' ').filter(Boolean);
      return { contains: (c) => names().includes(c), toggle: (c, on) => { this.className = names().filter(n => n !== c).concat(on ? [c] : []).join(' '); } };
    }
    set innerHTML(_) { throw new Error('innerHTML must not be used here'); }
    get isConnected() { for (let el = this; el; el = el.parent) if (el === doc.body) return true; return false; }
    setAttribute(k, v) { this.attrs[k] = v; }
    appendChild(el) { el.remove(); el.parent = this; this.children.push(el); return el; }
    append(...els) { for (const el of els) this.appendChild(el); }
    replaceChildren(...els) { for (const el of this.children) el.parent = null; this.children = []; this.append(...els); }
    remove() { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); this.parent = null; }
    addEventListener(type, fn) { (this.heard[type] ||= []).push(fn); }
    /** As in Chromium: nothing happens when the element is hidden, off the page or cannot have the focus. */
    focus() {
      const canHave = this.tabIndex !== undefined || ['button', 'input', 'select', 'textarea'].includes(this.tag);
      for (let el = this; el; el = el.parent) if (el.style.display === 'none') return;
      if (canHave && this.isConnected) doc.activeElement = this;
    }
    closest(selector) { for (let el = this; el; el = el.parent) if ('#' + el.id === selector) return el; return null; }
    contains(el) { for (; el; el = el.parent) if (el === this) return true; return false; }
    all() { return this.children.flatMap(c => [c, ...c.all()]); }
    text() { return this.children.length ? this.children.map(c => c.text()).join(' ') : this.textContent; }
    /** An event on this element, bubbling until something stops it, the document last. */
    fire(type, more = {}) {
      const e = { type, target: this, defaultPrevented: false, stopped: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...more };
      for (let el = this; el && !e.stopped; el = el.parent) for (const fn of [...(el.heard[type] || []), ...(el['on' + type] ? [el['on' + type]] : [])]) fn(e);
      if (!e.stopped) for (const fn of heard[type] || []) fn(e);
      return e;
    }
  }
  doc.body = new El('body');
  doc.createElement = (tag) => new El(tag);
  doc.createElementNS = (_ns, tag) => new El(tag);
  return doc;
}

const baseLog = (more = {}) => ({
  ok: true, state: 'ok', folder: '/work/repo', repo: { root: '/work/repo', bare: false, branch: 'main', detached: false },
  head: C, commits: [commitOf(C, [B]), commitOf(B, [A]), commitOf(A, [])], hasMore: false,
  refs: [
    { type: 'head', name: 'main', ref: 'refs/heads/main', hash: C, isHead: true }, { type: 'remote', name: 'origin/main', ref: 'refs/remotes/origin/main', hash: B },
    { type: 'tag', name: 'v1.10', ref: 'refs/tags/v1.10', hash: A }, { type: 'tag', name: 'v1.9', ref: 'refs/tags/v1.9', hash: A },
  ],
  stashes: [], uncommitted: null, statusUnknown: false, refMissing: false, ...more,
});

/** The page with the view's files in it. api answers can be replaced per test. */
function harness({ log = () => baseLog(), stamps = ['s1'], ...api } = {}) {
  const document = fakePage();
  const calls = [];
  const timers = [];
  const store = {};
  const state = { onChanged: null, tell: null, observed: null, clipboard: [] };
  const controls = document.createElement('div');
  controls.id = 'terminal-header-controls';
  const terminals = document.createElement('div');
  terminals.id = 'terminals';
  const terminal = document.createElement('textarea');
  terminals.append(terminal);
  document.body.append(controls, terminals);
  const answer = (name, make) => async (...args) => { calls.push([name, ...structuredClone(args)]); return make(...args); }; // copies: the page's objects are of its own context
  const ctx = {
    document, console, takeViewTurn() {},
    setTimeout: (fn) => { const t = { fn }; timers.push(t); return t; },
    clearTimeout: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
    IntersectionObserver: class {
      constructor(fn) { state.tell = (on) => fn([{ isIntersecting: on }]); }
      observe(el) { state.observed = el; }
      disconnect() { state.observed = null; }
    },
    ResizeObserver: class {
      constructor(fn) { state.resized = fn; }
      observe() {}
      disconnect() { state.resized = null; }
    },
    activeSessionId: 'sess', sessionMap: new Map([['sess', { name: 'My session' }]]), openSessions: new Map(),
    ...require('../public/plain-words'), SessionChains: require('../test-support/no-session-chains'), pathBasename: (p) => p.split('/').pop(),
    restoreFocusAfterAppDialog: (el) => { calls.push(['focus back']); if (el) el.focus(); },
    alertDialog: async (text) => { calls.push(['alert', text]); },
    showContextMenu: (items) => { state.menu = items; }, ViewMenu: require('../public/view-menu'), isDialogOpen: () => false,
    ignoreHeldKey: () => { calls.push(['ignore held key']); },
    rememberFocus: () => () => {}, // public/press-keys.js, tested in press-keys.test.js
    handleQuickSwitchKey: (e) => e.code === 'KeyP', handleViewHistoryKey: (e) => { if (e.altKey) calls.push(['back', e.key]); },
    sessionOnScreenSeen: () => { calls.push(['seen', vm.runInContext('historyPanel', ctx)]); },
    api: {
      gitGraphLog: answer('log', log),
      gitGraphCommit: answer('commit', api.commit || ((_s, h) => ({
        ok: true, commit: { ...commitOf(h, h === A ? [] : [A]), body: '', authorEmail: 'ann@example.com', committerName: 'Ann', committerEmail: 'ann@example.com' },
        files: [{ path: 'one.txt', oldPath: null, status: 'modified', insertions: 1, deletions: 2 }, { path: 'two.txt', oldPath: 'old.txt', status: 'renamed', insertions: 0, deletions: 0 }], fileCount: 2,
      }))),
      gitGraphCompare: answer('compare', api.compare || (() => ({ ok: true, files: [{ path: 'one.txt', oldPath: null, status: 'modified', insertions: 1, deletions: 0 }], fileCount: 1 }))),
      gitGraphFileDiff: answer('diff', api.diff || (() => ({ ok: true, diff: '@@ -1 +1 @@\n-a\n+b\n', truncated: false }))),
      gitGraphWatch: answer('watch', () => ({ ok: true, stamp: stamps.length > 1 ? stamps.shift() : stamps[0] })),
      gitGraphUnwatch: answer('unwatch', () => {}),
      onGitGraphChanged: (fn) => { assert.equal(state.onChanged, null, 'one listener for the window'); state.onChanged = fn; },
      writeClipboard: async (text) => { if (state.clipboardHeld) throw new Error('held'); state.clipboard.push(text); },
    },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(dialogKeys(document), ctx, { filename: 'dialog-keys.js' });
  vm.runInContext(cut('public/utils.js', 'function makeEl('), ctx, { filename: 'utils.js' });
  for (const file of ['copy-text.js', 'git-graph-layout.js', 'git-graph-render.js', 'git-pictures.js', 'git-page-menu.js', 'git-graph-view.js', 'git-graph-panel.js', 'project-git-view.js']) {
    vm.runInContext(read(file), ctx, { filename: file });
  }
  const byClass = (c) => document.body.all().filter(el => el.classList.contains(c));
  const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise(setImmediate); };
  const always = document.listeners(); // F5 of the Git tab (git-page-menu.js)
  return Object.assign(state, {
    always, refresh() { byClass('gp-more')[0].fire('click'); state.menu.at(-1).onClick(); },
    ctx, document, calls, timers, store, terminal, byClass, settle,
    named: (name) => calls.filter(c => c[0] === name).map(c => c.slice(1)),
    subjects: () => byClass('gg-subject').map(el => el.textContent),
    row: (i) => byClass('gg-row')[i],
    fireTimers: async () => { for (const t of timers.splice(0)) t.fn(); await settle(); },
    /** A view on screen, loaded. */
    open: async (source = { sessionId: 'sess' }) => {
      const view = ctx.createGitGraphView(source);
      const host = document.createElement('div');
      document.body.append(host);
      view.mount(host);
      state.tell(true);
      await settle();
      return view;
    },
  });
}

// --- The view ---

test('the list: commits with their refs, one drawing, where it is', async () => {
  const page = harness();
  await page.open();
  assert.deepEqual(page.subjects(), ['subject c', 'subject b', 'subject a']);
  assert.deepEqual(page.byClass('gg-pill').map(el => el.textContent), ['main', 'origin/main', 'v1.10', 'v1.9']);
  assert.equal(page.document.body.all().filter(el => el.tag === 'svg').length, 1);
  assert.equal(page.document.body.all().filter(el => el.tag === 'circle').length, 3);
  assert.equal(page.byClass('gg-root')[0].textContent, '/work/repo');
  assert.equal(page.byClass('gg-at')[0].textContent, 'main');
  const options = page.byClass('gg-ref')[0].all().filter(el => el.tag === 'option').map(el => [el.value, el.textContent]);
  assert.deepEqual(options, [['', 'All branches'], ['HEAD', 'The current branch only'], ['refs/heads/main', 'main'],
    ['refs/remotes/origin/main', 'origin/main'], ['refs/tags/v1.9', 'v1.9'], ['refs/tags/v1.10', 'v1.10']]);
  assert.deepEqual(page.named('log'), [[{ sessionId: 'sess' }, { ref: null, remotes: true, tags: true, limit: 300, skip: 0, more: false }]]);
});

test('show: a commit is chosen in the list; one that is not in it is looked for in its branch, once', async () => {
  const old = hash('e');
  const page = harness({ log: (_source, { ref }) => (ref === 'refs/heads/old' ? baseLog({ commits: [commitOf(old, [A])] }) : baseLog()) });
  const view = page.ctx.createGitGraphView({ sessionId: 'sess' });
  const host = page.document.createElement('div');
  page.document.body.append(host);
  view.mount(host);
  view.show({ hash: B, ref: 'refs/heads/b' }); // before there is a list, as when the tab opens
  page.tell(true);
  await page.settle();
  const chosen = () => page.byClass('gg-chosen').filter((el) => el.classList.contains('gg-row')).map((el) => el.text());
  assert.equal(chosen().length, 1);
  assert.match(chosen()[0], /subject b/);
  assert.equal(page.named('log').length, 1);
  view.show({ hash: old, ref: 'refs/heads/old' });
  await page.settle();
  assert.match(chosen()[0], /subject e/);
  assert.equal(page.named('log').at(-1)[1].ref, 'refs/heads/old');
  const before = page.named('log').length;
  view.show({ hash: D, ref: 'refs/heads/gone' });
  await page.settle();
  assert.equal(page.named('log').length, before + 1, 'not again and again');
});

test('to show or hide the names of remote branches leaves the list where it is, with every page of it', async () => {
  const many = Array.from({ length: 500 }, (_, i) => commitOf(String(i).padStart(40, '0'), []));
  const page = harness({ log: (_source, { limit, skip }) => baseLog({ head: many[0].hash, refs: [], commits: many.slice(skip, skip + limit), hasMore: skip + limit < many.length }) });
  await page.open();
  const [list] = page.byClass('gg-list');
  list.scrollHeight = 0;
  list.scrollTop = 350 * 28;
  list.fire('scroll');
  await page.settle();
  page.byClass('gp-more')[0].fire('click');
  page.menu.find(({ label }) => label === 'Remote branches').onClick();
  await page.settle();
  assert.equal(page.named('log').at(-1)[1].remotes, false);
  assert.equal(list.scrollTop, 350 * 28);
  assert.ok(page.subjects().length > 0, 'the rows there are drawn');
});

test('text from the repository is text, wherever it shows', async () => {
  const file = { path: EVIL + '.txt', oldPath: EVIL, status: EVIL, insertions: 1, deletions: 0 };
  const page = harness({
    log: () => baseLog({
      repo: { root: '/' + EVIL, branch: EVIL, detached: false }, commits: [commitOf(C, [B, A], { subject: EVIL, authorName: EVIL })],
      refs: [{ type: 'head', name: EVIL, ref: 'refs/heads/' + EVIL, hash: C }, { type: 'tag', name: EVIL, ref: 'refs/tags/' + EVIL, hash: C }],
      stashes: [{ hash: D, index: 0, baseHash: C, date: '2026-01-01T00:00:00Z', message: EVIL }],
    }),
    commit: () => ({ ok: true, commit: { ...commitOf(C, [B, A], { subject: EVIL, authorName: EVIL }), body: EVIL + '\nhttps://example.com/' + EVIL, authorEmail: EVIL, committerName: EVIL, committerEmail: EVIL }, files: [file], fileCount: 1 }),
    diff: () => ({ ok: true, diff: `@@ ${EVIL}\n+${EVIL}\n`, truncated: true }),
  });
  await page.open();
  page.row(1).fire('click');
  await page.settle();
  const texts = page.document.body.all().map(el => el.textContent).filter(t => t.includes('<img'));
  for (const where of [EVIL, '/' + EVIL, EVIL + '\nhttps://example.com/' + EVIL, `${EVIL} <${EVIL}>`, `${EVIL} → ${EVIL}.txt`, '+' + EVIL]) {
    assert.ok(texts.includes(where), where);
  }
  // The fake page throws on innerHTML; no class or attribute may carry it either.
  for (const el of page.document.body.all()) {
    assert.ok(!el.className.includes('<') && !Object.values(el.attrs).some(v => String(v).includes('<img')), el.className);
    assert.notEqual(el.tag, 'a', 'a link in a message stays text');
  }
});

test('none of the view\'s files builds HTML', () => {
  for (const file of ['git-graph-layout.js', 'git-graph-render.js', 'git-pictures.js', 'git-graph-view.js', 'git-graph-panel.js']) {
    assert.doesNotMatch(read(file), /\.(?:innerHTML|outerHTML)\b|insertAdjacentHTML|document\.write\b/, file);
  }
});

test('a folder without history says why, and can be tried again', async () => {
  const states = { 'not-a-repo': /not a Git repository/, 'no-folder': /does not exist/, 'no-git': /Git was not found/ };
  for (const [state, words] of Object.entries(states)) {
    let now = { ok: true, state, folder: '/work/plain' };
    const page = harness({ log: () => now });
    await page.open();
    assert.match(page.byClass('gg-message')[0].text(), words);
    assert.match(page.byClass('gg-message')[0].text(), state === 'no-git' ? /Install it/ : /\/work\/plain/);
    assert.equal(page.byClass('gg-split')[0].style.display, 'none');
    now = baseLog();
    page.byClass('gg-message')[0].all().find(el => el.tag === 'button').fire('click');
    await page.settle();
    assert.equal(page.subjects().length, 3);
    assert.equal(page.byClass('gg-message')[0].style.display, 'none');
  }
});

test('a problem main names is shown as it is', async () => {
  const page = harness({ log: () => ({ ok: true, state: 'no-folder', folder: 'X:\\work', problem: 'Drive X: is not there.' }) });
  await page.open();
  const text = page.byClass('gg-message')[0].text();
  assert.match(text, /Drive X: is not there\./);
  assert.doesNotMatch(text, /does not exist/);
});

test('an empty repository, a detached HEAD, an error, and an answer that never comes right', async () => {
  const empty = harness({ log: () => baseLog({ head: null, commits: [], refs: [] }) });
  await empty.open();
  assert.match(empty.byClass('gg-message')[0].text(), /No commits yet/);

  const detached = harness({ log: () => baseLog({ repo: { root: '/r', branch: '', detached: true } }) });
  await detached.open();
  assert.match(detached.byClass('gg-at')[0].textContent, /detached at cccccccc$/);
  assert.equal(detached.byClass('gg-pill')[0].textContent, 'HEAD');

  for (const log of [() => ({ ok: false, error: 'fatal: dubious ownership' }), () => { throw new Error('fatal: dubious ownership'); }]) {
    const broken = harness({ log });
    await broken.open();
    assert.match(broken.byClass('gg-message')[0].text(), /could not be read .*dubious ownership/);
  }
  const none = harness({ log: () => undefined });
  await none.open();
  assert.match(none.byClass('gg-message')[0].text(), /could not be read/);
});

test('further pages are added below, once, without a commit twice', async () => {
  const page = harness({
    log: (_s, opts) => (opts.more
      ? { ok: true, state: 'ok', commits: [commitOf(B, [A]), commitOf(A, [])], hasMore: false, refs: null, stashes: [], uncommitted: null }
      : baseLog({ commits: [commitOf(C, [B]), commitOf(B, [A])], hasMore: true })),
  });
  await page.open();
  const list = page.byClass('gg-list')[0];
  list.scrollTop = 50;
  list.fire('scroll');
  assert.equal(page.named('log').length, 1, 'not near the end');
  list.scrollTop = list.scrollHeight - list.clientHeight - 100;
  list.fire('scroll');
  list.fire('scroll');
  await page.settle();
  assert.deepEqual(page.named('log').slice(1).map(c => [c[1].skip, c[1].limit, c[1].more]), [[2, 200, true]]);
  assert.deepEqual(page.subjects(), ['subject c', 'subject b', 'subject a']);
  assert.equal(page.byClass('gg-more').length, 0);
  assert.ok(page.byClass('gg-pill').length >= 4, 'the refs are still there');
});

test('a very long history stops at a number of rows and says what to do', async () => {
  const many = (from, n) => Array.from({ length: n }, (_, i) => commitOf(String(from + i).padStart(40, '0'), []));
  const page = harness({ log: (_s, opts) => (opts.more ? { ok: true, state: 'ok', commits: many(opts.skip, 5000), hasMore: true } : baseLog({ commits: many(0, 5000), hasMore: true })) });
  await page.open();
  page.byClass('gg-more')[0].fire('click');
  await page.settle();
  assert.equal(page.byClass('gg-canvas')[0].style.height, `${10_000 * 28}px`);
  assert.match(page.byClass('gg-more')[0].textContent, /newest 10,?.?000 commits/);
  const list = page.byClass('gg-list')[0];
  list.scrollTop = list.scrollHeight;
  list.fire('scroll');
  assert.equal(page.named('log').length, 2);
});

test('only the rows near the visible ones are built, wherever the list is scrolled to', async () => {
  const total = 3000;
  const page = harness({ log: () => baseLog({ head: null, refs: [], commits: Array.from({ length: total }, (_, i) => commitOf(String(i).padStart(40, '0'), [String(i + 1).padStart(40, '0')], { subject: 'no ' + i })) }) });
  await page.open();
  const list = page.byClass('gg-list')[0];
  list.scrollHeight = total * 28;
  const drawn = () => page.subjects().map(text => Number(text.slice(3)));
  const nodes = () => page.document.body.all().filter(el => el.tag === 'circle').map(el => (Number(el.attrs.cy) - 14) / 28);
  /** The rows on screen are there, in order, in their place, with their part of the graph. */
  const check = (from, rows) => {
    const all = drawn();
    assert.ok(all[0] <= from && all.at(-1) >= from + rows - 1, `${from}: ${all[0]} to ${all.at(-1)}`);
    assert.deepEqual(all, all.map((_, i) => all[0] + i));
    assert.ok(all.length < rows + 100, String(all.length));
    assert.equal(page.byClass('gg-drawn')[0].style.top, `${all[0] * 28}px`);
    assert.deepEqual(nodes(), all);
    const svg = page.document.body.all().find(el => el.tag === 'svg');
    assert.equal(svg.attrs.viewBox.split(' ')[1], String(all[0] * 28));
    assert.equal(svg.attrs.height, String(all.length * 28));
    assert.ok(svg.children.filter(el => el.tag === 'path').length <= all.length + 1);
  };
  check(0, 4);
  const scroll = (row) => { list.scrollTop = row * 28; list.fire('scroll'); };
  scroll(1500);
  check(1500, 4);
  const [kept] = page.byClass('gg-row').filter(el => el.text().includes('no 1500 '));
  scroll(1501);
  scroll(1530);
  check(1530, 4);
  assert.ok(page.byClass('gg-row').includes(kept), 'a row that stays is not built again');

  list.clientHeight = 60 * 28;
  page.resized();
  check(1530, 60);

  list.fire('keydown', { key: 'End' });
  check(total - 60, 60);
  assert.equal(list.scrollTop, (total - 60) * 28);
  const last = page.byClass('gg-row').at(-1);
  assert.ok(last.classList.contains('gg-chosen'));
  assert.equal(list.attrs['aria-activedescendant'], last.id);
  assert.deepEqual([last.attrs['aria-posinset'], last.attrs['aria-setsize']], [String(total), String(total)]);

  const find = page.byClass('gg-find')[0];
  find.value = 'no 77';
  find.fire('input');
  assert.ok(page.byClass('gg-found').some(el => el.text().includes('no 77 ')), 'the first result is on screen, and marked');
  assert.equal(list.attrs['aria-activedescendant'], '', 'the chosen row is not on the page now');
  scroll(total - 60);
  assert.ok(page.byClass('gg-row').at(-1).classList.contains('gg-chosen'), 'and is still chosen when it is back');
});

test('a list that is hidden builds nothing when its size changes', async () => {
  const commits = Array.from({ length: 500 }, (_, i) => commitOf(String(i).padStart(40, '0'), []));
  let log = baseLog({ commits });
  const page = harness({ log: () => log });
  await page.open();
  const list = page.byClass('gg-list')[0];
  const [first] = page.byClass('gg-row');
  // On another tab: no height, and no place either.
  Object.assign(list, { clientHeight: 0, scrollTop: 400 * 28 });
  page.resized();
  assert.equal(page.byClass('gg-row')[0], first);
  Object.assign(list, { clientHeight: 100, scrollTop: 0 });

  log = { ok: true, state: 'no-folder', folder: '/work/repo' };
  page.onChanged(page.named('watch')[0][0], 'x');
  await page.settle();
  list.scrollTop = 400 * 28;
  page.resized();
  assert.match(page.byClass('gg-message')[0].text(), /does not exist/);
});

test('"Load older commits" hands the keyboard to the list', async () => {
  const page = harness({ log: (_s, { more }) => (more ? { ok: true, state: 'ok', commits: [commitOf(D, [])], hasMore: false } : baseLog({ hasMore: true })) });
  await page.open();
  const button = page.byClass('gg-more')[0];
  button.focus();
  button.fire('click');
  await page.settle();
  assert.equal(page.byClass('gg-more').length, 0);
  assert.equal(page.document.activeElement, page.byClass('gg-list')[0]);
});

test('an older answer does not replace a newer one', async () => {
  const waiting = [];
  const page = harness({ log: () => new Promise(resolve => waiting.push(resolve)) });
  await page.open();
  const select = page.byClass('gg-ref')[0];
  select.value = 'refs/heads/main';
  select.fire('change');
  await page.settle();
  assert.equal(page.named('log')[1][1].ref, 'refs/heads/main');
  waiting[1](baseLog({ commits: [commitOf(D, [])] }));
  waiting[0](baseLog());
  await page.settle();
  assert.deepEqual(page.subjects(), ['subject d']);
});

test('a branch that is gone falls back to everything, with a word about it', async () => {
  const page = harness({ log: (_s, opts) => baseLog({ refMissing: !!opts.ref }) });
  await page.open();
  const select = page.byClass('gg-ref')[0];
  select.value = 'refs/heads/gone';
  select.fire('change');
  await page.settle();
  assert.equal(select.value, '');
  assert.match(page.byClass('gg-note')[0].textContent, /gone/);
});

test('names that are missing, or too many, are said in a line; the commits are there', async () => {
  let log = baseLog({ refs: [], refsUnknown: true });
  const page = harness({ log: () => log });
  await page.open();
  const note = () => page.byClass('gg-note')[0].textContent;
  assert.deepEqual(page.subjects(), ['subject c', 'subject b', 'subject a']);
  assert.equal(note(), 'The names of the branches and tags are missing: git could not list them.');
  log = baseLog({ refsTruncated: true, statusUnknown: true });
  page.onChanged(page.named('watch')[0][0], 'x');
  await page.settle();
  assert.deepEqual(note().split('\n'), ['Uncommitted changes are not shown: git could not list them.', 'Only 4 of the names of branches and tags are shown: this repository has more.']);
  log = baseLog();
  page.onChanged(page.named('watch')[0][0], 'x');
  await page.settle();
  assert.equal(note(), '');

  // The branch that is shown stays the one that is chosen.
  const select = page.byClass('gg-ref')[0];
  select.value = 'refs/heads/main';
  select.fire('change');
  await page.settle();
  log = baseLog({ refs: [], refsUnknown: true });
  page.onChanged(page.named('watch')[0][0], 'x');
  await page.settle();
  assert.equal(select.value, 'refs/heads/main');
  assert.ok(select.all().some(el => el.tag === 'option' && el.value === 'refs/heads/main' && el.textContent === 'main'));
});

test('the choice of remote branches and tags is kept for the next view', async () => {
  const page = harness();
  await page.open();
  const menu = () => { page.byClass('gp-more')[0].fire('click'); return page.menu; };
  assert.deepEqual(Array.from(menu(), (item) => item.head || item.label || '-'), ['Names at the commits', 'Remote branches', 'Tags', '-', 'Refresh']);
  assert.equal(menu()[2].checked, true);
  menu()[2].onClick();
  await page.settle();
  assert.equal(page.named('log')[1][1].tags, false);
  assert.ok(!page.byClass('gg-pill').some(el => el.textContent.startsWith('v1')));
  await page.open();
  assert.equal(page.named('log')[2][1].tags, false);
});

test('F5 and Refresh behind the dots read the list again, and the place stays', async () => {
  const page = harness();
  await page.open();
  const asked = page.named('log').length;
  const list = page.byClass('gg-list')[0];
  list.scrollTop = 56;
  list.fire('scroll');
  assert.equal(list.fire('keydown', { key: 'F5' }).defaultPrevented, true);
  await page.settle();
  page.byClass('gp-more')[0].fire('click');
  page.menu.at(-1).onClick();
  await page.settle();
  assert.equal(page.named('log').length, asked + 2);
  assert.equal(list.scrollTop, 56);
});

test('the head of a diff is not said again below its name, but a new mode is', async () => {
  const diff = 'diff --git a/one.txt b/one.txt\nold mode 100644\nnew mode 100755\nindex 1..2\n--- a/one.txt\n+++ b/one.txt\n@@ -1,2 +1 @@\n--- a comment that went\n+b\n';
  const page = harness({ diff: () => ({ ok: true, diff, truncated: false }) });
  await page.open();
  page.row(0).fire('click');
  await page.settle();
  assert.deepEqual(page.byClass('gg-line').map((line) => line.textContent), ['old mode 100644', 'new mode 100755', '@@ -1,2 +1 @@', '--- a comment that went', '+b']);
});

test('open changes whose commit is not loaded are said above the list, until a further page brings it', async () => {
  // HEAD is on an old branch: B, below the first page.
  const first = (more = {}) => baseLog({ head: B, commits: [commitOf(C, [B])], hasMore: true, uncommitted: { count: 12 }, ...more });
  let log = first();
  let below = [commitOf(B, [A]), commitOf(A, [])];
  const page = harness({ log: (_s, { more }) => (more ? { ok: true, state: 'ok', commits: below, hasMore: false, refs: null, stashes: [], uncommitted: null } : log) });
  await page.open();
  const note = () => page.byClass('gg-note')[0].textContent;
  const said = 'Uncommitted changes (12) have no row in this list: the commit they were made on is further down and not loaded.';
  assert.equal(note(), said);
  assert.deepEqual(page.subjects(), ['subject c']);
  page.byClass('gg-more')[0].fire('click');
  await page.settle();
  assert.equal(note(), '');
  assert.equal(page.subjects()[0], 'Uncommitted changes (12)');

  // On the list of one branch they have no place, loaded or not.
  const select = page.byClass('gg-ref')[0];
  select.value = 'refs/heads/main';
  select.fire('change');
  await page.settle();
  assert.equal(note(), '');
  select.value = '';
  select.fire('change');
  await page.settle();
  assert.equal(note(), said);
  below = [commitOf(D, [])]; // and HEAD further down still
  log = first({ uncommitted: { count: 3000, more: true } });
  page.refresh();
  await page.settle();
  assert.match(note(), /changes \(3000\+\)/);
  log = first({ uncommitted: null });
  page.refresh();
  await page.settle();
  assert.equal(note(), '');
});

test('a tree that is clean by now has no old row: on a refresh, and when the user comes back', async () => {
  const open = baseLog({ uncommitted: { count: 1 } });
  let log = open;
  // The stamp is that of the repository's own files: undoing an edit does not change it.
  const page = harness({ log: () => log, stamps: ['s1'] });
  await page.open();
  const back = async () => { page.tell(false); page.tell(true); await page.settle(); };
  assert.equal(page.subjects()[0], 'Uncommitted changes (1)');
  log = baseLog();
  await back();
  assert.deepEqual(page.subjects(), ['subject c', 'subject b', 'subject a']);
  const { length } = page.named('log');
  await back();
  assert.equal(page.named('log').length, length, 'with nothing to outdate, nothing is read');

  log = open;
  const refresh = async () => { page.refresh(); await page.settle(); };
  await refresh();
  assert.equal(page.subjects().length, 4);
  log = baseLog();
  await refresh();
  assert.equal(page.subjects().length, 3);
});

// --- Watching ---

test('the repository is watched while the view can be seen, and only then', async () => {
  const page = harness();
  const view = await page.open({ projectId: 'p', folderPath: '/f' });
  assert.deepEqual(page.calls.map(c => c[0]), ['watch', 'log'], 'the watch first: a change during the load is not missed');
  assert.deepEqual(page.named('watch')[0][1], { projectId: 'p', folderPath: '/f' });
  page.tell(false);
  page.tell(false);
  assert.equal(page.named('unwatch').length, 1);
  page.tell(true);
  await page.settle();
  assert.equal(page.named('watch').length, 2);
  assert.equal(page.named('log').length, 1, 'nothing happened meanwhile, nothing is read');
  page.document.hidden = true;
  page.document.body.fire('visibilitychange');
  assert.equal(page.named('unwatch').length, 2, 'the window is minimized or covered');
  page.document.hidden = false;
  page.document.body.fire('visibilitychange');
  await page.settle();
  view.destroy();
  assert.equal(page.named('unwatch').length, 3);
  assert.equal(page.observed, null);
  assert.equal(page.document.listeners(), page.always);
  view.destroy();
  assert.equal(page.named('unwatch').length, 3);
});

test('what changed while the view was hidden is read when it comes back', async () => {
  const page = harness({ stamps: ['s1', 's2'] });
  await page.open();
  page.tell(false);
  page.tell(true);
  await page.settle();
  assert.equal(page.named('log').length, 2);
});

test('a change is for the view it names; it keeps the place, the choice and the loaded length', async () => {
  let log = baseLog();
  const page = harness({ log: () => log });
  await page.open();
  page.row(1).fire('click');
  await page.settle();
  const list = page.byClass('gg-list')[0];
  list.scrollTop = 28 + 5; // the second row is the one at the top
  list.fire('scroll');
  const id = page.named('watch')[0][0];
  page.onChanged(id + 1, 'x');
  await page.settle();
  assert.equal(page.named('log').length, 1);

  const before = page.byClass('gg-row');
  page.onChanged(id, 's2');
  await page.settle();
  assert.equal(page.named('log').length, 2);
  assert.equal(page.byClass('gg-row')[0], before[0], 'the same answer repaints nothing');

  log = baseLog({ head: D, commits: [commitOf(D, [C]), ...baseLog().commits] });
  page.onChanged(id, 's3');
  await page.settle();
  assert.deepEqual(page.subjects(), ['subject d', 'subject c', 'subject b', 'subject a']);
  assert.equal(list.scrollTop, 2 * 28 + 5);
  assert.ok(page.row(2).classList.contains('gg-chosen'));
  assert.equal(page.named('commit').length, 1, 'a commit is not read again');
});

test('a change keeps all loaded rows, also more than one answer can hold', async () => {
  const name = (n) => String(n).padStart(40, '0');
  let all = Array.from({ length: 9000 }, (_, i) => commitOf(name(i), [name(i + 1)]));
  let fail = false;
  const page = harness({
    log: (_s, { limit, skip, more }) => {
      if (fail && more) return { ok: false, error: 'share is away' };
      const part = { commits: all.slice(skip, skip + Math.min(limit, 5000)), hasMore: skip + limit < all.length };
      return more ? { ok: true, state: 'ok', ...part, refs: null, stashes: [], uncommitted: null } : baseLog({ head: all[0].hash, ...part });
    },
  });
  await page.open();
  const loaded = () => /(\d+) found/.exec(page.byClass('gg-find-count')[0].textContent)[1];
  const find = page.byClass('gg-find')[0];
  while (page.named('log').at(-1)[1].skip + 200 < 6000) {
    page.byClass('gg-more')[0].fire('click');
    await page.settle();
  }
  find.value = 'subject';
  find.fire('input');
  const rows = Number(loaded());
  assert.ok(rows > 5000 && rows < 9000, String(rows));
  const list = page.byClass('gg-list')[0];
  list.scrollHeight = rows * 28;
  list.scrollTop = 5800 * 28;
  list.fire('scroll');
  const id = page.named('watch')[0][0];

  all = [commitOf(D, [all[0].hash]), ...all];
  const before = page.named('log').length;
  page.onChanged(id, 's2');
  await page.settle();
  assert.deepEqual(page.named('log').slice(before).map(c => [c[1].skip, c[1].limit, c[1].more]), [[0, 5000, false], [5000, rows - 5000, true]]);
  assert.equal(Number(loaded()), rows);
  assert.equal(list.scrollTop, 5801 * 28);

  fail = true;
  all = [commitOf(C, [D]), ...all];
  page.onChanged(id, 's3');
  await page.settle();
  assert.equal(Number(loaded()), rows, 'half an answer replaces nothing');
  assert.match(page.byClass('gg-note')[0].textContent, /share is away/);
});

test('the same answer after further pages paints nothing', async () => {
  const page = harness({
    log: (_s, { more }) => (more
      ? { ok: true, state: 'ok', commits: [commitOf(A, [])], hasMore: false, refs: null, stashes: [], uncommitted: null }
      : baseLog(page.named('log').length > 1 ? {} : { commits: baseLog().commits.slice(0, 2), hasMore: true })),
  });
  await page.open();
  page.byClass('gg-more')[0].fire('click');
  await page.settle();
  assert.equal(page.subjects().length, 3);
  const row = page.row(0);
  page.onChanged(page.named('watch')[0][0], 'x');
  await page.settle();
  assert.equal(page.named('log').length, 3);
  assert.equal(page.row(0), row);
});

test('many changes during one load make one more load', async () => {
  const waiting = [];
  const page = harness({ log: () => new Promise(resolve => waiting.push(resolve)) });
  await page.open();
  const id = page.named('watch')[0][0];
  for (let i = 0; i < 5; i += 1) page.onChanged(id, 's' + i);
  waiting[0](baseLog());
  await page.settle();
  waiting[1](baseLog());
  await page.settle();
  assert.equal(page.named('log').length, 2);
});

test('a refresh that fails leaves the list on screen', async () => {
  let ok = true;
  const page = harness({ log: () => (ok ? baseLog() : { ok: false, error: 'share is away' }) });
  await page.open();
  ok = false;
  page.onChanged(page.named('watch')[0][0], 'x');
  await page.settle();
  assert.equal(page.subjects().length, 3);
  assert.match(page.byClass('gg-note')[0].textContent, /share is away/);
});

// --- The pane ---

test('a commit: its files and the first one\'s diff, against its first parent', async () => {
  const page = harness();
  await page.open();
  page.row(0).fire('click');
  await page.settle();
  assert.equal(page.named('commit')[0][1], C);
  assert.deepEqual(page.named('diff')[0][1], { from: A, to: C, path: 'one.txt', oldPath: null });
  assert.deepEqual(page.byClass('gg-line').map(el => [el.className, el.textContent]),
    [['gg-line gg-line-hunk', '@@ -1 +1 @@'], ['gg-line gg-line-remove', '-a'], ['gg-line gg-line-add', '+b']]);
  page.byClass('gg-file')[1].fire('click');
  await page.settle();
  assert.deepEqual(page.named('diff')[1][1], { from: A, to: C, path: 'two.txt', oldPath: 'old.txt' });
  assert.ok(page.byClass('gg-file')[1].classList.contains('gg-chosen'));

  page.row(2).fire('click');
  await page.settle();
  assert.equal(page.named('diff')[2][1].from, null, 'the first commit is shown against nothing');
  const copy = page.document.body.all().find(el => el.textContent === 'Copy');
  page.document.querySelector = () => null;
  page.clipboardHeld = true;
  copy.fire('click');
  await page.settle();
  assert.equal(copy.textContent, 'Copy', 'a copy that failed does not say Copied');
  page.clipboardHeld = false;
  copy.fire('click');
  await page.settle();
  assert.deepEqual([page.clipboard, copy.textContent], [[A], 'Copied']);
});

test('the pane shows the commit chosen last, whichever answer comes last', async () => {
  const waiting = [];
  const page = harness({ commit: (_s, h) => new Promise(resolve => waiting.push(() => resolve({ ok: true, commit: { ...commitOf(h, []), body: '' }, files: [], fileCount: 0 }))) });
  await page.open();
  page.row(0).fire('click');
  page.row(1).fire('click');
  waiting[1]();
  await page.settle();
  waiting[0]();
  await page.settle();
  assert.equal(page.byClass('gg-title')[0].textContent, 'subject b');
});

test('Ctrl+click compares, from the older to the newer, whichever came first', async () => {
  const page = harness({ log: () => baseLog({ uncommitted: { count: 1 } }) });
  await page.open();
  page.row(1).fire('click');
  page.row(3).fire('click', { ctrlKey: true });
  await page.settle();
  assert.deepEqual(page.named('compare')[0].slice(1), [A, C]);
  assert.deepEqual(page.named('diff')[0][1], { from: A, to: C, path: 'one.txt', oldPath: null }, 'the first click\'s answer came too late to count');
  assert.deepEqual([0, 1, 2, 3].map(i => page.row(i).classList.contains('gg-chosen')), [false, true, false, true]);
  page.row(3).fire('click');
  page.row(0).fire('click', { metaKey: true });
  await page.settle();
  assert.deepEqual(page.named('compare')[1].slice(1), [A, null], 'the files on disk');
});

test('the open changes: against HEAD, read again after a change, on the same file', async () => {
  const files = ['one.txt', 'two.txt'].map(p => ({ path: p, oldPath: null, status: 'untracked', insertions: 0, deletions: 0 }));
  let count = 2;
  const page = harness({ log: () => baseLog({ uncommitted: { count } }), compare: () => ({ ok: true, files, fileCount: 2 }) });
  await page.open();
  page.row(0).fire('click');
  await page.settle();
  assert.deepEqual(page.named('compare')[0].slice(1), [C, null]);
  page.byClass('gg-file')[1].fire('click');
  await page.settle();
  count = 3;
  page.onChanged(page.named('watch')[0][0], 'x');
  await page.settle();
  assert.equal(page.named('compare').length, 2);
  assert.equal(page.named('diff').at(-1)[1].path, 'two.txt');
});

test('the open changes are read again when the list is the same, and stay on screen until the answer', async () => {
  let version = 1;
  let hold = null;
  const page = harness({
    log: () => baseLog({ uncommitted: { count: 1 } }),
    diff: async () => { if (hold) await hold; return { ok: true, diff: `@@ -1 +1 @@\n+version ${version}\n`, truncated: false }; },
  });
  await page.open();
  page.row(0).fire('click');
  await page.settle();
  const pane = page.byClass('gg-pane')[0];
  pane.scrollTop = 70;
  pane.fire('scroll');
  const rows = page.byClass('gg-row');
  version = 2; // the session wrote to the same file once more
  let go;
  hold = new Promise((resolve) => { go = resolve; });
  page.refresh();
  await page.settle();
  assert.equal(page.named('compare').length, 2);
  assert.match(pane.text(), /version 1/, 'no blank pane, the reader keeps the place');
  go();
  await page.settle();
  assert.match(pane.text(), /version 2/);
  assert.doesNotMatch(pane.text(), /version 1/);
  assert.equal(pane.scrollTop, 70);
  assert.equal(page.byClass('gg-row')[0], rows[0], 'the list itself is not painted again');

  page.row(1).fire('click');
  await page.settle();
  page.refresh();
  await page.settle();
  assert.equal(page.named('commit').length, 1, 'a commit is not read again');
});

test('after a commit the open changes are those against the new HEAD', async () => {
  let log = baseLog({ uncommitted: { count: 2 } });
  let files = [{ path: 'one.txt', oldPath: null, status: 'modified', insertions: 1, deletions: 0 }];
  const page = harness({ log: () => log, compare: () => ({ ok: true, files, fileCount: files.length }) });
  await page.open();
  page.row(0).fire('click');
  await page.settle();
  log = baseLog({ head: D, commits: [commitOf(D, [C]), ...baseLog().commits] });
  files = [];
  page.onChanged(page.named('watch')[0][0], 'x');
  await page.settle();
  assert.deepEqual(page.named('compare').map(c => c.slice(1)), [[C, null], [D, null]]);
  assert.match(page.byClass('gg-pane')[0].text(), /No file changed/);
  assert.equal(page.byClass('gg-line').length, 0, 'the old diff is gone with its file');
});

test('errors and cut answers in the pane are said, not hidden', async () => {
  let commit = { ok: false, error: 'bad object' };
  let diff = { ok: true, diff: '', truncated: false };
  const full = { ok: true, commit: { ...commitOf(C, [B, A]), body: 'x', bodyCut: true, authorEmail: 'a@example.com', committerName: 'Bob', committerEmail: 'b@example.com' }, files: [{ path: 'x', status: 'added', insertions: 0, deletions: 0 }], fileCount: 5000, filesCut: true };
  const page = harness({ commit: () => commit, diff: () => diff });
  await page.open();
  const pane = () => page.byClass('gg-pane')[0].text();
  const again = async () => { page.row(0).fire('click'); await page.settle(); };
  await again();
  assert.match(pane(), /could not be read: bad object/);
  commit = full;
  await again();
  assert.match(pane(), /5000 files and more, the first 1 shown/);
  assert.match(pane(), /rest of the message is not shown/);
  commit = { ...full, commit: { ...full.commit, body: '' } };
  await again();
  assert.match(pane(), /rest of the message is not shown/, 'also when all of it was the subject');
  assert.match(pane(), /against its first parent/);
  assert.match(pane(), /Bob <b@example\.com>/);
  assert.match(pane(), /no text to compare/);
  diff = { ok: false, error: 'timed out' };
  await again();
  assert.match(pane(), /diff could not be read: timed out/);
  diff = { ok: true, diff: '@@ -1 +1 @@\n+x', truncated: true };
  await again();
  assert.match(pane(), /too large to show in full/);
});

test('the arrow keys walk the list, and only where they stop is read', async () => {
  const page = harness();
  await page.open();
  const list = page.byClass('gg-list')[0];
  const press = (key, more) => list.fire('keydown', { key, ...more });
  assert.equal(press('ArrowDown').defaultPrevented, true);
  press('ArrowDown');
  assert.equal(page.named('commit').length, 0);
  await page.fireTimers();
  assert.deepEqual(page.named('commit').map(c => c[1]), [B]);
  assert.equal(list.attrs['aria-activedescendant'], page.row(1).id);
  press('End');
  press('ArrowDown');
  await page.fireTimers();
  press('Home');
  await page.fireTimers();
  assert.deepEqual(page.named('commit').map(c => c[1]), [B, A, C]);
  assert.equal(press('ArrowDown', { ctrlKey: true }).defaultPrevented, false, 'Ctrl+Down changes the session');
});

test('find: marks, counts and walks what is loaded', async () => {
  const page = harness();
  await page.open();
  const find = page.byClass('gg-find')[0];
  const count = () => page.byClass('gg-find-count')[0].textContent;
  find.value = 'subject';
  find.fire('input');
  assert.equal(count(), '3 found');
  assert.equal(page.byClass('gg-found').length, 3);
  find.fire('keydown', { key: 'Enter' });
  find.fire('keydown', { key: 'Enter' });
  assert.equal(count(), '2 of 3');
  find.fire('keydown', { key: 'Enter', shiftKey: true });
  assert.equal(count(), '1 of 3');
  const escape = find.fire('keydown', { key: 'Escape' });
  assert.equal(escape.stopped, true, 'the first Escape is the search\'s own');
  assert.equal(count(), '');
  assert.equal(find.fire('keydown', { key: 'Escape' }).stopped, false);
});

// --- Where it opens ---

test('it opens for the session on screen, and Escape gives the keyboard back', async () => {
  const page = harness();
  page.terminal.focus();
  page.ctx.openSessionHistory('sess');
  page.tell(true);
  await page.settle();
  assert.deepEqual(page.named('log')[0][0], { sessionId: 'sess' });
  assert.equal(page.byClass('gg-panel-name')[0].textContent, 'My session');
  assert.ok(page.document.activeElement.classList.contains('gg-list'), 'the arrow keys work without a click');

  // A repaint hands the focus to the terminal behind: it comes back.
  page.terminal.focus();
  page.terminal.fire('focusin');
  assert.ok(page.document.activeElement.classList.contains('gg-list'));

  const dialog = page.document.createElement('input');
  page.document.body.append(dialog);
  dialog.focus();
  dialog.fire('keydown', { key: 'Escape' });
  assert.equal(page.byClass('gg-overlay').length, 1, 'the Escape of a dialog over the panel');
  page.byClass('gg-list')[0].focus();
  page.document.activeElement.fire('keydown', { key: 'Escape' });
  assert.equal(page.byClass('gg-overlay').length, 0);
  assert.equal(page.named('unwatch').length, 1);
  assert.equal(page.named('focus back').length, 1);
  assert.equal(page.document.activeElement, page.terminal);
  assert.equal(page.document.listeners(), page.always);
});

test('keys pressed in the panel do not reach the page, but Escape and the switcher\'s do', async () => {
  const page = harness();
  page.ctx.openSessionHistory('sess');
  page.tell(true);
  await page.settle();
  const reached = [];
  page.document.addEventListener('keydown', (e) => { if (e.key !== 'Escape') reached.push(e.key); });
  const nav = { ctrlKey: true };
  page.byClass('gg-find')[0].fire('keydown', { key: 'ArrowLeft', ...nav });
  page.byClass('gg-list')[0].fire('keydown', { key: 'ArrowDown', ...nav });
  page.byClass('gg-list')[0].fire('keydown', { key: 'g', shiftKey: true, ...nav });
  page.byClass('gg-list')[0].fire('keydown', { key: 'o', shiftKey: true, ...nav });
  page.byClass('gg-list')[0].fire('keydown', { key: 'ArrowLeft', altKey: true });
  assert.deepEqual(page.named('back'), [['ArrowLeft']], 'Alt+Left goes back from the panel, and only once');
  assert.deepEqual(reached, []);
  assert.equal(page.byClass('gg-list')[0].fire('keydown', { key: 'P', code: 'KeyP', shiftKey: true, ...nav }).stopped, false);
  page.byClass('gg-panel')[0].focus();
  assert.equal(page.document.activeElement, page.byClass('gg-panel')[0], 'a click on its text leaves the keyboard in it');
  page.byClass('gg-find')[0].fire('keydown', { key: 'Escape' });
  assert.equal(page.byClass('gg-overlay').length, 0);
});

test('the panel stays, and goes on with the session, when that one gets a new id', () => {
  const page = harness();
  const heard = [];
  page.ctx.testView = () => ({ mount() {}, focus() {}, destroy() {}, rekey: (...ids) => heard.push(ids) });
  vm.runInContext("openPanelOver({ sessionId: 'sess', title: 'Files', view: testView })", page.ctx);
  page.ctx.activeSessionId = 'sess-2';
  vm.runInContext("historyPanel.rekey('other', 'other-2'); historyPanel.rekey('sess', 'sess-2')", page.ctx);
  assert.deepEqual(heard, [['sess', 'sess-2']]);
  page.terminal.focus();
  page.terminal.fire('focusin');
  assert.equal(page.byClass('gg-overlay').length, 1, 'the terminal behind is still the one it was opened over');
});

test('the key that closes the panel is held back from the session, which counts as seen again once the panel is gone', () => {
  const page = harness();
  page.ctx.openSessionHistory('sess');
  page.document.activeElement.fire('keydown', { key: 'Escape' });
  assert.deepEqual(page.calls.map(c => c[0]).slice(-3), ['ignore held key', 'focus back', 'seen'], 'before the session has the keyboard');
  assert.deepEqual(page.named('seen'), [[null]]);
  page.ctx.openSessionHistory('sess');
  vm.runInContext('historyPanel.close({ focus: false })', page.ctx);
  assert.equal(page.named('seen').length, 1, 'not when the user goes on to another session');
  assert.equal(page.named('focus back').length, 1);
  assert.equal(page.named('ignore held key').length, 2, 'the key that went there is still down');
  page.ctx.openSessionHistory('sess');
  page.byClass('gg-panel-top')[0].all().find((el) => el.tag === 'button').fire('click');
  assert.equal(page.named('ignore held key').length, 3, 'also a held Enter on Close');
  assert.equal(page.named('seen').length, 2);
  page.document.hasFocus = () => false;
  page.ctx.openSessionHistory('sess');
  page.byClass('gg-overlay')[0].fire('mousedown');
  assert.equal(page.named('seen').length, 2, 'nor when nobody is at the window');
});

test('the panel has the keyboard while it reads, and when there is only a message', async () => {
  let answer = null;
  const page = harness({ log: () => new Promise((resolve) => { answer = resolve; }) });
  const open = async () => {
    page.terminal.focus();
    page.ctx.openSessionHistory('sess');
    page.tell(true);
    await page.settle();
  };
  const escape = () => page.document.activeElement.fire('keydown', { key: 'Escape' });
  await open();
  assert.ok(page.byClass('gg-overlay')[0].contains(page.document.activeElement), 'while it reads');
  escape();
  assert.equal(page.byClass('gg-overlay').length, 0);

  await open();
  answer({ ok: true, state: 'not-a-repo', folder: '/work/plain' });
  await page.settle();
  assert.ok(page.byClass('gg-overlay')[0].contains(page.document.activeElement), 'with a message');
  const again = page.byClass('gg-message')[0].all().find(el => el.tag === 'button');
  again.focus();
  again.fire('click');
  answer(baseLog());
  await page.settle();
  assert.ok(page.document.activeElement.classList.contains('gg-list'), 'from "Try again" to the list');
  escape();
  assert.equal(page.byClass('gg-overlay').length, 0);
});

test('a list that arrives takes no focus from where the user is', async () => {
  let answer = null;
  const page = harness({ log: () => new Promise((resolve) => { answer = resolve; }) });
  await page.open(); // in the Git tab: nobody asked for the keyboard
  page.terminal.focus();
  answer(baseLog());
  await page.settle();
  assert.equal(page.document.activeElement, page.terminal);
  const find = page.byClass('gg-find')[0];
  find.focus();
  page.onChanged(page.named('watch')[0][0], 'x');
  await page.settle();
  answer(baseLog({ head: B }));
  await page.settle();
  assert.equal(page.document.activeElement, find);
});

test('another session on screen closes the panel and keeps the focus where the user went', async () => {
  const page = harness();
  page.ctx.openSessionHistory('sess');
  page.ctx.activeSessionId = 'other';
  page.terminal.focus();
  page.terminal.fire('focusin');
  assert.equal(page.byClass('gg-overlay').length, 0);
  assert.equal(page.named('focus back').length, 0);
  assert.equal(page.named('seen').length, 1, 'that session is on screen now');
});

test('opened twice there is one panel; a click on the backdrop closes it, one inside does not', () => {
  const page = harness();
  page.ctx.openSessionHistory('sess');
  page.ctx.openSessionHistory('sess');
  assert.equal(page.byClass('gg-overlay').length, 1);
  page.byClass('gg-bar')[0].fire('mousedown');
  assert.equal(page.byClass('gg-overlay').length, 1);
  page.byClass('gg-overlay')[0].fire('mousedown');
  assert.equal(page.byClass('gg-overlay').length, 0);
});

// --- The Git tab ---

test('the Git tab starts with Changes and remembers its view per project', () => {
  const { ctx } = harness();
  assert.equal(ctx.projectGitView('one'), 'changes');
  ctx.setProjectGitView('one', 'history');
  assert.equal(ctx.projectGitView({ id: 'one' }), 'history');
  assert.equal(ctx.projectGitView('two'), 'changes');
  ctx.setProjectGitView('one', 'unknown');
  assert.equal(ctx.projectGitView('one'), 'history');
  assert.match(ctx.gitWorkspaceNavHtml('history'), /data-git-view="changes"[^>]*aria-selected="false".*data-git-view="history"[^>]*aria-selected="true"/);
});

test('a project\'s history: the folder chosen in Changes, one view that survives a rebuilt page', async () => {
  const page = harness();
  const { ctx, document } = page;
  const project = { id: 'p1', folders: [{ path: '/work/plain' }, { path: '/work/' + EVIL }, { path: '/work/two' }] };
  const body = () => { const el = document.createElement('div'); document.body.append(el); return el; };
  const slot = document.createElement('div'); // beside the three views: gitWorkspaceNavHtml
  slot.id = 'git-repo-slot';
  document.body.append(slot);
  ctx.gitTabState('p1').repositories = [{ path: '/work/plain', git: false }, { path: '/work/two', git: true }];

  const first = body();
  ctx.renderProjectHistoryTab(project, first);
  page.tell(true);
  await page.settle();
  assert.deepEqual(page.named('log')[0][0], { projectId: 'p1', folderPath: '/work/two' }, 'a repository, not the first folder');
  assert.deepEqual(page.byClass('git-repo-option').map(el => el.title), ['/work/plain', '/work/' + EVIL, '/work/two']);
  const list = page.byClass('gg-list')[0];
  list.scrollTop = 40;
  list.fire('scroll');

  first.remove();
  list.scrollTop = 0; // what taking it off the page does
  ctx.renderProjectHistoryTab(project, body());
  assert.equal(page.byClass('gg-list')[0], list);
  assert.equal(list.scrollTop, 40);
  assert.equal(page.named('log').length, 1);

  page.byClass('git-repo-option')[0].onclick();
  page.tell(true);
  await page.settle();
  assert.equal(page.byClass('gg-view').length, 1, 'the view of the other folder is gone');
  assert.equal(page.named('unwatch').length, 1);
  assert.deepEqual(page.named('log')[1][0], { projectId: 'p1', folderPath: '/work/plain' });
  assert.equal(ctx.gitTabState('p1').selectedRepo, '/work/plain', 'Changes shows the same folder next');
});

test('a project without folders has no history to ask for', () => {
  const page = harness();
  const body = page.document.createElement('div');
  page.ctx.renderProjectHistoryTab({ id: 'p2', folders: [] }, body);
  assert.match(body.text(), /No folders attached/);
  assert.equal(page.calls.length, 0);
});

test('index.html loads the files in order, after the header and the dialogs', () => {
  const html = read('index.html');
  const order = ['id="terminal-header-controls"', 'dialogs.js', 'project-git-view.js', 'git-graph-layout.js', 'git-graph-render.js', 'git-graph-view.js', 'git-graph-panel.js', 'app.js']
    .map(name => html.indexOf(name.endsWith('.js') ? `<script defer src="${name}"></script>` : name));
  assert.ok(order.every((at, i) => at > (i ? order[i - 1] : 0)), String(order));
  assert.ok(html.indexOf('href="git-graph.css"') > html.indexOf('href="style.css"'));
  assert.match(read('git-graph.css'), /\.gg-row \{[^}]*height: 28px/);
  // Chromium shares a lack of room by width, so without this a long subject cuts the names of the branches away.
  assert.match(read('git-graph.css'), /\.gg-subject \{ flex: 0 1000 auto;/);
  assert.match(read('projects-view.js'), /tabName === 'git'\) renderProjectGitWorkspace\(project, body\)/);
  // A session that moved reads Changes again, inside the tab's two views, and leaves History alone.
  assert.match(read('projects-view.js'), /if \(projectGitView\(project\) === 'changes'\) renderProjectGitTab\(project, projectViewer\.querySelector\('#git-workspace-view'\)\);/);
});

test('the lanes of the rows as the view builds them: an open change and a stash need no special case', () => {
  const rows = gitGraphRows({ commits: [commitOf(B, [A]), commitOf(A, [])], head: B, uncommitted: { count: 1 }, stashes: [{ hash: D, index: 0, baseHash: B, date: '2027-01-01T00:00:00Z' }] });
  const layout = computeGitGraphLayout(rows);
  assert.deepEqual(rows.map((r, i) => [r.kind, layout[i].lane]), [['uncommitted', 0], ['stash', 1], ['commit', 0], ['commit', 0]]);
});
