'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { notifySettings } = require('../public/notify-settings');

const DEFAULTS = { notifyNeedsYou: false, notifyFinished: false, questionSound: false, taskbarCount: true, planNotice: true, riseNotice: true, pullChecks: false };
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('the notifications start off, the count and the note about the plan on, and each shows what is stored', () => {
  assert.deepEqual(notifySettings.values((_key, fallback) => fallback), DEFAULTS);
  const stored = { ...DEFAULTS, notifyFinished: true, taskbarCount: false };
  const html = notifySettings.html(notifySettings.values((key) => stored[key]));
  for (const [key, on] of Object.entries(stored)) {
    const [input] = new RegExp(`<input[^>]*id="sv-${key}"[^>]*>`).exec(html);
    assert.equal(/ checked/.test(input), on, key);
    assert.match(input, new RegExp(`aria-labelledby="sv-${key}-label"`));
  }
});

test('the panel is told at once when the system allows none, and after an example what became of it', async () => {
  const classes = new Set();
  const answer = { textContent: 'before', classList: { toggle: (name, on) => { if (on) classes.add(name); else classes.delete(name); } } };
  let press;
  const root = { querySelector: (id) => (id === '#sv-notify-answer' ? answer : { addEventListener: (_type, run) => { press = run; } }) };
  let result = 'shown';
  global.window = { api: { notifyAllowed: async () => false, notifyExample: async () => { if (!result) throw new Error('gone'); return result; } } };
  try {
    notifySettings.wire(root);
    await settle();
    assert.match(answer.textContent, /^The system does not allow notifications/);
    assert.equal(classes.has('notify-refused'), true);
    await press();
    assert.match(answer.textContent, /^Shown\./);
    assert.equal(classes.has('notify-refused'), false);
    result = null;
    await press();
    assert.match(answer.textContent, /^The system does not allow/);
  } finally { delete global.window; }
});
