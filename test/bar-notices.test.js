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

const BAR = `#status-bar:has(> ${LINE}, > .start-set-line, .bar-notice:not(.hidden, :empty, [hidden]))`;
const CAN_WAIT = ['#saved-prompts-btn', '#process-view-btn', '#session-memory', '#help-btn', '#keep-awake-btn'];

test('a voice that is on is said beside any notice: its button is there only then', () => {
  assert.deepEqual(rules.filter((rule) => rule.selector.replace(/:has\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g, '').includes('#status-bar-speech')), []);
});

test('a line covers the notices for its time: the two are never side by side', () => {
  const covers = setting('visibility: hidden').find((rule) => rule.below === Infinity && rule.selector.endsWith('> #bar-notices'));
  assert.ok(covers, 'a rule that hides the notices');
  assert.match(covers.body, /position: absolute; width: 0/, 'and gives their room to the line');
  assert.ok(covers.selector.includes(LINE), 'while a line is shown');
  assert.ok(covers.selector.includes('> .start-set-line'), 'also the line of a set that starts');
  assert.ok(!covers.selector.includes('.bar-notice:'), 'and only then: an empty line takes no notice away');
});

test('a second click on a button of a line does not press the one of the notice that comes back at its place', () => {
  const back = setting('visibility 0s 0.5s').find((rule) => rule.selector === '#bar-notices');
  assert.ok(back, 'the notices wait for as long as the system waits for a second click');
  assert.match(setting('visibility: hidden')[0].body, /transition: none/, 'but go at once');
});

test('what has no room is cut off, so no button lies under another one', () => {
  const [cut] = setting('overflow: clip');
  assert.ok(cut, 'a rule that cuts off');
  for (const box of ['#bar-notices', '#status-bar-note', '.start-set-line']) assert.ok(cut.selector.split(', ').includes(box), box);
});

test('a line or a notice gets the room it needs: that of the names of the buttons that can wait', () => {
  const shrink = (what) => Number(/flex-shrink: ([\de]+)/.exec(rules.find((rule) => rule.selector === `${BAR} > ${what}` && rule.below === Infinity)?.body)?.[1]);
  const [names, hint] = [shrink(`:is(${CAN_WAIT.join(', ')})`), shrink('.status-low')];
  // A line of status-note.js gives way with 9999 (style.css), a notice with 999.
  assert.ok(names >= 9999 * 1000 && hint === names, `${names}, ${hint}`);
  const page = read('index.html') + read('session-memory.js');
  for (const one of CAN_WAIT) assert.ok(page.includes(`id="${one.slice(1)}"`) || page.includes(`id = '${one.slice(1)}'`), `${one} is in the status bar`);
});

test('a notice can stay for days, so a button goes only where the bar is too narrow for the names', () => {
  const goes = setting('display: none').filter((rule) => rule.selector.includes('#help-btn'));
  assert.deepEqual(goes.map((rule) => [rule.below, rule.selector.replace(` > :is(${CAN_WAIT.join(', ')})`, '')]), [
    [900, BAR],
    [1100, `${BAR}:has(> #waiting-count-btn:not([hidden]), > #status-bar-stop:not(:empty), > #status-bar-speech > :not([hidden]), > #keep-awake-btn:not([hidden]))`],
  ]);
});
