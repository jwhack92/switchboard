'use strict';
// public/to-another.js: what goes from one session to another, who can be chosen, and that nothing is sent.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('../test-support/source-cut');
const { reviewText } = require('../public/to-another');

function boot({ answer = { text: 'Build it in two steps.' }, signals = { live: true }, works = false, others = ['builder'], states = ['done'], paste = (to, [file]) => ({ text: `"${file}" ` }) } = {}) {
  const h = { waited: 0, given: [], started: [], notes: [], order: [], asked: [] };
  const window = {
    api: { sessionTurnFiles: async () => ({ state: states.length > 1 ? states.shift() : states[0] }), awayAnswer: async (...args) => { h.asked.push([...args, h.waited]); if (answer instanceof Error) throw answer; return answer; }, sessionPastePaths: async (...args) => paste(...args) },
    TakeBack: { rows: (from, go) => others.map((id) => ({ label: id, onClick: () => go(id) })), deliver: async (to, text) => { h.order.push('deliver'); h.given.push([to, text]); return { ok: true, said: 'There.' }; } },
    StartBox: { openWith: (what) => { h.order.push('field'); h.started.push(what); } },
    StopTurn: { works: () => works }, PromptText: { LIMITS: { firstMessage: 30000 } },
  };
  load(fs.readFileSync(path.join(__dirname, '../public/to-another.js'), 'utf8'), { file: 'public/to-another.js', globals: {
    window, sessionSignals: new Map([['planner', signals]]), sessionMap: new Map([['planner', { projectPath: '/w' }]]), openSessions: new Map(),
    sessionNameOf: () => 'The\nplan', historyPanel: { close: () => h.order.push('close') }, ignoreHeldKey() {}, showCopyNote: (text) => h.notes.push(text), console: { warn() {} }, setTimeout: (fn) => { h.waited++; fn(); },
  } });
  const entry = { session: { sessionId: 'planner' }, closed: false };
  const pick = (rows, label) => rows.find((row) => row.label === label).onClick();
  return Object.assign(h, { api: window.ToAnother, entry, pick, take: (label) => pick(window.ToAnother.answerItem(entry).submenu, label) });
}

test('the whole last answer goes to the prompt of another session, which is told whose words they are', async () => {
  const h = boot();
  assert.equal(h.api.answerItem(h.entry).label, 'Take its last answer to');
  assert.deepEqual(Array.from(h.api.answerItem(h.entry).submenu, (row) => row.label || '-'), ['New session…', '-', 'builder']);
  await h.take('builder');
  assert.deepEqual(h.given, [['builder', 'The last answer of another session, “The plan”:\n\nBuild it in two steps.\n\n']]);
  assert.deepEqual([h.notes, h.started.length], [['There.'], 0]);
  assert.ok(Math.abs(h.asked[0][1] - Date.now()) < 5000, 'of its last turn, not an older one');
});

test('a new session begins with it, in the folder it is from, and nothing starts by itself', async () => {
  const h = boot({ others: [] });
  assert.equal(h.api.answerItem(h.entry).submenu.length, 1);
  await h.take('New session…');
  assert.deepEqual({ ...h.started[0] }, { text: 'Build it in two steps.', projectPath: '/w', says: 'The last answer of “The plan”. Nothing is sent yet.' });
});

test('what is no answer is not taken for one', async () => {
  for (const how of [{ signals: { live: true, needsYou: true } }, { signals: { live: true, failed: 'x' } }, { signals: { live: false } }, { works: true }]) {
    const h = boot(how);
    assert.equal(h.api.answerItem(h.entry), null, JSON.stringify(how));
  }
  const shell = boot();
  assert.equal(shell.api.answerItem({ session: { sessionId: 'planner', type: 'terminal' } }), null);
  for (const [answer, said] of [[null, /said nothing/], [{ text: '' }, /said nothing/], [{ text: 'x', isCut: true }, /too long/], [new Error('gone'), /cannot be read\. gone/]]) {
    const h = boot({ answer });
    await h.take('builder');
    assert.match(h.notes[0], said);
    assert.equal(h.given.length, 0);
  }
  const long = boot({ answer: { text: 'x'.repeat(30001) } });
  await long.take('New session…');
  assert.match(long.notes[0], /too long to begin/);
  assert.equal(long.started.length, 0);
});

test('a reviewer gets the files as it has to write them, once the list is gone from the screen', async () => {
  const h = boot({ paste: (to, [file]) => ({ text: `/mnt${file} ` }) });
  await h.pick(h.api.reviewItems('planner', ['/w/a.js', '/w/b.js']), 'builder');
  assert.deepEqual(h.order, ['close', 'deliver']);
  assert.match(h.given[0][1], /^Review what another session, “The plan”, changed in these files:\n- \/mnt\/w\/a\.js\n- \/mnt\/w\/b\.js\n\n.*change nothing\.\n$/);
  await h.pick(h.api.reviewItems('planner', ['/w/a.js']), 'New session…');
  assert.match(h.started[0].text, /in this file:\n- \/w\/a\.js\n/);
  const bad = boot({ paste: () => ({ error: 'Not pasted: no.' }) });
  await bad.pick(bad.api.reviewItems('planner', ['/w/a.js']), 'builder');
  assert.deepEqual([bad.notes, bad.order], [['Not pasted: no.'], []]);
  assert.match(reviewText('x', ['a'], 60), /- a\n- and 59 more\n/);
});

test('a file goes to another session with its lines, apart from a word that stands there', async () => {
  const h = boot();
  const item = h.api.fileItem('planner', '/w/a b.js', 'lines 2 to 3');
  assert.deepEqual([item.label, item.hint], ['Put at the prompt of', 'lines 2 to 3']);
  await h.pick(item.submenu, 'builder');
  await h.pick(h.api.fileItem('planner', '/w/a b.js', '').submenu, 'builder');
  assert.deepEqual(h.given.map((one) => one[1]), [' "/w/a b.js" lines 2 to 3 ', ' "/w/a b.js" ']);
  assert.equal(boot({ others: [] }).api.fileItem('planner', '/w/a.js', ''), null);
});

test('an answer that is not written down yet is waited for, and not for ever', async () => {
  const h = boot({ states: ['open', 'open', 'done'] });
  await h.take('builder');
  assert.deepEqual([h.asked[0][2], h.given.length], [2, 1], 'read once the turn has its end');
  const never = boot({ states: ['open'] });
  await never.take('builder');
  assert.deepEqual([never.asked[0][2], never.given.length], [4, 1]);
});
