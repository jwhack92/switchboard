'use strict';
// "Back to its session" in the Plans tab (public/plan-session.js). In the real app: scripts/smoke/usual-day-2.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { sessionOf, textFor } = require('../public/plan-session');

const session = (sessionId, slug, modified, more) => ({ sessionId, slug, modified, ...more });

test('a plan belongs to the session with its name: one that runs, else the one used last', () => {
  const all = [
    session('old', 'calm-river', '2026-01-01'), session('new', 'calm-river', '2026-03-01'), session('runs', 'calm-river', '2025-01-01'),
    session('other', 'calm-river-2', '2026-09-01'), session('none', null, '2026-09-01'), session('put away', 'calm-river', '2026-08-01', { archived: 1 }),
    session('copy', 'calm-river', '2026-09-01', { onlyCopy: true }), session('shell', 'calm-river', '2026-09-01', { type: 'terminal' }),
  ];
  assert.equal(sessionOf('calm-river.md', all, (one) => Number(one.sessionId === 'runs')).sessionId, 'runs');
  assert.equal(sessionOf('calm-river.md', all, () => 0).sessionId, 'new');
  assert.equal(sessionOf('calm-river.md', [all[5]], () => 0).sessionId, 'put away');
  assert.equal(sessionOf('notes.md', all, () => 0), null);
});

test('the message is one line and names the plan', () => {
  assert.equal(textFor('/h/.claude/plans/a.md'), 'I changed the plan in /h/.claude/plans/a.md. Read it again, and go by what it says now.');
});
