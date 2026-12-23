'use strict';

// The seeds that stay in the smoke check (`npm run smoke -- --random`, and part of --all):
// those of which each did something the others had not done (scripts/random-user/choose.js), and
// the shortest ways to the faults that were found.
//
// Each copy of the app does several of them one after the other: a step names what it wants, never
// what is there, so a list can begin at any state. 14 sessions run in three windows.

const { makeSteps } = require('./steps');

const STEPS = 22;
const SEEDS = [2, 3, 4, 6, 8, 18, 19, 23, 24, 32, 36, 40, 44, 49, 50, 52, 55, 60, 62, 68];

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
];

/** The lists for so many copies of the app. from: which of them a step belongs to, for the message about a failure. */
function lists(copies) {
  const parts = [...FOUND.map((steps, i) => ({ name: `found ${i + 1}`, steps })), ...SEEDS.map((seed) => ({ name: `seed ${seed}`, steps: makeSteps(seed, STEPS) }))];
  const all = Array.from({ length: copies }, () => []);
  parts.forEach(({ name, steps }, i) => all[i % copies].push(...steps.map((step) => ({ ...step, from: name }))));
  return all.map((steps) => steps.map((step, i) => ({ ...step, at: i + 1 })));
}

module.exports = { STEPS, SEEDS, FOUND, lists };
