'use strict';
// public/model-words.js: which names may be typed, and what Claude Code's answers say.

const test = require('node:test');
const assert = require('node:assert/strict');
const W = require('../public/model-words');

test('only letters, digits, dots, dashes and brackets become a line', () => {
  for (const name of ['opus', 'opus[1m]', 'claude-opus-5-5', 'claude-3.7-x', 'default']) assert.equal(W.lineOf({ what: 'model', value: name }), `/model ${name}`);
  for (const name of ['', ' opus', 'opus x', 'opus\r', 'a\n/exit', '-p', 'a/b', '../x', '$(x)', 'a;b', '\u043epus', 'x'.repeat(101), null, 5, ['opus']]) {
    assert.equal(W.lineOf({ what: 'model', value: name }), '', JSON.stringify(name));
  }
  assert.equal(W.lineOf({ what: 'effort', value: 'high' }), '/effort high');
  for (const choice of [{ what: 'effort', value: 'huge' }, { what: 'clear', value: 'opus' }, null, {}]) assert.equal(W.lineOf(choice), '');
});

test('every level of the start options can be chosen', () => {
  const field = require('../public/session-config').fieldsFor('claude').find(({ key }) => key === 'effort');
  for (const { value } of field.choices) if (value) assert.ok(W.EFFORTS.some(([level]) => level === value), value);
});

test('a name as people say it', () => {
  assert.deepEqual(['claude-opus-5-5', 'claude-haiku-4-5-20251001', 'claude-sonnet-4-6[1m]', 'claude-fable-5', 'opusplan', 'claude-3-5-sonnet-20241022', 'x.y'].map(W.modelLabel),
    ['Opus 5.5', 'Haiku 4.5', 'Sonnet 4.6 [1m]', 'Fable 5', 'Opus plan', 'claude-3-5-sonnet-20241022', 'x.y']);
});

test('the newest version of each short name, and the others in order', () => {
  const { newest, older } = W.versionsOf(['claude-opus-5-5', 'my-model', 'claude-opus-5', 'claude-haiku-4-5-20251001', 'claude-opus-5-10', 'claude-haiku-4-5', 'opus', 'a b', 'claude-sonnet-5-6[1m]', 'claude-other-9-1']);
  assert.deepEqual(newest, { opus: 'claude-opus-5-10', haiku: 'claude-haiku-4-5-20251001' });
  assert.deepEqual(older, ['claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-6[1m]', 'claude-other-9-1', 'my-model']);
  assert.deepEqual(W.versionsOf([]), { newest: {}, older: [] });
});

test('what an answer says', () => {
  for (const [what, text, took, now] of [
    ['model', 'Set model to \x1b[1mOpus 5.5\x1b[22m and saved as your default for new sessions', true, 'Opus 5.5'],
    ['model', 'Set model to Sonnet 5.6 for this session', true, 'Sonnet 5.6'],
    ['model', 'Set model to opus (claude-opus-5-5)', true, 'opus'],
    ['model', 'Set model to Opus 5.5 with high effort', true, 'Opus 5.5'],
    ['model', "Model 'x' not found", false, ''],
    ['model', "Model 'opus' is restricted by your organization's settings. Run /model to choose a different model.", false, ''],
    ['model', 'Kept model as Opus 5.5', false, ''],
    ['effort', 'Set effort level to high (saved as your default for new sessions): more', true, 'high'],
    ['effort', 'Effort level set to auto', true, 'auto'],
    ['effort', 'Set effort level to high, but CLAUDE_CODE_EFFORT_LEVEL=low overrides it', false, ''],
    ['effort', 'Invalid argument: huge. Valid options are: low, high', false, ''],
    ['effort', 'Set model to Opus 5.5', null, ''],
    ['model', 'Something new', null, ''],
    ['model', '', null, ''],
  ]) assert.deepEqual(W.readAnswer(what, text), { took, now }, text);
});

const RULE = '\u2500'.repeat(40);

test('the answer on the screen: under the last echo, never the input box', () => {
  const box = [RULE, '\u276f\u00a0', RULE, '  status'];
  assert.equal(W.answerOn(['\u276f /model opus', '  \u23bf  Set model to Opus 5.5 and saved', '     as your default', '', ...box], '/model opus'), 'Set model to Opus 5.5 and saved as your default');
  assert.equal(W.answerOn(['\u276f /model opus', '', ...box], '/model opus'), '', 'not there yet');
  assert.equal(W.answerOn(['\u276f /model opus[1m]', '  \u23bf  x', ...box], '/model opus'), '', 'another line');
  assert.equal(W.answerOn([RULE, '\u276f /model opus', RULE, '  \u23bf  x'], '/model opus'), '', 'the box');
  assert.equal(W.answerOn([], '/model opus'), '');
});
