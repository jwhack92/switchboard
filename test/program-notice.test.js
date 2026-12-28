'use strict';
// public/program-notice.js: the notice that the program on disk is another one, and
// the line in Settings, with a few stand-in elements for the page.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'public', 'program-notice.js'), 'utf8');
const settle = () => new Promise((resolve) => setImmediate(resolve));

async function boot({ state = {}, note = null, yes = true } = {}) {
  const h = { did: [], notes: [], asked: [], list: { updatesAtStart: false }, state: { where: 'Installed in /opt.', changed: false, notice: false, running: 0, ...state } };
  h.element = () => {
    const on = {};
    return {
      children: [], isConnected: true,
      get firstChild() { return this.children[0]; },
      setAttribute() {}, append(...nodes) { this.children.push(...nodes); }, replaceChildren() { this.children = []; },
      contains(node) { return this.children.includes(node); },
      addEventListener: (type, listener) => { on[type] = listener; }, fire: (type, event) => on[type](event),
      focus: () => h.did.push('focus'),
    };
  };
  const window = {
    api: {
      getProgramState: async () => h.state, onProgramChanged: (listener) => { h.changed = listener; },
      takeUpdateNote: async () => note,
      dismissProgramNotice: () => h.did.push('later'), restartProgram: async () => h.did.push('restart'),
    },
    SettingsList: h.list, Help: { open: (at) => h.did.push(`help ${at}`) },
  };
  vm.runInNewContext(SOURCE, {
    showStatusNote: (one) => h.notes.push(one), showRaw: (raw) => h.did.push(['raw', raw]), copyText: async (text) => { h.did.push(['copy', text]); return true; },
    confirmDialog: async (text, options) => { h.asked.push([text, options]); return yes; },
    window, document: { addEventListener: (type, fn) => { if (type === 'DOMContentLoaded') fn(); }, createElement: h.element, getElementById: (id) => (id === 'bar-notices' ? { appendChild: (el) => { h.region = el; } } : null) },
  }, { filename: 'public/program-notice.js' });
  await settle();
  h.window = window;
  h.press = async (label) => { h.region.children.find((el) => el.textContent === label).fire('click'); await settle(); await settle(); };
  return h;
}

test('program notice: nothing until main says so, one notice however often it does', async () => {
  const h = await boot();
  assert.equal(h.region.children.length, 0);
  h.changed();
  h.changed();
  assert.deepEqual(h.region.children.map((el) => el.textContent), ['Switchboard was updated on disk.', 'Restart', 'Later']);
});

test('program notice: Later takes it away and gives the keyboard back', async () => {
  const h = await boot();
  h.changed();
  const terminal = h.element();
  h.region.fire('focusin', { relatedTarget: terminal });
  h.region.fire('focusin', { relatedTarget: h.region.children[1] }); // from Restart to Later
  await h.press('Later');
  assert.equal(h.region.children.length, 0);
  assert.deepEqual(h.did, ['focus', 'later']);
});

test('program notice: it is back after the page was loaded again', async () => {
  assert.equal((await boot({ state: { changed: true, notice: true } })).region.children.length, 3);
});

test('program notice: Restart asks main, which has the one question about what would end', async () => {
  const h = await boot({ state: { running: 2 } });
  h.changed();
  await h.press('Restart');
  assert.deepEqual(h.did, ['restart']);
  assert.equal(h.region.children.length, 3, 'it stays when the question is answered with no');
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8'), /handle\('restart-program', \(\) => \{\s+quitQuestion\.run\('restart', /);
});

test('program notice: Settings say where the program is, with a Restart when it changed', async () => {
  const h = await boot();
  const line = h.element();
  await h.window.showProgramPlace(line);
  assert.deepEqual([line.textContent, line.children.length], ['Installed in /opt.', 0]);
  h.state.changed = true;
  await h.window.showProgramPlace(line);
  assert.equal(line.children[1].textContent, 'Restart');
});

// ---- a new version at the start (scripts/update-at-start.js) ----

const noteOf = async (note, more) => { const h = await boot({ note: { folder: '/opt/board', detail: '', ...note }, ...more }); assert.equal(h.notes.length, 1); return { h, ...h.notes[0] }; };

test('update note: a new version is said for a while, with a way to what is new', async () => {
  const { h, text, ms, action, behind } = await noteOf({ kind: 'updated' });
  assert.deepEqual([text, ms, action.label, behind], ['A new version of Switchboard was installed.', 20000, 'What is new', true]);
  action.run();
  assert.deepEqual(h.did, ['help news']);
  assert.deepEqual((await boot()).notes, [], 'nothing to say, nothing said');
});

test('update note: other packages, with the lines to run by hand and a way to copy them', async () => {
  const note = { kind: 'packages', detail: 'origin/integ/features', folder: 'C:\\My board' };
  const { h, text, ms, action } = await noteOf(note);
  assert.deepEqual([text, ms, action.label], ['A new version is ready. It needs other packages.', 0, 'Show the commands']);
  await action.run();
  const lines = 'cd "C:\\My board"\ngit merge --ff-only origin/integ/features\nnpm install\nnpm start';
  assert.ok(h.asked[0][0].startsWith('Quit Switchboard.') && h.asked[0][0].endsWith(`\n\n${lines}`));
  assert.deepEqual(h.did, [['copy', lines]]);
  assert.equal(h.notes.length, 1);
  const closed = await noteOf(note, { yes: false });
  await closed.action.run();
  assert.deepEqual([closed.h.did, closed.h.notes.length], [[], 2], 'closed without copying, the note is there again');
  const cdOf = async (folder) => { const one = await noteOf({ ...note, folder }); await one.action.run(); return one.h.did[0][1].split('\n')[0]; };
  assert.equal(await cdOf('/opt/board'), 'cd /opt/board');
  assert.equal(await cdOf("/opt/my 'board'"), "cd '/opt/my '\\''board'\\'''");
});

test('update note: what was in the way, in plain words, and Git behind Details', async () => {
  assert.equal((await noteOf({ kind: 'changed', detail: 'public/x.js was changed here' })).text, 'A new version was not installed: public/x.js was changed here.');
  for (const [said, reason] of [
    ["error: unable to unlink old 'public/x.js': Invalid argument", 'public/x.js could not be written, it may be open in another program'],
    ['error: unable to write file main.js\nfatal: No space left on device', 'the disk is full'],
    ['error: The following untracked working tree files would be overwritten by merge:\n\tpublic/new.js\nPlease move or remove them', 'public/new.js is a file of yours, and the new version has one of that name'],
    ["fatal: Unable to create '/x/.git/index.lock': File exists.", 'another Git command was at work'],
    ['Git took too long, and was stopped.', 'Git took too long'],
    ['fatal: something new', 'Git could not do it'],
  ]) {
    const { h, text, action, ms } = await noteOf({ kind: 'failed', detail: said });
    assert.deepEqual([text, action.label, ms], [`A new version was not installed: ${reason}.`, 'Details', 0]);
    action.run();
    assert.deepEqual(h.did, [['raw', said]]);
  }
  const { h, text, action } = await noteOf({ kind: 'half', detail: 'fatal: x' });
  assert.equal(text, 'A new version was installed only in part.');
  await action.run();
  assert.match(h.asked[0][0], /did not commit[^]*fatal: x[^]*git restore --staged --worktree \.\nnpm start$/);
});

test('program notice: the page learns whether this copy has the setting for the start', async () => {
  assert.equal((await boot()).list.updatesAtStart, false);
  assert.equal((await boot({ state: { updatesAtStart: true } })).list.updatesAtStart, true);
});
