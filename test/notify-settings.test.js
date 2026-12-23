'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { notifySettings } = require('../public/notify-settings');

const settle = () => new Promise((resolve) => { setImmediate(resolve); });

/** on: the switches that are on. Answers what was said at which control. */
function page(on, { allowed = false } = {}) {
  const controls = {};
  const said = [];
  const make = (id) => ({ id, checked: on.includes(id), textContent: '', classes: new Set(), on: {}, addEventListener(type, run) { this.on[type] = run; },
    get classList() { return { toggle: (name, yes) => (yes ? this.classes.add(name) : this.classes.delete(name)) }; } });
  const root = { querySelector: (selector) => (controls[selector] ||= make(selector.slice(1))) };
  let result = 'shown';
  global.window = {
    SettingsSay: { wrong: (control, text) => said.push(`${control.id}: ${text}`) },
    api: { notifyAllowed: async () => allowed, notifyExample: async () => { if (!result) throw new Error('gone'); return result; } },
  };
  notifySettings.wire(root);
  return { controls, said, answer: root.querySelector('#sv-notify-answer'), press: () => controls['#sv-notify-example'].on.click(), fail: () => { result = null; } };
}

test('that the system blocks them is said at the switch that is on, and nowhere while both are off', async (t) => {
  t.after(() => { delete global.window; });
  const off = page([]);
  await settle();
  assert.deepEqual(off.said, []);
  off.controls['#sv-notifyFinished'].checked = true;
  off.controls['#sv-notifyFinished'].on.change();
  await settle();
  assert.match(off.said[0], /^sv-notifyFinished: The system blocks them/);
  const fine = page(['sv-notifyNeedsYou'], { allowed: true });
  await settle();
  assert.deepEqual(fine.said, []);
  const blocked = page(['sv-notifyNeedsYou', 'sv-notifyFinished']);
  await settle();
  assert.equal(blocked.said.length, 1);
});

test('after an example it says what became of it', async (t) => {
  t.after(() => { delete global.window; });
  const p = page([]);
  await p.press();
  assert.match(p.answer.textContent, /^Shown\./);
  p.fail();
  await p.press();
  assert.match(p.answer.textContent, /^The system blocks them/);
  assert.ok(p.answer.classes.has('notify-refused'));
});
