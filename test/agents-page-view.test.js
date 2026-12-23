'use strict';
// The Agents page itself (public/agents-page.js) on a page faked just far enough: when it asks
// and tells main, and what its rows do. How it looks and that it is wired: scripts/smoke/agents-page.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'public', 'agents-page.js'), 'utf8');

class El {
  constructor(cls = '', text = '') {
    Object.assign(this, { cls, own: text, children: [], parent: null, dataset: {}, attributes: {}, listeners: {}, hidden: false, scrollTop: 0, value: '' });
    this.style = { setProperty() {} };
    this.classList = { contains: (name) => this.names.has(name), add: (name) => this.names.add(name), remove: (name) => this.names.delete(name), toggle: (name, is) => this.names[is ? 'add' : 'delete'](name) };
    this.names = new Set(cls.split(' '));
  }
  get textContent() { return this.own + this.children.map((c) => c.textContent).join(''); }
  set textContent(text) { this.own = String(text); this.children = []; }
  append(...els) { for (const el of els) { el.parent = this; this.children.push(el); } }
  prepend(...els) { this.append(...els); }
  after(...els) { this.append(...els); }
  replaceChildren(...els) { this.children = []; this.append(...els); }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  fire(type, e = {}) { return this.listeners[type]?.({ target: this, preventDefault() {}, stopPropagation() {}, ...e }); }
  contains(el) { for (let at = el; at; at = at.parent) if (at === this) return true; return false; }
  all() { return [this, ...this.children.flatMap((c) => c.all())]; }
  querySelectorAll(selector) { return this.all().filter((el) => el.names.has(selector.slice(1))); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  scrollIntoView() {}
  focus() { this.focused = true; }
}

function boot(agents = []) {
  const h = { asked: [], told: [], chosen: [], agents, screen: 'terminal', timers: new Map(), onDocument: {} };
  const byId = new Map(), el = (id) => byId.get(id) || byId.set(id, new El()).get(id);
  let ids = 0;
  const viewer = el('jsonl-viewer');
  viewer.style.display = 'none';
  h.document = { hidden: false, activeElement: null, getElementById: el, addEventListener: (type, fn) => { h.onDocument[type] = fn; } };
  h.answer = () => ({ agents: h.agents, runs: h.runs || {}, aliveSince: 0 });
  const context = vm.createContext({
    console, document: h.document, jsonlViewer: viewer, jsonlViewerBody: new El(), jsonlViewerTitle: new El(), jsonlViewerSessionId: new El(),
    window: {
      AgentsModel: require('../public/agents-model'),
      api: {
        agentsPageOpen: async (id) => { h.asked.push(id); await h.slow; return h.answer(); },
        agentsPageLeave: async (state) => { h.told.push(state); },
        agentsPageFind: async () => h.found, agentsPageTexts: async () => ({ task: 'T', answer: h.said }), agentsPageMore: async () => ({}),
        onAgentsPageNews: (fn) => { h.news = (news) => fn('s', news); },
      },
    },
    makeEl: (tag, cls, text) => new El(cls, text), SessionChains: require('../test-support/no-session-chains'), copyText: async () => true, historySay() {},
    sessionMap: new Map([['s', { sessionId: 's', name: 'S' }]]), openSessions: new Map(), activeSessionId: 's', historySessionId: null,
    HistoryMarks: { load: async () => () => {} }, enterHistory: () => { h.screen = 'agents'; viewer.style.display = 'flex'; }, historyScreen: () => h.screen,
    historyAgents: { setList() {}, open: (agent) => { h.chosen.push(agent.key); context.window.AgentsPage.shown(agent.key); } },
    historyGrow: { more() {} }, viewHistory: { go() {} }, showQuickSwitchNote() {},
    MutationObserver: class { observe() {} },
    setTimeout: (fn, ms) => { h.timers.set(++ids, { fn, ms }); return ids; }, clearTimeout: (id) => h.timers.delete(id),
  });
  vm.runInContext(SOURCE, context);
  h.page = context.window.AgentsPage;
  h.viewer = viewer;
  h.list = viewer.children[0];
  h.rowsEl = h.list.querySelector('.ag-rows');
  h.rows = () => h.rowsEl.querySelectorAll('.ag-open').map((button) => [button.dataset.key, button.children[2].textContent.split(' ')[0]].join(' '));
  const [texts, box] = byId.get('jsonl-viewer-header').children;
  h.box = box;
  h.openAnswer = () => texts.children[1].children[0].fire('click');
  h.settle = () => new Promise(setImmediate);
  return h;
}
const NOW = Date.now();
const agent = (key, more) => ({ key, agentId: key, run: null, phase: '', toolUseId: '', name: key, type: '', model: '', startedMs: NOW - 60000, lastMs: NOW, tokens: 0, did: '', end: 'works', ended: null, parent: null, ...more });

test('a page that is given up before it is answered is closed in main', async () => {
  const h = boot([agent('a')]);
  let go;
  h.slow = new Promise((resolve) => { go = resolve; });
  const opened = h.page.open('s');
  h.page.leave(); // a message history is shown instead
  go();
  await opened;
  assert.deepEqual(h.told, ['closed']);
  assert.equal(h.page.isOpen(), false);
});

test('a page whose window is hidden while it opens is told no news', async () => {
  const h = boot([agent('a')]);
  const opened = h.page.open('s');
  h.document.hidden = true;
  h.onDocument.visibilitychange();
  await opened;
  assert.deepEqual(h.told, ['hidden']);
});

test('there is a choice of agents only while some run or have failed, and the chosen one stays', async () => {
  const shown = (h) => h.list.querySelectorAll('.ag-filter').filter((button) => !button.hidden).map((button) => button.textContent);
  const done = { end: 'answered', ended: NOW };
  const h = boot([agent('a', done), agent('b', done)]);
  await h.page.open('s');
  assert.deepEqual([shown(h), h.list.querySelector('.ag-title').textContent], [[], '2 agents']);
  h.news({ agents: [agent('c')], runs: null });
  assert.deepEqual(shown(h), ['All 3', 'Running 1']);
  h.list.querySelectorAll('.ag-filter')[1].fire('click');
  h.news({ agents: [agent('c', done)], runs: null });
  assert.deepEqual(shown(h), ['All 3', 'Running 0'], 'the way back to all is there');
  const all = h.list.querySelector('.ag-filter');
  const search = h.list.querySelector('.ag-search');
  h.document.activeElement = all;
  search.focused = false;
  all.fire('click');
  assert.deepEqual([shown(h), search.focused], [[], true], 'the keyboard is not left on a button that has gone');
});

test('no row moves from under the pointer because of news, but each says what is true', async () => {
  const h = boot([agent('a'), agent('b', { startedMs: NOW - 90000 })]);
  await h.page.open('s');
  const [, running] = h.list.querySelectorAll('.ag-filter');
  running.fire('click');
  h.rowsEl.fire('pointerenter');
  h.news({ agents: [agent('a', { end: 'answered' }), agent('c')], runs: null });
  assert.deepEqual(h.rows(), ['a Done', 'b Running']);
  h.rowsEl.fire('pointerleave');
  assert.deepEqual(h.rows(), ['c Running', 'b Running']);

  const search = h.list.querySelector('.ag-search');
  search.value = 'word';
  h.found = ['b'];
  search.fire('input');
  for (const { fn, ms } of h.timers.values()) if (ms < 1000) fn();
  await h.settle();
  assert.deepEqual(h.rows(), ['b Running'], 'what is typed counts at once');
  h.rowsEl.fire('pointerenter');
  h.found = ['b', 'c'];
  h.news({ agents: [agent('c', { did: 'word' })], runs: null });
  await h.settle();
  assert.deepEqual(h.rows(), ['b Running']);
  h.rowsEl.fire('pointerleave');
  assert.deepEqual(h.rows(), ['c Running', 'b Running']);
});

test('a window that is seen again shows what came meanwhile: the first agent, or the new answer', async () => {
  const h = boot();
  await h.page.open('s');
  const hide = (hidden) => { h.document.hidden = hidden; h.onDocument.visibilitychange(); return h.settle(); };
  await hide(true);
  h.agents = [agent('a')];
  h.said = 'First';
  await hide(false);
  assert.deepEqual(h.chosen, ['a']);
  h.openAnswer();
  await h.settle();
  assert.equal(h.box.textContent, 'First');
  await hide(true);
  h.said = 'Second';
  await hide(false);
  assert.equal(h.box.textContent, 'Second');
});

test('without an agent there is no conversation to search or export: the header would be about the session', async () => {
  const h = boot();
  const bare = () => h.viewer.names.has('no-agent');
  await h.page.open('s');
  assert.equal(bare(), true);
  h.news({ agents: [agent('a')], runs: null });
  assert.equal(bare(), false);
  h.agents = [];
  await h.page.open('s');
  h.page.leave();
  assert.equal(bare(), false, 'the message history has its header');
});

test('what the page says is true of what is left out, and of an agent that will answer no more', async () => {
  const h = boot([agent('a', { end: 'answered' }), agent('b')]);
  await h.page.open('s');
  const [, running] = h.list.querySelectorAll('.ag-filter'), search = h.list.querySelector('.ag-search');
  running.fire('click');
  search.value = 'word';
  h.found = ['a'];
  search.fire('input');
  for (const { fn, ms } of h.timers.values()) if (ms < 1000) fn();
  await h.settle();
  assert.equal(h.list.querySelector('.ag-note').textContent, 'None of those that run has these words in its name or answer.');
  h.said = '';
  h.openAnswer();
  await h.settle();
  assert.equal(h.box.textContent, 'It has given no answer.');
});

test('a row says who started its agent, for those who do not see the indent', async () => {
  const done = { end: 'answered', startedMs: NOW - 5000 };
  const h = boot([agent('Outer', done), agent('Inner', { ...done, parent: 'Outer' }), agent('Judge it', { ...done, run: 'wf_1', phase: 'Judge' })]);
  h.runs = { wf_1: { name: 'review', ended: false } };
  await h.page.open('s');
  const names = Object.fromEntries(h.rowsEl.querySelectorAll('.ag-open').map((button) => [button.dataset.key, button.attributes['aria-label']]));
  assert.deepEqual(names, { Outer: 'Outer, Done in 5s', Inner: 'Inner, Done in 5s, started by Outer', 'Judge it': 'Judge it, Done in 5s, workflow review Judge' });
});
