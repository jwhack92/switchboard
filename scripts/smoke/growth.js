'use strict';

// Finds out WHICH list grows, for the rounds (rounds.js). measure.js counts the
// entries of all Maps and Sets together; most of the app's are inside a function,
// where the debugger has no name for them. So each one that is alive is
// remembered (weakly) with its size at every look, and those that got longer
// between all of the looks are told with their newest keys, which are easy to
// find in the code. Nothing here is part of the app.

const { alive, collectGarbage } = require('./measure');

/** Runs in the page or the main process, `all` being every living object of one kind. */
const LOOK = `(() => {
  const looks = globalThis.smokeLooks ||= { sizes: new WeakMap() };
  const kind = KIND;
  const show = (value) => {
    try {
      if (typeof value === 'function') return 'function ' + value.name;
      if (value && typeof value === 'object') return (value.constructor?.name || 'Object') + ' {' + Object.keys(value).slice(0, 8).join(', ') + '}';
      return JSON.stringify(value)?.slice(0, 90) ?? String(value);
    } catch { return '?'; }
  };
  const grown = [];
  for (const it of all) {
    let size;
    try { size = kind === 'Array' ? it.length : it.size; } catch { continue; } // the prototype itself
    if (!(size >= 0)) continue;
    // As a text: an array for each would be one more array that grows.
    const known = ((looks.sizes.get(it) ?? '') + ' ' + size).trim().split(' ').map(Number);
    looks.sizes.set(it, known.join(' '));
    // Of many looks a few may find nothing new, but none finds less.
    const rises = known.filter((n, i) => i && n > known[i - 1]).length;
    if (known.length < 3 || rises < Math.max(2, (known.length - 1) * 0.6) || known.some((n, i) => i && n < known[i - 1])) continue;
    const last = kind === 'Array' ? it.slice(-1).map((v) => [show(v)]) : [...it.entries()].slice(-1).map(([k, v]) => (kind === 'Map' ? [show(k), show(v)] : [show(k)]));
    grown.push({ kind, sizes: known, last: last.flat().join(' => ') });
  }
  return grown.sort((a, b) => b.sizes.at(-1) - b.sizes[0] - a.sizes.at(-1) + a.sizes[0]).slice(0, 25);
})()`;

/** The lists that were longer at each look than at the one before (at most of them, when there are many), longest first. Empty at the first two looks. */
async function grownLists(target) {
  await collectGarbage(target);
  const found = [];
  for (const kind of ['Map', 'Set', 'Array']) found.push(...await alive(target, `${kind}.prototype`, LOOK.replace('KIND', JSON.stringify(kind))));
  return found;
}

module.exports = { grownLists, LOOK };
