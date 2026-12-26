'use strict';
// The Agents page itself (public/agents-page.js) on a page faked just far enough: when it asks
// and tells main, and what its rows do. How it looks and that it is wired: scripts/smoke/agents-page.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8');
const SOURCE = read('agents-page.js'), OVERVIEW = read('agents-overview.js');

class El {
  constructor(cls = '', text = '') {
    Object.assign(this, { cls, own: text, children: [], parent: null, dataset: {}, attributes: {}, listeners: {}, hidden: false, disabled: false, scrollTop: 0, scrollHeight: 0, clientHeight: 0, value: '', wrote: 0 });
    this.style = { setProperty() {} };
    this.classList = { contains: (name) => this.names.has(name), add: (name) => this.names.add(name), remove: (name) => this.names.delete(name), toggle: (name, is) => this.names[is ? 'add' : 'delete'](name) };
    this.names = new Set(cls.split(' '));
  }
  get textContent() { return this.own + this.children.map((c) => c.textContent).join(''); }
  set textContent(text) { this.own = String(text); this.children = []; this.wrote++; }
  append(...els) { for (const el of els) { el.parent = this; this.children.push(el); } }
  prepend(...els) { this.append(...els); }
  after(...els) { this.append(...els); }
  replaceChildren(...els) { this.children = []; this.append(...els); }
  setAttribute(name, value) { this.attributes[name] = value; }
  getAttribute(name) { return this.attributes[name] ?? null; }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  fire(type, e = {}) { return this.listeners[type]?.({ target: this, preventDefault() {}, stopPropagation() {}, ...e }); }
  contains(el) { for (let at = el; at; at = at.parent) if (at === this) return true; return false; }
  all() { return [this, ...this.children.flatMap((c) => c.all())]; }
  querySelectorAll(selector) { return this.all().filter((el) => el.names.has(selector.slice(1))); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  scrollIntoView() { El.scrolledTo = this; }
  focus() { this.focused = true; El.last = this; }
}

function boot(agents = []) {
  const h = { asked: [], flows: [], about: {}, started: 0, views: 0, closed: [], copied: [], aheadMs: 0, told: [], chosen: [], agents, screen: 'terminal', timers: new Map(), onDocument: {} };
  const byId = new Map(), el = (id) => byId.get(id) || byId.set(id, new El()).get(id);
  let ids = 0;
  const viewer = el('jsonl-viewer');
  viewer.style.display = 'none';
  h.document = { hidden: false, get activeElement() { return this.has === undefined ? El.last : this.has; }, set activeElement(el) { this.has = el; }, getElementById: el, addEventListener: (type, fn) => { h.onDocument[type] = fn; } };
  h.answer = () => ({ agents: h.agents, runs: h.runs || {}, aliveSince: 0 });
  const context = vm.createContext({
    console, Date: class extends Date { static now() { return super.now() + h.aheadMs; } }, document: h.document, jsonlViewer: viewer, jsonlViewerBody: new El(), jsonlViewerTitle: new El(), jsonlViewerSessionId: new El(),
    window: {
      AgentsModel: require('../public/agents-model'), ActiveModel: require('../public/active-model'),
      api: {
        agentsPageOpen: async (id, run, task) => { h.asked.push(id); h.runs1 = run; h.task1 = task; await h.slow; return h.answer(); },
        agentsPageLeave: async (state) => { h.told.push(state); },
        agentsPageFind: async () => h.found, agentsPageTexts: async () => ({ task: 'T', answer: h.said }), agentsPageMore: async () => ({}),
        agentsPageWorkflow: async (run) => { h.flows.push(run); return h.about; },
        onAgentsPageNews: (fn) => { h.news = (news) => fn('s', news); },
      },
    },
    makeEl: (tag, cls, text) => new El(cls, text), SessionChains: require('../test-support/no-session-chains'), copyText: async (text) => { h.copied.push(text); return true; }, stateForId: () => ({ workflows: h.cards && { list: h.cards } }), historySay() {},
    sessionMap: new Map([['s', { sessionId: 's', name: 'S' }]]), openSessions: new Map(), activeSessionId: 's', historySessionId: null,
    HistoryMarks: { load: async () => () => {} }, enterHistory: () => { h.screen = 'agents'; viewer.style.display = 'flex'; }, historyScreen: () => h.screen,
    historyFind: { reset() {} }, closeJsonlDrawer: () => { h.drawers = (h.drawers || 0) + 1; }, closeMessages: async (kinds) => { h.closed.push([...kinds]); },
    historyAgents: { start() { h.started++; }, setList() {}, open: (agent) => { h.chosen.push(agent.key); context.window.AgentsPage.shown(agent.key); } },
    historyGrow: { more() {} }, viewHistory: { go() {}, changed() { h.views++; } }, showQuickSwitchNote() {},
    MutationObserver: class { observe() {} },
    setTimeout: (fn, ms) => { h.timers.set(++ids, { fn, ms }); return ids; }, clearTimeout: (id) => h.timers.delete(id),
  });
  vm.runInContext(OVERVIEW, context);
  vm.runInContext(SOURCE, context);
  h.page = context.window.AgentsPage;
  h.viewer = viewer;
  h.list = viewer.children[0];
  h.rowsEl = h.list.querySelector('.ag-rows');
  h.rows = () => h.rowsEl.querySelectorAll('.ag-open').map((button) => [button.dataset.key, button.children[2].textContent.split(' ')[0]].join(' '));
  const [texts, box, overview] = byId.get('jsonl-viewer-header').children;
  h.overview = overview;
  h.texts = texts;
  /** What the overview says, line by line. */
  h.says = () => ['ago-name', 'ago-state', 'ago-about', 'ago-numbers', 'ago-phase', 'ago-text'].flatMap((name) => overview.querySelectorAll('.' + name)).filter((el) => { for (let at = el; at && at !== overview; at = at.parent) if (at.hidden) return false; return true; })
    .map((el) => (el.names.has('ago-phase') ? el.children.filter((c) => !c.hidden).map((c) => c.textContent).filter(Boolean).join(' ') : el.textContent));
  h.top = h.list.querySelector('.ag-top');
  h.up = h.list.querySelector('.ag-up');
  h.heads = () => h.rowsEl.querySelectorAll('.ag-heading');
  h.box = box;
  h.openAnswer = () => texts.children[1].children[0].fire('click');
  h.settle = () => new Promise(setImmediate);
  const { open } = h.page;
  h.page.open = async (...asked) => { await open(...asked); await h.settle(); }; // of a workflow the agents come later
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

// --- One workflow ---

const ABOUT = { name: 'review', description: 'Looks at every file.', phases: [{ title: 'Look', detail: 'one per file' }, { title: 'Judge', detail: '' }, { title: 'Repair', detail: '' }], logs: [], result: '', error: '', status: '', startedMs: NOW - 65 * 60000, tookMs: 0, tokens: 0 };
const answered = { end: 'answered' };
function withFlow(more = {}) {
  const h = boot([
    agent('a1', { run: 'wf_1', phase: 'Look', startedMs: NOW - 90000, ...answered }), agent('a2', { run: 'wf_1', phase: 'Look', startedMs: NOW - 80000, end: 'error' }),
    agent('b1', { run: 'wf_1', phase: 'Judge' }), agent('solo', answered), agent('c1', { run: 'wf_2', phase: 'Look', ...answered }),
  ]);
  return Object.assign(h, { runs: { wf_1: { name: 'review', ended: false }, wf_2: { name: 'other', ended: true } }, about: ABOUT, cards: [{ id: 'wf_1', startedMs: NOW - 65 * 60000, tokens: 55200000 }] }, more);
}
const openFlow = async (more) => { const h = withFlow(more); await h.page.open('s', { run: 'wf_1' }); await h.settle(); return h; };

test('a workflow has its overview first, and the list has its phases and agents alone', async () => {
  const h = await openFlow();
  assert.deepEqual(h.rows(), ['a2 Failed', 'a1 Done', 'b1 Running']);
  assert.deepEqual(h.says(), ['review', '\u25cfRunning 1h 5m', 'Looks at every file.', '1 agent done \u00b7 1 running \u00b7 1 failed \u00b7 \u2193 55.2m tokens',
    'Look 1 done \u00b7 1 failed one per file', 'Judge 1 running', 'Repair not started']);
  assert.ok(h.overview.querySelectorAll('.ago-bar').every((bar) => bar.hidden), 'more agents can come: a bar would say it is nearly done');
  assert.deepEqual([h.chosen, h.texts.hidden, h.viewer.names.has('no-agent'), h.overview.hidden], [[], true, true, false]);
  assert.deepEqual([h.up.hidden, h.top.hidden, h.top.textContent, h.top.children[0].attributes['aria-current'], El.last === h.top.children[0]], [false, false, 'review1 done', 'true', true]);
  assert.deepEqual(h.list.querySelectorAll('.ag-filter').map((button) => button.textContent), ['All 3', 'Running 1', 'Failed 1']);
  assert.equal(h.page.runNow(), 'wf_1');
});

test('how many agents are planned is what it is measured against while it runs', async () => {
  const h = await openFlow({ cards: [{ id: 'wf_1', startedMs: NOW - 65 * 60000, tokens: 0, planned: 40 }] });
  assert.equal(h.overview.querySelector('.ago-numbers').textContent, '1 of 40 agents done \u00b7 1 running \u00b7 1 failed');
  assert.equal(h.top.textContent, 'review1 of 40 done');
});

test('a click on an agent shows it, on the name of the workflow its overview again, and on "All agents" the whole list with the same agent', async () => {
  const h = await openFlow();
  const press = (key) => h.rowsEl.querySelectorAll('.ag-open').find((button) => button.dataset.key === key).fire('click');
  press('a1');
  assert.deepEqual([h.chosen, h.overview.hidden, h.texts.hidden, h.top.children[0].attributes['aria-current']], [['a1'], true, false, undefined]);
  h.top.children[0].fire('click');
  assert.deepEqual([h.overview.hidden, h.texts.hidden, h.started, h.page.runNow()], [false, true, 1, 'wf_1']);
  assert.equal(h.drawers, 1, 'a file opened from the conversation does not stay over it');
  press('b1');
  h.up.fire('click');
  assert.deepEqual([h.page.runNow(), h.overview.hidden, h.chosen.at(-1), h.up.hidden, h.top.hidden, h.rows().length, h.views], [null, true, 'b1', true, true, 5, 1]);
  // From the whole list a heading opens its workflow.
  const heading = h.heads().find((button) => button.textContent.startsWith('other'));
  assert.equal(heading.attributes['aria-label'], 'Open the workflow other, 1 of 1 done');
  h.about = { ...ABOUT, name: 'other', status: 'done', tookMs: 720000, tokens: 5e6, phases: [], description: '', result: '{\n  "ok": true\n}', logs: ['one', 'two'], error: 'TypeError: no' };
  heading.fire('click');
  await h.settle();
  assert.deepEqual([h.page.runNow(), h.rows(), h.views], ['wf_2', ['c1 Done'], 2]);
  assert.deepEqual(h.says(), ['other', '\u2713Done in 12m', '1 of 1 agent done \u00b7 \u2193 5m tokens', 'Look 1/1', 'TypeError: no', '{\n  "ok": true\n}', 'one\ntwo']);
  assert.equal(h.overview.querySelector('.ago-bar').hidden, false, 'now they are all');
  h.overview.querySelector('.is-result').querySelector('.ag-btn').fire('click');
  assert.deepEqual(h.copied, ['{\n  "ok": true\n}']);
  // Without an agent that was chosen, the first one is.
  h.up.fire('click');
  assert.equal(h.chosen.at(-1), 'a2');
});

test('the arrow keys go over the names of the workflows too', async () => {
  const h = withFlow();
  await h.page.open('s');
  const all = () => [...(h.top.hidden ? [] : [h.top.children[0]]), ...h.list.querySelector('.ag-rows').all().filter((el) => el.names.has('ag-open') || el.names.has('ag-heading'))];
  const press = (at, key) => { h.list.fire('keydown', { target: at, key }); return El.last.textContent; };
  const [first] = all();
  assert.match(press(first, 'ArrowDown'), /a2/);
  assert.match(press(all()[1], 'ArrowUp'), /^review/);
  assert.match(press(first, 'End'), /c1|solo/);
  h.heads()[0].fire('click');
  assert.match(press(all()[1], 'Home'), /^review1 done/, 'the name over the narrowed list is one of them');
  assert.equal(all().filter((el) => el.tabIndex === 0).length, 1, 'one stop of the Tab key');
});

test('while it runs only what is different is written, and main is asked again after a change, at most every 2 seconds', async () => {
  const h = await openFlow();
  assert.deepEqual(h.flows, ['wf_1']);
  const about = h.overview.querySelector('.ago-about'), numbers = h.overview.querySelector('.ago-numbers');
  const before = [about.wrote, numbers.wrote];
  h.overview.scrollTop = 40;
  h.news({ agents: [agent('solo', { ...answered, did: 'x' })], runs: null });
  h.news({ agents: [agent('b1', { run: 'wf_1', phase: 'Judge', ...answered })], runs: null });
  h.news({ agents: [agent('b2', { run: 'wf_1', phase: 'Judge' })], runs: null });
  await h.settle();
  assert.deepEqual([about.wrote, h.overview.scrollTop, numbers.wrote > before[1]], [before[0], 40, true]);
  assert.deepEqual(h.flows, ['wf_1'], 'not at once');
  const later = [...h.timers.values()].filter(({ ms }) => ms > 1000 && ms <= 2000);
  assert.equal(later.length, 1);
  h.aheadMs = 2000;
  later[0].fn();
  assert.equal(h.flows.length, 2);
});

test('the end of a workflow is found also when nothing told of it', async () => {
  const h = await openFlow();
  const tick = () => [...h.timers.values()].filter(({ ms }) => ms === 10000).at(-1);
  h.about = { ...ABOUT, status: 'done', result: 'All.' };
  h.aheadMs = 10000;
  const waits = tick();
  h.news({ agents: [agent('solo', { ...answered, did: 'more' })], runs: null });
  assert.equal(tick(), waits, 'it is not begun again by what others do');
  waits.fn();
  await h.settle();
  assert.deepEqual([h.flows.length, h.says().at(-1)], [2, 'All.']);
  h.timers.clear();
  h.news({ agents: [agent('b1', { run: 'wf_1', phase: 'Judge', ...answered })], runs: null });
  assert.equal(tick(), undefined, 'nothing is asked any more');
});

test('while an agent of it is shown main is not asked, and once when the overview comes back', async () => {
  const h = await openFlow();
  h.rowsEl.querySelectorAll('.ag-open')[0].fire('click');
  for (let i = 0; i < 3; i++) h.news({ agents: [agent('b1', { run: 'wf_1', phase: 'Judge', did: `${i}` })], runs: null });
  assert.deepEqual([h.flows.length, [...h.timers.values()].filter(({ ms }) => ms > 1000 && ms <= 2000).length], [1, 0]);
  h.top.children[0].fire('click');
  assert.equal([...h.timers.values()].filter(({ ms }) => ms > 1000 && ms <= 2000).length, 1);
});

test('one that has no agent yet says so, and is shown when its first one comes, unless the user looks at another', async () => {
  const h = withFlow();
  await h.page.open('s', { run: 'wf_9' });
  assert.deepEqual([h.says(), h.rows().length, h.chosen, h.page.runNow()], [['This workflow has not started an agent yet.'], 5, [], 'wf_9']);
  h.news({ agents: [agent('z', { run: 'wf_9' })], runs: { ...h.runs, wf_9: { name: 'late', ended: false } } });
  assert.deepEqual([h.page.runNow(), h.rows(), h.top.textContent], ['wf_9', ['z Running'], 'late0 done']);
  await h.page.open('s', { run: 'wf_8' });
  h.rowsEl.querySelectorAll('.ag-open')[0].fire('click');
  h.news({ agents: [agent('y', { run: 'wf_8' })], runs: null });
  assert.deepEqual([h.page.runNow(), h.overview.hidden], [null, true]);
});

test('the page of a workflow is there at once, while main reads its agents', async () => {
  let read;
  const h = withFlow({ slow: new Promise((resolve) => { read = resolve; }) });
  const opened = h.page.open('s', { run: 'wf_1' });
  await h.settle();
  assert.deepEqual([h.viewer.style.display, h.runs1, h.says(), h.list.querySelector('.ag-note').textContent, h.page.runNow()], ['flex', 'wf_1', ['Reading\u2026'], 'Reading\u2026', 'wf_1']);
  h.news({ agents: [agent('early', { run: 'wf_1' })], runs: null });
  assert.deepEqual([h.says(), h.flows], [['Reading\u2026'], []], 'a part of the list is not shown as all of it');
  read();
  await opened;
  await h.settle();
  assert.deepEqual([h.says()[0], h.rows().length, h.flows, El.last === h.top.children[0]], ['review', 3, ['wf_1'], true]);
});

test('hidden and seen again while main still reads, the page asks again, so that it is told what is new', async () => {
  let read;
  const h = withFlow({ slow: new Promise((resolve) => { read = resolve; }) });
  await h.page.open('s', { run: 'wf_1' });
  h.document.hidden = true;
  h.onDocument.visibilitychange();
  h.document.hidden = false;
  h.onDocument.visibilitychange();
  read();
  await h.settle();
  await h.settle();
  assert.deepEqual([h.told, h.asked, h.page.runNow(), h.rows().length], [['hidden'], ['s', 's'], 'wf_1', 3]);
});

test('an agent that was asked for and is not read yet is waited for, and no other one is shown', async () => {
  const h = withFlow();
  const answer = h.answer;
  h.answer = () => ({ ...answer(), isPart: true });
  await h.page.open('s', { task: 'late' });
  assert.deepEqual([h.task1, h.chosen], ['late', []]);
  h.news({ agents: [agent('early', answered)], runs: null });
  assert.deepEqual(h.chosen, []);
  h.news({ agents: [agent('late', answered)], runs: null });
  h.news({ agents: [], runs: null, isPart: false });
  assert.deepEqual(h.chosen, ['late']);

  await h.page.open('s', { task: 'late2' });
  h.rowsEl.querySelectorAll('.ag-open')[0].fire('click');
  const mine = h.chosen.at(-1);
  h.news({ agents: [agent('late2', answered)], runs: null });
  assert.equal(h.chosen.at(-1), mine, 'the user chose another one meanwhile');

  await h.page.open('s', { task: 'nowhere' });
  const before = h.chosen.length;
  h.news({ agents: [], runs: null, isPart: false });
  assert.equal(h.chosen.length, before + 1, 'it is nowhere: the first one');
});

test('what is typed while main still reads is looked for in all that was read', async () => {
  let read;
  const h = withFlow({ slow: new Promise((resolve) => { read = resolve; }) });
  await h.page.open('s', { run: 'wf_1' });
  const search = h.list.querySelector('.ag-search');
  h.found = [];
  search.value = 'b1';
  search.fire('input');
  [...h.timers.values()].at(-1).fn();
  await h.settle();
  h.found = ['b1'];
  read();
  await h.settle();
  await h.settle();
  assert.deepEqual(h.rows(), ['b1 Running']);
});

test('a session that cannot be read says nothing about its workflow', async () => {
  const h = withFlow();
  h.answer = () => ({ error: 'gone' });
  await h.page.open('s', { run: 'wf_1' });
  assert.match(h.list.querySelector('.ag-note').textContent, /cannot be listed: gone/);
  assert.ok(!h.says().join().includes('has not started'), h.says().join());
});

test('closed while main still reads, it stays closed', async () => {
  let read;
  const h = withFlow({ slow: new Promise((resolve) => { read = resolve; }) });
  const opened = h.page.open('s', { run: 'wf_1' });
  await h.settle();
  h.page.leave();
  read();
  await opened;
  assert.deepEqual([h.page.isOpen(), h.page.runNow(), h.overview.hidden, h.flows], [false, null, true, []]);
});

test('while main still reads the others the list says so', async () => {
  const h = withFlow();
  const answer = h.answer;
  h.answer = () => ({ ...answer(), isPart: true });
  await h.page.open('s');
  const note = () => h.list.querySelector('.ag-note').textContent;
  assert.match(note(), /still being read/);
  h.news({ agents: [], runs: null, isPart: false });
  assert.equal(note(), '');
  await h.page.open('s', { run: 'wf_1' });
  assert.equal(note(), '', 'the agents of the workflow are all there');
});

test('a workflow that ended without an agent says so, with its error', async () => {
  const h = withFlow({ about: { ...ABOUT, name: 'late', status: 'failed', error: 'SyntaxError: no' } });
  await h.page.open('s', { run: 'wf_9' });
  await h.settle();
  assert.deepEqual(h.says(), ['late', 'This workflow ended without starting an agent.', 'SyntaxError: no']);
});

test('Ctrl+F leads to the search of the list as long as there is no conversation', async () => {
  const h = await openFlow();
  assert.deepEqual([h.page.findInList(), El.last === h.list.querySelector('.ag-search')], [true, true]);
  h.rowsEl.querySelectorAll('.ag-open')[0].fire('click');
  assert.equal(h.page.findInList(), false);
});

test('a phase without agents is not said to be left out when agents of the workflow name no phase', async () => {
  const h = withFlow({ about: { ...ABOUT, status: 'done', phases: [{ title: 'Settle', detail: '' }] } });
  h.agents = [agent('x', { run: 'wf_1', phase: '', ...answered })];
  await h.page.open('s', { run: 'wf_1' });
  await h.settle();
  assert.deepEqual(h.says().slice(-2), ['Settle', 'Other agents 1/1']);
});

test('a click on a phase brings its heading into view, also when a filter had left it out', async () => {
  const h = await openFlow();
  h.list.querySelectorAll('.ag-filter')[2].fire('click');
  assert.deepEqual(h.rows(), ['a2 Failed']);
  const [, judge, repair] = h.overview.querySelectorAll('.ago-phase-name');
  assert.deepEqual([judge.disabled, repair.disabled], [false, true]);
  judge.fire('click', { detail: 1 });
  assert.equal(h.rows().length, 3);
  assert.match(El.scrolledTo.textContent, /^Judge0 done/);
  judge.fire('click', { detail: 0 });
  assert.match(El.last.textContent, /b1/, 'a key goes on to its first agent');
});

test('a long result is kept low until it is opened, and a text of a transcript is only text', async () => {
  const long = '<img src=x onerror=1>'.repeat(2000);
  const h = await openFlow({ about: { ...ABOUT, status: 'done', result: long } });
  const part = h.overview.querySelector('.is-result'), box = part.querySelector('.ago-text'), more = part.querySelector('.ago-more');
  assert.deepEqual([box.textContent.length, more.hidden, box.children.length], [20000, false, 0]);
  more.fire('click');
  assert.deepEqual([box.textContent === long, more.textContent], [true, 'Show less']);
  assert.doesNotMatch(OVERVIEW + SOURCE, /innerHTML|insertAdjacentHTML/);
});

test('what main cannot read is left out, and the agents are there', async () => {
  const h = await openFlow({ about: { error: 'no' } });
  assert.deepEqual(h.says(), ['review', '\u25cfRunning 1h 5m', '1 agent done \u00b7 1 running \u00b7 1 failed \u00b7 \u2193 55.2m tokens', 'Look 1 done \u00b7 1 failed', 'Judge 1 running']);
});

test('its key closes the page however often it was narrowed, and nothing of the workflow is left', async () => {
  const h = await openFlow();
  h.page.toggle();
  assert.deepEqual(h.closed, [['agents']]);
  h.page.leave();
  assert.deepEqual([h.page.runNow(), h.overview.hidden], [null, true]);
});
