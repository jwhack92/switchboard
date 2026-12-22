'use strict';

// The one menu of a Sessions row (public/sidebar-menu.js): which items it has
// for which session, and that each does its own thing.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const M = require('../public/sidebar-menu.js');

const s = { sessionId: 's1' };
const live = { alive: true, dismissible: false, unread: false, starred: false, muted: false, isTerminal: false, archived: false };
const calls = [];
const act = Object.fromEntries(['stop', 'dismiss', 'rename', 'fork', 'viewMessages', 'agents', 'changedFiles', 'toggleUnread', 'resumeWithConfig',
  'togglePin', 'toggleMute', 'moveToWindow', 'copyId', 'toggleArchive'].map((name) => [name, () => calls.push(name)]));
const labels = (items) => items.filter((i) => i.label).map((i) => i.label);
const disabled = (items) => items.filter((i) => i.disabled).map((i) => i.label);

test('session menu: the thirteen items in order for a live Claude session', () => {
  assert.deepEqual(labels(M.sessionItems(s, live, act)), ['Stop', 'Rename…', 'Fork', 'View messages', 'Agents', 'Changed files', 'Mark as unread', 'Resume with config…', 'Pin', 'Mute', 'Move to window…', 'Copy session ID', 'Archive']);
});

test('an exited row shows Dismiss in place of Stop; a row neither live nor dismissible shows neither', () => {
  assert.equal(labels(M.sessionItems(s, { ...live, alive: false, dismissible: true }, act))[0], 'Dismiss');
  const none = labels(M.sessionItems(s, { ...live, alive: false }, act));
  assert.equal(none.includes('Stop') || none.includes('Dismiss'), false);
  assert.equal(none[0], 'Rename…');
});

test('read, pinned, muted and archived flip their labels', () => {
  const l = labels(M.sessionItems(s, { ...live, unread: true, starred: true, muted: true, archived: true }, act));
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

test('set aside: offered where something could call for the user; one that is aside can be taken back, in the menu and on the row', () => {
  const aside = (facts) => labels(M.sessionItems(s, { ...live, ...facts }, act)).filter((label) => /aside|back/i.test(label));
  assert.deepEqual(aside({}), []);
  assert.deepEqual(aside({ aside: '', canSetAside: true }), ['Set aside…']);
  assert.deepEqual(aside({ aside: 'until 3:00 PM', canSetAside: true }), ['Take it back', 'Set aside until another time…']);
  assert.deepEqual(M.rowActions({ alive: true, dismissible: false, isTerminal: false, aside: true }), ['back', 'stop', 'archive', 'more']);
});

test('labels: for a session of Claude, not for a terminal', () => {
  const has = (facts) => labels(M.sessionItems(s, { ...live, ...facts }, { ...act, labels: () => {} })).includes('Labels…');
  assert.deepEqual([has({}), has({ isTerminal: true })], [true, false]);
});

test('a terminal row: Stop, Rename…, Mark as unread, Pin, Mute, Move to window…, Copy session ID', () => {
  assert.deepEqual(labels(M.sessionItems(s, { ...live, isTerminal: true }, act)), ['Stop', 'Rename…', 'Mark as unread', 'Pin', 'Mute', 'Move to window…', 'Copy session ID']);
});

test('a session that runs cannot be resumed, and only one that runs can change windows', () => {
  assert.deepEqual(disabled(M.sessionItems(s, live, act)), ['Resume with config…']);
  assert.deepEqual(disabled(M.sessionItems(s, { ...live, alive: false }, act)), ['Move to window…']);
});

test('each item calls its own action once and nothing else', () => {
  const names = ['stop', 'rename', 'fork', 'viewMessages', 'agents', 'changedFiles', 'toggleUnread', 'resumeWithConfig', 'togglePin', 'toggleMute', 'moveToWindow', 'copyId', 'toggleArchive'];
  M.sessionItems(s, live, act).filter((i) => i.label).forEach((item, n) => {
    calls.length = 0;
    item.onClick();
    assert.deepEqual(calls, [names[n]], item.label);
  });
  calls.length = 0;
  M.sessionItems(s, { ...live, alive: false, dismissible: true }, act)[0].onClick();
  assert.deepEqual(calls, ['dismiss']);
});

test('the buttons under the pointer: a live row stops, a dead one dismisses, a terminal has no archive, every row has the menu', () => {
  const row = { alive: false, dismissible: false, isTerminal: false };
  assert.deepEqual(M.rowActions({ ...row, alive: true }), ['stop', 'archive', 'more']);
  assert.deepEqual(M.rowActions({ ...row, dismissible: true }), ['dismiss', 'archive', 'more']);
  assert.deepEqual(M.rowActions(row), ['archive', 'more']);
  assert.deepEqual(M.rowActions({ ...row, alive: true, isTerminal: true }), ['stop', 'more']);
});

test('header menu: Tasks…, Create scheduled task…, Search in this project, Project settings…, Group…, Archive all sessions…, each calling its action', () => {
  const project = { projectPath: 'C:/work/tools', sessions: [{ sessionId: 's1', archived: 0 }] };
  const names = ['tasks', 'schedule', 'search', 'settings', 'group', 'archiveAll'];
  const did = [];
  const items = M.headerItems(project, Object.fromEntries(names.map((name) => [name, () => did.push(name)])));
  assert.deepEqual(labels(items), ['Tasks…', 'Create scheduled task…', 'Search in this project', 'Project settings…', 'Group…', 'Archive all sessions…']);
  for (const item of items) item.onClick?.();
  assert.deepEqual(did, names);
  // Nothing there to archive.
  assert.deepEqual(disabled(M.headerItems({ ...project, sessions: [{ sessionId: 's1', archived: 1 }] }, {})), ['Archive all sessions…']);
});

test('the menu code is loaded before the list that opens it', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const at = html.indexOf('<script defer src="sidebar-menu.js">');
  assert.ok(at > 0 && at < html.indexOf('<script defer src="sidebar.js">'));
});
