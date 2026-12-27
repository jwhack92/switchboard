'use strict';
// public/start-box.js: a new session from one field. How it looks, and that the
// text reaches the program, is in the smoke check (scripts/smoke/start-box.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { keyPage } = require('../test-support/key-page');
const { ELEMENTS } = require('../test-support/page-elements');
const { foldersByLastStart } = require('../public/start-box');
const { filterQuickSwitchItems } = require('../public/quick-switcher');
const { WORKTREE_PATH, samePathKey } = require('../public/worktree-groups');
const PromptText = require('../public/prompt-text');

const SOURCE = ['field-files.js', 'start-box.js'].map((name) => fs.readFileSync(path.join(__dirname, '../public', name), 'utf8')).join('\n');
const day = (n) => `2026-12-${String(n).padStart(2, '0')}T10:00:00Z`;
const entry = (projectPath, created, more = {}) => ({
  key: 'folder:' + projectPath, name: projectPath.split('/').pop(), target: { projectPath }, runtime: null,
  sessions: created ? [{ created }] : [], ...more,
});
const order = (entries, picks = []) => foldersByLastStart(entries, new Map(picks)).map((e) => e.name);

test('the folder a session was started in last comes first', () => {
  const all = [entry('/w/old', day(1)), entry('/w/none'), entry('/w/new', day(9))];
  assert.deepEqual(order(all), ['new', 'old', 'none']);
  assert.deepEqual(order(all, [['folder:/w/none', Date.parse(day(10))]]), ['none', 'new', 'old']);
  assert.deepEqual(order(all, [['folder:/w/none', Date.parse(day(5))]]), ['new', 'none', 'old'], 'an old choice does not stay on top');
});

test('neither a schedule nor new output makes a folder the last one used', () => {
  assert.deepEqual(order([
    entry('/w/scheduled', null, { sessions: [{ created: day(9), scheduleId: 3 }] }),
    entry('/w/busy', null, { sessions: [{ created: day(1), modified: day(9) }] }),
    entry('/w/mine', day(5)),
  ]), ['mine', 'busy', 'scheduled']);
});

test('a start in a worktree counts for its project: the next one is not started inside the worktree', () => {
  assert.deepEqual(order([
    entry('/w/app/.claude/worktrees/fix-1', day(9)), entry('/w/other', day(5)), entry('/w/app', day(1)),
  ]), ['app', 'other', 'fix-1']);
});

const settle = async () => { for (let i = 0; i < 20; i++) await null; };

/** The field over a page with a terminal. exists: whether the folder is there. started: what launchNewSession answers. */
function boot({ entries = [entry('/w/harbor', day(9)), entry('/w/pier', day(1))], exists = async () => true, started = 'new-id', putProblem = '', ready = { typed: true, why: '' } } = {}) {
  const page = keyPage();
  const { document, window } = page;
  const proto = Object.getPrototypeOf(page.make('div', { parent: null }));
  Object.assign(proto, { select() {}, setSelectionRange() {} });
  Object.defineProperty(proto, 'offsetParent', { get() { return this.getClientRects().length && this.isConnected ? document.body : null; } });
  Object.defineProperty(proto, 'nextElementSibling', { get() { const all = this.parentElement.children; return all[all.indexOf(this) + 1] || null; } });

  const calls = [];
  const openSessions = new Map([['new-id', {}]]);
  let turn = 0;
  Object.assign(window, {
    PromptText,
    api: { folderExists: (folder) => { calls.push(['exists', folder]); return exists(); } },
    CompletePaths: { attach: (field, { folder }) => { page.completes = folder; } },
    SessionPaste: { readClipboard: () => page.clipboard },
    PromptTyping: { typeWhenReady: async (target, text) => { calls.push(['at prompt', target.id, target.entry === openSessions.get('new-id'), text]); return ready; } },
    SavedPrompts: {
      addButton: (field) => { const row = page.make('div', { parent: null }); const all = field.parentElement.children; row.parentElement = field.parentElement; all.splice(all.indexOf(field) + 1, 0, row); },
      putFirstMessage: (options, text) => { if (!putProblem) options.initialPrompt = text; return putProblem; },
      insertIntoField: (field, text) => { field.value += text; page.dispatch(field, { type: 'input' }); },
    },
  });
  const terminal = page.make('textarea');
  terminal.focus();
  const storage = new Map();
  const ctx = vm.createContext({
    ...require('../public/plain-words'),
    ...page.globals, console, Date, setTimeout: () => 0, clearTimeout() {}, WORKTREE_PATH, samePathKey, AppKeys: require('../public/app-keys').createAppKeys(), isMac: false, KEY_LAYERS: '.new-session-overlay', openSessions,
    localStorage: storage, readPicks: () => new Map(storage), rememberPick: (_s, key, at) => storage.set(key, at),
    ResizeObserver: class { observe() {} },
    switcherProjects: () => entries, filterQuickSwitchItems, ignoreHeldKey() {},
    holdDialogKeys: () => ({ release: ({ focus = true } = {}) => { if (focus) terminal.focus(); } }),
    takeViewTurn: () => { const mine = ++turn; return () => mine === turn; },
    resolveDefaultSessionOptions: async (target) => ({ permissionMode: 'plan', of: target.projectPath }),
    launchInView: async (launch) => { calls.push(['in view']); await launch(); },
    launchNewSession: async (target, options, how) => { calls.push(['launch', target.projectPath, options, how]); return started; },
  });
  vm.runInContext(ELEMENTS + SOURCE, ctx);
  const find = (selector) => document.querySelector(selector);
  const type = (text, el = find('.start-box-text')) => { el.focus(); el.value = text; page.dispatch(el, { type: 'input' }); };
  return {
    ...page, page, calls, terminal, type, find, openSessions, storage,
    box: window.StartBox, launches: () => calls.filter(([what]) => what === 'launch'),
    text: () => find('.start-box-text')?.value, problem: () => find('.start-box-problem').textContent, note: () => find('.start-box-note')?.textContent,
    elsewhere: () => { turn++; },
  };
}

test('Enter starts it in the last folder with the settings of the +, goes there, and the text is the first message', async () => {
  const at = boot();
  at.box.open();
  at.type('fix the gate\nthen the pier');
  at.press('Enter');
  await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(at.calls)), [
    ['exists', '/w/harbor'], ['in view'],
    ['launch', '/w/harbor', { permissionMode: 'plan', of: '/w/harbor', initialPrompt: 'fix the gate\nthen the pier' }, { focus: true }],
  ]);
  assert.equal(at.find('.start-box'), null);
  at.box.open();
  assert.equal(at.text(), '', 'the text was used');
});

test('Ctrl+Enter starts it and stays: no view changes, and the keyboard goes back', async () => {
  const at = boot();
  at.box.open();
  at.type('sweep');
  at.press('Enter', { ctrlKey: true });
  await settle();
  assert.equal(at.launches()[0][3].focus, false);
  assert.ok(!at.calls.some(([what]) => what === 'in view'));
  assert.equal(at.document.activeElement, at.terminal);
  assert.equal(at.note(), 'Started in harbor. It is in the list.');
});

test('the row of one that starts behind the screen does not wait for the pointer to leave the list', async () => {
  const at = boot();
  at.window.SidebarMotion = { letGo: () => at.calls.push(['let go']) };
  at.box.open();
  at.type('sweep');
  at.press('Enter', { ctrlKey: true });
  await settle();
  assert.deepEqual(at.calls.map(([what]) => what).filter((what) => what !== 'exists'), ['let go', 'launch']);
});

test('Shift+Enter, a held Enter and the Enter of an input method start nothing', async () => {
  const at = boot();
  at.box.open();
  at.type('sweep');
  assert.equal(at.press('Enter', { shiftKey: true }).defaultPrevented, false, 'the browser makes the line');
  at.press('Enter', { repeat: true });
  at.press('Enter', { isComposing: true });
  await settle();
  assert.deepEqual(at.calls, []);
});

test('a folder that does not exist is named, nothing is started, and the text stays', async () => {
  const at = boot({ exists: async () => false });
  at.box.open();
  at.type('sweep');
  at.press('Enter');
  await settle();
  assert.equal(at.problem(), 'Not started. Your text is still here. The folder /w/harbor does not exist any more.');
  assert.deepEqual(at.launches(), []);
  assert.equal(at.text(), 'sweep');
  assert.deepEqual([...at.storage], [], 'it is not the last one used');
});

test('no text, a text that is too long: it says so and starts nothing', async () => {
  const empty = boot();
  empty.box.open();
  empty.type('  \n');
  empty.press('Enter');
  await settle();
  assert.equal(empty.problem(), 'Type what the session is to do.');
  const long = boot({ putProblem: 'too long' });
  long.box.open();
  long.type('x');
  long.press('Enter');
  await settle();
  assert.equal(long.problem(), 'Not started. Your text is still here. too long');
  assert.deepEqual([...empty.launches(), ...long.launches()], []);
});

test('the text is there again after the field was closed, and after a start that failed', async () => {
  const at = boot({ started: null });
  at.box.open();
  at.type('sweep');
  at.press('Escape');
  assert.equal(at.find('.start-box'), null);
  assert.equal(at.document.activeElement, at.terminal);
  at.box.open();
  assert.equal(at.text(), 'sweep');
  at.press('Enter', { ctrlKey: true });
  await settle();
  assert.match(at.note(), /did not start/);
  at.box.open();
  assert.equal(at.text(), 'sweep');
});

test('a program that turns out not to have started gives the text back, but not over a new one', async () => {
  for (const [typed, kept] of [[null, 'sweep'], ['paint', 'paint']]) {
    const at = boot();
    at.box.open();
    at.type('sweep');
    at.press('Enter');
    await settle();
    if (typed) { at.box.open(); at.type(typed); at.box.close(); }
    at.openSessions.get('new-id').onNotStarted('no such program');
    at.box.open();
    assert.equal(at.text(), kept);
  }
});

test('a start behind that fails while the next text is typed says that its row has the old one', async () => {
  const at = boot();
  at.box.open();
  at.type('sweep');
  at.press('Enter', { ctrlKey: true });
  await settle();
  at.box.open();
  assert.equal(at.find('.start-box').getAttribute('role'), 'dialog');
  at.openSessions.get('new-id').onNotStarted('no such program');
  assert.equal(at.text(), 'sweep', 'the open field has it at once');
  at.type('paint');
  at.openSessions.get('new-id').onNotStarted('no such program');
  assert.match(at.note(), /can start it again with your text/);
  assert.equal(at.text(), 'paint');
});

test('letters find a folder, Enter takes it and goes back to the text; it is kept for the text', async () => {
  const at = boot();
  at.box.open();
  at.type('sweep');
  const folder = at.find('.start-box-folder-name');
  folder.focus();
  assert.equal(at.document.querySelectorAll('.start-box-option').length, 2);
  at.type('pi', folder);
  assert.equal(at.document.querySelectorAll('.start-box-option').length, 1);
  at.press('Enter');
  assert.equal(folder.value, 'pier');
  assert.equal(at.document.activeElement, at.find('.start-box-text'));
  assert.deepEqual(at.calls, [], 'that Enter was for the folder');
  at.press('Escape');
  at.box.open();
  assert.equal(at.find('.start-box-folder-name').value, 'pier');
  at.press('Enter');
  await settle();
  assert.equal(at.launches()[0][1], '/w/pier');
});

test('Escape in the list of folders closes the list only, and letters that match nothing choose nothing', () => {
  const at = boot();
  at.box.open();
  const folder = at.find('.start-box-folder-name');
  at.type('zzz', folder);
  at.press('Enter');
  assert.match(at.find('.start-box-none').textContent, /No folder matches/);
  at.press('Escape');
  assert.ok(at.find('.start-box'), 'the field is still open');
  assert.equal(folder.value, 'harbor');
});

test('a folder that left the list is not exchanged for another one', async () => {
  const entries = [entry('/w/harbor', day(9)), entry('/w/pier', day(1))];
  const at = boot({ entries });
  at.box.open();
  at.type('sweep');
  at.press('Escape');
  entries.shift();
  at.box.open();
  at.press('Enter');
  await settle();
  assert.equal(at.problem(), 'Choose a folder.');
  assert.deepEqual(at.launches(), []);
});

test('closed while the folder is looked at: nothing is started. Gone to a session meanwhile: it starts behind it', async () => {
  let answer;
  const slow = () => new Promise((resolve) => { answer = resolve; });
  const closed = boot({ exists: slow });
  closed.box.open();
  closed.type('sweep');
  closed.press('Enter');
  await settle();
  closed.press('Escape');
  answer(true);
  await settle();
  assert.deepEqual(closed.launches(), []);
  closed.box.open();
  assert.equal(closed.text(), 'sweep');

  const gone = boot({ exists: slow });
  gone.page.make('div').appendChild(gone.box.inline());
  gone.type('sweep');
  gone.press('Enter');
  await settle();
  gone.elsewhere();
  answer(true);
  await settle();
  assert.equal(gone.launches()[0][3].focus, false);
});

test('on the empty page the key goes to the field there, and two Enters start one session', async () => {
  const at = boot();
  at.make('div').appendChild(at.box.inline());
  at.box.open();
  assert.equal(at.document.querySelectorAll('.start-box').length, 1);
  assert.equal(at.document.activeElement, at.find('.start-box-text'));
  at.type('sweep');
  at.press('Enter', { ctrlKey: true });
  at.press('Enter', { ctrlKey: true });
  await settle();
  assert.equal(at.launches().length, 1);
  assert.equal(at.text(), '');
});

test('a pasted picture is a path in the text, and Enter waits for it', async () => {
  const at = boot();
  let saved;
  at.window.api.sessionPastePicture = (place) => { at.calls.push(['picture', place.projectPath]); return new Promise((resolve) => { saved = resolve; }); };
  at.box.open();
  at.type('look at');
  at.page.clipboard = { kind: 'picture', picture: { arrayBuffer: async () => new ArrayBuffer(4) } };
  assert.equal(at.dispatch(at.find('.start-box-text'), { type: 'paste' }).defaultPrevented, true);
  at.press('Enter');
  await settle();
  assert.deepEqual(at.launches(), []);
  saved({ text: "'/p.png' " });
  await settle();
  assert.equal(at.launches()[0][2].initialPrompt.trim().endsWith("'/p.png'"), true);
  assert.deepEqual(at.calls[0], ['picture', '/w/harbor']);
});

test('Alt+Enter starts it without the text, which goes to its prompt by the way of a saved prompt', async () => {
  const at = boot();
  at.box.open();
  at.type('fix the gate');
  at.press('Enter', { altKey: true });
  await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(at.launches()[0][2])), { permissionMode: 'plan', of: '/w/harbor' }, 'no first message');
  assert.deepEqual(at.calls.at(-1), ['at prompt', 'new-id', true, 'fix the gate']);
  at.box.open();
  assert.equal(at.text(), '');
});

test('a text that could not be put at the prompt is in the field again, below what was typed since', async () => {
  const no = { typed: false, why: 'The session has ended.' };
  const at = boot({ ready: no });
  at.box.open();
  at.type('fix the gate');
  at.press('Enter', { altKey: true });
  await settle();
  assert.match(at.note(), /was not put at the prompt of the session in harbor\. The session has ended\. It is in the field for a new session again\./);
  at.box.open();
  assert.equal(at.text(), 'fix the gate');

  let answer;
  const later = boot({ ready: new Promise((resolve) => { answer = resolve; }) });
  later.box.open();
  later.type('one');
  later.press('Enter', { altKey: true });
  await settle();
  later.box.open();
  later.type('two');
  answer(no);
  await settle();
  assert.equal(later.text(), 'two\n\none');
});

test('a text that comes back while the next one is about to start is not lost with it', async () => {
  let failed;
  let there;
  const at = boot({ ready: new Promise((resolve) => { failed = resolve; }), exists: () => new Promise((resolve) => { there = resolve; }) });
  at.box.open();
  at.type('mend the net');
  at.press('Enter', { altKey: true });
  await settle();
  there(true);
  await settle();
  at.box.open();
  at.type('paint the boat');
  at.press('Enter');
  await settle();
  failed({ typed: false, why: 'The session has ended.' }); // the look at the folder of the second is not over
  await settle();
  there(true);
  await settle();
  assert.equal(at.launches().at(-1)[2].initialPrompt, 'paint the boat');
  at.box.open();
  assert.equal(at.text(), 'mend the net');
});

test('a text whose file could not be put in is not sent without it, and the next Enter is', async () => {
  const at = boot();
  let answer;
  at.window.api.sessionPastePaths = () => new Promise((resolve) => { answer = resolve; });
  at.box.open();
  at.type('look at');
  at.page.clipboard = { kind: 'files', paths: ['/a\nb'] };
  at.dispatch(at.find('.start-box-text'), { type: 'paste' });
  at.press('Enter');
  await settle();
  answer({ error: 'Not pasted: no.' });
  await settle();
  assert.deepEqual([at.launches().length, at.problem(), at.text()], [0, 'Not pasted: no.', 'look at']);
  at.press('Enter');
  await settle();
  assert.equal(at.launches().length, 1);
});

test('files are offered from the folder that is chosen now', () => {
  const at = boot();
  at.box.open();
  assert.equal(at.page.completes(), '/w/harbor');
  const folder = at.find('.start-box-folder-name');
  at.type('pier', folder);
  at.press('Enter');
  assert.equal(at.page.completes(), '/w/pier');
});

test('a text from a session stands in the field with its folder, and Enter starts it', async () => {
  const at = boot();
  at.box.openWith({ text: 'write the notes', projectPath: '/w/pier/.claude/worktrees/x', says: 'The first message.' });
  assert.deepEqual([at.text(), at.find('.start-box-folder-name').value], ['write the notes', 'pier'], 'not in the worktree');
  assert.equal(at.launches().length, 0);
  at.press('Enter');
  await settle();
  assert.deepEqual([at.launches()[0][1], at.launches()[0][2].initialPrompt], ['/w/pier', 'write the notes']);
  at.box.open();
  assert.equal(at.text(), '');
});

test('one that was not changed goes with the field; a changed one stays, as anything typed', () => {
  const at = boot();
  const put = () => at.box.openWith({ text: 'write the notes', projectPath: '/w/pier', says: '' });
  put();
  at.box.close();
  at.box.open();
  assert.deepEqual([at.text(), at.find('.start-box-folder-name').value], ['', 'harbor']);
  at.box.close();
  put();
  at.type('write the notes of May');
  at.box.close();
  at.box.open();
  assert.equal(at.text(), 'write the notes of May');
});

test('one that was emptied leaves no folder behind for the next session', () => {
  const at = boot();
  at.box.openWith({ text: 'write the notes', projectPath: '/w/pier', says: '' });
  at.type('');
  at.box.close();
  at.box.open();
  assert.deepEqual([at.text(), at.find('.start-box-folder-name').value], ['', 'harbor']);
});

test('a text that was typed there before is not replaced', () => {
  const at = boot();
  at.box.open();
  at.type('mine');
  at.box.close();
  at.box.openWith({ text: 'write the notes', projectPath: '/w/pier', says: '' });
  assert.equal(at.text(), 'mine');
  assert.match(at.problem(), /was not put here/);
});

test('a text that comes when the field was opened by hand meanwhile does not go away unsaid', () => {
  const at = boot();
  at.box.open();
  at.box.openWith({ text: 'write the notes', projectPath: '/w/pier', says: '' });
  assert.equal(at.text(), '');
  assert.match(at.problem(), /was not put here/);
});

test('a folder that is not listed is not exchanged for another one', async () => {
  const at = boot();
  at.box.openWith({ text: 'write the notes', projectPath: '/w/gone', says: '' });
  assert.equal(at.find('.start-box-folder-name').value, '');
  at.press('Enter');
  await settle();
  assert.equal(at.problem(), 'Choose a folder.');
  assert.equal(at.launches().length, 0);
});

// --- The one of a folder (folder-page.js) ---

test('the field of a folder starts there and asks for no folder; its text is its own', async () => {
  const at = boot();
  const kept = new Map();
  at.window.TypedDrafts = { take: (place) => kept.get(place) || null, keep: (place, value) => { if (value) kept.set(place, value); else kept.delete(place); } };
  at.box.open();
  at.type('for any folder');
  at.press('Escape');
  const box = at.box.forFolder('/w/pier', 'pier');
  at.document.body.append(box.root);
  assert.equal(box.field.placeholder ?? box.field.getAttribute('placeholder'), 'What do you want done in pier?');
  assert.equal(at.find('.start-box-folder-name'), null);
  assert.equal(box.field.value, '');
  at.type('paint it', box.field);
  assert.deepEqual([...kept.keys()].map((place) => place.split(':')[0]), ['start', 'start']);
  assert.equal(at.box.forFolder('/w/pier', 'pier').field.value, 'paint it', 'it is there again');
  box.field.focus();
  at.press('Enter');
  await settle();
  assert.deepEqual(at.launches().map(([, folder, options]) => [folder, options.initialPrompt]), [['/w/pier', 'paint it']]);
  assert.equal(box.field.value, '');
  assert.equal(kept.get('start').text, 'for any folder');
});

test('a folder that has no entry in the list is started in all the same, and a text that did not start is back in its field', async () => {
  const at = boot({ started: null });
  const box = at.box.forFolder('/w/far', 'far');
  at.document.body.append(box.root);
  at.type('paint it', box.field);
  at.press('Enter', { ctrlKey: true });
  await settle();
  assert.equal(at.launches()[0][1], '/w/far');
  assert.equal(box.field.value, 'paint it');
  assert.match(at.note(), /did not start.*your text is in the field again/);
});
