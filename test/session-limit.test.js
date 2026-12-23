'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { limitOf, limitAtEnd, lastDone, resetsAt } = require('../session-limit');

const iso = (ms) => (ms === null ? null : new Date(ms).toISOString());
const reset = (text, at) => iso(resetsAt(text, Date.parse(at)));
const line = (text, more = {}) => ({
  type: 'assistant', isApiErrorMessage: true, error: 'rate_limit', timestamp: '2026-12-22T12:00:00.000Z',
  message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text }] }, ...more,
});

test('the time in the message, in its own zone', () => {
  assert.equal(reset('resets 3:45pm (Europe/Berlin)', '2026-12-22T12:00:00Z'), '2026-12-22T14:45:00.000Z');
  assert.equal(reset('resets 3pm (America/New_York)', '2026-12-22T12:00:00Z'), '2026-12-22T20:00:00.000Z');
  assert.equal(reset('resets 12am (UTC)', '2026-12-22T22:00:00Z'), '2026-12-23T00:00:00.000Z');
  assert.equal(reset('resets 1am (UTC)', '2026-12-31T22:00:00Z'), '2027-01-01T01:00:00.000Z');
  assert.equal(reset('resets Dec 25, 3pm (UTC)', '2026-12-22T12:00:00Z'), '2026-12-25T15:00:00.000Z');
  assert.equal(reset('resets Jan 2 at 9:30am (UTC)', '2026-12-30T12:00:00Z'), '2027-01-02T09:30:00.000Z');
  // Near the end of a year it names the next one.
  assert.equal(reset('resets Jan 2, 2027, 3pm (UTC)', '2026-12-27T12:00:00Z'), '2027-01-02T15:00:00.000Z');
  assert.equal(reset('resets Jan 2, 2027 at 3:30pm (UTC)', '2026-12-27T12:00:00Z'), '2027-01-02T15:30:00.000Z');
  assert.equal(reset('resets Jan 2, 2026, 3pm (UTC)', '2026-12-27T12:00:00Z'), null, 'a day that is over');
  assert.equal(reset('Claude AI usage limit reached|1766412000', '2025-12-22T12:00:00Z'), iso(1766412000000));
});

test('no time: nothing is made up', () => {
  for (const text of ['', 'resets soon', 'resets 25:00', 'resets 14 (UTC)', 'resets 13pm (UTC)', 'resets 3pm (Middle/Earth)', 'resets Foo 3, 3pm (UTC)']) {
    assert.equal(reset(text, '2026-12-22T12:00:00Z'), null, text);
  }
});

test('over the change of the hour', () => {
  // Berlin: 29 March 2026 from 2:00 to 3:00, 25 October 2026 from 3:00 back to 2:00.
  assert.equal(reset('resets 4am (Europe/Berlin)', '2026-03-29T00:30:00Z'), '2026-03-29T02:00:00.000Z');
  assert.equal(reset('resets 4am (Europe/Berlin)', '2026-10-24T23:30:00Z'), '2026-10-25T03:00:00.000Z');
  // The day before with 23 or 25 hours ahead.
  assert.equal(reset('resets 5pm (Europe/Berlin)', '2026-03-28T16:30:00Z'), '2026-03-29T15:00:00.000Z');
  assert.equal(reset('resets 5pm (Europe/Berlin)', '2026-10-24T15:30:00Z'), '2026-10-25T16:00:00.000Z');
  // 2:30 comes twice: the later one, for the first may be too early. After the first only the second is left.
  assert.equal(reset('resets 2:30am (Europe/Berlin)', '2026-10-24T23:30:00Z'), '2026-10-25T01:30:00.000Z');
  assert.equal(reset('resets 2:30am (Europe/Berlin)', '2026-10-25T00:45:00Z'), '2026-10-25T01:30:00.000Z');
  // 2:30 does not come: some moment of that night, not a day later.
  const gone = resetsAt('resets 2:30am (Europe/Berlin)', Date.parse('2026-03-28T23:30:00Z'));
  assert.ok(gone >= Date.parse('2026-03-29T00:30:00Z') && gone <= Date.parse('2026-03-29T01:30:00Z'), iso(gone));
});

test('a limit is what Claude Code itself marks as an error, not talk about one', () => {
  const hit = (text, more) => limitOf(line(text, more));
  assert.equal(hit("You've hit your session limit · resets 3pm (UTC)").which, 'five');
  assert.equal(hit("You've hit your weekly limit · resets Dec 25, 3pm (UTC)").which, 'week');
  assert.equal(hit("You've hit your Opus limit · resets 3pm (UTC)").which, 'other');
  assert.equal(hit('5-hour limit reached ∙ resets 3pm (UTC)').which, 'five');
  assert.equal(iso(hit("You've hit your limit").untilMs), null);
  assert.equal(hit("You've hit your session limit · resets 3pm (UTC)", { isApiErrorMessage: undefined }), null);
  assert.equal(hit('API Error: Rate limit reached'), null);
  // Other words for it: the kind of the error and the time are enough.
  assert.equal(iso(hit("You're out of extra usage · resets 3pm (UTC)").untilMs), '2026-12-22T15:00:00.000Z');
  assert.equal(hit('No more messages for now · resets 3pm (UTC)').which, 'other');
  assert.equal(hit('No more messages for now · resets 3pm (UTC)', { error: 'server_error' }), null);
  assert.equal(hit('No more messages for now · resets 3pm (UTC)', { isApiErrorMessage: undefined }), null);
  assert.equal(hit('API Error: 529 Overloaded'), null);
  assert.equal(limitOf(null), null);
});

test('the end of a transcript: what comes after the message decides', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'limit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'a.jsonl');
  const end = async (...lines) => {
    fs.writeFileSync(file, lines.map((one) => (typeof one === 'string' ? one : JSON.stringify(one))).join('\n') + '\n');
    return !!(await limitAtEnd(file)).limit;
  };
  const user = (content, more) => ({ type: 'user', timestamp: '2026-12-22T12:01:00.000Z', message: { role: 'user', content }, ...more });
  const hit = line("You've hit your session limit · resets 3pm (UTC)");
  assert.equal(await end(user('go'), hit), true);
  assert.equal(await end(user('go'), hit, { type: 'system', subtype: 'turn_duration' }, '{"type":"assistant", half'), true);
  assert.equal(await end(hit, user('<command-name>/cost</command-name>'), user('<local-command-stdout>1</local-command-stdout>'), user('x', { isMeta: true })), true);
  assert.equal(await end(hit, line('An agent', { isSidechain: true, isApiErrorMessage: undefined })), true);
  assert.equal(await end(hit, user('go on')), false);
  assert.equal(await end(hit, user('go on'), line('Done.', { isApiErrorMessage: undefined })), false);
  assert.equal(await end(), false);
});

test('what it was at before the limit: the last words of Claude, or the question when there are none', async (t) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'limit-')), 'a.jsonl');
  t.after(() => fs.rmSync(path.dirname(file), { recursive: true }));
  const user = (content, more) => ({ type: 'user', timestamp: '2026-12-22T11:00:00.000Z', message: { role: 'user', content }, ...more });
  const claude = (...content) => ({ type: 'assistant', timestamp: '2026-12-22T11:01:00.000Z', message: { role: 'assistant', content } });
  const text = (words) => ({ type: 'text', text: words });
  const done = (...entries) => { fs.writeFileSync(file, entries.map((one) => JSON.stringify(one) + '\n').join('')); return lastDone(file); };
  const limit = line('You\'ve hit your session limit · resets 3pm (UTC)');
  const tool = [claude({ type: 'tool_use', id: '1', name: 'Bash', input: {} }), user([{ type: 'tool_result', tool_use_id: '1', content: 'fine' }])];
  assert.equal(await done(user('Fix the gate'), claude(text('I look at **the gate**.')), ...tool, limit, limit), 'I look at the gate.');
  assert.equal(await done(claude(text('Before.')), user('Fix the gate'), ...tool, user('<command-name>/usage</command-name>'), limit), 'Fix the gate');
  assert.equal(await done(limit), '');
});

test('a limit of one model is marked as such', () => {
  const hit = (text) => limitOf(line(text));
  assert.equal(hit("You've hit your Opus limit · resets 3pm (UTC)").isOfModel, true);
  assert.equal(hit('Opus weekly limit reached ∙ resets Dec 25, 3pm (UTC)').isOfModel, true);
  for (const text of ["You've hit your session limit · resets 3pm (UTC)", "You've hit your weekly limit · resets Dec 25, 3pm (UTC)", 'Claude AI usage limit reached|1766412000',
    "You've hit your limit · resets 3pm (UTC). Use /model to switch to Sonnet."]) assert.equal(hit(text).isOfModel, undefined, text);
});

test('the end of a transcript says whether its turn is still open: a prompt, a tool in use, or its result', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-limit-'));
  try {
    const file = path.join(dir, 'a.jsonl');
    const at = { timestamp: '2026-12-22T12:00:00.000Z' };
    const endOf = (entry) => { fs.writeFileSync(file, JSON.stringify({ ...at, ...entry }) + '\n'); return limitAtEnd(file); };
    const said = (...content) => ({ type: 'assistant', message: { role: 'assistant', content } });
    const user = (content) => ({ type: 'user', message: { role: 'user', content } });
    const text = { type: 'text', text: 'Done.' };
    assert.equal((await endOf(said(text))).isOpen, undefined);
    assert.equal((await endOf(said(text))).failed, undefined);
    assert.equal((await endOf(line('API Error: 529 **Overloaded**'))).failed, 'API Error: 529 Overloaded');
    assert.equal((await endOf(line("You've hit your session limit · resets 3pm (UTC)"))).failed, undefined, 'a limit is told as one');
    assert.equal((await endOf(line("You've hit your session limit · resets 3pm (UTC)"))).isOpen, undefined);
    assert.equal((await endOf(user([{ type: 'text', text: '[Request interrupted by user]' }]))).isOpen, undefined);
    for (const entry of [user('Fix it'), user([{ type: 'tool_result', tool_use_id: 't', content: 'x' }]), said(text, { type: 'tool_use', id: 't', name: 'Bash', input: {} })]) {
      assert.equal((await endOf(entry)).isOpen, true, JSON.stringify(entry));
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
