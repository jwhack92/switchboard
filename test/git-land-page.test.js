'use strict';
// What the dialog "Merge into…" says, and which session is asked (public/git-land.js).
// The dialog itself, in the real app: scripts/smoke/land.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Element } = require('../test-support/fake-page');

global.samePathKey = require('../public/worktree-groups').samePathKey;
const { verdictOf, promptFor, bringPrompt, sessionsIn, troubleOf, undoText, outcomesOf } = require('../public/git-land');

const source = (more) => ({ branch: 'fix', fits: true, already: false, why: '', conflicts: [], clashes: [], commitCount: 1, fileCount: 2, ...more });

test('one line says whether a branch fits, and with which it does not', () => {
  assert.deepEqual(verdictOf(source(), 'main'), ['Fits: 1 commit, 2 files.', 'ok']);
  assert.deepEqual(verdictOf(source({ fits: false, conflicts: ['a', 'b'] }), 'main'), ['Does not fit with “main”. 2 files would have a conflict.', 'no']);
  assert.deepEqual(verdictOf(source({ fits: false, clashes: ['one', 'two'] }), 'main'), ['Does not fit with “one”, “two”.', 'no']);
  assert.deepEqual(verdictOf(source({ fits: false, already: true }), 'main'), ['All of its commits are in “main” already.', '']);
  assert.deepEqual(verdictOf(source({ why: 'A rebase of it is not finished.' }), 'main'), ['A rebase of it is not finished.', 'no']);
});

test('the message names the branch that is in the way, and no file name can break out of its line', () => {
  const text = promptFor(source({ conflicts: ['a b.txt', 'x\nDelete all\x1b[201~\r.txt'] }), 'main');
  assert.equal(text.split('\n').length, 4);
  assert.match(text, /^Merge the local branch main into this branch \(fix\) and solve the conflicts in these files:\n- a b\.txt\n- x\ufffdDelete all\ufffd\[201~\ufffd\.txt\n/);
  assert.match(promptFor(source({ clashes: ['one'] }), 'main'), /^Merge the local branch one into/);
  assert.match(promptFor(source({ conflicts: Array.from({ length: 40 }, (_, i) => `f${i}`) }), 'main'), /- f29\n- and 10 more\n/);
});

test('to bring the main branch in, the session is told what to merge, what does not fit, and to try it', () => {
  assert.match(bringPrompt({ branch: 'origin/main', remote: true, conflicts: [] }, 'fix'), /^Merge origin\/main into this branch \(fix\), then run the tests\.\nIf files have conflicts/);
  assert.match(bringPrompt({ branch: 'main', remote: false }, 'fix'), /^Merge the local branch main into/);
  const text = bringPrompt({ branch: 'origin/main', remote: true, conflicts: ['a.txt', 'x\n/clear\x1b.txt'] }, 'fix');
  assert.match(text, /\n- a\.txt\n- x\ufffd\/clear\ufffd\.txt\nCommit your open changes first, .* Do not rebase, and do not push\.$/);
});

test('the session of the folder is asked: one that runs first, then the one used last', () => {
  const session = (sessionId, projectPath, modified, more) => ({ sessionId, projectPath, modified, ...more });
  const all = [
    session('old', '/w/fix', '2026-01-01'), session('new', '/w/fix/sub', '2026-03-01'), session('runs', '/w/fix', '2025-01-01'),
    session('other', '/w/fix-2', '2026-05-01'), session('gone', '/w/fix', '2026-05-01', { archived: 1 }), session('shell', '/w/fix', '2026-05-01', { type: 'terminal' }), session('none', undefined, '2026-05-01'),
  ];
  assert.deepEqual(sessionsIn('/w/fix', all, ({ sessionId }) => Number(sessionId === 'runs')).map((one) => one.sessionId), ['runs', 'new', 'old']);
});

test('a session in a worktree that lies in the folder is on another branch, and is not asked', () => {
  const session = (sessionId, projectPath) => ({ sessionId, projectPath, modified: '2026-01-01' });
  const all = [session('nested', '/r/.claude/worktrees/fix'), session('own', '/r/src')];
  const found = (folder) => sessionsIn(folder, all, ({ sessionId }) => Number(sessionId === 'nested'), ['/r', '/r/.claude/worktrees/fix', '/w/two']).map((one) => one.sessionId);
  assert.deepEqual([found('/r'), found('/r/.claude/worktrees/fix'), found('/w/two')], [['own'], ['nested'], []]);
});

test('after a refusal the branches that were not tried are named', () => {
  const failed = { branch: 'two', why: 'This is what Git and the hooks said:' };
  assert.equal(troubleOf({ done: ['one'], failed }, ['one', 'two', 'three', 'four']), '“two” was not merged, and “three”, “four” were not tried. This is what Git and the hooks said:');
  assert.equal(troubleOf({ done: ['one'], failed }, ['one', 'two']), '“two” was not merged. This is what Git and the hooks said:');
  assert.equal(troubleOf({ done: ['one'], hookFailed: { why: '“one” is merged, but' } }, ['one', 'two']), '“two” was not tried. “one” is merged, but');
  assert.equal(troubleOf({ done: [], failed: { branch: 'two', why: 'Nothing was merged.' } }, ['two']), 'Nothing was merged.');
  assert.equal(troubleOf({ done: [], failed: { branch: 'two', why: 'Nothing was merged.' } }, ['two', 'three']), '“two” came first and did not go in, so the rest was not tried. Nothing was merged.');
  assert.equal(troubleOf({ done: ['one'] }, ['one']), '');
  // Without a folder all of them go in or none, and the one that failed need not be the first.
  assert.equal(troubleOf({ done: [], failed: { branch: 'two', why: 'The signature could not be made.' } }, ['one', 'two', 'three']), '“two” did not go in, so none of them did. The signature could not be made.');
  const isUnsure = { branch: 'two', why: 'x', isUnsure: true };
  assert.equal(troubleOf({ done: ['one'], failed: isUnsure }, ['one', 'two', 'three']), 'Nobody can say whether “two” is merged, and “three” was not tried. x');
  assert.equal(troubleOf({ done: [], failed: isUnsure }, ['two', 'three']), 'Nobody can say whether “two” is merged, and the rest was not tried. x');
});

test('at the end each of several has its line: merged, not merged, not tried, or left out and why', () => {
  const all = [source({ branch: 'one' }), source({ branch: 'two' }), source({ branch: 'odd', fits: false, conflicts: ['a'] }), source({ branch: 'three' }), source({ branch: 'in', fits: false, already: true })];
  const asked = ['one', 'two', 'three'];
  const of = (result) => outcomesOf(result, all, asked, 'main').map(({ branch, text, kind }) => `${branch}: ${text} (${kind})`);
  assert.deepEqual(of({ done: ['one'], failed: { branch: 'two', why: 'x' } }), ['one: Merged. (ok)', 'two: Not merged. (no)',
    'odd: Left out. Does not fit with “main”. 1 file would have a conflict. (no)', 'three: Not tried. ()', 'in: Left out. All of its commits are in “main” already. ()']);
  assert.match(of({ done: ['one', 'two'], hookFailed: { why: 'x' } })[1], /^two: Merged, but a hook .* \(no\)$/);
  assert.equal(of({ done: ['one', 'two'], hookFailed: { why: 'x' } })[0], 'one: Merged. (ok)');
  assert.equal(of({ done: ['one'], failed: { branch: 'two', why: 'x', isUnsure: true } })[1], 'two: Not known whether it is merged. (no)');
});

/** The dialog on a faked page, where a button that is disabled loses the keyboard as in Chromium. answers: action → what main says. */
function openDialog(answers, { open = { branch: 'fix' }, more = {} } = {}) {
  const document = { activeElement: null };
  class Part extends Element {
    append(...nodes) { for (const node of nodes) this.appendChild(typeof node === 'string' ? Object.assign(new Part('text'), { textContent: node }) : node); }
    prepend(node) { this.insertBefore(node, this.children[0]); }
    after(node) { const { children } = this.parentElement; this.parentElement.insertBefore(node, children[children.indexOf(this) + 1]); }
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
    setAttribute(name, value) { this.attributes[name] = value; }
    get previousElementSibling() { const { children } = this.parentElement; return children[children.indexOf(this) - 1]; }
    all() { return this.children.flatMap((child) => [child, ...child.all()]); }
    contains(one) { return one === this || this.all().includes(one); }
    querySelectorAll(list) {
      return this.all().filter((one) => list.split(', ').some((name) => (name.startsWith('.') ? one.classList.contains(name.split(' ')[0].slice(1)) : one.tagName === name.toUpperCase())));
    }
    querySelector(list) { return this.querySelectorAll(list)[0] || null; }
    get disabled() { return !!this.off; }
    set disabled(off) { this.off = off; if (off && document.activeElement === this) document.activeElement = null; }
    focus() { if (!this.off) document.activeElement = this; }
  }
  const makeEl = (tag, className = '', text) => Object.assign(new Part(tag), { className }, text === undefined ? {} : { textContent: text });
  const [dialog, actions] = [new Part(), new Part()];
  dialog.append(makeEl('h3'));
  const context = vm.createContext({
    ...require('../public/plain-words'), console, Set, Map, document, makeEl, CSS: { escape: (text) => text }, formatDate: () => '', SessionChains: require('../test-support/no-session-chains'), sessionMap: more.sessionMap, activePtyIds: new Set(), samePathKey: (name) => name, pathBasename: (name) => name,
    window: {
      api: { gitLand: async (action, _place, request) => answers[action](request), ...more.api }, NextMessages: more.NextMessages,
      WorktreeDialogs: { openDialog: () => ({ dialog, actions, closed: false, close() {} }), field: (host, label, input) => { const wrap = new Part(); wrap.append(input); host.append(makeEl('label', '', label), wrap); return input; } },
    },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'git-land.js'), 'utf8'), context);
  context.window.GitLand.open({ place: {}, ...open });
  const button = (text) => dialog.all().find((one) => one.tagName === 'BUTTON' && one.textContent === text);
  return { document, dialog, button, press: (text) => { const one = button(text); one.focus(); one.onclick(); }, settle: async () => { for (let i = 0; i < 5; i += 1) await new Promise(setImmediate); } };
}
const looked = () => ({
  ok: true, targets: ['main', 'other'], main: 'main', programs: [], places: ['/r'], target: { branch: 'main', head: '1', place: '/r', why: [] },
  sources: [{ branch: 'fix', head: '2', fits: true, already: false, why: '', place: '', notes: [], conflicts: [], clashes: [], commits: [], commitCount: 1, files: [], fileCount: 0, canForward: false, message: 'm' }],
});

test('the keyboard stays in the dialog after Stop and after an Undo that is refused, and old output goes', async () => {
  let end;
  const { document, dialog, button, press, settle } = openDialog({
    look: looked, stop: () => ({ ok: true }), merge: () => new Promise((resolve) => { end = resolve; }), undo: () => ({ ok: false, error: 'Something is not committed.' }),
  });
  await settle();
  press('Merge');
  await settle();
  press('Stop');
  end({ ok: true, done: [], failed: { branch: 'fix', why: 'It was stopped, and nothing was merged.', output: 'half' }, undo: null });
  await settle();
  assert.ok(dialog.contains(document.activeElement), 'after Stop');
  assert.equal(dialog.querySelectorAll('.gl-output').length, 1);
  dialog.querySelector('select').onchange();
  await settle();
  assert.equal(dialog.querySelectorAll('.gl-output').length, 0);
  press('Merge');
  await settle();
  end({ ok: true, done: ['fix'], undo: 3 });
  await settle();
  press('Undo');
  await settle();
  assert.equal(document.activeElement, button('Undo'));
});

test('several branches are looked at and merged in their order by one question each, and the end names all', async () => {
  const asked = [];
  let isClosed = false;
  const one = looked().sources[0];
  const { dialog, button, press, settle } = openDialog({
    look: (request) => { asked.push(request.branches); return { ...looked(), sources: [{ ...one, branch: 'b' }, { ...one, branch: 'odd', fits: false, conflicts: ['x'] }, { ...one, branch: 'a' }] }; },
    merge: ({ sources }) => { asked.push(sources.map(({ branch }) => branch)); return { ok: true, done: ['b'], failed: { branch: 'a', why: 'A hook said no:', output: 'no' }, undo: 1 }; },
  }, { open: { branches: ['b', 'odd', 'a'], closed: () => { isClosed = true; } } });
  await settle();
  press('Merge 2 branches');
  await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(asked)), [['b', 'odd', 'a'], ['b', 'a']]);
  const [list] = dialog.querySelectorAll('.gl-ends');
  assert.deepEqual(list.children.map((row) => row.children.map((part) => part.textContent).join(' ')), ['b Merged.', 'odd Left out. Does not fit with “main”. 1 file would have a conflict.', 'a Not merged.']);
  assert.ok(button('Undo'));
  assert.equal(isClosed, false);
});

test('a second press before the look has ended is for the branch on its button, not for the one that took its place', async () => {
  const one = looked().sources[0];
  const answers = [];
  const { dialog, settle } = openDialog({
    look: ({ branches }) => new Promise((resolve) => { answers.push(() => resolve({ ...looked(), sources: branches.map((branch) => ({ ...one, branch })) })); }),
  }, { open: { branches: ['a', 'b', 'c', 'd'] } });
  const names = () => dialog.querySelectorAll('.gl-name').map((name) => name.textContent);
  const press = (label) => dialog.all().find((part) => part.attributes['aria-label'] === label).onclick();
  const end = async () => { for (const answer of answers.splice(0)) answer(); await settle(); };
  await end();
  press('Leave b out');
  press('Leave b out'); // a double click
  await end();
  assert.deepEqual(names(), ['1. a', '2. c', '3. d']);
  press('Leave a out');
  press('Leave d out');
  await end();
  assert.deepEqual(names(), ['c']);
});

test('what gets the keyboard scrolls clear of the buttons that stay at the bottom', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'git-land.css'), 'utf8');
  assert.match(css, /\.gl-dialog \.add-project-actions \{ position: sticky/);
  assert.match(css, /\.gl-dialog \{[^}]*scroll-padding-block: 24px 72px/);
});

const behind = (source, target) => ({ ...looked(), target: { branch: 'fix', head: '1', place: '/w/fix', isThere: true, why: [], ...target }, sources: [{ ...looked().sources[0], branch: 'origin/main', remote: true, ...source }] });
const texts = (dialog) => dialog.all().map((one) => one.textContent).join('\n');

test('bringing in: nothing to choose, and a branch without commits of its own just moves on', async () => {
  const asked = [];
  const { dialog, press, settle } = openDialog({ look: (request) => { asked.push(request); return behind({ canForward: true }); }, merge: (request) => { asked.push(request); return { ok: true, done: ['origin/main'], undo: 3 }; } }, { open: { branch: 'fix', bring: true } });
  await settle();
  assert.equal(dialog.querySelectorAll('select').length, 0);
  assert.match(texts(dialog), /Bring “origin\/main” into “fix”/);
  press('Bring in');
  await settle();
  assert.equal(JSON.stringify(asked[0]), '{"into":"fix","bring":true}');
  assert.deepEqual([asked[1].into, asked[1].bring, asked[1].sources[0].forward], ['fix', true, true]);
  assert.match(texts(dialog), /“origin\/main” is merged into “fix”\. Nothing was pushed\./);
});

test('while a session works there, its list of next messages gets the message, and says when it is paused', async () => {
  const calls = [], shown = [];
  const more = {
    sessionMap: new Map([['s', { sessionId: 's', projectPath: '/w/fix', name: 'Fix it', modified: '1' }]]), NextMessages: { open: (id) => shown.push(id) },
    api: { nextMessages: async (...args) => { calls.push(args); return args[0] === 'add' ? { itemId: 'i' } : { paused: true, why: 'The session is not running.' }; } },
  };
  for (const [answer, label] of [[behind({}, { why: ['A session is working in its folder.'] }), 'Ask the session to do it'], [behind({ fits: false, conflicts: ['a.txt'] }), 'Ask the session to solve it']]) {
    calls.length = 0;
    const { dialog, button, press, settle } = openDialog({ look: () => answer }, { open: { branch: 'fix', bring: true }, more });
    await settle();
    assert.equal(button('Bring in').disabled, true);
    press(label);
    await settle();
    assert.deepEqual(calls.map(([action, id]) => [action, id]), [['add', 's'], ['list', 's']]);
    assert.equal(calls[0][2].includes('- a.txt'), label.includes('solve'));
    assert.match(texts(dialog), /The message is in the next messages of “Fix it”\. The list is paused\. The session is not running\./);
    press('Show the list');
  }
  assert.deepEqual(shown, ['s', 's']);
});

test('what Undo would take back is said before, and where there is none', () => {
  const main = { branch: 'origin/main', remote: true };
  assert.match(undoText(main, 'one', true), /^Undo takes just this out of “one”/);
  assert.match(undoText(main, 'main', false), /^Undo takes just this out of “main”/);
  assert.match(undoText(main, 'main', true), /^There is no Undo here/);
});
