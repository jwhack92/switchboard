'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { recentUse } = require('../token-usage-recent');
const prices = require('../token-prices');
const { decorateResult } = require('../token-usage-queries');

const OPUS = 'claude-opus-5-5';     // 4 dollars, a cache read costs 0.05 of that
const HAIKU = 'claude-haiku-4-5';   // 1 dollar, 0.1
const MIN = 60000;
const row = (more) => {
  const one = {
    session_id: 'a', kind: 'main', slug: 'P', model: OPUS, wf_id: null, agent_id: null, ts_ms: 0,
    input: 0, output: 0, cache_write: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, finalized: 1, ...more,
  };
  one.cache_write = one.cache_write_5m + one.cache_write_1h;
  return one;
};
const FROM = -60 * MIN, TO = 600 * MIN; // rows at 0 are well inside
const use = (rows) => recentUse([...rows].sort((a, b) => a.ts_ms - b.ts_ms), prices, (id) => id, { fromMs: FROM, toMs: TO });
const kinds = (rows) => use(rows).hints.map((hint) => hint.kind);
const times = (n, make) => Array.from({ length: n }, (_, i) => make(i));

test('the shares go by price: a cache read is cheap, a cheap model counts less, and agents count to their session', () => {
  const { sessions, more } = use([
    row({ session_id: 'read', cache_read: 1000000 }),                          // 1,000,000 x 0.05 x 4 = 200,000
    row({ session_id: 'cheap', model: HAIKU, input: 200000 }),                 // 200,000
    row({ session_id: 'boss', input: 50000 }),                                 // 200,000
    row({ session_id: 'boss', kind: 'subagent', agent_id: 'x', input: 25000 }),  // 100,000
    row({ session_id: 'boss', kind: 'workflow', wf_id: 'w', agent_id: 'x', input: 25000 }), // another one with the same id
  ]);
  assert.equal(more, 0);
  assert.deepEqual(sessions.map((s) => [s.sessionId, s.share.toFixed(2), s.agents, s.agentShare]), [
    ['boss', '0.50', 2, 0.5], ['cheap', '0.25', 0, 0], ['read', '0.25', 0, 0],
  ]);
});

test('projects and models have the same shares as their sessions, and each adds up to all', () => {
  const { sessions, projects, models } = use([
    row({ session_id: 'a', input: 50000 }), row({ session_id: 'a', kind: 'subagent', agent_id: 'x', model: HAIKU, input: 100000 }),
    row({ session_id: 'b', slug: 'Q', input: 25000 }), row({ session_id: 'c', input: 0 }),
  ]);
  assert.deepEqual(sessions.map((s) => [s.sessionId, s.share, s.models]), [['a', 0.75, [OPUS, HAIKU]], ['b', 0.25, [OPUS]], ['c', 0, []]]);
  assert.deepEqual(projects, [{ slug: 'P', share: 0.75, sessions: 1 }, { slug: 'Q', share: 0.25, sessions: 1 }]);
  assert.deepEqual(models, [{ model: OPUS, name: OPUS, share: 0.75, sessions: 2 }, { model: HAIKU, name: HAIKU, share: 0.25, sessions: 1 }]);
  const many = use(times(60, (i) => row({ session_id: `s${i}`, input: 100 })));
  assert.deepEqual([many.sessions.length, many.projects[0].sessions, many.models[0].sessions], [50, 60, 60], 'also those that are not listed');
});

test('a model without a price counts like one of its family, and that is said', () => {
  const { sessions, guessed } = use([row({ session_id: 'new', model: 'claude-haiku-9', input: 100 }), row({ session_id: 'old', model: 'claude-haiku-5-5', input: 100 })]);
  assert.deepEqual(sessions.map((s) => s.share), [0.5, 0.5]);
  assert.deepEqual(guessed, [{ model: 'claude-haiku-9', like: 'claude-haiku-5-5' }]);
});

test('nothing used: no shares and no hints', () => {
  assert.deepEqual(use([]), { projects: [], models: [], sessions: [], more: 0, guessed: [], hints: [] });
});

test('a large context that is read again with every answer, and only while it is large', () => {
  const large = times(12, (i) => row({ ts_ms: i * MIN, input: 10, cache_read: 400000, output: 500 }));
  const [hint] = use(large).hints;
  assert.deepEqual([hint.kind, hint.sessionId, hint.tokens, hint.answers], ['context', 'a', 400010, 12]);
  assert.deepEqual(kinds(large.slice(0, 9)), [], 'nine answers');
  assert.deepEqual(kinds([...large, row({ ts_ms: 13 * MIN, input: 20000 })]), [], 'made small in the meantime');
  assert.deepEqual(kinds(large.map((one) => ({ ...one, output: 20000 }))), [], 'the answers cost more than the reading');
  assert.deepEqual(kinds([...large, row({ session_id: 'b', input: 5e6 })]), [], 'next to nothing of the whole');
});

test('a cache that ran out several times; not after /compact, for another model, or within its time', () => {
  const again = (i, gap, more) => row({ ts_ms: i * gap, cache_write_5m: 100000, ...more });
  const [hint] = use(times(4, (i) => again(i, 10 * MIN))).hints;
  assert.deepEqual([hint.kind, hint.times, hint.tokens, hint.cachedMs], ['cache', 3, 100000, 5 * MIN]);
  assert.deepEqual(kinds(times(3, (i) => again(i, 10 * MIN))), [], 'twice');
  assert.deepEqual(kinds(times(4, (i) => again(i, 4 * MIN))), [], 'it was changed, it did not run out');
  assert.deepEqual(kinds(times(4, (i) => row({ ts_ms: i * 10 * MIN, cache_write_1h: 100000 }))), [], 'one that lasts an hour');
  assert.deepEqual(kinds(times(4, (i) => row({ ts_ms: i * 61 * MIN, cache_write_1h: 100000 }))), ['cache']);
  assert.deepEqual(kinds(times(4, (i) => again(i, 10 * MIN, { cache_write_5m: 400000 / 2 ** i }))), [], 'the context got smaller');
  assert.deepEqual(kinds(times(4, (i) => again(i, 10 * MIN, { model: i % 2 ? OPUS : 'claude-opus-5' }))), [], 'another model has a cache of its own');
  assert.deepEqual(kinds(times(4, (i) => row({ ts_ms: i * 10 * MIN, cache_read: 100000, cache_write_5m: 500 }))), [], 'it was read');
});

test('many agents with small tasks on the most expensive model', () => {
  const agent = (i, more) => row({ kind: 'subagent', agent_id: `x${i}`, input: 5000, output: 300, ...more });
  const [hint] = use(times(10, agent)).hints;
  assert.deepEqual([hint.kind, hint.agents, hint.model], ['agents', 10, OPUS]);
  assert.deepEqual(kinds(times(9, agent)), []);
  assert.deepEqual(kinds(times(10, (i) => agent(i, { model: 'claude-sonnet-5-5' }))), [], 'no expensive model');
  assert.deepEqual(kinds(times(10, (i) => agent(i, { output: 5000 }))), [], 'no small tasks');
  assert.deepEqual(kinds(times(10, (i) => agent(i, { finalized: 0 }))), [], 'they still work');
  assert.deepEqual(kinds(times(10, (i) => agent(i, { ts_ms: TO - MIN }))), [], 'begun a minute ago: nobody knows how much they will do');
  assert.deepEqual(kinds(times(10, (i) => agent(i, { ts_ms: FROM + MIN }))), [], 'perhaps the end of long work before the span');
  assert.deepEqual(kinds([...times(10, agent), ...times(11, (i) => agent(`big${i}`, { output: 9000 }))]), [], 'most have large ones');
  assert.deepEqual(kinds(times(10, (i) => agent(i, { model: 'claude-opus-99' }))), [], 'a price nobody knows');
});

test('a folder with two names in the transcripts is one project', () => {
  const result = { sessions: [], projects: [{ slug: 'B', share: 0.5, sessions: 1 }, { slug: 'A-1', share: 0.375, sessions: 2 }, { slug: 'A-2', share: 0.25, sessions: 1 }] };
  const { projects } = decorateResult('recent', result, { folderMeta: (slug) => (slug === 'B' ? null : { projectPath: '/a' }) });
  assert.deepEqual(projects, [{ projectPath: '/a', share: 0.625, sessions: 3 }, { projectPath: 'B', share: 0.5, sessions: 1 }]);
});
