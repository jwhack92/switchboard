'use strict';
// session-notify.js: the news of a pull request among the other notifications.
// Everything else of that file: test/session-outside.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSessionNotify } = require('../session-notify');

test('the news of a pull request stands beside a question of the same session, and has a title of its own', () => {
  const { alert, notes, pass } = pullNews();
  assert.ok(alert({ kind: 'question', text: 'Which port?' }) && alert({ kind: 'checks', text: 'Check failed on pull request #1: lint' }));
  pass();
  assert.deepEqual(notes, [{ title: 'News of your sessions', body: 'Harbor' }]);
});

function pullNews() {
  const notes = [];
  const timers = [];
  class Notification { constructor({ title, body }) { notes.push({ title, body }); } on() {} show() {} close() {} static isSupported() { return true; } }
  const notify = createSessionNotify({ Notification, liveId: (id) => id, ownerOf: () => null, holds: () => true, enabled: () => true, open() {}, log: { info() {}, warn() {} },
    platform: 'win32', setTimer: (run) => timers.push(run), clearTimer() {} });
  return { notes, alert: (more) => notify.alert({ sessionId: 'a', name: 'Harbor', project: '', ...more }), pass: () => timers.splice(0).forEach((run) => run()) };
}
