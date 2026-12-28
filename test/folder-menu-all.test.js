'use strict';
// The menu of a folder in the Sessions list, for all its sessions at once: "Stop all
// sessions…" (public/folder-stop.js) and "Unarchive all sessions" (public/archive-undo.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('../test-support/source-cut');
const M = require('../public/sidebar-menu.js');
const { WORKTREE_PATH, repositoryOf, samePathKey } = require('../public/worktree-groups.js');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const plain = (value) => JSON.parse(JSON.stringify(value));

function bootStop({ running, busy = [], states = {}, worktrees = [], yes = true, meanwhile = () => {} }) {
  const asked = [];
  const said = [];
  const stopped = [];
  const active = new Set(running);
  const sessions = ['a', 'b', 'c'].map((sessionId) => ({ sessionId }));
  const ctx = load(read('public/folder-stop.js'), { file: 'public/folder-stop.js', globals: {
    window: {}, SidebarMenu: M, cachedAllProjects: [{ projectPath: '/w/harbor', sessions }, { projectPath: '/w/other', sessions: [{ sessionId: 'x' }] }, ...worktrees],
    WORKTREE_PATH, repositoryOf, samePathKey, stateForId: (id) => ({ state: states[id] || 'idle' }),
    isSessionRunning: (id) => active.has(id), sessionBusyState: new Map(busy.map((id) => [id, true])), shortProjectPath: (one) => one.slice(1),
    confirmStopWork: async (project, work, { goesOn }) => { said.push(goesOn); asked.push(plain({ name: project.name, ids: work.sessions.map((s) => s.sessionId), busy: work.busy.map((s) => s.sessionId), tasks: work.tasks })); meanwhile(active); return yes; },
    stopRunningWork: async (work) => { stopped.push(...work.sessions.map((s) => s.sessionId)); assert.equal(work.tasks.length, 0); }, loadProjects() {},
  } });
  return { item: (folder = '/w/harbor', onTop = undefined) => ctx.window.FolderStop.item(folder, onTop), asked, said, stopped, sessions, active };
}

test('stop all: only where something runs, with how many; one question names them, and only those of this folder stop', async () => {
  const page = bootStop({ running: ['a', 'c', 'x'], busy: ['c'] });
  const item = page.item();
  assert.deepEqual([item.label, item.hint], ['Stop all sessions…', '2 running, 1 working']);
  await item.onClick();
  assert.deepEqual(page.asked, [{ name: 'w/harbor', ids: ['a', 'c'], busy: ['c'], tasks: [] }]);
  assert.deepEqual(page.stopped, ['a', 'c']);
  assert.equal(bootStop({ running: ['x'] }).item(), null);
  assert.equal(page.item('/w/gone'), null);
});

test('stop all: a no stops nothing, and one that started while it asked was not named and goes on', async () => {
  const no = bootStop({ running: ['a'], yes: false });
  await no.item().onClick();
  assert.deepEqual(no.stopped, []);
  const later = bootStop({ running: ['a', 'b'], meanwhile: (active) => { active.delete('a'); active.add('c'); } });
  await later.item().onClick();
  assert.deepEqual(later.stopped, ['a', 'b'], 'main says of a that it does not run (stopSessionPlain), or follows it to its new id');
  const ended = bootStop({ running: ['a'] });
  const item = ended.item();
  ended.active.clear();
  await item.onClick();
  assert.deepEqual([ended.asked, ended.stopped], [[], []]);
});

test('stop all: one that works in another window is said to work, and one whose agents go on after its turn', async () => {
  const page = bootStop({ running: ['a', 'b', 'c'], states: { a: 'long', b: 'running', c: 'attention' } });
  assert.equal(page.item().hint, '3 running, 2 working');
  await page.item().onClick();
  assert.deepEqual(page.asked[0].busy, ['a', 'b']);
});

test('stop all: a header on top stops what runs under it, also in worktrees, and says what is not under it and goes on', async () => {
  const [d, e, f] = ['d', 'e', 'f'].map((sessionId) => ({ sessionId }));
  const trees = (folder) => [{ projectPath: `${folder}/.claude/worktrees/one`, sessions: [d, e, f] }];
  // e has no card on top, as an attempt at a task.
  const far = bootStop({ running: ['a', 'd', 'e'], worktrees: trees('/w/far') });
  assert.equal(far.item('/w/far', [d, f]).hint, '1 running');
  await far.item('/w/far', [d, f]).onClick();
  assert.deepEqual([far.said, far.stopped], [['1 more runs in its worktrees and goes on.'], ['d']]);
  const both = bootStop({ running: ['a', 'd'], worktrees: trees('/w/harbor') });
  await both.item('/w/harbor', [both.sessions[0], d]).onClick();
  assert.deepEqual([both.said, both.stopped], [[''], ['a', 'd']], 'one that is under it and of the folder is stopped once');
});

test('stop all: the question says what goes on in the worktrees of the folder, which stand under it in the list', async () => {
  const at = (path, ...ids) => ({ projectPath: path, sessions: ids.map((sessionId) => ({ sessionId })) });
  const worktrees = [at('/w/harbor/.claude/worktrees/one', 'd', 'e'), at('/w/harbor/.claude/worktrees/one/.claude/worktrees/in', 'f'), at('/w/other/.claude/worktrees/two', 'g')];
  const ask = async (running, folder) => { const page = bootStop({ running, worktrees }); await page.item(folder).onClick(); return page; };
  const all = await ask(['a', 'd', 'f', 'g']);
  assert.deepEqual([all.said, all.stopped], [['2 more run in its worktrees and go on.'], ['a']]);
  assert.deepEqual((await ask(['a', 'e'])).said, ['1 more runs in its worktrees and goes on.']);
  assert.deepEqual((await ask(['a', 'g'])).said, ['']);
  assert.deepEqual((await ask(['d', 'e'], '/w/harbor/.claude/worktrees/one')).said, [''], 'the menu of a worktree is for that one');
});

function bootArchive({ fails = [], running = [] } = {}) {
  const calls = [];
  const notes = [];
  const said = [];
  const again = [];
  const ctx = load(read('public/archive-undo.js'), { file: 'public/archive-undo.js', globals: {
    window: { api: { archiveSession: async (id, on) => { if (fails.includes(id)) throw new Error('disk'); calls.push([id, on]); } } },
    sessionMap: new Map([['a', { sessionId: 'a', archived: 1 }]]), activePtyIds: new Set(running), loadProjects() {}, cleanDisplayName: (name) => name,
    showStatusNote: (note) => notes.push(note), sayFailure: (...words) => said.push(words), archiveSessionList: async (list) => { again.push(...plain(list)); }, console: { error() {} },
  } });
  return { ctx, calls, notes, said, again };
}
const three = () => [{ sessionId: 'a', name: 'A', archived: 1 }, { sessionId: 'b', name: 'B', archived: 1 }, { sessionId: 'c', name: 'C', archived: 0 }];

test('unarchive all: those in the archive come back, and Undo puts them there again, but none that runs by now', async () => {
  const page = bootArchive({ running: ['b'] });
  await page.ctx.unarchiveAll(three());
  assert.deepEqual(page.calls, [['a', 0], ['b', 0]]);
  assert.equal(page.ctx.sessionMap.get('a').archived, 0);
  assert.deepEqual([page.notes[0].text, page.notes[0].action.label], ['Unarchived 2 sessions', 'Undo']);
  await page.notes[0].action.run();
  assert.deepEqual(page.again, [{ sessionId: 'a', name: 'A', archived: 0, agreed: 'ended' }], 'one that starts while the others are put away is not stopped');
});

test('unarchive all: what did not work is said, and Undo is for the others', async () => {
  const page = bootArchive({ fails: ['a'] });
  await page.ctx.unarchiveAll(three());
  assert.equal(page.notes[0].text, 'Unarchived “B”');
  assert.match(page.said[0][0], /“A” is still in the archive/);
  const none = bootArchive({ fails: ['a', 'b'] });
  await none.ctx.unarchiveAll(three());
  assert.equal(none.notes.length, 0);
  assert.match(none.said[0][0], /2 sessions are still in the archive/);
});

test('both stand with "Archive all sessions…", and are left out where there is nothing to do', () => {
  const project = { sessions: [{ sessionId: 's', archived: 1 }] };
  const stopAll = { label: 'Stop all sessions…' };
  const did = [];
  const items = (acts) => { const list = M.headerItems(project, { start: {}, ...acts }); return { last: list.slice(list.findLastIndex((item) => item.sep) + 1).map((item) => item.label), back: list.find((item) => item.label === 'More').submenu.find((item) => item.label === 'Unarchive all sessions') }; };
  const { last, back } = items({ stopAll, unarchiveAll: () => did.push('unarchive') });
  assert.deepEqual(last, ['Archive all sessions…', 'Stop all sessions…']);
  assert.equal(back.hint, '1 archived', 'a search leaves fewer in the list than the folder has');
  back.onClick();
  assert.deepEqual(did, ['unarchive']);
  assert.deepEqual(items({ stopAll: null, unarchiveAll: null }), { last: ['Archive all sessions…'], back: undefined });
});
