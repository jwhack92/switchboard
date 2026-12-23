'use strict';

// The one menu of a session (public/sidebar-menu.js): which items it has for
// which session, in which order, and that each does its own thing.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const M = require('../public/sidebar-menu.js');

const s = { sessionId: 's1' };
const live = { alive: true, dismissible: false, unread: false, starred: false, muted: false, isTerminal: false, archived: false };
const calls = [];
const act = Object.fromEntries(['stop', 'dismiss', 'rename', 'fork', 'messageHistory', 'changedFiles', 'toggleUnread', 'resumeWithOptions',
  'togglePin', 'toggleMute', 'moveToWindow', 'details', 'copyId', 'toggleArchive', 'takeBack', 'setAside', 'agents', 'work', 'labels', 'keepCopy'].map((name) => [name, () => calls.push(name)]));
const names = (items) => items.map((i) => (i.sep ? '-' : i.label));
const labels = (items) => names(items).filter((name) => name !== '-');
const disabled = (items) => items.filter((i) => i.disabled).map((i) => i.label);
const more = (items) => items.find((i) => i.label === 'More').submenu;
/** With those behind "More". */
const all = (items) => items.flatMap((i) => (i.submenu ? [i, ...all(i.submenu)] : [i]));

test('session menu of a live Claude session: reading first, stopping and archiving last, the rest behind "More"', () => {
  const items = M.sessionItems(s, live, act);
  assert.deepEqual(names(items), ['Message history', 'Changed files', 'Details', 'Fork', '-', 'Rename…', 'Pin', 'Mark as unread', '-', 'Move to window…', 'More', '-', 'Stop', 'Archive']);
  assert.deepEqual(names(more(items)), ['Agents', 'Work of this session', '-', 'Labels…', 'Mute', 'Keep a copy', '-', 'Copy session ID']);
});

test('the model is changed only where a program runs that takes it', () => {
  const has = (facts) => labels(more(M.sessionItems(s, { ...live, ...facts }, { ...act, model() {} }))).includes('Model and effort\u2026');
  assert.deepEqual([has({}), has({ alive: false }), has({ isTerminal: true })], [true, false, false]);
});

test('no more than eleven entries come before "More", whatever the session is', () => {
  const moves = { label: 'Move to project', items: [{ label: 'Tide' }] };
  for (const facts of [live, { ...live, alive: false, dismissible: true }, { ...live, aside: 'until 3:00 PM', canSetAside: true }, { ...live, alive: false, aside: 'set aside' }]) {
    const l = labels(M.sessionItems(s, facts, act, { moves, parts: [{ label: '1' }, { label: '2' }] }));
    assert.ok(l.indexOf('More') <= 11, l.join());
  }
});

test('one that stopped at a limit has an entry to go on, and what it was started with is behind "More" then', () => {
  globalThis.StartOptions = { describe: () => ({ short: 'Opus', long: 'Model: Opus' }) };
  try {
    const items = M.sessionItems(s, { ...live, aside: '', canSetAside: true, afterLimit: { label: 'Go on after 3:00 PM' } }, act, { moves: { label: 'Move to project', items: [{ label: 'Tide' }] } });
    const l = labels(items);
    assert.ok(l.includes('Go on after 3:00 PM') && l.indexOf('More') <= 11, l.join());
    assert.ok(!l.includes('Started with: Opus') && labels(more(items)).includes('Started with: Opus'));
    assert.ok(labels(M.sessionItems(s, live, act)).includes('Started with: Opus'));
  } finally { delete globalThis.StartOptions; }
});

test('an entry has the same place whether the session runs or not', () => {
  const both = [live, { ...live, alive: false, dismissible: true }].map((facts) => labels(M.sessionItems(s, facts, act)));
  const shared = both.map((l) => l.filter((label) => both.every((other) => other.includes(label))));
  assert.deepEqual(shared[0], shared[1]);
});

test('an exited row shows Dismiss in place of Stop; a row neither live nor dismissible shows neither', () => {
  assert.deepEqual(labels(M.sessionItems(s, { ...live, alive: false, dismissible: true }, act)).slice(-2), ['Dismiss', 'Archive']);
  const none = labels(M.sessionItems(s, { ...live, alive: false }, act));
  assert.equal(none.includes('Stop') || none.includes('Dismiss'), false);
});

test('read, pinned, muted and archived flip their labels', () => {
  const l = labels(all(M.sessionItems(s, { ...live, unread: true, starred: true, muted: true, archived: true }, act)));
  for (const want of ['Mark as read', 'Unpin', 'Unmute', 'Unarchive']) assert.ok(l.includes(want), want);
});

test('only an archived session can be deleted for good, and not while it runs', () => {
  const remove = { ...act, deleteForGood: () => calls.push('deleteForGood') };
  const item = (facts) => M.sessionItems(s, { ...live, alive: false, ...facts }, remove).find((i) => i.label === 'Delete for good…');
  assert.equal(item({}), undefined);
  assert.equal(item({ archived: true, isTerminal: true }), undefined);
  assert.equal(!!item({ archived: true }).disabled, false);
  assert.equal(item({ archived: true, alive: true }).disabled, true);
});

test('set aside: offered where something could call for the user; one that is aside can be brought back, in the menu and on the row', () => {
  const aside = (facts) => labels(M.sessionItems(s, { ...live, ...facts }, act)).filter((label) => /aside|back/i.test(label));
  assert.deepEqual(aside({}), []);
  assert.deepEqual(aside({ aside: '', canSetAside: true }), ['Set aside…']);
  assert.deepEqual(aside({ aside: 'until 3:00 PM', canSetAside: true }), ['Bring back', 'Set aside until another time…']);
  assert.deepEqual(M.rowActions({ alive: true, dismissible: false, isTerminal: false, aside: true }), ['back', 'stop', 'archive', 'more']);
});

test('for a session of Claude alone, behind "More": its agents, its labels, a copy of it, and all parts of its work when there are several', () => {
  const behind = (facts, more_) => labels(more(M.sessionItems(s, { ...live, ...facts }, act, more_)));
  assert.deepEqual(behind({ isTerminal: true }), ['Mute', 'Copy session ID']);
  assert.ok(behind({ keepCopy: true }).includes('Stop keeping a copy'));
  const parts = [{ label: '2. now' }, { label: '1. before' }];
  assert.equal(behind({}, { parts: parts.slice(1) }).includes('All parts'), false);
  const all_ = more(M.sessionItems(s, live, act, { parts })).find((i) => i.label === 'All parts');
  assert.deepEqual(labels(all_.submenu), ['2. now', '1. before']);
});

test('a terminal has its details, and nothing to read, to fork or to archive', () => {
  assert.deepEqual(labels(M.sessionItems(s, { ...live, isTerminal: true }, act)), ['Details', 'Rename…', 'Pin', 'Mark as unread', 'Move to window…', 'More', 'Stop']);
});

test('only one that has ended can be resumed with options, and only one that runs can change windows', () => {
  const [on, off] = [live, { ...live, alive: false }].map((facts) => labels(M.sessionItems(s, facts, act)));
  assert.deepEqual([on.includes('Resume with options…'), off[0]], [false, 'Resume with options…']);
  assert.deepEqual([on.includes('Move to window…'), off.includes('Move to window…')], [true, false]);
});

test('where it can be filed is one row, and none when there is nowhere', () => {
  const rows = (items) => M.sessionItems(s, live, act, { moves: { label: 'Move to project', items } }).filter((i) => i.label === 'Move to project');
  assert.deepEqual(rows([]), []);
  assert.deepEqual(labels(rows([{ label: 'Tide' }])[0].submenu), ['Tide']);
});

test('each item calls its own action once and nothing else', () => {
  const wanted = { 'Message history': 'messageHistory', 'Changed files': 'changedFiles', Details: 'details', Fork: 'fork', 'Rename…': 'rename', Pin: 'togglePin', 'Mark as unread': 'toggleUnread',
    'Set aside…': 'setAside', 'Move to window…': 'moveToWindow', Agents: 'agents', 'Work of this session': 'work', 'Labels…': 'labels', Mute: 'toggleMute', 'Keep a copy': 'keepCopy', 'Copy session ID': 'copyId', Stop: 'stop', Archive: 'toggleArchive' };
  const items = all(M.sessionItems(s, { ...live, canSetAside: true }, act)).filter((i) => i.onClick);
  assert.deepEqual(items.map((i) => i.label), Object.keys(wanted));
  for (const item of items) {
    calls.length = 0;
    item.onClick();
    assert.deepEqual(calls, [wanted[item.label]], item.label);
  }
  calls.length = 0;
  const ended = M.sessionItems(s, { ...live, alive: false, dismissible: true, aside: 'set aside' }, act);
  for (const label of ['Dismiss', 'Resume with options…', 'Bring back']) ended.find((i) => i.label === label).onClick();
  assert.deepEqual(calls, ['dismiss', 'resumeWithOptions', 'takeBack']);
});

test('the buttons under the pointer: a live row stops, a dead one dismisses, a terminal has no archive, every row has the menu', () => {
  const row = { alive: false, dismissible: false, isTerminal: false };
  assert.deepEqual(M.rowActions({ ...row, alive: true }), ['stop', 'archive', 'more']);
  assert.deepEqual(M.rowActions({ ...row, dismissible: true }), ['dismiss', 'archive', 'more']);
  assert.deepEqual(M.rowActions(row), ['archive', 'more']);
  assert.deepEqual(M.rowActions({ ...row, alive: true, isTerminal: true }), ['stop', 'more']);
});

test('folder menu: a new session first, archiving last, each calling its action', () => {
  const project = { projectPath: 'C:/work/tools', sessions: [{ sessionId: 's1', archived: 0 }] };
  const did = [];
  const does = (names) => Object.fromEntries(names.map((name) => [name, () => did.push(name)]));
  const { first, last } = M.headerItems(project, { ...does(['tasks', 'schedule', 'search', 'group', 'settings', 'archiveAll']), star: { label: 'Star: keep at the top', onClick: () => did.push('star') }, start: does(['claude', 'options', 'prompt', 'attempts', 'terminal']) });
  assert.deepEqual(names(first), ['New session', '-', 'Tasks…', 'New scheduled task…', '-', 'Search in this folder', 'Star: keep at the top', 'Group…', 'Folder settings…']);
  assert.deepEqual(names(first[0].submenu), ['Claude', 'Claude with options…', 'Claude with a saved prompt…', 'Several attempts…', 'Terminal']);
  assert.deepEqual(names(last), ['Archive all sessions…']);
  for (const item of all([...first, ...last])) item.onClick?.();
  assert.deepEqual(did, ['claude', 'options', 'prompt', 'attempts', 'terminal', 'tasks', 'schedule', 'search', 'star', 'group', 'settings', 'archiveAll']);
  // Nothing there to archive.
  const tree = M.headerItems(project, { start: {}, ...does(['merge', 'removeTree']) }).first.map((item) => item.label);
  assert.deepEqual(tree.slice(tree.indexOf('Merge into…'), tree.indexOf('Merge into…') + 2), ['Merge into…', 'Remove worktree…']);
  assert.ok(!first.some((item) => item.label === 'Remove worktree…'), 'a folder that is no worktree has none');
  assert.deepEqual(disabled(M.headerItems({ ...project, sessions: [{ sessionId: 's1', archived: 1 }] }, { start: {} }).last), ['Archive all sessions…']);
});

test('the menu code is loaded before the list that opens it', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const at = html.indexOf('<script defer src="sidebar-menu.js">');
  assert.ok(at > 0 && at < html.indexOf('<script defer src="sidebar.js">'));
});
