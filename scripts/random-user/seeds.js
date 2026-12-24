'use strict';

// The seeds that stay in the smoke check (`npm run smoke -- --random`, and part of --all):
// those of which each did something the others had not done (scripts/random-user/choose.js), and
// the shortest ways to the faults that were found.
//
// Each copy of the app does several of them one after the other: a step names what it wants, never
// what is there, so a list can begin at any state. 14 sessions run in three windows.

const { makeSteps } = require('./steps');

const STEPS = 13;
const SEEDS = [5, 13, 16, 22, 23, 25, 26, 29, 36, 45, 46, 47, 48, 51, 53, 58, 65, 71, 73, 77];

/** The shortest ways to faults that are repaired. Each brings up again what it once found. */
const FOUND = [
  // The keyboard went to the terminal behind the graph of the notes.
  [{ w: 2, kind: 'graph', act: 'button', n: 1 }, { w: 2, kind: 'view', view: 'prompts', s: 27 }, { w: 2, kind: 'headerMenu', label: 'Agents', way: 'click' }, { w: 1, kind: 'search', text: 'boat' }],
  // The rows had the height of the shorter list when the place was looked for.
  [{ w: 2, kind: 'open', s: 17, how: 'click' }, { w: 2, kind: 'placeKept', n: 2, how: 'Pinned' }],
  // Another look held a window up, for each hidden terminal measured its letters.
  [{ w: 0, kind: 'graph', act: 'filter', n: 2 }, { w: 0, kind: 'look', look: 'light' }, { w: 0, kind: 'leave', how: 'sessions' }, { w: 0, kind: 'look', look: 'system' }],
  // The keyboard was in the search box, went to "Later", and that went away with its notice.
  [{ w: 1, kind: 'notice', act: 'update', n: 1 }, { w: 1, kind: 'search', text: 'zzz' }, { w: 1, kind: 'notice', act: 'later', n: 3 }],
  // The line and the sessions of a project that is worked in lay over the settings.
  [{ w: 1, kind: 'projectRow', n: 8 }, { w: 1, kind: 'setting', set: 'chrome', n: 2, p: null, end: 'Enter', undo: true }],
  // The settings of a folder showed what was before another window changed it, there or for the app.
  [{ w: 0, kind: 'setting', set: 'permissionMode', n: 0, p: 0, end: 'Enter' }, { w: 1, kind: 'setting', set: 'chrome', n: 0, p: 0, end: 'Enter' }, { w: 1, kind: 'setting', set: 'worktree', n: 0, p: null, end: 'Enter' }],
  // With larger text in a small window the name of a session went on under "...". And the usual size again.
  [{ w: 0, kind: 'setting', set: 'uiScale', n: 1, p: null, end: 'Enter' }, { w: 2, kind: 'scale', scale: 2, width: 1600, height: 1200 }, { w: 2, kind: 'projectRow', n: 0 }, { w: 0, kind: 'setting', set: 'uiScale', n: 1, p: null, end: 'Enter' }],
  // Typed, and gone with the page: the name of a new set, those of a project after a crash, and a search.
  [{ w: 1, kind: 'typed', field: 'set name', by: 'reload', keep: false }, { w: 1, kind: 'typed', field: 'branch', by: 'crash', keep: false }, { w: 2, kind: 'typed', field: 'search', by: 'reload', keep: false }],
  // The button in the bar of a changed file went away with the keyboard.
  [{ w: 1, kind: 'file', act: 'type', where: 'panel', n: 0, end: 'save' }, { w: 1, kind: 'file', act: 'under', where: 'panel', n: 0, end: 'save' }, { w: 1, kind: 'file', act: 'notice', where: 'panel', n: 1, end: 'save' }],
  // The words for an amended commit went away when that one was pushed meanwhile. It hangs on the timing; scripts/smoke/git-commit.js shows it each time.
  [{ w: 0, kind: 'pullMake', act: 'make', end: 'Escape', hurry: true }, { w: 0, kind: 'gitTab', act: 'amend', n: 1, answer: 'yes', end: 'Enter' }],
  // The app was aborted at the end of a quit, now and then: here one session ignores that it shall end.
  [{ w: 0, kind: 'quit', answer: 'stop', restore: 'off' }],
];

/** The lists for so many copies of the app. from: which of them a step belongs to, for the message about a failure. */
function lists(copies) {
  const parts = [...FOUND.map((steps, i) => ({ name: `found ${i + 1}`, steps })), ...SEEDS.map((seed) => ({ name: `seed ${seed}`, steps: makeSteps(seed, STEPS) }))];
  const all = Array.from({ length: copies }, () => []);
  parts.forEach(({ name, steps }, i) => all[i % copies].push(...steps.map((step) => ({ ...step, from: name }))));
  return all.map((steps) => steps.map((step, i) => ({ ...step, at: i + 1 })));
}

module.exports = { STEPS, SEEDS, FOUND, lists };
