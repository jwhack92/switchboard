'use strict';
// "Ask the knowledge base" (public/ask-page.js, ask-page-settings.js) on a page faked just far enough, with a
// main that is made up after the same agreement: when it asks and tells, and that nothing typed is lost.
// How it looks and that it is wired: scripts/smoke/ask-notes.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const source = (name) => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8');

class El {
  constructor(tag = 'div', cls = '', text = '') {
    Object.assign(this, { tag, own: text, children: [], parent: null, dataset: {}, attributes: {}, listeners: {}, style: {}, hidden: false, scrollTop: 0, scrollHeight: 20, value: '', html: [] });
    this.names = new Set(cls.split(' ').filter(Boolean));
    this.classList = { contains: (name) => this.names.has(name), add: (name) => this.names.add(name), toggle: (name, is) => this.names[is ? 'add' : 'delete'](name) };
  }
  get textContent() { return this.own + this.children.map((c) => c.textContent).join(''); }
  set textContent(text) { this.own = String(text); this.children = []; }
  set innerHTML(html) { this.textContent = html; this.html.push(html); }
  get childNodes() { return this.children.length ? this.children : [new El('text', '', this.own)]; }
  append(...els) { for (const el of els) { el.parent = this; this.children.push(el); } }
  replaceChildren(...els) { this.own = ''; this.children = []; this.append(...els); }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  fire(type, e = {}) { return this.listeners[type]?.({ target: this, preventDefault() {}, ...e }); }
  contains(el) { for (let at = el; at; at = at.parent) if (at === this) return true; return false; }
  all() { return [this, ...this.children.flatMap((c) => c.all())]; }
  querySelectorAll(what) {
    const offer = /^\[data-offer="(\w+)"\]$/.exec(what);
    return this.all().slice(1).filter((el) => (offer ? el.dataset.offer === offer[1] : what[0] === '.' ? el.names.has(what.slice(1)) : what[0] === '#' ? el.id === what.slice(1) : el.tag === what));
  }
  querySelector(what) { return this.querySelectorAll(what)[0] || null; }
  get isConnected() { return true; }
  getClientRects() { return [1]; }
  getBoundingClientRect() { return { top: 0 }; }
  focus() { El.document.activeElement = this; }
}

const NOTES = ['tides', 'boats'].map((name, i) => ({ path: `/book/${name}.md`, title: name, about: `<b>${name}</b>`, lines: [{ n: i + 4, text: '<i>x</i>' }] }));

function boot(more = {}) {
  const h = { calls: [], did: [], state: { ok: true, folders: [{ path: '/book', name: 'book', hasTool: true }], folder: '/book', usesTool: false, model: 'm', models: [{ id: 'm', name: 'Haiku' }], isAuto: true, canAnswer: true, why: '', ...more } };
  const byId = new Map(), el = (id) => byId.get(id) || byId.set(id, new El()).get(id);
  const viewer = h.viewer = el('ask-viewer');
  viewer.style.display = 'none';
  h.answers = {};
  let asks = 0;
  const onDocument = {};
  const document = El.document = { body: new El(), activeElement: null, getElementById: el, addEventListener: (type, fn) => { onDocument[type] = fn; } };
  const entry = { closed: false, session: { sessionId: 's', type: 'claude' } };
  const context = vm.createContext({
    console, document, makeEl: (tag, cls, text) => new El(tag, cls, text), renderMarkdownSafe: (text) => `safe(${text})`,
    requestAnimationFrame: (fn) => { setImmediate(fn); return 1; }, cancelAnimationFrame() {},
    activeSessionId: 's', activeTab: 'sessions', openSessions: new Map([['s', entry]]), placeholder: new El(), terminalArea: new El(),
    viewHistory: { can: () => h.canGoBack !== false }, goInViewHistory: (by) => { h.did.push(`back ${by}`); context.window.AskPage.hide(); },
    closeMessages: async (kinds) => { h.did.push(`close ${[...kinds]}`); context.window.AskPage.hide(); },
    hideAllViewers() {}, hideProjectChrome() {}, closeCoveringViews() {}, ignoreHeldKey() {}, sessionOnScreen: () => 's', sessionFilesName: () => 'Paint the gate',
    openNote: (note, options) => h.did.push(`${note.kind} ${note.path}:${options.line}`), openWebPage() {}, showCopyNote: (text) => h.did.push(text),
    resolveDefaultSessionOptions: async () => ({ model: 'usual' }), launchInView: (fn) => fn(), launchNewSession: async (project, options) => { h.did.push(['start', project.projectPath, options.model, options.initialPrompt].join(' ')); },
    window: {
      AskPageModel: require('../public/ask-page-model'),
      SettingsFind: { show: (id) => h.did.push(`settings ${id}`) },
      TakeBack: { deliver: async (id, text) => { h.did.push(`put ${id} ${text.split('\n')[2]}`); return { ok: true, said: 'At the prompt' }; } },
      SavedPrompts: { putFirstMessage: (options, text) => { options.initialPrompt = text; return ''; } },
      api: {
        onAskNotes: (fn) => { h.tell = fn; }, onNotesChanged() {}, passNote: async () => true,
        askNotes: async (verb, data) => {
          h.calls.push([verb, data]);
          if (h.answers[verb]) return h.answers[verb](data);
          if (verb === 'set') Object.assign(h.state, data);
          return { state: h.state, set: h.state, find: { ok: true, notes: NOTES, by: 'app', why: '' }, full: { ok: true, folder: '/work', prompt: 'Look into it' } }[verb] || (verb === 'ask' ? { ok: true, askId: ++asks } : { ok: true });
        },
      },
    },
  });
  for (const name of ['ask-page.js', 'ask-page-settings.js']) vm.runInContext(source(name), context);
  Object.assign(h, { page: context.window.AskPage, settings: context.window.AskPageSettings, document, el, entry });
  h.settle = async () => { for (let i = 0; i < 4; i++) await new Promise(setImmediate); };
  h.find = (cls) => viewer.querySelectorAll(`.${cls}`);
  h.field = h.find('ask-field')[0];
  h.press = async (text) => { viewer.all().filter((one) => one.tag === 'button' && !one.hidden && one.textContent.startsWith(text)).at(-1).fire('click'); await h.settle(); };
  h.ask = async (text) => { h.field.value = text; h.field.fire('keydown', { key: 'Enter' }); await h.settle(); };
  h.escape = () => onDocument.keydown({ key: 'Escape', target: h.field, preventDefault() {} });
  h.asked = (verb) => h.calls.filter(([one]) => one === verb).map(([, data]) => JSON.parse(JSON.stringify(data)));
  h.status = () => h.find('ask-status-text').at(-1)?.textContent;
  h.offers = () => h.find('ask-actions').at(-1).children.map((one) => one.dataset.offer);
  h.open = async (options) => { h.page.open(options); await h.settle(); };
  return h;
}

const DONE = { kind: 'done', text: 'At **noon**.', sources: [{ path: '/book/tides.md', n: 4, to: 6 }], found: true };

test('a question: the notes first, then the answer with its sources, and the field for the next one', async () => {
  const h = boot();
  await h.open();
  assert.equal(h.document.activeElement, h.field);
  await h.ask('  When?  ');
  assert.deepEqual(h.asked('find'), [{ question: 'When?' }]);
  assert.deepEqual(h.asked('ask'), [{ question: 'When?', notes: ['/book/tides.md', '/book/boats.md'], isFollowUp: false }]);
  assert.equal(h.find('ask-note').length, 2);
  assert.equal(h.find('ask-composer')[0].hidden, true, 'it would run away below a text that grows');
  h.tell({ askId: 1, kind: 'text', text: 'At' });
  h.tell({ askId: 5, kind: 'text', text: 'of another question' });
  await h.settle();
  assert.deepEqual([h.find('ask-text')[0].textContent, h.status()], ['safe(At)', 'Answering\u2026']);
  h.tell({ askId: 1, ...DONE });
  assert.equal(h.status(), 'Answer of Haiku');
  assert.deepEqual(h.offers(), ['put', 'full']);
  assert.equal(h.document.activeElement, h.field);
  await h.press('tides.md:4-6');
  h.find('ask-note-line')[1].fire('click');
  assert.deepEqual(h.did, ['kb /book/tides.md:4', 'kb /book/boats.md:5']);
});

test('what notes say is text: only the answer becomes HTML, and through the sanitizer', async () => {
  const h = boot();
  await h.open();
  await h.ask('<img>');
  h.tell({ askId: 1, ...DONE });
  assert.deepEqual(h.viewer.all().flatMap((one) => one.html), []);
  assert.equal(h.find('ask-note-about')[0].textContent, '<b>tides</b>');
  assert.equal(h.find('ask-question')[0].textContent, '<img>');
  assert.doesNotMatch(source('ask-page.js').replace('made.innerHTML = renderMarkdownSafe(text)', ''), /innerHTML|insertAdjacent/);
  assert.doesNotMatch(source('ask-page-settings.js'), /innerHTML|insertAdjacent/);
});

test('Escape goes back and keeps what is typed; an answer goes on meanwhile', async () => {
  const h = boot();
  await h.open();
  h.field.value = 'half a';
  h.escape();
  assert.deepEqual([h.page.isOpen(), h.did.pop(), h.field.value], [false, 'back -1', 'half a']);
  await h.open({ question: 'from the search' });
  assert.equal(h.field.value, 'half a');
  await h.ask('When?');
  h.escape();
  h.tell({ askId: 1, ...DONE });
  assert.deepEqual([h.asked('stop'), h.asked('end')], [[], []]);
  h.page.show();
  assert.equal(h.status(), 'Answer of Haiku');
  h.canGoBack = false;
  h.escape();
  assert.equal(h.did.pop(), 'close ask', 'opened first of all, there is nothing to go back to');
});

test('Stop, also before main has given the question its number, and events that are faster than that', async () => {
  const h = boot();
  await h.open();
  let give;
  h.answers.ask = () => new Promise((resolve) => { give = () => resolve({ ok: true, askId: 9 }); });
  await h.ask('When?');
  await h.press('Stop');
  give();
  await h.settle();
  assert.deepEqual([h.status(), h.asked('stop')], ['Stopped.', [{ askId: 9 }]]);
  await h.press('Try again');
  h.tell({ askId: 9, kind: 'text', text: 'early' });
  give();
  await h.settle();
  assert.equal(h.find('ask-text')[0].textContent, 'safe(early)');
  await h.press('Stop');
  assert.equal(h.status(), 'Stopped. This is as far as it came.');
});

test('a follow-up goes with the notes from before; New question ends it and keeps what is typed', async () => {
  const h = boot();
  await h.open();
  await h.ask('When?');
  h.tell({ askId: 1, ...DONE });
  h.answers.find = () => ({ ok: true, notes: [], by: 'app', why: '' });
  await h.ask('And at night?');
  assert.deepEqual(h.asked('ask')[1], { question: 'And at night?', notes: ['/book/tides.md'], isFollowUp: true });
  h.tell({ askId: 2, kind: 'done', text: 'Nothing on that.', sources: [], found: false });
  assert.deepEqual([h.status(), h.offers()], ['The notes do not answer this.', ['full', 'put']]);
  h.field.value = 'Who knows?';
  await h.press('New question');
  assert.deepEqual([h.field.value, h.find('ask-turn').length, h.asked('end').length], ['Who knows?', 0, 1]);
});

test('the answer goes into the session one came from, or on as a session', async () => {
  const h = boot();
  await h.open();
  await h.ask('When?');
  h.tell({ askId: 1, ...DONE });
  await h.press('Put in \u201cPaint the gate\u201d');
  await h.press('Continue as a full session');
  assert.deepEqual(h.did, ['put s Question: When?', 'At the prompt', 'start /work usual Look into it']);
  assert.deepEqual(h.asked('full'), [{ question: 'When?', answer: DONE.text, sources: [{ path: '/book/tides.md', n: 4 }] }]);
  h.entry.closed = true;
  await h.ask('And?');
  h.tell({ askId: 2, ...DONE });
  assert.deepEqual(h.offers(), ['full'], 'a session that has ended takes nothing');
});

test('nothing found, a search that fails, a limit: each says so, and the notes stay', async () => {
  const h = boot();
  await h.open();
  h.answers.find = () => ({ ok: true, notes: [], by: 'app', why: '' });
  await h.ask('When?');
  assert.deepEqual([h.status(), h.offers(), h.asked('ask')], ['No note matches this question.', ['full'], []]);
  await h.press('New question');
  h.answers.find = () => { throw new Error('gone'); };
  await h.ask('When?');
  assert.deepEqual([h.status(), h.offers()], ['The notes cannot be searched: gone', ['again', 'full']]);
  delete h.answers.find;
  await h.press('Try again');
  h.tell({ askId: 1, kind: 'failed', error: 'The limit is reached.', isLimit: true });
  assert.deepEqual([h.status(), h.offers(), h.find('ask-note').length], ['The limit is reached.', ['again'], 2]);
});

test('without a folder it says where to choose one, and the question stays', async () => {
  const h = boot({ folders: [], folder: null });
  await h.open();
  await h.ask('When?');
  assert.deepEqual([h.field.value, h.asked('find')], ['When?', []]);
  await h.press('Choose folders');
  assert.deepEqual(h.did, ['settings sv-knowledge']);
});

test('without Claude the notes are there, and why there is no answer; not by itself: a button asks', async () => {
  const h = boot({ canAnswer: false, why: 'Claude Code was not found.' });
  await h.open();
  await h.ask('When?');
  assert.deepEqual([h.status(), h.offers(), h.asked('ask'), h.find('ask-note').length], ['Claude Code was not found.', ['again'], [], 2]);
  Object.assign(h.state, { canAnswer: true, why: '' });
  await h.press('Try again');
  assert.equal(h.asked('ask').length, 1);

  const calm = boot({ isAuto: false });
  await calm.open();
  await calm.ask('When?');
  assert.deepEqual([calm.offers(), calm.asked('ask')], [['answer'], []]);
  assert.equal(calm.document.activeElement.dataset.offer, 'answer');
  await calm.press('Answer from these notes');
  assert.equal(calm.asked('ask').length, 1);
});

test('the settings: a change is told at once, and one that is refused goes back and says why', async () => {
  const h = boot();
  const field = new El();
  h.settings.attach(field, h.state);
  const control = (id) => field.querySelector(`#${id}`);
  assert.equal(control('sv-ask-tool').checked, false);
  Object.assign(control('sv-ask-tool'), { checked: true }).fire('change');
  await h.settle();
  assert.deepEqual(h.asked('set'), [{ folder: '/book', usesTool: true }]);
  assert.equal(control('sv-ask-tool').checked, true);
  h.answers.set = () => ({ ok: false, error: 'It cannot be chosen.' });
  Object.assign(control('sv-ask-auto'), { checked: false }).fire('change');
  await h.settle();
  assert.equal(control('sv-ask-auto').checked, true);
  assert.equal(field.children.at(-1).textContent, 'This was not changed. It cannot be chosen.');
  h.settings.attach(field, { ...h.state, folders: [], folder: null });
  assert.match(field.textContent, /^Choose a knowledge folder first/);
});
