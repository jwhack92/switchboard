'use strict';
// Several attempts at one task, what the page does while something else happens: another
// window decides, the dialog is closed, the window is hidden (public/attempts*.js), on a page
// that is faked. The rules: attempts-page.test.js, the real app: scripts/smoke/attempts.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Element } = require('../test-support/fake-page');
const { samePathKey } = require('../public/worktree-groups');

const turns = async (n = 10) => { for (let i = 0; i < n; i += 1) await new Promise(setImmediate); };
const taskOf = (...ns) => ({ id: 't', name: 'Fix', folder: '/r', at: 1, attempts: ns.map((n) => ({ n, tree: `/w/fix-${n}`, folder: `/w/fix-${n}`, branch: `fix-${n}`, base: 'a'.repeat(40), model: '', effort: '' })) });

/** answers: { action: (…args) => answer }. asked: what the page asked of main. */
function openPage(answers = {}, more = {}) {
  let active = null;
  class Part extends Element {
    constructor(tag) { super(tag); this.style.setProperty = () => {}; }
    append(...nodes) { for (const node of nodes) this.appendChild(typeof node === 'string' ? Object.assign(new Part('text'), { textContent: node }) : node); }
    prepend(...nodes) { for (const node of nodes.reverse()) this.insertBefore(node, this.children[0]); }
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
    get childElementCount() { return this.children.length; }
    get value() { return this._value ?? (this.tagName === 'SELECT' ? this.children[0]?.value : ''); }
    set value(value) { this._value = value; }
    get nextElementSibling() { const all = this.parentElement.children; return all[all.indexOf(this) + 1] || null; }
    removeAttribute(name) { delete this.attributes[name]; }
    setSelectionRange() {}
    focus() { active = this; }
  }
  const body = new Part('body');
  const heard = {};
  const document = {
    body, hidden: false, createElement: (tag) => new Part(tag),
    get activeElement() { return active && body.contains(active) ? active : body; },
    addEventListener: (type, fn) => { (heard[type] ||= new Set()).add(fn); }, removeEventListener: (type, fn) => heard[type]?.delete(fn),
  };
  const asked = [];
  const page = { asked, document, body, started: [], held: true, heldAt: [], stopped: [], told: [], states: {}, confirm: async () => true };
  let signal;
  const sandbox = {
    console, Date, Map, Set, document, samePathKey, setTimeout: (fn) => { page.timer = fn; return 1; }, clearTimeout() {},
    makeEl: (tag, className = '', text) => Object.assign(new Part(tag), { className }, text === undefined ? {} : { textContent: text }),
    cachedAllProjects: [1, 2, 3].map((n) => ({ projectPath: `/w/fix-${n}`, sessions: [{ sessionId: `s${n}`, name: '', modified: '2026-12-22T00:00:00Z' }] })),
    activePtyIds: new Set(['s1', 's2', 's3']), isSessionRunning: (id) => sandbox.activePtyIds.has(id),
    stopSessionPlain: async (id) => { page.stopped.push(id); return true; }, pollActiveSessions() {}, refreshSidebar() {},
    stateForSession: ({ sessionId }) => ({ state: page.states[sessionId] || 'ready' }), SessionState: { stateText: ({ state }) => state },
    SidebarMotion: { letGo() { page.held = false; } }, WorktreeDialogs: { cleanUp: async () => { page.cleaned = true; return false; } }, GitWorktrees: { changed() {} },
    StopWords: require('../public/stop-words'), confirmDialog: (...args) => page.confirm(...args), alertDialog: async (text) => { page.told.push(text); },
    holdDialogKeys: () => ({ release() {} }), isTopLayer: () => true, isMac: false, KeyTitles: require('../test-support/key-titles').keyTitles(), shortProjectPath: (at) => at, switcherProjects: () => [],
    SessionConfig: { fieldsFor: () => [{ key: 'model', suggestions: [] }, { key: 'effort', choices: [{ value: '', label: '' }] }], normalizeOverrides: (_cli, how) => how },
    CompletePaths: { attach() {} }, FieldFiles: { attach: () => ({ isBusy: () => false, detach() {}, close() {}, keep() {} }) },
    SavedPrompts: { addButton() {}, putFirstMessage: (options, text) => { options.initialPrompt = text; return ''; } },
    resolveDefaultSessionOptions: async () => ({}), showStatusNote: ({ text }) => { page.note = text; }, clearStatusNote: () => { page.note = ''; },
    launchNewSession: async (at, options) => { page.started.push([at.projectPath, options.initialPrompt]); page.heldAt.push(page.held); page.held = true; await page.whileStarting?.(); return 'id'; },
    closeOpenMenus() {}, closeCoveringViews() {}, historyPanel: null, formatTokens: String, pathBasename: (at) => at,
    gitGraphDiffLines: (diff) => diff.split('\n').map((text) => ({ kind: '', text })),
    openPanelOver: ({ view }) => { const made = view(); sandbox.historyPanel = { close() {} }; made.mount(body); },
    api: {
      sessionAttempts: async (action, ...args) => { asked.push([action, ...args]); return answers[action] ? answers[action](...args) : { ok: true, tasks: [] }; },
      onSessionAttempts: (fn) => { page.tell = fn; }, onSessionSignals: (fn) => { signal = fn; },
    },
    ...more,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  for (const file of ['attempts.js', 'attempts-start.js', 'attempts-compare.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8'), sandbox, { filename: file });
  return Object.assign(page, {
    window: sandbox, signal: () => signal(),
    count: (action) => asked.filter(([one]) => one === action).length,
    hide(hidden) { document.hidden = hidden; for (const fn of heard.visibilitychange || []) fn(); },
    escape() { for (const fn of heard.keydown) fn({ key: 'Escape', preventDefault() {} }); },
  });
}

test('the question which one to keep is void when another window has decided meanwhile', async () => {
  const page = openPage();
  page.tell([taskOf(1, 2, 3)]);
  page.confirm = async () => { page.tell([]); return true; };
  assert.equal(await page.window.Attempts.keep('t', 1), false);
  assert.deepEqual(page.stopped, [], 'the one that was kept there goes on');
  assert.equal(page.told.length, 1);
});

test('the question which one to keep names those of the others that work and those that ask', async () => {
  const page = openPage({}, { sessionSignals: new Map([['s2', { needsYou: true }], ['s3', { busy: true, busySinceMs: 5 }]]) });
  page.window.SessionState = { ...page.window.SessionState, ...require('../public/session-state') };
  require('../test-support/stop-words-in')(page.window);
  page.tell([taskOf(1, 2, 3)]);
  let text = '';
  page.confirm = async (said) => { text = said; return false; };
  await page.window.Attempts.keep('t', 1);
  assert.match(text, /^2 sessions of the other attempts are stopped\. 1 session is working right now\. What it is doing ends unfinished\. 1 session waits for your answer\. What it was doing ends unfinished\.\n\n/);
});

test('a box about the worktrees of the others comes only when one of them can go', async () => {
  const stay = (n) => ({ path: `/w/fix-${n}`, stays: ['1 file is not committed: a.js.'] });
  for (const [safe, staying, note] of [
    [[], [stay(2)], /^1 file is not committed: a\.js\. So the worktree “fix-2” stays\.$/],
    [[], [stay(2), stay(3)], /^The other worktrees stay.*“Remove worktree…” in the menu of one says what\.$/],
    [[{ path: '/w/fix-2', stays: [] }], [stay(3)], null],
  ]) {
    const page = openPage({ others: () => ({ ok: true, safe, staying }) });
    page.tell([taskOf(1, 2, 3)]);
    assert.equal(await page.window.Attempts.keep('t', 1), true);
    assert.equal(!!page.cleaned, !note);
    if (note) assert.match(page.note, note);
    assert.equal(page.count('forget'), 1);
  }
});

test('nothing more is started once one is kept or the group is gone', async () => {
  const page = openPage({ plan: () => ({ ok: true, refs: ['refs/heads/main'], from: 'refs/heads/main', open: 0 }), make: () => ({ ok: true, task: taskOf(1, 2, 3) }), others: () => ({ ok: true, safe: [], staying: [] }) });
  page.whileStarting = async () => { page.whileStarting = null; await page.window.Attempts.keep('t', 1); };
  await turns();
  page.window.AttemptsStart.open({ projectPath: '/r' });
  await turns();
  Object.assign(page.body.querySelector('.attempts-text'), { value: 'Fix' }).oninput();
  page.body.querySelector('.add-project-add-btn').onclick();
  await turns(30);
  assert.deepEqual(page.started, [['/w/fix-1', 'Fix']]);
});

test('each row shows at its start, also with the pointer over the list', async () => {
  const page = openPage({ plan: () => ({ ok: true, refs: ['refs/heads/main'], from: 'refs/heads/main', open: 0 }), make: () => ({ ok: true, task: taskOf(1, 2, 3) }) });
  page.window.AttemptsStart.open({ projectPath: '/r' });
  await turns();
  Object.assign(page.body.querySelector('.attempts-text'), { value: 'Fix' }).oninput();
  page.body.querySelector('.add-project-add-btn').onclick();
  await turns(30);
  assert.deepEqual(page.heldAt, [false, false, false]); // the stand-in for a start has the pointer move again
});

test('a dialog that is opened again while the worktrees are made does not offer the same task once more', async () => {
  let answer;
  const page = openPage({ plan: () => ({ ok: true, refs: ['refs/heads/main'], from: 'refs/heads/main', open: 0 }), make: () => new Promise((resolve) => { answer = resolve; }) });
  const open = async () => { page.window.AttemptsStart.open({ projectPath: '/r' }); await turns(); return page.body.querySelector('.attempts-text'); };
  Object.assign(await open(), { value: 'Fix' }).oninput();
  page.body.querySelector('.add-project-add-btn').onclick();
  await turns();
  page.escape();
  assert.equal((await open()).value, '');
  page.escape();
  // It failed: the text is there again.
  answer({ ok: false, error: 'no' });
  await turns();
  assert.match(page.told[0], /still in/);
  assert.equal((await open()).value, 'Fix');
});

const facts = (over) => ({ ok: true, text: 'Done.', workedMs: 1, tokens: 1, commits: 0, open: 1, files: [{ path: 'a.js', status: 'modified', insertions: 1, deletions: 0 }], fileCount: 1, insertions: 1, deletions: 0, ...over });
async function compare(answers) {
  const page = openPage({ look: () => facts(), diff: () => ({ ok: true, diff: '+one' }), ...answers });
  await turns();
  page.tell([taskOf(1, 2, 3)]);
  page.window.AttemptsCompare.open('t');
  await turns();
  return page;
}

test('the attempts are read again with one diff of the chosen file for each', async () => {
  const page = await compare();
  assert.deepEqual([page.count('look'), page.count('diff')], [3, 3]);
  page.body.querySelector('.gg-btn').onclick();
  await turns();
  assert.deepEqual([page.count('look'), page.count('diff')], [6, 6]);
});

test('an attempt that worked while the window was hidden is read when it is seen again, the others are not', async () => {
  const page = await compare();
  page.hide(true);
  for (const state of ['running', 'ready']) { page.states.s2 = state; page.signal(); page.timer?.(); }
  await turns();
  assert.equal(page.count('look'), 3, 'nothing is read behind the scenes');
  page.hide(false);
  await turns();
  assert.deepEqual(page.asked.filter(([action]) => action === 'look').slice(3), [['look', 't', 2]]);
});

test('a diff that is read anew stays where the user was reading it', async () => {
  const page = await compare();
  const second = () => page.body.querySelectorAll('.at-diff')[1];
  Object.assign(second(), { scrollTop: 400, scrollLeft: 30 }).focus();
  const before = second();
  page.body.querySelector('.gg-btn').onclick();
  await turns();
  assert.notEqual(second(), before);
  assert.deepEqual([second().scrollTop, second().scrollLeft, page.document.activeElement === second()], [400, 30, true]);
});

test('attempts that do not stand together any more offer no choice', async () => {
  const page = await compare();
  assert.equal(page.body.querySelectorAll('.at-keep').some((el) => el.hidden), false);
  page.tell([]);
  assert.ok(page.body.querySelectorAll('.at-keep').every((el) => el.hidden));
});

test('a long answer scrolls in its box and does not push the buttons away', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'attempts.css'), 'utf8');
  // "flex: 1" has a basis of 0%, which is the height of the text where the column has no height of its own.
  assert.match(/\.at-said \{([^}]*)\}/.exec(css)[1], /flex: 1 0 132px;/);
});
