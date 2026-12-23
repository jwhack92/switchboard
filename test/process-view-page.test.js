const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { dialogKeys } = require('../test-support/dialog-page');

// The page's half of the process view (public/process-view.js), run whole in a
// vm context against a small fake page. What that cannot show, and the app has
// to: how it looks, that Chromium reports the focus and a minimized window as
// the fake does, and that the numbers are right.

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const settled = () => new Promise((resolve) => setImmediate(resolve));

function fakePage() {
  const doc = { activeElement: null, hidden: false, heard: {}, hasFocus: () => true };
  const hear = (heard) => ({
    addEventListener(type, fn) { (heard[type] ||= []).push(fn); },
    removeEventListener(type, fn) { heard[type] = (heard[type] || []).filter((f) => f !== fn); },
  });
  class El {
    constructor(tag) {
      Object.assign(this, { tag, id: '', className: '', title: '', text: '', kids: [], attrs: {}, heard: {}, parent: null, hidden: false, disabled: false, style: {} });
      Object.assign(this, hear(this.heard));
    }
    get classList() {
      const names = () => this.className.split(' ').filter(Boolean);
      return { contains: (c) => names().includes(c), toggle: (c, on) => { this.className = names().filter((n) => n !== c).concat(on ? [c] : []).join(' '); } };
    }
    set innerHTML(_) { throw new Error('innerHTML must not be used here'); }
    get textContent() { return this.text + this.kids.map((k) => k.textContent).join(''); }
    set textContent(v) { this.replaceChildren(); this.text = String(v); }
    get children() { return this.kids; }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    appendChild(el) { return this.insertBefore(el, null); }
    insertBefore(el, next) {
      el.remove();
      this.kids.splice(next ? this.kids.indexOf(next) : this.kids.length, 0, el);
      el.parent = this;
      return el;
    }
    replaceChildren(...els) { [...this.kids].forEach((k) => k.remove()); this.text = ''; els.forEach((el) => this.appendChild(el)); }
    remove() {
      // As Chromium: an element that leaves the page, or is moved, loses the focus.
      if (doc.activeElement && this.contains(doc.activeElement)) doc.activeElement = doc.body;
      if (this.parent) this.parent.kids.splice(this.parent.kids.indexOf(this), 1);
      this.parent = null;
    }
    contains(other) { for (let el = other; el; el = el.parent) if (el === this) return true; return false; }
    closest(selector) {
      const part = /\[class\*="(.+)"\]/.exec(selector)[1];
      for (let el = this; el; el = el.parent) if (el.className.includes(part)) return el;
      return null;
    }
    focus() {
      if (this.disabled) return;
      doc.activeElement = this;
      for (const fn of doc.heard.focusin || []) fn({ target: this });
    }
    all() { return this.kids.flatMap((c) => [c, ...c.all()]); }
    fire(type, more = {}) {
      const e = { type, target: this, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, ...more };
      for (let el = this; el && !e.stopped; el = el.parent) for (const fn of el.heard[type] || []) fn(e);
      return e;
    }
    click() { if (!this.disabled) { this.focus(); this.fire('click'); } }
  }
  Object.assign(doc, hear(doc.heard));
  doc.body = new El('body');
  doc.createElement = (tag) => new El(tag);
  doc.getElementById = (id) => doc.body.all().find((el) => el.id === id) || null;
  doc.querySelector = (selector) => doc.body.all().find((el) => el.classList.contains(selector.slice(1))) || null;
  return doc;
}

const proc = (pid, more = {}) => ({ pid, name: `p${pid}.exe`, depth: 0, memoryBytes: 1048576, cpu: null, ...more });
const item = (id, mb, more = {}) => ({
  sessionId: id, projectPath: 'C:\\work\\' + id, isPlainTerminal: false, stop: 'none',
  memoryBytes: mb === null ? null : mb * 1048576, cpu: null, processCount: 1, processes: [proc(1)], ...more,
});
const list = (sessions, more = {}) => ({ state: 'ok', cores: 16, sessions, ...more });

function setup({ answer = null, names = {}, signals = {}, left = async () => ({}) } = {}) {
  const document = fakePage();
  const calls = [];
  const asked = [];
  let push = null;
  const terminal = document.body.appendChild(document.createElement('textarea'));
  const button = document.body.appendChild(document.createElement('button'));
  button.id = 'process-view-btn';
  const ctx = vm.createContext({
    document, console, setTimeout: () => 0,
    sessionMap: new Map(Object.entries(names).map(([id, name]) => [id, { name }])),
    SessionChains: require('../test-support/no-session-chains'), shortProjectPath: (p) => p.split('\\').slice(-2).join('/'),
    confirmAndStopSession: async (id) => { calls.push(['stop', id]); },
    restoreFocusAfterAppDialog: () => { calls.push(['focus back']); terminal.focus(); },
    handleQuickSwitchKey: (e) => e.code === 'KeyP' && !!calls.push(['switcher']), handleViewHistoryKey: (e) => e.altKey === true && !!calls.push(['back']),
    ignoreHeldKey: () => { calls.push(['ignore held key']); },
    sessionOnScreenSeen: () => { calls.push(['seen', vm.runInContext('processView', ctx)]); },
    sessionSignals: new Map(Object.entries(signals)), stateForId: (id) => ({ state: 'idle', ...signals[id]?.st }),
    window: { api: {
      sessionsLeft: () => { asked.push('left'); return left(); },
      watchProcessView: async (mode) => { calls.push(['watch', mode]); if (answer instanceof Error) throw answer; return mode === 'closed' ? null : answer; },
      onProcessView: (fn) => { push = fn; },
    } },
  });
  vm.runInContext(dialogKeys(document), ctx, { filename: 'dialog-keys.js' });
  vm.runInContext(read('public/process-left.js'), ctx, { filename: 'process-left.js' });
  ctx.ProcessLeft = ctx.window.ProcessLeft;
  vm.runInContext(read('public/process-view.js'), ctx, { filename: 'process-view.js' });
  const byClass = (c) => document.body.all().filter((el) => el.classList.contains(c));
  return {
    ctx, document, calls, asked, terminal, button, byClass,
    push: (l) => push(l),
    open: () => button.click(),
    overlay: () => document.querySelector('.process-view-overlay'),
    names: () => byClass('process-view-name').map((el) => el.textContent),
    cells: (c) => byClass(c).map((el) => el.textContent),
    end: (i) => byClass('process-view-end')[i],
  };
}

test('numbers: MB below a GB, then GB; CPU with one digit when small; a dash for not known', () => {
  const { ctx } = setup();
  const memory = (b) => ctx.formatProcessMemory(b);
  assert.deepEqual([null, 0, 1, 300 * 1048576, 1023.5 * 1048576, 1.25 * 1073741824].map(memory), ['–', '0 MB', '1 MB', '300 MB', '1.0 GB', '1.3 GB']);
  assert.deepEqual([null, 0, 0.04, 3.14159, 9.96, 55.5].map((n) => ctx.formatProcessCpu(n)), ['–', '0%', '0%', '3.1%', '10%', '56%']);
});

test('the button opens it once; main is told, and the answer is shown', async () => {
  const t = setup({ answer: { state: 'starting', cores: 16, sessions: [item('a', null)] }, names: { a: 'Fix login' } });
  t.push(list([item('a', 5)]));
  assert.equal(t.overlay(), null, 'a list that comes late opens nothing');
  t.open();
  t.open();
  assert.equal(t.byClass('process-view-overlay').length, 1);
  assert.deepEqual(t.calls, [['watch', 'visible']]);
  await settled();
  assert.deepEqual(t.names(), ['Fix login']);
  assert.match(t.cells('process-view-note')[0], /Reading the process list/);
  assert.ok(t.overlay().contains(t.document.activeElement), 'the keyboard is in the view');
});

test('a row: name, folder, memory, CPU, number of processes; the units are said in words', () => {
  const t = setup({ names: { a: '<b>bold</b>' } });
  t.open();
  t.push(list([item('a', 300, { cpu: 12.4, processCount: 7 }), item('12345678-rest', 20), item('c', 10, { isPlainTerminal: true })]));
  assert.deepEqual(t.names(), ['<b>bold</b>', 'Session 12345678', 'Terminal'], 'text, never markup');
  assert.deepEqual(t.cells('process-view-folder'), ['work/a', 'work/12345678-rest', 'work/c']);
  assert.deepEqual(t.cells('process-view-memory').slice(0, 3), ['Memory', '300 MB', '1 MB']);
  assert.equal(t.cells('process-view-cpu')[1], '12%');
  assert.equal(t.cells('process-view-count')[1], '7');
  assert.equal(t.cells('process-view-note')[0], '');
  assert.match(t.cells('process-view-footer')[0], /100% is all 16 cores/);
  t.push(list([]));
  assert.match(t.cells('process-view-note')[0], /No session is running/);
});

test('a row opens into its processes, stays open over refreshes, and offers no End for one of them', () => {
  const t = setup();
  t.open();
  const kids = [proc(10), proc(11, { depth: 1, cpu: 2, name: '<i>x</i>' })];
  t.push(list([item('a', 300, { processes: kids })]));
  const box = () => t.byClass('process-view-children')[0];
  assert.equal(box().hidden, true);
  const toggle = t.byClass('process-view-toggle')[0];
  assert.equal(toggle.attrs['aria-expanded'], 'false');
  toggle.click();
  assert.equal(box().hidden, false);
  assert.equal(toggle.attrs['aria-expanded'], 'true');
  t.push(list([item('a', 300, { processes: [...kids, proc(12)] })]));
  assert.equal(box().hidden, false);
  assert.deepEqual(t.cells('process-view-pid'), ['10', '11', '12']);
  assert.ok(box().textContent.includes('<i>x</i>'));
  assert.ok(box().all().every((el) => el.tag !== 'button'));
  toggle.click();
  assert.equal(box().hidden, true);
});

test('Stop asks through the stop path of the app, with the id of its own session', () => {
  const t = setup();
  t.open();
  t.push(list([item('a', 30), item('b', 20)]));
  t.end(1).click();
  assert.deepEqual(t.calls.slice(1), [['stop', 'b']]);
  t.push(list([item('b', 90), item('a', 30, { stop: 'stopping' })]));
  assert.equal(t.end(0).textContent, 'Stop');
  t.end(0).click();
  assert.deepEqual(t.calls.slice(2), [['stop', 'b']], 'the row moved, its button moved with it');
  assert.equal(t.end(1).disabled, true);
  assert.equal(t.end(1).textContent, 'Stopping…');
  t.push(list([item('a', 30, { stop: 'stalled' })]));
  assert.equal(t.end(0).disabled, false);
  assert.match(t.cells('process-view-state')[0], /Did not stop/);
});

test('no row moves under the pointer: the order waits, and an ended row stays until the pointer leaves', () => {
  const t = setup({ names: { a: 'a', b: 'b', c: 'c' } });
  t.open();
  t.push(list([item('a', 30), item('b', 20)]));
  const rows = t.byClass('process-view-list')[0];
  rows.fire('mouseenter');
  t.push(list([item('c', 99), item('b', 50)]));
  assert.deepEqual(t.names(), ['a', 'b', 'c']);
  assert.equal(t.end(0).disabled, true);
  assert.equal(t.end(0).textContent, 'Stopped');
  assert.equal(t.cells('process-view-memory')[2], '50 MB', 'the numbers do not wait');
  rows.fire('mouseleave');
  assert.deepEqual(t.names(), ['c', 'b']);
});

test('an opened row keeps its lines while the pointer is in the list', () => {
  const t = setup();
  t.open();
  const kids = (...pids) => ({ processes: pids.map((pid) => proc(pid, { memoryBytes: pid * 1048576 })) });
  t.push(list([item('a', 30, kids(10, 11)), item('b', 20, kids(20))]));
  t.byClass('process-view-toggle')[0].click();
  const lines = () => t.byClass('process-view-children')[0].all().filter((el) => el.classList.contains('process-view-pid')).map((el) => el.textContent);
  const rows = t.byClass('process-view-list')[0];
  rows.fire('mouseenter');
  t.push(list([item('a', 30, kids(9, 11, 12)), item('b', 20, kids(20, 21))]));
  assert.deepEqual(lines(), ['10', '11'], 'none more, none less, none moved');
  assert.deepEqual(t.byClass('process-view-children')[0].all().filter((el) => el.classList.contains('process-view-memory')).map((el) => el.textContent), ['–', '11 MB'], 'the numbers go on');
  t.push(list([item('b', 20, kids(20, 21))]));
  assert.deepEqual(lines(), ['10', '11'], 'also when the whole session has ended');
  t.byClass('process-view-toggle')[1].click();
  assert.deepEqual(t.cells('process-view-pid'), ['10', '11', '20', '21'], 'a row opened now shows what there is now');
  t.push(list([item('a', 30, kids(9, 11, 12))]));
  rows.fire('mouseleave');
  assert.deepEqual(lines(), ['9', '11', '12']);
});

test('the focus stays on its button when rows move, and in the view when its row is gone', () => {
  const t = setup();
  t.open();
  t.push(list([item('a', 30), item('b', 20)]));
  const endB = t.end(1);
  endB.focus();
  t.push(list([item('b', 50), item('a', 30)]));
  assert.equal(t.document.activeElement, endB);
  t.push(list([item('a', 30)]));
  assert.ok(t.overlay().contains(t.document.activeElement));
});

test('the terminal behind cannot take the keyboard, but the question of the app can', () => {
  const t = setup();
  t.open();
  t.push(list([item('a', 30)]));
  t.end(0).focus();
  t.terminal.focus();
  assert.equal(t.document.activeElement, t.end(0));
  t.end(0).disabled = true;
  t.terminal.focus();
  assert.ok(t.overlay().contains(t.document.activeElement), 'also when the last button went grey');
  const question = t.document.body.appendChild(t.document.createElement('div'));
  question.className = 'add-project-overlay app-dialog-overlay';
  const stop = question.appendChild(t.document.createElement('button'));
  stop.focus();
  assert.equal(t.document.activeElement, stop);
  t.push(list([item('a', 31)]));
  assert.equal(t.document.activeElement, stop, 'a refresh leaves it there too');
});

test('a minimized window says hidden, and visible when it is back', async () => {
  const t = setup();
  t.open();
  const change = (hidden) => { t.document.hidden = hidden; for (const fn of t.document.heard.visibilitychange) fn(); };
  change(true);
  change(false);
  assert.deepEqual(t.calls, [['watch', 'visible'], ['watch', 'hidden'], ['watch', 'visible']]);
});

for (const [how, act] of [
  ['Escape', (t) => t.byClass('process-view')[0].fire('keydown', { key: 'Escape' })],
  ['the Close button', (t) => t.byClass('process-view-close')[0].click()],
  ['a click beside it', (t) => t.overlay().fire('mousedown')],
]) {
  test(`${how} closes it: main is told, nothing listens on, and the keyboard goes back`, async () => {
    const t = setup();
    t.open();
    act(t);
    assert.equal(t.overlay(), null);
    // A held Escape would go on into the terminal and interrupt the session, a held Enter answer it.
    assert.deepEqual(t.calls, [['watch', 'visible'], ['watch', 'closed'], ['ignore held key'], ['focus back'], ['seen', null]]);
    assert.equal(t.document.activeElement, t.terminal);
    assert.deepEqual([t.document.heard.focusin, t.document.heard.visibilitychange], [[], []]);
    t.push(list([item('a', 30)]));
    await settled();
    assert.equal(t.overlay(), null);
    t.open();
    assert.ok(t.overlay());
  });
}

test('closed for a jump to a session it leaves the focus and the marks alone', () => {
  const t = setup();
  t.open();
  vm.runInContext('processView.close({ focus: false })', t.ctx);
  assert.equal(t.overlay(), null);
  assert.deepEqual(t.calls, [['watch', 'visible'], ['watch', 'closed'], ['ignore held key']]);
});

test('keys pressed in it do not reach the shortcuts of the page', () => {
  const t = setup();
  t.open();
  assert.equal(t.byClass('process-view')[0].fire('keydown', { key: 'f' }).stopped, true);
  assert.ok(t.overlay());
  // Those of the quick switcher and of back and forward are for everywhere but a dialog.
  assert.equal(t.byClass('process-view')[0].fire('keydown', { key: 'P', code: 'KeyP' }).stopped, true, 'the page must not act on it a second time');
  t.byClass('process-view')[0].fire('keydown', { key: 'ArrowLeft', altKey: true });
  assert.deepEqual(t.calls.slice(-2), [['switcher'], ['back']]);
  assert.equal(t.byClass('process-view')[0].fire('mousedown').stopped, false);
  assert.ok(t.overlay(), 'a click in it is not a click beside it');
});

test('when there is no list the view says why and when it tries again; the sessions stay', () => {
  const t = setup();
  t.open();
  t.push(list([item('a', null)], { state: 'error', error: 'spawn ENOENT', retryMs: 4000 }));
  assert.equal(t.cells('process-view-note')[0], 'The processes could not be read: spawn ENOENT. Trying again in 4 s.');
  assert.equal(t.names().length, 1);
  assert.equal(t.cells('process-view-memory')[1], '–');
});

test('a main process that does not know the view: it says so', async () => {
  const t = setup({ answer: new Error('No handler registered') });
  t.open();
  await settled();
  assert.match(t.cells('process-view-note')[0], /^The processes could not be read/);
});

test('index.html: the button in the status bar, the script after the dialogs and before app.js, its own stylesheet', () => {
  const html = read('public/index.html');
  const bar = /<div id="status-bar"[^>]*>.*<\/div>/.exec(html)[0];
  assert.match(bar, /<button id="process-view-btn"[^>]*>Processes<\/button>/);
  const at = (s) => { assert.equal(html.split(s).length, 2, s); return html.indexOf(s); };
  assert.ok(at('id="process-view-btn"') < at('<script defer src="process-view.js">'));
  assert.ok(at('<script defer src="dialogs.js">') < at('<script defer src="process-view.js">'));
  assert.ok(at('<script defer src="process-view.js">') < at('<script defer src="app.js">'));
  at('<link rel="stylesheet" href="process-view.css">');
});

test('opened while the page still loads, a session has its id for a name until app.js is there', () => {
  const src = read('public/process-view.js');
  const cut = src.slice(src.indexOf('function processViewName('), src.indexOf('function processViewNote('));
  const page = vm.createContext({ SessionChains: require('../test-support/no-session-chains'), });
  vm.runInContext(cut, page);
  assert.equal(vm.runInContext("processViewName({ sessionId: 'f0000000-1' })", page), 'Session f0000000');
  vm.runInContext("var sessionMap = new Map([['f0000000-1', { name: 'Boat' }]])", page);
  assert.equal(vm.runInContext("processViewName({ sessionId: 'f0000000-1' })", page), 'Boat');
});

test('the column says what is open in each; main is asked when it opens and when its window comes back, not with each list', async () => {
  const t = setup({
    answer: list([item('a', 5), item('b', 4), item('t', 3, { isPlainTerminal: true })]),
    signals: { b: { st: { state: 'running' } } }, left: async () => ({ a: { count: 1, names: ['login.js'] }, b: { count: 0, names: [] } }),
  });
  t.open();
  await settled();
  const cells = () => t.cells('process-view-left').slice(1);
  assert.deepEqual(cells(), ['1 file not committed', 'Works', '–']);
  t.push(list([item('a', 5), item('b', 4)]));
  assert.equal(t.asked.length, 1);
  t.document.hidden = true;
  t.document.heard.visibilitychange.forEach((fn) => fn());
  assert.equal(t.asked.length, 1, 'nothing is asked while it is hidden');
  t.document.hidden = false;
  t.document.heard.visibilitychange.forEach((fn) => fn());
  assert.equal(t.asked.length, 2);
  t.push(list([item('b', 4)]));
  assert.deepEqual(cells(), ['Works']);
});

test('one that was stopped without a question keeps its row, with Undo in the place of Stop', () => {
  const t = setup({ names: { a: 'A', b: 'B' } });
  const undone = [];
  const kept = new Set();
  t.ctx.window.StopUndo = { has: (id) => kept.has(id), undo: (id) => { undone.push(id); kept.delete(id); } };
  t.open();
  t.push(list([item('a', 5), item('b', 4)]));
  kept.add('a');
  t.push(list([item('b', 4)]));
  assert.deepEqual([t.names(), t.end(0).textContent, t.end(0).disabled, t.end(1).textContent], [['A', 'B'], 'Undo', false, 'Stop']);
  t.end(0).click();
  assert.deepEqual([undone, t.calls.filter(([what]) => what === 'stop')], [['a'], []]);
  t.push(list([item('b', 4), item('a', 5)]));
  assert.equal(t.end(1).textContent, 'Stop', 'it runs again');
  t.push(list([item('b', 4)]));
  assert.deepEqual(t.names(), ['B'], 'ended otherwise');
});
