'use strict';
// What a session that could not start says to do next (public/exit-advice.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { adviceFor, lastLines } = require('../public/exit-advice');

test('a claude that is not there: where to get it', () => {
  assert.match(adviceFor({ exitCode: 127 }).join('|'), /install Claude Code:\|https:\/\/code\.claude\.com\/\S+\|Then click the session again\.$/);
  assert.match(adviceFor({ exitCode: 127, cloud: true }).at(-1), /try again on the page Cloud sessions\.$/);
});

test('a claude that does not know an option is too old, and the line says how to update it', () => {
  assert.match(adviceFor({ exitCode: 1, text: "error: unknown option '--session-id'\n\n── session exited (code 1) ──" }).join('|'), /too old.*claude update\|Then click the session again\.$/);
  assert.deepEqual(adviceFor({ exitCode: 1, text: 'the harbor is closed' }), []);
  assert.deepEqual(adviceFor({ exitCode: 1, text: '  it said "error: unknown option"' }), [], 'talked about, not printed by claude');
  assert.deepEqual(adviceFor({ exitCode: null, text: "error: unknown option '--x'" }), [], 'ended by a signal');
});

test('no line is wider than the terminal of a narrow window', () => {
  for (const how of [{ exitCode: 127 }, { exitCode: 127, cloud: true }, { exitCode: 1, text: 'error: unknown option' }]) {
    for (const line of adviceFor(how)) assert.ok(line.length <= 64, line);
  }
});

test('a line that the width of the terminal broke is read as one', () => {
  const rows = [['error: unkn', false], ["own option '--session-id'", true], ['', false]];
  const buffer = { baseY: 0, cursorY: 2, getLine: (i) => rows[i] && { isWrapped: rows[i][1], translateToString: () => rows[i][0] } };
  assert.equal(lastLines(buffer), "error: unknown option '--session-id'\n");
});
