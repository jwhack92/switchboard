'use strict';
// "Ask the knowledge base" (public/ask-page.js, ask-page-settings.js) on a page faked just far enough, with a
// main that is made up after the same agreement: when it asks and tells, and that nothing typed is lost.
// How it looks and that it is wired: scripts/smoke/ask-notes.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { marked } = require('marked');
const { renderMarkdownSafe, decodeEntitiesOnce } = require('../public/markdown-sanitize');

const source = (name) => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8');

class El {
  constructor(tag = 'div', cls = '', text = '') {
    Object.assign(this, { tag, own: text, children: [], parent: null, dataset: {}, attributes: {}, listeners: {}, style: {}, hidden: false, scrollTop: 0, scrollHeight: 20, value: '' });
    this.names = new Set(cls.split(' ').filter(Boolean));
    this.classList = { contains: (name) => this.names.has(name), add: (name) => this.names.add(name), toggle: (name, is) => this.names[is ? 'add' : 'delete'](name) };
  }
  get textContent() { return this.own + this.children.map((c) => c.textContent).join(''); }
  set textContent(text) { this.own = String(text); this.children = []; }
  /** What the sanitizer writes: tags that are closed, and pictures. */
  set innerHTML(html) {
    this.replaceChildren();
    let at = this;
    for (const [, end, tag, rest, text] of html.matchAll(/<(\/?)([a-z]\w*)([^>]*)>|([^<]+)/g)) {
      if (text) { at.append(new El('text', '', decodeEntitiesOnce(text))); continue; }
      if (end) { at = at.parent; continue; }
      const el = new El(tag);
      for (const [, name, value] of rest.matchAll(/([\w-]+)="([^"]*)"/g)) el.attributes[name] = decodeEntitiesOnce(value);
      at.append(el);
      if (!['img', 'br', 'hr'].includes(tag)) at = el;
    }
  }
  get alt() { return this.attributes.alt; }
  getAttribute(name) { return this.attributes[name] ?? null; }
  replaceWith(...els) { for (const el of els) el.parent = this.parent; this.parent.children.splice(this.parent.children.indexOf(this), 1, ...els); }
  /** Only the one question the page asks it. */
  closest(what) {
    assert.equal(what, '.ask-text a[href]');
    let link = this;
    while (link && !(link.tag === 'a' && link.attributes.href)) link = link.parent;
    for (let at = link?.parent; at; at = at.parent) if (at.names.has('ask-text')) return link;
    return null;
  }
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
  h.onScreen = 's';
  h.sessions = new Map([['s', entry]]);
  const context = vm.createContext({
    console, document, makeEl: (tag, cls, text) => new El(tag, cls, text), renderMarkdownSafe: more.render || ((text) => `safe(${text})`),
    requestAnimationFrame: (fn) => { setImmediate(fn); return 1; }, cancelAnimationFrame() {},
    activeSessionId: 's', activeTab: 'sessions', openSessions: h.sessions, placeholder: new El(), terminalArea: new El(),
    viewHistory: { can: () => h.canGoBack !== false }, goInViewHistory: (by) => { h.did.push(`back ${by}`); context.window.AskPage.hide(); },
    closeMessages: async (kinds) => { h.did.push(`close ${[...kinds]}`); context.window.AskPage.hide(); },
    hideAllViewers() {}, hideProjectChrome() {}, closeCoveringViews() {}, ignoreHeldKey() {}, closeNoteGraph: () => h.did.push('graph closed'), sessionOnScreen: () => (context.terminalArea.style.display === 'none' ? null : h.onScreen), sessionFilesName: (id) => (id === 's' ? 'Paint the gate' : 'Mend the lamp'),
    openNote: (note, options) => h.did.push(`${note.kind} ${note.path}:${options.line}`), openWebPage: (url) => h.did.push(`web ${url}`), copyText: async (text) => { h.copied = text; return true; }, showCopyNote: (text) => h.did.push(text),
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
          return { state: { ...h.state }, set: { ...h.state }, find: { ok: true, notes: NOTES, by: 'app', why: '' }, full: { ok: true, folder: '/work', prompt: 'Look into it' } }[verb] || (verb === 'ask' ? { ok: true, askId: ++asks } : { ok: true });
        },
      },
    },
  });
  for (const name of ['ask-page.js', 'ask-page-settings.js']) vm.runInContext(source(name), context);
  Object.assign(h, { context, page: context.window.AskPage, settings: context.window.AskPageSettings, document, el, entry });
  h.settle = async () => { for (let i = 0; i < 4; i++) await new Promise(setImmediate); };
  h.find = (cls) => viewer.querySelectorAll(`.${cls}`);
  h.field = h.find('ask-field')[0];
  h.press = async (text) => { viewer.all().filter((one) => one.tag === 'button' && !one.hidden && one.textContent.startsWith(text)).at(-1).fire('click'); await h.settle(); };
  h.ask = async (text) => { h.field.value = text; h.field.fire('keydown', { key: 'Enter' }); await h.settle(); };
  h.escape = () => onDocument.keydown({ key: 'Escape', target: h.field, preventDefault() {} });
  h.asked = (verb) => h.calls.filter(([one]) => one === verb).map(([, data]) => JSON.parse(JSON.stringify(data)));
  h.status = () => h.find('ask-status-text').at(-1)?.textContent;
  h.offers = () => h.find('ask-actions').at(-1).children.map((one) => one.dataset.offer);
  h.open = async (options) => { h.page.open(options); await h.settle(); h.did.length = 0; };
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

test('a link in an answer leads to the web or is only its words, and a picture is its description', async () => {
  const h = boot({ render: (text) => renderMarkdownSafe(text, (source) => marked.parse(source)) });
  await h.open();
  await h.ask('When?');
  h.tell({ askId: 1, ...DONE, text: 'See [the web](https://example.org/tide), [the page](settings.html) and ![a boat](boat.png).' });
  const answer = h.find('ask-text')[0];
  assert.equal(answer.textContent.trim(), 'See the web, the page and a boat.');
  assert.deepEqual(answer.querySelectorAll('img'), []);
  const links = answer.querySelectorAll('a');
  assert.deepEqual(links.map((one) => one.getAttribute('href')), ['https://example.org/tide']);
  let isHeld = false;
  h.viewer.fire('click', { target: links[0].children[0], preventDefault: () => { isHeld = true; } });
  assert.deepEqual([isHeld, h.did], [true, ['web https://example.org/tide']], 'else the window itself would go there');
});

test('a setting that changes while an answer comes, here or in another window, is that of the next question', async () => {
  const h = boot({ models: [{ id: 'm', name: 'Haiku' }, { id: 'o', name: 'Opus' }] });
  const field = new El();
  h.settings.attach(field, h.state);
  await h.open();
  await h.ask('When?');
  const model = field.querySelector('#sv-ask-model');
  model.value = 'o';
  const looks = h.asked('state').length;
  model.fire('change');
  await h.settle();
  assert.deepEqual([h.asked('set'), h.asked('state').length], [[{ model: 'o' }], looks + 1], 'the page is told');
  h.state.folders = [{ path: '/book', name: 'log', hasTool: false }];
  h.page.refresh();
  await h.settle();
  h.tell({ askId: 1, ...DONE });
  assert.equal(h.status(), 'Answer of Haiku', 'it was asked before the change');
  assert.match(h.find('ask-place')[0].textContent, /^Looks in log/);
  await h.ask('And?');
  h.tell({ askId: 2, ...DONE });
  assert.equal(h.status(), 'Answer of Opus');
  h.state.isAuto = false; // no word of it comes from the other window
  await h.ask('And then?');
  assert.deepEqual([h.asked('ask').length, h.offers()], [2, ['answer']]);
});

test('of two looks at the settings the newer one counts, also when it is the faster', async () => {
  const h = boot();
  await h.open();
  const give = [];
  h.answers.state = () => new Promise((resolve) => { give.push((name) => resolve({ ...h.state, folders: [{ path: '/book', name }] })); });
  h.page.refresh();
  h.page.refresh();
  give[1]('new');
  await h.settle();
  give[0]('old');
  await h.settle();
  assert.match(h.find('ask-place')[0].textContent, /^Looks in new/);
});

test('why there are no notes is said, with Try again; beside notes it stands under them', async () => {
  const h = boot();
  await h.open();
  h.answers.find = () => ({ ok: true, notes: [], by: 'app', why: 'The notes are still being read.' });
  await h.ask('When?');
  assert.deepEqual([h.status(), h.offers(), h.find('ask-notes')[0].hidden], ['No note was found. The notes are still being read.', ['again', 'full'], true]);
  h.answers.find = () => ({ ok: true, notes: NOTES, by: 'app', why: 'The tool failed.' });
  await h.press('Try again');
  assert.deepEqual([h.asked('find').length, h.asked('ask').length, h.find('ask-hint')[0].textContent, h.find('ask-notes')[0].hidden], [2, 1, 'The tool failed.', false]);
  h.tell({ askId: 1, ...DONE });
  h.answers.find = () => ({ ok: true, notes: [], by: 'app', why: 'The notes are still being read.' });
  await h.ask('And at night?');
  assert.deepEqual([h.find('ask-hint')[1].textContent, h.find('ask-hint')[1].hidden, h.find('ask-notes')[1].hidden], ['The notes are still being read.', false, false], 'the answer is from the notes before');
});

test('Try again of a follow-up searches when its search failed or was stopped', async () => {
  const h = boot();
  await h.open();
  await h.ask('When?');
  h.tell({ askId: 1, ...DONE });
  h.answers.find = () => ({ ok: false, error: 'gone' });
  await h.ask('And at night?');
  delete h.answers.find;
  await h.press('Try again');
  assert.deepEqual([h.asked('find').length, h.asked('ask')[1].notes], [3, ['/book/tides.md', '/book/boats.md']]);
  h.tell({ askId: 2, ...DONE });
  let give;
  h.answers.find = () => new Promise((resolve) => { give = () => resolve({ ok: true, notes: NOTES, by: 'app', why: '' }); });
  await h.ask('And in winter?');
  await h.press('Stop');
  give();
  await h.settle();
  assert.equal(h.status(), 'Stopped.');
  delete h.answers.find;
  await h.press('Try again');
  assert.deepEqual([h.asked('ask').length, h.find('ask-turn').at(-1).querySelectorAll('.ask-note').length], [3, 2]);
});

test('a question that is too long is kept whole and not asked, and the page says by how much', async () => {
  const h = boot();
  await h.open();
  const place = h.find('ask-place')[0];
  const long = `${'x'.repeat(4000)} Why?`;
  assert.equal(h.field.maxLength, undefined, 'the field would cut a paste');
  h.field.value = long;
  h.field.fire('input');
  assert.equal(place.textContent, 'The question is too long, by 5 characters. 4000 at most.');
  await h.ask(long);
  assert.deepEqual([h.field.value === long, h.asked('find')], [true, []]);
  h.field.value = 'Why?';
  h.field.fire('input');
  assert.match(place.textContent, /^Looks in book/);
});

test('a session that ends while the answer is read: its text is in the clipboard, and the button goes', async () => {
  const h = boot();
  await h.open();
  await h.ask('When?');
  h.tell({ askId: 1, ...DONE });
  h.entry.closed = true;
  await h.press('Put in');
  assert.deepEqual([h.did, h.offers()], [['That session has ended. The answer is in the clipboard instead.'], ['full']]);
  assert.match(h.copied, /^From the notes [^]*Question: When\?/);
});

test('the answer goes into the session one was at last, also when Back led here', async () => {
  const h = boot();
  await h.open();
  await h.ask('When?');
  h.tell({ askId: 1, ...DONE });
  h.escape();
  h.context.terminalArea.style.display = '';
  h.sessions.set('other', { closed: false, session: { sessionId: 'other', type: 'claude' } });
  h.onScreen = 'other';
  h.page.show();
  assert.equal(h.find('ask-actions')[0].children[0].textContent, 'Put in \u201cMend the lamp\u201d');
});

test('opened again under the graph of the notes, the graph goes', async () => {
  const h = boot();
  await h.open();
  h.page.open();
  assert.deepEqual(h.did, ['graph closed']);
});

test('it knows that it came over the terminals beside the list of the notes, also after a note', async () => {
  const h = boot();
  await h.open();
  assert.equal(h.page.isBesideList(), false, 'the Sessions tab');
  h.escape();
  const { style } = h.context.terminalArea;
  Object.assign(h.context, { activeTab: 'memory' });
  style.display = '';
  await h.open();
  assert.equal(h.page.isBesideList(), true);
  h.page.hide(); // a note, and back
  h.page.show();
  assert.equal(h.page.isBesideList(), true);
  h.context.activeTab = 'sessions';
  assert.equal(h.page.isBesideList(), false);
});

test('three notes at first, and one press for the rest and for the lines a narrow page leaves out', async () => {
  const h = boot();
  await h.open();
  const more = () => h.find('ask-more').at(-1);
  const says = () => more().children.map((one) => one.textContent);
  await h.ask('When?');
  assert.deepEqual([more().hidden, more().classList.contains('has-rest'), says()[1]], [false, false, 'Show the lines that match']);
  h.tell({ askId: 1, ...DONE });
  h.answers.find = () => ({ ok: true, notes: Array.from({ length: 8 }, (_, i) => ({ ...NOTES[0], path: `/book/${i}.md` })), by: 'app', why: '' });
  await h.ask('And?');
  assert.deepEqual([more().classList.contains('has-rest'), says()], [true, ['Show 5 more', 'Show 5 more, and the lines that match']]);
  more().fire('click');
  assert.equal(h.document.activeElement, h.find('ask-note-open').at(-5), 'the first that was not there');
  // The style decides by its width which of the two is seen.
  const narrow = source('ask-page.css').split('@container ask (max-width: 820px)')[1];
  assert.match(narrow, /:not\(\.shows-all\) :is\(\.ask-note-about, \.ask-note-line\)[^}]*display: none/);
});
