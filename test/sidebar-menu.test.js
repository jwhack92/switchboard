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

test('session menu of a live Claude session: go there, do something with it, look at it, put it away, end it; behind "More" the same order, then what is copied', () => {
  const items = M.sessionItems(s, { ...live, canSetAside: true }, act);
  assert.deepEqual(names(items), ['Move to window…', 'Rename…', 'Pin', 'Mark as unread', 'Set aside…', '-', 'Message history', 'Changed files', 'Details', 'More', '-', 'Archive', 'Stop']);
  assert.deepEqual(names(more(items)), ['Fork', 'Labels…', 'Mute', 'Keep a copy', '-', 'Agents', 'Work of this session', '-', 'Copy session ID']);
  assert.deepEqual(names(more(M.sessionItems(s, live, act, { more: { act: [{ label: 'Turn on Remote Control' }], look: [{ label: 'Open pull request #1' }], copy: [{ label: 'Copy link' }] } }))),
    ['Fork', 'Labels…', 'Mute', 'Keep a copy', 'Turn on Remote Control', '-', 'Agents', 'Work of this session', 'Open pull request #1', '-', 'Copy link']);
});

/** Every state a session can be in, two at a time as one can follow the other while nobody looks. */
const STATES = {
  runs: { ...live, canSetAside: true }, 'runs, set aside': { ...live, canSetAside: true, aside: 'until 3:00 PM' }, 'runs, archived': { ...live, canSetAside: true, archived: true },
  'runs, at a limit': { ...live, canSetAside: true, afterLimit: { label: 'Go on after 3:00 PM' } }, 'ended, at a limit': { ...live, alive: false, afterLimit: { label: 'Go on after 3:00 PM' } },
  ended: { ...live, alive: false }, 'ended, its row can go': { ...live, alive: false, dismissible: true }, 'ended, asks': { ...live, alive: false, canSetAside: true },
  'ended, archived': { ...live, alive: false, archived: true }, 'ended, archived, its row can go': { ...live, alive: false, archived: true, dismissible: true },
};

test('what ends or deletes a session never stands where another entry stood a moment before', () => {
  const moves = { label: 'Move to project', items: [{ label: 'Tide' }] };
  const menus = Object.entries(STATES).map(([state, facts]) => [state, names(M.sessionItems(s, facts, { ...act, deleteForGood() {}, model() {} }, { moves }))]);
  for (const [state, menu] of menus) {
    for (const end of ['Stop', 'Delete for good…']) {
      const at = menu.indexOf(end);
      if (at < 0) continue;
      for (const [before, other] of menus) assert.ok([undefined, end, 'Dismiss'].includes(other[at]), `${end} of one that ${state} stands where ${other[at]} was while it ${before}`);
    }
  }
});

test('what does nothing just now but keeps its place is gray and says why', () => {
  const of = (facts, label) => M.sessionItems(s, facts, { ...act, deleteForGood() {} }).find((item) => item.label === label);
  assert.deepEqual([of(STATES.ended, 'Set aside…').disabled, of(STATES.runs, 'Set aside…').disabled], [true, false]);
  assert.equal(of(STATES['ended, archived'], 'Stop').disabled, true);
  for (const facts of Object.values(STATES)) for (const item of M.sessionItems(s, facts, { ...act, deleteForGood() {} })) if (item.disabled) assert.ok(item.title, item.label);
});

test('a session can be started again with its first message, a terminal cannot', () => {
  const has = (facts) => labels(more(M.sessionItems(s, { ...live, ...facts }, { ...act, startAgain() {} }))).includes('New session with its first message…');
  assert.deepEqual([has({}), has({ alive: false }), has({ isTerminal: true })], [true, true, false]);
});

test('the model is changed only where a program runs that takes it', () => {
  const has = (facts) => labels(more(M.sessionItems(s, { ...live, ...facts }, { ...act, model() {} }))).includes('Model and effort\u2026');
  assert.deepEqual([has({}), has({ alive: false }), has({ isTerminal: true })], [true, false, false]);
});

test('no more than eight entries come before "More", whatever the session is', () => {
  const moves = { label: 'Move to project', items: [{ label: 'Tide' }] };
  for (const facts of [live, { ...live, alive: false, dismissible: true }, { ...live, aside: 'until 3:00 PM', canSetAside: true }, { ...live, alive: false, aside: 'set aside' }]) {
    const l = labels(M.sessionItems(s, facts, act, { moves, parts: [{ label: '1' }, { label: '2' }] }));
    assert.ok(l.indexOf('More') <= 8 && l.length <= 12, l.join());
  }
});

test('one that stopped at a limit has the entry to go on first, and what stood there is behind "More" then', () => {
  globalThis.StartOptions = { describe: () => ({ short: 'Opus', long: 'Model: Opus' }) };
  try {
    const items = M.sessionItems(s, { ...live, aside: '', canSetAside: true, afterLimit: { label: 'Go on after 3:00 PM' } }, act, { moves: { label: 'Move to project', items: [{ label: 'Tide' }] } });
    const l = labels(items);
    assert.equal(l[0], 'Go on after 3:00 PM');
    assert.deepEqual([l.includes('Move to window…'), labels(more(items))[0]], [false, 'Move to window…']);
    assert.ok(labels(more(items)).includes('Started with: Opus'));
    assert.equal(l.length, labels(M.sessionItems(s, live, act)).length, 'and the menu is as long as without it');
  } finally { delete globalThis.StartOptions; }
});

test('an entry has the same place whether the session runs or not', () => {
  const both = [live, { ...live, alive: false, dismissible: true }].map((facts) => labels(M.sessionItems(s, facts, act)));
  const shared = both.map((l) => l.filter((label) => both.every((other) => other.includes(label))));
  assert.deepEqual(shared[0], shared[1]);
});

test('an exited row shows Dismiss in place of Stop; a row neither live nor dismissible shows neither', () => {
  assert.deepEqual(labels(M.sessionItems(s, { ...live, alive: false, dismissible: true }, act)).slice(-2), ['Archive', 'Dismiss']);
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
  const aside = (facts) => { const items = M.sessionItems(s, { ...live, ...facts }, act); return [items, more(items)].map((some) => labels(some).filter((label) => /aside|back/i.test(label))); };
  assert.deepEqual(aside({ aside: '', canSetAside: true }), [['Set aside…'], []]);
  assert.deepEqual(aside({ aside: 'until 3:00 PM', canSetAside: true }), [['Bring back'], ['Set aside until another time…']]);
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
  assert.deepEqual(labels(M.sessionItems(s, { ...live, isTerminal: true }, act)), ['Move to window…', 'Rename…', 'Pin', 'Mark as unread', 'Set aside…', 'Details', 'More', 'Stop']);
});

test('Dismiss of a terminal that has ended is where Stop was, not where another entry was', () => {
  const [runs, ended] = [{}, { alive: false, dismissible: true }].map((facts) => M.sessionItems(s, { ...live, isTerminal: true, ...facts }, act));
  assert.equal(labels(runs).at(-1), 'Stop');
  assert.equal(labels(ended).at(-1), 'Dismiss');
  assert.equal(ended.length, runs.length);
  assert.equal(ended[0].disabled, true);
  assert.ok(ended[0].title, 'and it says why');
});

test('only one that has ended can be resumed with options, and only one that runs can change windows', () => {
  const [on, off] = [live, { ...live, alive: false }].map((facts) => labels(M.sessionItems(s, facts, act)));
  assert.deepEqual([on.includes('Resume with options…'), off[0]], [false, 'Resume with options…']);
  assert.deepEqual([on.includes('Move to window…'), off.includes('Move to window…')], [true, false]);
});

test('where it can be filed is one row, and none when there is nowhere', () => {
  const rows = (items) => more(M.sessionItems(s, live, act, { moves: { label: 'Move to project', items } })).filter((i) => i.label === 'Move to project');
  assert.deepEqual(rows([]), []);
  assert.deepEqual(labels(rows([{ label: 'Tide' }])[0].submenu), ['Tide']);
});

test('each item calls its own action once and nothing else', () => {
  const wanted = { 'Move to window…': 'moveToWindow', 'Rename…': 'rename', Pin: 'togglePin', 'Mark as unread': 'toggleUnread', 'Set aside…': 'setAside', 'Message history': 'messageHistory', 'Changed files': 'changedFiles', Details: 'details',
    Fork: 'fork', 'Labels…': 'labels', Mute: 'toggleMute', 'Keep a copy': 'keepCopy', Agents: 'agents', 'Work of this session': 'work', 'Copy session ID': 'copyId', Archive: 'toggleArchive', Stop: 'stop' };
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

test('folder menu: its page first, then a new session, archiving and stopping last, what is rare behind "More", each calling its action', () => {
  const project = { projectPath: 'C:/work/tools', sessions: [{ sessionId: 's1', archived: 0 }] };
  const did = [];
  const does = (names) => Object.fromEntries(names.map((name) => [name, () => did.push(name)]));
  const place = Object.fromEntries([['open', 'Open folder'], ['web', 'Open repository in the browser'], ['copy', 'Copy path']].map(([part, label]) => [part, [{ label, onClick: () => did.push(part) }]]));
  const acts = { ...does(['page', 'tasks', 'schedule', 'search', 'group', 'settings', 'archiveAll']), star: { label: 'Star: keep at the top', onClick: () => did.push('star') }, start: does(['claude', 'options', 'prompt', 'attempts', 'terminal']) };
  const items = M.headerItems(project, acts, place);
  assert.deepEqual(names(items), ['Open project page', '-', 'New session', 'Tasks…', '-', 'Search in this folder', 'Open folder', 'More', '-', 'Archive all sessions…']);
  assert.deepEqual(names(more(items)), ['New scheduled task…', 'Star: keep at the top', 'Group…', 'Folder settings…', '-', 'Open repository in the browser', '-', 'Copy path']);
  assert.deepEqual(names(items[2].submenu), ['Claude', 'Claude with options…', 'Claude with a saved prompt…', 'Several attempts…', 'Terminal']);
  for (const item of all(items)) item.onClick?.();
  assert.deepEqual(did, ['page', 'claude', 'options', 'prompt', 'attempts', 'terminal', 'tasks', 'search', 'open', 'schedule', 'star', 'group', 'settings', 'web', 'copy', 'archiveAll']);
  // A worktree. What removes it stays where it is when the last session has stopped and all are archived.
  const tree = (sessions, stopAll) => names(M.headerItems({ ...project, sessions }, { ...acts, ...does(['merge', 'removeTree']), stopAll }, place));
  const runs = tree(project.sessions, { label: 'Stop all sessions…' });
  assert.deepEqual([runs[4], ...runs.slice(-3)], ['Merge into…', 'Archive all sessions…', 'Remove worktree…', 'Stop all sessions…']);
  assert.deepEqual(tree([{ sessionId: 's1', archived: 1 }], null), runs.slice(0, -1));
  assert.ok(!names(items).includes('Remove worktree…'), 'a folder that is no worktree has none');
  const none = M.headerItems({ ...project, sessions: [{ sessionId: 's1', archived: 1 }] }, { start: {} });
  assert.deepEqual(disabled(none), ['Archive all sessions…']);
  assert.ok(none.at(-1).title);
});

test('what main says late goes to what is done with a session, also in a list without a line', () => {
  const list = [{ label: 'Fork' }, { sep: true }, { label: 'Agents' }];
  M.addToFirst(list, { label: 'Bring in main…' });
  assert.deepEqual(names(list), ['Fork', 'Bring in main…', '-', 'Agents']);
  const short = [{ label: 'Fork' }];
  M.addToFirst(short, { label: 'Bring in main…' });
  assert.deepEqual(names(short), ['Fork', 'Bring in main…']);
});

test('an entry main still has to say something about is there at once, and only says something else afterwards', () => {
  const waiting = { label: 'Bring in the main branch…' };
  const list = [{ label: 'Fork' }, { sep: true }, { label: 'Agents' }];
  // Answered before the menu that holds it is on the screen: as if it had been known.
  M.addWhenKnown(list, undefined, waiting)({ label: 'Bring in main…', hint: '2 behind' });
  assert.deepEqual(names(list), ['Fork', 'Bring in main…', '-', 'Agents']);
  const gone = [{ label: 'Fork' }];
  M.addWhenKnown(gone, undefined, waiting)(null);
  assert.deepEqual(names(gone), ['Fork']);
  // On the screen already.
  for (const [found, wanted] of [[{ label: 'Bring in main…', hint: '2 behind' }, ['Bring in main…', '2 behind', false]], [null, [undefined, 'does not apply', true]]]) {
    const open = [{ label: 'Fork' }];
    const settle = M.addWhenKnown(open, undefined, waiting);
    assert.deepEqual([names(open), open[1].disabled, open[1].hint], [['Fork', 'Bring in the main branch…'], true, 'looking…']);
    const written = [];
    open[1].onRow((change) => written.push(change));
    settle(found);
    assert.deepEqual(written.map(({ label, hint, disabled }) => [label, hint, disabled]), [wanted]);
    assert.equal(open.length, 2, 'nothing moves');
  }
  const none = [{ label: 'Fork' }];
  M.addWhenKnown(none, null, waiting);
  assert.deepEqual(names(none), ['Fork'], 'known not to apply');
});

test('the menu code is loaded before the list that opens it', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const at = html.indexOf('<script defer src="sidebar-menu.js">');
  assert.ok(at > 0 && at < html.indexOf('<script defer src="sidebar.js">'));
});
