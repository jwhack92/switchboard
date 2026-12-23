'use strict';
// The message viewer shows a transcript from its last page backwards: public/jsonl-viewer.js with
// history-page.js and history-agents.js. They run in a vm context with a small stand-in for the DOM:
// every message is 100 px high, and the view is kept still like a browser does it, by what is seen.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FILES = ['history-text.js', 'history-page.js', 'history-read.js', 'history-agents.js', 'history-parts.js', 'history-grow.js', 'history-later.js', 'jsonl-viewer.js'].map((name) => (
  new vm.Script(fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8'), { filename: name })));

class El {
  focus() {}
  constructor() {
    this.children = [];
    this.parentElement = null;
    this.className = '';
    this.dataset = {};
    this.style = {};
    this.classList = { toggle() {} };
    this.own = '';
    this.on = {};
  }
  set textContent(v) { this.children = []; this.own = v; }
  get textContent() { return this.own + this.children.map((c) => c.textContent).join(' '); }
  // Only the tags go: enough to read what is shown. A tool's header and content are made of real elements.
  set innerHTML(v) { this.textContent = v.replace(/<[^>]*>/g, ''); }
  addEventListener(name, fn) { this.on[name] = fn; }
  is(selector) { return selector === '[data-tool-use-id]' ? 'toolUseId' in this.dataset : selector.split(',').some((s) => this.className.split(' ').includes(s.trim().slice(1))); }
  closest(selector) { return this.is(selector) ? this : this.parentElement && this.parentElement.closest(selector); }
  get root() { return this.parentElement ? this.parentElement.root : this; }
  get isConnected() { return !!this.root.isBody; }
  change(fn) { const { root } = this; if (root.isBody) root.keepStill(fn); else fn(); }
  insert(at, list) {
    this.change(() => {
      for (const c of list) c.parentElement = this;
      this.children.splice(at, 0, ...list);
    });
  }
  append(...list) { this.insert(this.children.length, list); }
  appendChild(el) { this.append(el); }
  prepend(...list) { this.insert(0, list); }
  before(el) { this.parentElement.insert(this.parentElement.children.indexOf(this), [el]); }
  after(el) { this.parentElement.insert(this.parentElement.children.indexOf(this) + 1, [el]); }
  replaceChildren(...list) {
    for (const c of this.children) c.parentElement = null;
    this.children = [];
    this.insert(0, list);
  }
  remove() {
    const from = this.parentElement;
    from.change(() => { from.children.splice(from.children.indexOf(this), 1); this.parentElement = null; });
  }
  beside(by) { return (this.parentElement && this.parentElement.children[this.parentElement.children.indexOf(this) + by]) || null; }
  get previousElementSibling() { return this.beside(-1); }
  get nextElementSibling() { return this.beside(1); }
  get firstElementChild() { return this.children[0] || null; }
  get lastElementChild() { return this.children[this.children.length - 1] || null; }
  querySelectorAll(selector) { return this.children.flatMap((c) => [...(c.is(selector) ? [c] : []), ...c.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }

  /** What has a height of its own: the messages, the row above them, and a text in their place. */
  get rows() { return this.is('.jsonl-page, .jsonl-slice') || this.isBody ? [...(this.own ? [this] : []), ...this.children.flatMap((c) => c.rows)] : [this]; }
  get offsetHeight() { return this.isConnected ? this.rows.length * 100 : 0; }
  get scrollHeight() { return this.rows.length * 100; }
  get scrollTop() { return this.at || 0; }
  set scrollTop(v) { this.at = Math.max(0, Math.min(v, this.scrollHeight - this.clientHeight)); }
  getBoundingClientRect() {
    const { root } = this;
    if (this === root) return { top: 0, bottom: this.clientHeight };
    const top = root.rows.indexOf(this.rows[0]) * 100 - root.scrollTop;
    return { top, bottom: top + this.rows.length * 100 };
  }
  getClientRects() { return [1]; }
  /** The first message in view stays where it is, unless the view is at the very top. */
  keepStill(fn) {
    const { rows, scrollTop } = this;
    const seen = scrollTop > 0 && rows.find((el, i) => !el.is('.jsonl-earlier') && (i + 1) * 100 > scrollTop);
    fn();
    const at = this.rows.indexOf(seen);
    if (seen && at >= 0) this.scrollTop += (at - rows.indexOf(seen)) * 100;
  }
}

/**
 * The viewer on a transcript given as pages of entries, oldest page first. agents: { key: pages }. parts: other sessions, { id: pages }.
 * bytes: how large a page counts; with a MB and more what is between a place and the end is far. left: the message it was left at.
 */
function viewer(pages, { height = 300, bytes = 1, left, agents = {}, list = [], page = {}, parts = {}, sessions = [] } = {}) {
  const body = Object.assign(new El(), { isBody: true, clientHeight: height });
  const asked = [];
  const gate = { wait: null };
  const find = { waits: false, calls: [] };
  const names = ['placeholder', 'terminalArea', 'jsonlViewer', 'jsonlViewerTitle', 'jsonlViewerSessionId', 'projectViewer'];
  const els = Object.fromEntries(names.map((n) => [n, new El()]));
  const header = new El();
  header.append(els.jsonlViewerTitle);
  const byId = { 'jsonl-viewer-title': els.jsonlViewerTitle, 'jsonl-viewer': els.jsonlViewer, 'jsonl-viewer-body': body, terminals: new El() };
  const timers = [];
  const heard = {}; // what the document listens to
  let clock = 0;
  // `start` of a page is its number: the page before it ends there.
  const answer = async (from, id, before) => {
    asked.push([id, before]);
    if (gate.wait) await gate.wait;
    const n = (before === undefined ? from.length : before / bytes) - 1;
    const page = from[n];
    if (page instanceof Error) return { error: page.message };
    return { entries: page, start: n * bytes };
  };
  // Like main: up to the message that is wanted, and from there on page by page.
  const answerPlace = async (id, place) => {
    const n = place.first ? 0 : pages.findIndex((page) => Array.isArray(page) && page.some((entry) => entry.uuid === place.uuid));
    if (n === -1 || n === pages.length - 1) return { ...await answer(pages, id), missing: n === -1 };
    asked.push([id, { ...place }]);
    const at = place.first ? 0 : pages[n].findIndex((entry) => entry.uuid === place.uuid);
    return { entries: pages[n].slice(0, at + 1), start: n * bytes, end: n * bytes + at + 1, upTo: pages.length * bytes };
  };
  const answerOn = async (id, from) => {
    asked.push([id, 'on', from]);
    if (gate.on) await gate.on;
    const n = Math.floor(from / bytes), page = pages[n];
    if (page instanceof Error) return { error: page.message };
    return { entries: page.slice(from - n * bytes), end: (n + 1) * bytes, more: n + 1 < pages.length };
  };
  const context = vm.createContext({
    window: {
      api: {
        readSessionJsonl: (id, before) => answer(parts[id] || pages, id, before),
        readSessionPlace: answerPlace, readSessionOn: answerOn,
        listSessionAgents: async (id) => (parts[id] ? [] : list),
        readSessionAgent: (id, key, before) => answer(agents[key], key, before),
      },
      SessionChains: { whenText: () => 'day one' },
      ...page,
    },
    sessionMap: new Map(sessions.map((one) => [one.sessionId, one])), cleanDisplayName: (name) => name, SessionChains: require('../test-support/no-session-chains'),
    document: { createElement: () => new El(), addEventListener: (type, fn) => { (heard[type] ||= []).push(fn); }, getElementById: (id) => byId[id] || new El(), querySelectorAll: () => [] },
    MutationObserver: class { observe() {} },
    // Every look at the clock takes 4 ms, so a page is written in slices.
    performance: { now: () => (clock += 4) },
    setTimeout: (fn) => { timers.push(fn); }, clearTimeout() {}, requestAnimationFrame: (fn) => { timers.push(fn); },
    activeSessionId: null, console,
    historyFind: {
      reset() { find.waits = false; find.calls.push('reset'); }, needs: () => find.waits, again() { find.calls.push('again'); }, grown() {},
      // What the real one does: with a text in its bar it has the rest loaded.
      openAt(at) { find.waits = true; find.calls.push(['openAt', at, body.rows.length]); vm.runInContext('historyPage', context).readOn(); },
    },
    historySeek: { reset() {}, needs: () => false },
    HistoryMarks: { load: async () => () => {}, dress() {}, needs: () => false },
    HistoryLeft: { reset() {}, needs: () => false, scrolled() {}, goBack() {}, uuidOf: () => left },
    historyJump: { needs: () => false, written() {} }, closeHistoryPanels() {},
    ...require('../public/plain-words'), hideAllViewers() {}, escapeHtml: (t) => String(t), localImageUrl: () => null, renderMarkdownSafe: (t) => String(t),
    ...els, jsonlViewerBody: body,
  });
  for (const script of FILES) script.runInContext(context);
  const settled = async () => {
    do {
      while (timers.length) timers.shift()();
      await new Promise((resolve) => setImmediate(resolve));
    } while (timers.length);
  };
  return {
    context, body, asked, gate, pages, settled, find, title: els.jsonlViewerTitle, els, back: header.children[0],
    page: () => vm.runInContext('historyPage', context),
    step: (el) => context.historyStepText(vm.runInContext('historyFacts', context).get(el) || {}),
    open: (id) => context.showJsonlViewer({ sessionId: id }),
    key: (key, more) => heard.keydown.forEach((fn) => fn({ key, target: { matches: (selector) => selector === '.xterm-helper-textarea' }, ...more })),
    show: async (id = 's', at) => { await context.showJsonlViewer(sessions.find((one) => one.sessionId === id) || { sessionId: id }, at); await settled(); },
    press: async (button) => { await button.on.click(); await settled(); },
    render: (entry) => context.renderJsonlEntry(entry, context.historyResults([entry])),
    scroll: async (top) => { body.scrollTop = top; body.onscroll(); await settled(); },
    items: () => body.rows,
    shown: () => body.rows.map((c) => c.textContent.trim()),
  };
}

const user = (text) => ({ type: 'user', message: { content: text } });
const many = (name, n) => Array.from({ length: n }, (_, i) => user(`${name}${i}`));
const call = (id) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'run ' + id } }] } });
const result = (id) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'output ' + id }] } });

test('the messages take the place of the page of a project', async () => {
  const v = viewer([many('a', 3)]);
  v.els.projectViewer.style.display = 'flex';
  await v.show();
  assert.deepEqual([v.els.projectViewer, v.els.jsonlViewer].map((el) => el.style.display), ['none', 'flex']);
});

test('who goes on typing in a session while the messages are read keeps the keyboard, and they do not come', async () => {
  for (const [key, more, comes] of [['w', {}, false], ['w', { target: { matches: () => false } }, true], ['X', { ctrlKey: true }, true], ['Shift', {}, true]]) {
    const v = viewer([many('a', 3)]);
    let go;
    v.gate.wait = new Promise((resolve) => { go = resolve; });
    const opened = v.open('s');
    v.key(key, more);
    go();
    await opened;
    assert.equal(v.els.jsonlViewer.style.display === 'flex', comes, `${key} ${JSON.stringify(Object.keys(more))}`);
  }
});

test('the last page is shown first, at its end; earlier pages come while the reader is within a screen of the top', async () => {
  const v = viewer([many('a', 3), many('b', 8), many('c', 8)]);
  await v.show();
  assert.deepEqual(v.asked, [['s', undefined]]);
  assert.equal(v.body.scrollTop, 900 - 300);
  assert.equal(v.shown()[0], 'Go to the first message');
  await v.scroll(400);
  assert.equal(v.asked.length, 1);

  const seen = v.items()[2];
  await v.scroll(200);
  assert.deepEqual(v.asked.slice(1), [['s', 2]], 'one page is enough');
  assert.equal(v.items().indexOf(seen) * 100 - v.body.scrollTop, 0, 'what the reader looks at stays where it is');

  await v.scroll(0);
  assert.deepEqual(v.shown(), [...many('a', 3), ...many('b', 8), ...many('c', 8)].map((e) => e.message.content));
  await v.scroll(0);
  assert.equal(v.asked.length, 3, 'nothing is asked for past the beginning');
});

test('pages with little to show are followed by more until the screen is full; one without any message says so', async () => {
  const noise = [{ type: 'file-history-snapshot' }, null];
  const v = viewer([many('a', 9), many('b', 9), noise, noise, many('c', 1)]);
  await v.show();
  assert.equal(v.asked.length, 4);
  assert.equal(v.shown().length, 11);
  const empty = viewer([noise, noise]);
  await empty.show();
  assert.equal(empty.body.textContent, 'This session has no messages yet.');
});

test('a tool result whose call is on the page before moves under the call', async () => {
  const v = viewer([[...many('a', 9), call('t1'), call('t2'), result('t2')], [result('t1'), result('gone'), ...many('b', 9)]]);
  await v.show();
  assert.match(v.shown()[1], /^Tool result \(1 line, 9 characters\) output t1$/);
  await v.scroll(0);
  const text = v.shown();
  assert.match(text[9], /run t1.*output t1/);
  assert.match(text[10], /run t2.*output t2/);
  assert.equal(text.filter((s) => s.includes('output t1')).length, 1);
  assert.equal(text.filter((s) => s.includes('output gone')).length, 1, 'a result without a call stays');
});

test('a local command cut by the page edge is one command', async () => {
  const v = viewer([[...many('a', 9), user('<bash-input>ls</bash-input>')], [user('<bash-stdout>files</bash-stdout>'), ...many('b', 9)]]);
  await v.show();
  assert.ok(!v.shown().some((s) => s.includes('files')), 'its output waits for the page the command is on');
  await v.scroll(0);
  assert.match(v.shown()[9], /Bash.*local.*ls +files/);
  assert.equal(v.shown().length, 19);
});

test('"Go to the first message" loads everything and shows the top', async () => {
  const v = viewer([many('a', 9), many('b', 9), many('c', 9), many('d', 9)]);
  await v.show();
  const button = v.body.querySelector('.jsonl-earlier-start');
  button.onclick();
  assert.deepEqual([button.disabled, button.textContent], [true, 'Loading earlier messages…']);
  while (v.body.querySelector('.jsonl-earlier')) await v.settled();
  assert.deepEqual([v.body.scrollTop, v.shown().length, v.shown()[0]], [0, 36, 'a0']);
});

test('a page that cannot be read says why and leaves the messages', async () => {
  const v = viewer([new Error('file is gone'), many('b', 9)]);
  await v.show();
  await v.scroll(0);
  assert.equal(v.shown()[0], 'Earlier messages could not be loaded. file is gone');
  assert.match(v.body.querySelector('.jsonl-earlier').className, / failed$/, 'it does not stay over the messages');
  assert.equal(v.shown().length, 10);
  const none = viewer([new Error('file is gone')]);
  await none.show();
  assert.equal(none.body.textContent, 'The messages could not be read: file is gone');
});

test('the answer for a session that was left does not touch the one now shown', async () => {
  const v = viewer([many('a', 9), many('b', 9)]);
  await v.show('one');
  let open;
  v.gate.wait = new Promise((resolve) => { open = resolve; });
  await v.scroll(0);
  const next = v.open('two');
  v.gate.wait = null;
  open();
  await next;
  await v.settled();
  assert.deepEqual(v.shown().slice(1), many('b', 9).map((e) => e.message.content));
  assert.deepEqual(v.asked.map(([id]) => id), ['one', 'one', 'two']);

  v.body.clientHeight = 0;
  await v.scroll(0);
  assert.equal(v.asked.length, 3, 'nothing is loaded while another view is shown');
});

test('messages that do not fill the view keep the newest one in sight as earlier ones come', async () => {
  const v = viewer([many('a', 20), many('b', 1), many('c', 1)]);
  await v.show();
  assert.equal(v.items()[(v.body.scrollTop + 300) / 100 - 1].textContent.trim(), 'c0');
});

test('a search that waits loads all of it, and a reader who scrolled up keeps his place', async () => {
  const v = viewer([many('a', 9), many('b', 9), many('c', 9), many('d', 9)]);
  await v.show();
  await v.scroll(500);
  assert.equal(v.asked.length, 1);
  assert.equal(v.page().loading, true, 'the search says that it is still loading');
  const seen = v.items()[5];
  let done = 0;
  v.page().whenDone(() => done++);
  v.find.waits = true;
  v.page().readOn();
  await v.settled();
  assert.deepEqual([v.asked.length, done, v.page().loading], [4, 1, false]);
  assert.deepEqual(v.shown().length, 36);
  assert.equal(v.items().indexOf(seen) * 100, v.body.scrollTop);
});

test('a search over a page that cannot be read ends, and the page says what is missing', async () => {
  const v = viewer([new Error('file is gone'), [user('<bash-stdout>files</bash-stdout>'), ...many('b', 9)]]);
  await v.show();
  let done = 0;
  v.page().whenDone(() => done++);
  v.find.waits = true;
  v.page().readOn();
  await v.settled();
  assert.deepEqual([done, v.page().loading, v.page().failed], [1, false, 'file is gone']);
  assert.ok(v.shown()[1].includes('files'), 'what waited for that page is shown');
});

test('the conversation of an agent comes in pages too, and Back goes to the place the reader left', async () => {
  const list = [{ key: 'agent-x', agentId: 'x', run: null, type: 'Explore', description: '', phase: '', toolUseId: '' }];
  const started = { ...result('t1'), toolUseResult: { agentId: 'x' } };
  // The call is on one page, and the result that says which agent it was on the next.
  const v = viewer([many('a', 9), [...many('b', 9), call('t1')], [started, ...many('c', 9)]],
    { list, agents: { 'agent-x': [many('p', 9), many('q', 9)] } });
  await v.show();
  await v.scroll(200);
  assert.deepEqual(v.asked.length, 2);
  const link = v.body.querySelector('.jsonl-agent-link');
  const seen = v.items()[Math.floor(v.body.scrollTop / 100)];
  link.on.click();
  await v.settled();
  assert.equal(v.title.textContent, 'Explore');
  assert.deepEqual(v.asked.slice(2), [['agent-x', undefined]]);
  assert.deepEqual(v.shown().slice(1), many('q', 9).map((e) => e.message.content));
  await v.scroll(0);
  assert.deepEqual(v.shown(), [...many('p', 9), ...many('q', 9)].map((e) => e.message.content));

  v.back.on.click();
  await v.settled();
  assert.equal(v.items()[Math.floor(v.body.scrollTop / 100)], seen);
  assert.deepEqual(v.asked.length, 4);
  await v.scroll(0);
  assert.equal(v.shown()[0], 'a0');
  assert.deepEqual(v.asked.at(-1), ['s', 1], 'the session is read on, not the agent');
});

test('opened at a search result: the bar gets it once the page is written, and the whole transcript comes, in order', async () => {
  const at = { uuid: 'u1', find: 'a1' };
  const v = viewer([many('a', 9), many('b', 9), many('c', 9)]);
  await v.show('s', at);
  assert.equal(v.find.calls[0], 'reset');
  assert.equal(v.find.calls.length, 2);
  assert.equal(v.find.calls[1][1], at);
  assert.ok(v.find.calls[1][2] > 1, 'there are messages by then');
  assert.deepEqual(v.asked, [['s', undefined], ['s', 2], ['s', 1]]);
  assert.deepEqual(v.shown(), [...many('a', 9), ...many('b', 9), ...many('c', 9)].map((e) => e.message.content));
  assert.equal(v.page().loading, false);
});

test('opened without a search result, or when the transcript cannot be read, there is no bar', async () => {
  const v = viewer([many('a', 9)]);
  await v.show();
  assert.deepEqual(v.find.calls, ['reset']);
  const broken = viewer([new Error('no such file')]);
  await broken.show('s', { uuid: 'u', find: 'x' });
  assert.deepEqual(broken.find.calls, ['reset']);
  assert.match(broken.body.textContent, /no such file/);
});

test('a message carries its uuid, so that a search result can name it', () => {
  const v = viewer([[]]);
  assert.equal(v.render({ ...user('hi'), uuid: 'u1' }).dataset.uuid, 'u1');
  assert.equal('uuid' in v.render(user('hi')).dataset, false);
});

test('a new day has a line in front of its first message, over the edge of a page too, and a step says how long it took', async () => {
  const on = (day, second, entry) => ({ ...entry, timestamp: new Date(2026, 0, day, 12, 0, second).toISOString() });
  const says = (text, usage) => ({ type: 'assistant', message: { id: text, content: [{ type: 'text', text }], usage } });
  const v = viewer([
    [on(1, 0, user('first')), on(1, 5, says('answer', { output_tokens: 7 }))],
    [on(2, 0, user('second')), on(2, 1, call('t1')), on(2, 9, result('t1')), on(2, 20, says('done')), on(4, 0, user('third'))],
  ]);
  await v.show();
  await v.scroll(0);
  const days = v.body.querySelectorAll('.jsonl-day');
  const after = (el) => { const list = v.items(); return list[list.indexOf(el) + 1].textContent; };
  assert.deepEqual(days.map((el) => /(\d+), 2026/.exec(el.textContent)?.[1] ?? el.textContent), ['1', '2', '4']);
  assert.deepEqual(days.map((el) => /first|second|third/.exec(after(el))[0]), ['first', 'second', 'third']);
  const entry = (text) => v.items().find((el) => el.textContent.includes(text));
  assert.equal(v.step(entry('answer')), 'Took 5.0 s \u00b7 7 tokens out, 0 in');
  assert.equal(v.step(entry('run t1')), 'Took 8.0 s', 'from the call to its result');
  assert.equal(v.step(entry('done')), 'Took 11 s', 'from the result to the answer');
  assert.equal(v.step(entry('second')), '', 'the time the user took says nothing');
  assert.equal(v.items().length, 5 + 1 + 3, 'a result under its call leaves no row with only a time');
});

test('each message says whose it is, for who does not see its side: the user, Claude, or a text nobody typed', async () => {
  const v = viewer([[user('hello'), { ...user('a skill'), isMeta: true }, { type: 'assistant', message: { content: [{ type: 'text', text: 'good day' }] } },
    result('t9'), { ...user('the task of an agent'), isSidechain: true }]]);
  await v.show();
  assert.deepEqual(v.items().filter((el) => el.role === 'article').map((el) => el.ariaLabel), ['You', 'To Claude', 'Claude', 'Claude', 'To Claude']);
});

test('links and code are looked for in every slice, once, before it is shown; another session starts anew', async () => {
  const seen = { slices: [], headings: [], added: [], cleared: 0 };
  const texts = (el) => el.children.map((c) => c.textContent.trim());
  const v = viewer([many('a', 9), many('b', 9)], { page: {
    decorateRendered: (slice) => { assert.equal(slice.isConnected, false); seen.slices.push(...texts(slice)); },
    FileRefs: {
      markHeadings: (el) => seen.headings.push(el.textContent.trim()),
      attach: () => ({ add: (slice) => seen.added.push(...texts(slice)), clear: () => { seen.cleared++; } }),
    },
  } });
  await v.show();
  await v.scroll(0);
  const all = [...many('a', 9), ...many('b', 9)].map((e) => e.message.content);
  for (const which of ['slices', 'headings', 'added']) assert.deepEqual([...seen[which]].sort(), all, which);
  assert.equal(seen.cleared, 0);
  await v.show('other');
  assert.equal(seen.cleared, 1);
});

/** Three parts of one piece of work: c goes on from b, and that from a. */
const PARTS = [
  { sessionId: 'a', name: 'Lamp' }, { sessionId: 'b', summary: 'more', goesOn: { id: 'a', kind: 'clear', gap: true } },
  { sessionId: 'c', goesOn: { id: 'b', kind: 'handoff', gap: false } },
];
const lineOf = (v) => v.body.querySelectorAll('.jsonl-part');

test('at the beginning of a part stands which session it goes on from; Show puts that one above it, and what is in view stays', async () => {
  const v = viewer([many('c', 4), many('d', 6)], { sessions: PARTS, parts: { a: [many('x', 5)], b: [many('m', 7), many('n', 6)] } });
  await v.show('c');
  assert.equal(lineOf(v).length, 0, 'the beginning is not there yet');
  await v.scroll(0);
  assert.match(v.shown()[0], /^Goes on from \u201cmore\u201d, day one Show$/);
  assert.deepEqual([lineOf(v)[0].role, lineOf(v)[0].ariaLabel], ['group', 'Goes on from \u201cmore\u201d, day one'], 'it gets the keyboard when its button goes');
  assert.equal(v.asked.some(([id]) => id !== 'c'), false, 'nothing of it is read before it is wanted');

  const [line] = lineOf(v);
  v.body.scrollTop = 50;
  const before = line.getBoundingClientRect().top;
  await v.press(line.children[1]);
  assert.equal(line.getBoundingClientRect().top, before, 'no jump');
  assert.equal(line.children.length, 1, 'the line stays as the border, without its button');
  const shown = v.shown();
  assert.deepEqual(shown.slice(shown.indexOf('n5')), ['n5', line.textContent.trim(), 'c0', 'c1', 'c2', 'c3', 'd0', 'd1', 'd2', 'd3', 'd4', 'd5']);
  assert.deepEqual([...v.page().parts], ['b']);
  assert.ok(v.find.calls.includes('again'), 'a search that is open goes over it too');

  // Its own beginning leads on to the first part, over one that is gone.
  await v.scroll(0);
  assert.match(v.shown()[0], /^Goes on from \u201cLamp\u201d, day one \(a part in between is not listed\) Show$/);
  await v.press(lineOf(v)[0].children[1]);
  await v.scroll(0);
  assert.deepEqual(v.shown().slice(0, 5), ['x0', 'x1', 'x2', 'x3', 'x4']);
  assert.equal(lineOf(v).length, 2);
  assert.equal(v.shown().length, 5 + 1 + 13 + 1 + 10);
});

test('a part that cannot be read says so and can be tried again; one with no earlier part has no line', async () => {
  const parts = { b: [new Error('it is locked')] };
  const v = viewer([many('c', 2)], { sessions: PARTS, parts });
  await v.show('c');
  const button = lineOf(v)[0].children[1];
  await v.press(button);
  assert.deepEqual([button.textContent, button.disabled, lineOf(v).length], ['Try again', false, 1]);
  parts.b = [many('m', 3)];
  await v.press(button);
  assert.equal(v.shown().filter((text) => /^m\d$/.test(text)).length, 3);

  const alone = viewer([many('x', 2)], { sessions: PARTS });
  await alone.show('a');
  assert.equal(lineOf(alone).length, 0);
  // The one it goes on from is not in the list any more.
  const gone = viewer([many('x', 2)], { sessions: [PARTS[1]] });
  await gone.show('b');
  assert.equal(lineOf(gone).length, 0);
});

test('a part without any message still leads to the one before it', async () => {
  const v = viewer([[]], { sessions: PARTS, parts: { b: [many('m', 2)] } });
  await v.show('c');
  await v.press(lineOf(v)[0].children[1]);
  assert.deepEqual(v.shown().filter((text) => /^m\d$/.test(text)), ['m0', 'm1']);
});

// --- A place far from the end ---

const MB = 1024 * 1024;
const named = (name, n) => many(name, n).map((entry, i) => ({ ...entry, uuid: `${name}${i}` }));
const texts = (...pages) => pages.flat().map((entry) => entry.message.content);
const far = () => [named('a', 9), named('b', 9), named('c', 9), named('d', 9), named('e', 9)];

test('"Go to the first message" of a long conversation reads the beginning and nothing in between', async () => {
  const pages = far();
  const v = viewer(pages, { bytes: MB });
  await v.show();
  v.body.querySelector('.jsonl-earlier-start').onclick();
  await v.settled();
  assert.deepEqual(v.asked, [['s', undefined], ['s', { first: true }], ['s', 'on', 1]]);
  assert.deepEqual([v.body.scrollTop, v.shown()[0], v.page().behind, v.page().loading], [0, 'a0', true, true]);
  assert.equal(v.body.querySelector('.jsonl-later').textContent, 'Loading later messages\u2026', 'it says so where the reader would wait');

  const seen = v.items()[7];
  await v.scroll(600);
  assert.deepEqual(v.asked.at(-1), ['s', 'on', MB], 'what follows comes with the reader');
  assert.equal(v.items().indexOf(seen) * 100 - v.body.scrollTop, 100, 'below, so that nothing moves');
});

test('when all is wanted what is above and below a place comes, in order, and then it is complete', async () => {
  const pages = far();
  const v = viewer(pages, { bytes: MB, left: 'c4' });
  await v.show();
  assert.deepEqual(v.asked[0], ['s', { uuid: 'c4' }], 'left there, it opens there');
  assert.ok(v.shown().includes('c4') && !v.shown().includes('e8'));
  let done = 0;
  v.page().whenDone(() => done++);
  v.find.waits = true;
  v.page().readOn();
  await v.settled();
  assert.deepEqual(v.shown(), texts(...pages));
  assert.deepEqual([done, v.page().loading, v.page().behind], [1, false, false]);
  assert.equal(new Set(v.asked.map(String)).size, v.asked.length, 'nothing is read twice');
});

test('later messages that cannot be read are said to be missing, and nobody waits for them', async () => {
  const v = viewer([named('a', 9), new Error('file is gone'), named('c', 9), named('d', 9)], { bytes: MB });
  await v.show();
  v.body.querySelector('.jsonl-earlier-start').onclick();
  await v.settled();
  await v.scroll(600);
  assert.equal(v.shown().at(-1), 'Later messages could not be loaded. file is gone');
  assert.equal(v.page().loading, false);
});

test('over the edge of a part below: a result goes under its call, a new day has its line, a step its time', async () => {
  const on = (day, second, entry) => ({ ...entry, timestamp: new Date(2026, 0, day, 12, 0, second).toISOString() });
  const says = (text) => ({ type: 'assistant', message: { id: text, content: [{ type: 'text', text }] } });
  const pages = [[on(1, 0, { ...user('first'), uuid: 'u' }), on(1, 3, call('t1'))], [on(1, 9, result('t1')), on(1, 12, user('next'))], [on(1, 14, says('done')), on(2, 0, user('second'))], many('z', 9)];
  const v = viewer(pages, { bytes: MB, left: 'u' });
  await v.show();
  v.find.waits = true;
  v.page().readOn();
  await v.settled();
  const text = v.shown();
  assert.match(text[2], /run t1.*output t1/);
  assert.equal(text.filter((s) => s.includes('output t1')).length, 1);
  const days = v.body.querySelectorAll('.jsonl-day');
  assert.deepEqual(days.map((el) => /(\d+), 2026/.exec(el.textContent)?.[1]), ['1', '2']);
  assert.match(v.items()[v.items().indexOf(days[1]) + 1].textContent, /second/);
  assert.equal(v.step(v.items().find((el) => el.textContent.includes('done'))), 'Took 2.0 s');
});

test('a very long output is put on the page in pieces that end with a line, and is the same text', () => {
  const context = vm.createContext({ document: { createElement: () => new El(), getElementById: () => new El(), addEventListener() {} } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'history-read.js'), 'utf8'), context);
  const fill = (text) => { const pre = new El(); assert.equal(context.historyFill(pre, text), text); return pre.children.map((el) => el.textContent); };
  const lines = Array.from({ length: 9000 }, (_, i) => `line ${i}`).join('\n');
  const pieces = fill(lines);
  assert.ok(pieces.length > 3 && pieces.every((piece) => piece.length <= 20000));
  assert.ok(pieces[0].length <= 4000, 'the first one is what is seen folded');
  assert.equal(pieces.join(''), lines);
  assert.ok(pieces.slice(0, -1).every((piece) => piece.endsWith('\n')));
  const emoji = '\ud83d\ude00'.repeat(30001);
  assert.equal(fill(`x${emoji}`).join(''), `x${emoji}`);
  assert.ok(fill(`x${emoji}`).every((piece) => piece.isWellFormed()), 'no character is cut in two');
  assert.deepEqual(fill('short\n'.repeat(100)), [], 'a short one is one text, as ever');
});

test('a place that comes after the reader has gone to another conversation leaves that one as it is', async () => {
  const pages = far();
  const v = viewer(pages, { bytes: MB, parts: { other: [named('o', 9)] } });
  await v.show();
  let go;
  v.body.querySelector('.jsonl-earlier-start').onclick();
  v.gate.on = new Promise((resolve) => { go = resolve; });
  await new Promise((resolve) => setImmediate(resolve));
  await v.show('other');
  const at = v.body.scrollTop;
  assert.ok(at > 0);
  go();
  await v.settled();
  assert.deepEqual([v.body.scrollTop, v.shown()[0]], [at, 'o0']);
});

test('a line of 20 MB, as of a picture, is cut into pieces without going over it again and again', () => {
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'history-read.js'), 'utf8'), context);
  const from = process.hrtime.bigint();
  assert.equal(context.historyPieces('x'.repeat(20 * MB)).length, Math.ceil(20 * MB / 20000));
  assert.ok(Number(process.hrtime.bigint() - from) / 1e6 < 500);
});

// --- What is read in parts is what is read at once ---

const at = (ms, entry) => ({ ...entry, timestamp: new Date(ms).toISOString() });
const DAY = 86400000, NOON = new Date(2026, 0, 5, 12).getTime();
const say = (id, text, usage) => ({ type: 'assistant', message: { id, content: [{ type: 'text', text }], ...(usage && { usage }) } });
/** What the reader sees and can ask for: the text of each row, and what its step took. */
const picture = (v) => v.items().map((el) => [el.textContent.trim().replace(/\s+/g, ' '), el.className, v.step(el) || ''].join(' | '));
const readAll = async (v) => { v.find.waits = true; v.page().readOn(); await v.settled(); assert.equal(v.page().loading, false); };
/** pages, opened at the message with this uuid and then read to both ends, against the same entries as one page. */
async function same(pages, left, options = {}) {
  const parts = viewer(pages, { bytes: MB, left, ...options }), whole = viewer([pages.flat()], options);
  for (const v of [parts, whole]) {
    await v.show();
    await readAll(v);
  }
  assert.deepEqual(picture(parts), picture(whole));
  return parts;
}

test('a result below a place whose call is further up goes to its call once that is read, with its time', async () => {
  const pages = [[at(NOON, call('t1')), at(NOON + 1000, user('a'))], named('x', 9), [at(NOON + 5000, { ...user('here'), uuid: 'here' })], [at(NOON + 9000, result('t1')), at(NOON + 9500, user('b'))], named('y', 9), named('z', 9)];
  const v = await same(pages, 'here');
  assert.equal(v.shown().filter((text) => text.includes('output t1')).length, 1);
  assert.equal(v.step(v.items().find((el) => el.textContent.includes('run t1'))), 'Took 9.0 s');
});

test('a result that comes a part later gives its call the time and the link to the agent', async () => {
  const list = [{ key: 'agent-x', agentId: 'x', run: null, type: 'Explore', description: '', phase: '', toolUseId: '' }];
  const pages = [[at(NOON, { ...call('t1'), uuid: 'here' })], [at(NOON + 4000, { ...result('t1'), toolUseResult: { agentId: 'x' } })], named('y', 9), named('z', 9)];
  const v = await same(pages, 'here', { list });
  assert.equal(v.body.querySelectorAll('.jsonl-agent-link').length, 1);
});

test('the entries of one answer over an edge have its last count, and a step begins with a message, not with a note between', async () => {
  const pages = [[at(NOON, { ...user('q'), uuid: 'q' }), at(NOON + 1000, { ...say('m', 'one', { output_tokens: 1 }), uuid: 'here' })],
    [at(NOON + 2000, say('m', 'two', { output_tokens: 20 })), at(NOON + 3000, { type: 'progress', data: { type: 'bash_progress', output: 'x' } })], [at(NOON + 4000, say('n', 'three', { output_tokens: 5 }))], named('z', 9)];
  const v = await same(pages, 'here');
  assert.match(v.step(v.items().find((el) => el.textContent.includes('one'))), /20 tokens out/);
});

test('a local command cut by the lower edge of a part is one command, also when its first line stands apart', async () => {
  const command = [user('<local-command-caveat>x</local-command-caveat>'), user('<bash-input>ls</bash-input>'), user('<bash-stdout>files</bash-stdout>')].map((e, i) => at(NOON + i, { ...e, uuid: `c${i}` }));
  for (const cut of [1, 2]) {
    const pages = [[...named('a', 3), ...command.slice(0, cut)], [...command.slice(cut), ...named('b', 3)], named('y', 9), named('z', 9)];
    for (const left of ['a2', `c${cut - 1}`]) await same(pages, left);
  }
});

test('a new day has its line over an edge also when what begins it shows nothing or has no time', async () => {
  const hidden = { type: 'progress', data: { type: 'hook' } }, title = { type: 'custom-title', customTitle: 'New' };
  const pages = [[at(NOON, { ...user('a'), uuid: 'here' }), title], [at(NOON + DAY, hidden)], [title, at(NOON + DAY, user('b'))], named('y', 9), named('z', 9)];
  const v = await same(pages, 'here');
  assert.equal(v.body.querySelectorAll('.jsonl-day').length, 2);
});

test('a beginning that shows nothing is no conversation without messages', async () => {
  const pages = [[{ type: 'file-history-snapshot' }], [at(NOON, user('a'))], named('y', 9), named('z', 9)];
  const v = viewer(pages, { bytes: MB });
  await v.show();
  v.body.querySelector('.jsonl-earlier-start').onclick();
  await v.settled();
  await readAll(v);
  const whole = viewer([pages.flat()]);
  await whole.show();
  assert.deepEqual(v.shown(), whole.shown());
});

test('a first part below that has little to show is followed by the next one, without a turn of the wheel', async () => {
  const v = viewer([[user('a')], [{ type: 'file-history-snapshot' }], named('b', 9), named('y', 9), named('z', 9)], { bytes: MB });
  await v.show();
  v.body.querySelector('.jsonl-earlier-start').onclick();
  await v.settled();
  assert.ok(v.shown().includes('b8'), v.shown().join());
});

test('of two places that are looked for at once the later one is shown', async () => {
  const v = viewer(far(), { bytes: MB });
  await v.show();
  let go;
  v.gate.wait = null;
  const { readSessionPlace } = v.context.window.api;
  v.context.window.api.readSessionPlace = async (id, place) => { if (place.uuid === 'a3') await new Promise((resolve) => { go = resolve; }); return readSessionPlace(id, place); };
  const page = v.page();
  const first = v.context.showHistoryPlace(page, { uuid: 'b3' }), second = v.context.showHistoryPlace(page, { uuid: 'a3' });
  assert.equal(await first, false);
  go();
  assert.equal(await second, true);
  await v.settled();
  assert.ok(v.shown().includes('a3'));
});

test('pages of a random conversation, opened anywhere, are the conversation', async () => {
  let seed = 7;
  const next = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor((seed / 2 ** 32) * n); };
  for (let round = 0; round < 60; round++) {
    let ms = NOON, n = 0;
    const entries = [], due = [];
    const add = (entry) => { ms += next(12) ? next(9000) : DAY / 2; entries.push(at(ms, { ...entry, uuid: `${round}-${n++}` })); };
    while (entries.length < 70) {
      const kind = next(9);
      if (kind < 2) add(user(`words ${n}`));
      else if (kind < 4) for (let i = next(3), id = `m${n}`; i >= 0; i--) add(say(id, `answer ${n}`, { output_tokens: n + 1 }));
      else if (kind < 7) { const id = `t${n}`; add(call(id)); if (next(8)) due.push([entries.length + (next(3) ? 0 : next(30)), id]); }
      else if (kind < 8) for (const text of ['<local-command-caveat>x</local-command-caveat>', `<bash-input>do ${n}</bash-input>`, `<bash-stdout>out ${n}</bash-stdout>`]) add(user(text));
      else add([{ type: 'progress', data: { type: 'hook' } }, { type: 'system', subtype: 'turn_duration', durationMs: 5 }, { type: 'file-history-snapshot' }][next(3)]);
      for (const [when, id] of due.splice(0)) if (when <= entries.length) add(result(id)); else due.push([when, id]);
    }
    const pages = [];
    for (let from = 0; from < entries.length;) { const to = from + 1 + next(12); pages.push(entries.slice(from, to)); from = to; }
    await same(pages, `${round}-${next(entries.length)}`);
  }
});
