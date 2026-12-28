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
for (const [, width, within, selector, body] of css.matchAll(/@(?:media|container bar) \(max-width: (\d+)px\) \{((?:[^{}]*\{[^{}]*\})*)\s*\}|([^{}@]+)\{([^{}]*)\}/g)) {
  const add = (below, sel, set) => rules.push({ below, selector: sel.replace(/\s+/g, ' ').trim(), body: set });
  if (width) for (const [, sel, set] of within.matchAll(/([^{}]+)\{([^{}]*)\}/g)) add(Number(width), sel, set);
  else add(Infinity, selector, body);
}
const LINE = '#status-bar-note:not(:empty)';
const setting = (words) => rules.filter((rule) => rule.body.includes(words));

/** The last one goes first. */
const CAN_WAIT = ['#help-btn', '#saved-prompts-btn', '#process-view-btn', '#session-memory', '#keep-awake-btn'];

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

/** The rule of exactly this selector, at any width. */
const rule = (selector, below = Infinity) => rules.find((one) => one.below === below && one.selector === selector)?.body || '';

// Before, fixed widths of the window (900 and 1100) took the buttons away, also from a bar that was half empty,
// and between those widths their names were cut.
test('a button that can wait is there whole or not at all, by the room there is and not by the width of the window', () => {
  assert.match(rule('#bar-can-wait'), /flex-wrap: wrap;[\s\S]*min-width: 0;[\s\S]*height: 24px;[\s\S]*overflow-y: clip;/, 'a box that shows its first line only');
  assert.match(rule('#bar-can-wait > *'), /flex-shrink: 0/, 'none is cut');
  assert.match(rule('#bar-can-wait::before'), /content: ''/, 'also the first one goes to the next line');
  const goes = setting('display: none').filter((one) => one.selector.includes('#bar-can-wait') || CAN_WAIT.some((id) => one.selector.includes(id)));
  assert.deepEqual(goes, [], 'none goes by a rule: in a narrow bar a notice has a line of its own');
  assert.match(css, /#status-bar-note:not\(:empty\), \.start-set-line\), #status-bar:has\([^{]*\) > #bar-notices \{ order: -1; flex: 0 1 100%; max-width: none; \}/, 'over the others');
});

test('the least important goes first, and those before it keep their places', () => {
  const box = /<span id="bar-can-wait">(.*?)<\/span>/.exec(read('index.html'))[1];
  assert.deepEqual([...box.matchAll(/<button id="([^"]+)"/g)].map(([, id]) => `#${id}`), CAN_WAIT.filter((id) => id !== '#session-memory'));
  assert.match(read('session-memory.js'), /button\.after\(total\);/, 'the memory behind Processes');
  assert.ok(read('index.html').indexOf('id="status-bar-speech"') < read('index.html').indexOf('id="bar-can-wait"'), 'the voice stays, so it stands before them');
});

test('a line or a notice gets the room it needs: first that of the name in a hint, then that of the buttons', () => {
  const shrink = (selector) => Number(/flex-shrink: ([\de]+)/.exec(rule(selector))?.[1]);
  const [hint, buttons] = [shrink('#status-bar > .status-low'), shrink('#status-bar > #bar-can-wait')];
  // A line of status-note.js gives way with 9999 (style.css), a notice with 999. So far apart that no part of a pixel goes the wrong way.
  assert.ok(buttons >= 9999 * 1e6 && hint >= buttons * 1e6, `${buttons}, ${hint}`);
});

test('what is gone is not found with Tab, but the one with the keyboard keeps it until it leaves', () => {
  const el = () => ({ classes: new Set(), classList: { toggle(name, on) { this.of.classes[on ? 'add' : 'delete'](name); } } });
  const [help, processes] = [el(), el()].map((one) => { one.classList.of = one; return one; });
  const box = { children: [help, processes], addEventListener: (name, run) => { box[name] = run; } };
  const document = { getElementById: () => box, activeElement: processes };
  let tell;
  const watched = [];
  class IntersectionObserver { constructor(run) { tell = run; } observe(one) { watched.push(one); } }
  new Function('document', 'IntersectionObserver', read('bar-room.js'))(document, IntersectionObserver);
  assert.deepEqual(watched, [help, processes]);
  const hidden = () => [help, processes].map((one) => one.classes.has('no-room'));
  tell([{ target: help, intersectionRatio: 1 }, { target: processes, intersectionRatio: 0 }]);
  assert.deepEqual(hidden(), [false, false]);
  document.activeElement = null;
  box.focusout({ target: processes });
  assert.deepEqual(hidden(), [false, true]);
  tell([{ target: processes, intersectionRatio: 1 }]);
  assert.deepEqual(hidden(), [false, false]);
});
