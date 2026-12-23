'use strict';
// What the user is told of sessions that go on without the app: kept-notice.js in
// main, public/kept-notice.js in a window, and windows-job.js behind the setting.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { createKeptNotice, noticeOf } = require('../kept-notice');
const { endsWithStarter } = require('../windows-job');
const { cut, load } = require('../test-support/source-cut');

const settle = () => new Promise((resolve) => setImmediate(resolve));

test('each trouble has its words, and none names a part of the program', () => {
  const texts = [['other-version', 1], ['other-version', 4], ['in-use'], ['late'], ['no-answer'], ['failed']].map(([state, count]) => noticeOf({ state, count }).text);
  assert.match(texts[0], /^1 session runs in an older version/);
  assert.match(texts[1], /^4 sessions run in an older version/);
  assert.match(texts[4], /does not answer/);
  assert.match(texts[5], /could not be started/);
  for (const text of texts) assert.doesNotMatch(text, /holder|pipe|pty/i);
  assert.equal(noticeOf(null), null);
  assert.match(noticeOf({ state: 'no-answer', count: 0 }, 2).text, /^Sessions you start now end .* 2 sessions from last time may still run/);
  const off = { state: 'no-answer', count: 0, isOn: false };
  assert.match(noticeOf(off, 1).text, /^The part that keeps sessions running .* 1 session from last time may still run/);
  assert.equal(noticeOf(off, 0), null, 'nobody wants anything of it');
});

test('a window that comes later asks, the others are told, and the computer is asked about its limit once', async () => {
  const handlers = {};
  const sent = [];
  let trouble = { state: 'other-version', count: 2 };
  let asked = 0;
  const notice = createKeptNotice({
    ipcMain: { handle: (name, fn) => { handlers[name] = fn; } }, registry: { broadcast: (...args) => sent.push(args) },
    kept: { trouble: () => trouble, endOlder: async () => { trouble = null; notice.changed(); } }, ask: async () => { asked++; return true; },
  });
  assert.equal(handlers['kept-notice']().older, 2);
  await handlers['kept-end-older']();
  assert.deepEqual(sent, [['kept-notice', null]]);
  assert.deepEqual([await handlers['kept-end-with-starter'](), await handlers['kept-end-with-starter'](), asked], [true, true, 1]);
});

function page({ first = null, sure = true } = {}) {
  const p = { shown: [], questions: [], ended: 0 };
  load(cut('public/kept-notice.js', '(function () {', '}());', { includeEnd: true }), { file: 'public/kept-notice.js', globals: {
    StopWords: require('../public/stop-words'), showStatusNote: (note) => p.shown.push(note), clearStatusNote: (key) => p.shown.push(`clear ${key}`),
    confirmDialog: async (text, options) => { p.questions.push([options.title, options.confirm]); return sure; },
    window: { api: { onKeptNotice: (fn) => { p.tell = fn; }, getKeptNotice: async () => first, endOlderSessions: async () => { p.ended++; } } },
  } });
  return p;
}

test('the window shows the line, and stops the sessions of an older version only after a question', async () => {
  const p = page({ first: noticeOf({ state: 'other-version', count: 2 }) });
  await settle();
  assert.equal(p.shown[0].action.label, 'Stop them\u2026');
  await p.shown[0].action.run();
  assert.match(p.questions[0][0], /^Stop 2 sessions of the older version/);
  assert.equal(p.ended, 1);
  p.tell(null);
  assert.equal(p.shown.at(-1), 'clear kept-sessions');
  const no = page({ first: noticeOf({ state: 'other-version', count: 1 }), sure: false });
  await settle();
  await no.shown[0].action.run();
  assert.deepEqual([no.ended, no.shown.length], [0, 2], 'the line is back');
  p.tell(noticeOf({ state: 'failed' }));
  assert.deepEqual([p.shown.at(-1).error, p.shown.at(-1).action], [true, null]);
});

test('whether Windows ends them with the starter: only a clear answer counts', async () => {
  const run = (said, code = 0) => endsWithStarter({ platform: 'win32', spawn: () => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), kill() {} });
    setImmediate(() => { if (said !== null) child.stdout.emit('data', said); child.emit('close', code); });
    return child;
  } });
  assert.deepEqual([await run('ends\r\n'), await run('free\r\n'), await run('Something else'), await run(null), await run('ends', 1)], [true, false, null, null, null]);
  assert.equal(await endsWithStarter({ platform: 'win32', spawn: () => { throw new Error('no cmd'); } }), null);
  assert.equal(await endsWithStarter({ platform: 'linux', spawn: () => { throw new Error('not here'); } }), null);
});

test('the real question gets an answer from Windows', { skip: process.platform !== 'win32' && 'only on Windows' }, async () => {
  assert.equal(typeof await endsWithStarter(), 'boolean');
});

test('the page loads the line after the status notes it uses', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.ok(html.indexOf('"status-note.js"') < html.indexOf('"kept-notice.js"') && html.includes('"kept-notice.js"'));
});
