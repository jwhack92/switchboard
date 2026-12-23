'use strict';

// What a session was forked from (public/session-origin.js): what a transcript says
// of it, and the way there.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { load } = require('../test-support/source-cut');
const { sourceOf } = require('../public/session-origin');
const claude = require('../harnesses/claude');

const id = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const derived = (own, from) => ({ type: 'derived-from', v: 1, sessionId: own, sessions: [{ type: 'claude_code_session', id: from }] });

test('both ways of saying it, and nothing that is not an id of another session', () => {
  assert.equal(sourceOf(derived(id(2), id(1)), id(2)), id(1));
  assert.equal(sourceOf({ type: 'user', forkedFrom: { sessionId: id(1), messageUuid: 'u' } }, id(2)), id(1));
  for (const odd of [derived(id(3), id(1)), derived(id(2), id(2)), derived(id(2), '<b>'), { type: 'derived-from', sessionId: id(2), sessions: {} }, { type: 'user' }, { forkedFrom: 'x' }, null]) {
    assert.equal(sourceOf(odd, id(2)), null, JSON.stringify(odd));
  }
});

test('the index keeps the first one, also when the transcript is read on from where it was', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-origin-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, `${id(3)}.jsonl`);
  const user = (more) => ({ type: 'user', sessionId: id(3), cwd: '/w', timestamp: '2026-12-01T10:00:00.000Z', message: { role: 'user', content: 'x'.repeat(9000) }, ...more });
  const write = (...lines) => fs.appendFileSync(file, lines.map((line) => JSON.stringify(line) + '\n').join(''));
  write(derived(id(2), id(1)), derived(id(3), id(2)), user());
  const first = claude.readSessionFile(file, 'f', '/w');
  assert.equal(first.forkedFrom, id(2));
  write(user({ forkedFrom: { sessionId: id(1) } }));
  assert.equal(claude.readSessionFile(file, 'f', '/w', first).forkedFrom, id(2));
});

test('the card and the menu lead there, and one that is gone is only named', () => {
  const opened = [];
  const window = {};
  const sessionMap = new Map([[id(1), { sessionId: id(1), name: 'Source' }], [id(2), { forkedFrom: id(1) }], [id(3), { forkedFrom: id(9) }]]);
  load(fs.readFileSync(path.join(__dirname, '../public/session-origin.js'), 'utf8'), { file: 'public/session-origin.js', globals: {
    window, sessionMap, SessionChains: require('../test-support/no-session-chains'), PICONS: { fork: () => '' }, openSessionHere: (session) => opened.push(session.sessionId),
  } });
  const { menuItems, cardLinks } = window.SessionOrigin;
  assert.equal(cardLinks(id(2))[0].text, 'Source');
  cardLinks(id(2))[0].run();
  menuItems(id(2))[0].onClick();
  assert.deepEqual(opened, [id(1), id(1)]);
  assert.deepEqual([cardLinks(id(3))[0].text, cardLinks(id(3))[0].run, menuItems(id(3)).length], ['99999999, not in the list any more', undefined, 0]);
  assert.deepEqual([cardLinks(id(1)).length, menuItems(id(1)).length], [0, 0]);
});
