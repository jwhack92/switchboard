'use strict';
// A line of status-note.js and a notice (public/bar-notices.css) share the status
// bar. Side by side they shrank to nothing while their buttons did not, and lay on
// top of each other: a click on Undo pressed "Continue all" or "Restart". No CSS
// engine here: what the rules say. In the real app: scripts/smoke/after-limit.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC = path.join(__dirname, '..', 'public');
const read = (file) => fs.readFileSync(path.join(PUBLIC, file), 'utf8');
const css = read('bar-notices.css').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\r/g, '');

/** Every rule of the sheet: the width it starts to hold at, its selectors and what it sets. */
const rules = [];
for (const [, width, within, selector, body] of css.matchAll(/@media \(max-width: (\d+)px\) \{((?:[^{}]*\{[^{}]*\})*)\s*\}|([^{}@]+)\{([^{}]*)\}/g)) {
  const add = (below, sel, set) => rules.push({ below, selector: sel.replace(/\s+/g, ' ').trim(), body: set });
  if (width) for (const [, sel, set] of within.matchAll(/([^{}]+)\{([^{}]*)\}/g)) add(Number(width), sel, set);
  else add(Infinity, selector, body);
}
const LINE = '#status-bar-note:not(:empty)';
const setting = (words) => rules.filter((rule) => rule.body.includes(words));

test('a line covers the notices for its time: the two are never side by side', () => {
  const covers = setting('display: none').find((rule) => rule.below === Infinity && rule.selector.endsWith('> #bar-notices'));
  assert.ok(covers, 'a rule that hides the notices');
  assert.ok(covers.selector.includes(LINE), 'while a line is shown');
  assert.ok(covers.selector.includes('> .start-set-line'), 'also the line of a set that starts');
  assert.ok(!covers.selector.includes('.bar-notice:'), 'and only then: an empty line takes no notice away');
});

test('what has no room is cut off, so no button lies under another one', () => {
  const [cut] = setting('overflow: clip');
  assert.ok(cut, 'a rule that cuts off');
  for (const box of ['#bar-notices', '#status-bar-note', '.start-set-line']) assert.ok(cut.selector.split(', ').includes(box), box);
});

test('in a narrow window a line or a notice gets room, and what has to be answered or seen stays', () => {
  const counts = setting('flex-shrink: 10000000')[0];
  assert.ok(counts?.selector.endsWith('> #status-bar-info'), 'the counts give way first');
  const room = setting('display: none').find((rule) => rule.selector.includes('#help-btn'));
  assert.ok(room, 'and then the buttons that can wait');
  for (const shown of [LINE, '.start-set-line', '.bar-notice:not(.hidden, :empty, [hidden])']) assert.ok(room.selector.includes(shown), shown);
  // Measured with a full bar (three usage bars, "3 need you", "Stop scheduled tasks"): at 1280 pixels a notice had no text left.
  assert.ok(room.below >= 1280 && room.below < Infinity, `up to ${room.below} pixels`);
  const hidden = /> :is\(([^)]*)\)$/.exec(room.selector)[1].split(', ');
  const page = read('index.html') + read('session-memory.js');
  for (const one of hidden) assert.ok(page.includes(`id="${one.slice(1)}"`) || page.includes(`id = '${one.slice(1)}'`), `${one} is in the status bar`);
  for (const stays of ['#waiting-count-btn', '#status-bar-quota', '#status-bar-stop', '#bar-notices', '#status-bar-note']) assert.ok(!hidden.includes(stays), stays);
});
