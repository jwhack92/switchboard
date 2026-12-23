'use strict';
// What a terminal draws costs only itself. A rule that asks with :has() from an element around the
// terminals is asked again for each line that is drawn, and then all there is in the window gets its
// styles anew: ten times a second for each session that works.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC = path.join(__dirname, '..', 'public');
const AROUND = 'html, body, :root, #app-container, #main, #terminal-area, #terminals, #grid-viewer, .grid-card, .terminal-container, .xterm'.split(', ');

/** The compound selectors that ask with :has(), without what is in the brackets. */
function askers(css) {
  const found = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const { index } of text.matchAll(/:has\(/g)) {
    let from = index, depth = 0;
    while (from > 0) {
      const ch = text[from - 1];
      if (ch === ')') depth++;
      else if (ch === '(') { if (!depth) break; depth--; } else if (!depth && /[\s,>+~{}]/.test(ch)) break;
      from--;
    }
    found.push(text.slice(from, index));
  }
  return found;
}
const isAround = (selector) => AROUND.some((one) => new RegExp(`(^|[^\\w#.:-])${one.replace(/[.#]/g, '\\$&')}(?![\\w-])`).test(` ${selector}`));

test('no style asks with :has() from an element that has the terminals in it', () => {
  assert.deepEqual(askers('#main:has(> .a) > b, .x:not(:has(i)) c:is(.d, .e):has(f) {}'), ['#main', '', 'c:is(.d, .e)']);
  assert.equal(isAround('#main'), true);
  assert.equal(isAround('.grid-card-header'), false);
  for (const file of fs.readdirSync(PUBLIC).filter((name) => name.endsWith('.css'))) {
    const wrong = askers(fs.readFileSync(path.join(PUBLIC, file), 'utf8')).filter(isAround);
    assert.deepEqual(wrong, [], file);
  }
});
