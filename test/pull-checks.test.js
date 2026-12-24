'use strict';
// How the pull requests of the sessions stand: what is asked of gh and made of its
// answer (pull-checks-read.js), and when it is asked (pull-checks.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const R = require('../pull-checks-read');
const { createPullChecks, EVERY_MS, APART_MS, READ_AFTER_MS, PUSHED_AFTER_MS, REST_MS, WAKE_MS } = require('../pull-checks');
const { pushedSince } = require('../session-pushed-read');

const url = (n) => `https://github.com/acme/boats/pull/${n}`;
const HEAD = 'a'.repeat(40);
const run = (name, conclusion, more) => ({ name, flow: 'CI', status: conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion, at: '2026-12-01T10:00:00Z', ...more });
const answer = (more) => JSON.stringify({ state: 'OPEN', isDraft: false, reviewDecision: '', head: HEAD, author: 'me', checks: [], comments: [], reviews: [], ...more });

test('only a pull request at github.com is asked for, and gh gets it as single arguments', () => {
  const link = R.askable(url(12));
  assert.deepEqual(R.argsFor(link).slice(0, 5), ['pr', 'view', '12', '--repo', 'github.com/acme/boats']);
  assert.ok(R.argsFor(link).every((arg) => !arg.includes('"')), 'a quotation mark is another thing on Windows');
  for (const other of ['https://git.example.com/acme/boats/pull/1', 'https://github.com.evil.example/a/b/pull/1', 'https://gitlab.com/a/b/-/merge_requests/1',
    'https://github.com/a/b/c/pull/1', 'https://github.com:444/a/b/pull/1', 'x', null]) assert.equal(R.askable(other), null, String(other));
});

test('the checks: one that failed counts first, one that was started again counts once', () => {
  const of = (checks) => { const s = R.standOf(answer({ checks })); return [s.checks, s.failed, s.more]; };
  assert.deepEqual(of([]), ['', [], 0]);
  assert.deepEqual(of([run('lint', 'SUCCESS'), run('docs', 'SKIPPED'), { name: 'ci/old', state: 'SUCCESS' }]), ['passed', [], 0]);
  assert.deepEqual(of([run('lint', 'SUCCESS'), run('test', '')]), ['running', [], 0]);
  assert.deepEqual(of([run('test', ''), run('lint', 'FAILURE'), { name: 'ci/old', state: 'ERROR' }]), ['failed', ['lint', 'ci/old'], 0]);
  assert.deepEqual(of([run('lint', 'SUCCESS', { at: '2026-12-01T11:00:00Z' }), run('lint', 'FAILURE')]), ['passed', [], 0]);
  assert.deepEqual(of([run('lint', 'SUCCESS', { flow: 'Other' }), run('lint', 'FAILURE')])[0], 'failed', 'the same name in another workflow');
  const waits = run('lint', '', { status: 'QUEUED', at: '0001-01-01T00:00:00Z' }); // so gh writes that it has not begun
  assert.deepEqual(of([waits, run('lint', 'FAILURE')])[0], 'running', 'started again, and waiting for a computer');
  assert.deepEqual(of(Array.from({ length: 8 }, (_, i) => run(`t${i}`, 'FAILURE')))[2], 3);
});

test('the name of a check is plain text, whatever somebody called it', () => {
  assert.equal(R.nameOf('test (ubuntu-latest, 22)'), 'test (ubuntu-latest, 22)');
  assert.equal(R.nameOf('a"\n\u001b[31m`rm`; <b>@file</b>!\u202e'), 'a [31m rm b file /b');
  assert.equal([...R.nameOf('é'.repeat(200))].length, 60);
  assert.deepEqual(R.standOf(answer({ checks: [run('"""', 'FAILURE')] })).failed, ['without a name']);
});

test('draft, merged, closed; changes asked for; and who said something', () => {
  const of = (more) => R.standOf(answer(more));
  assert.deepEqual([of({}), of({ isDraft: true }), of({ state: 'MERGED' }), of({ state: 'CLOSED', isDraft: true })].map((s) => s.state), ['open', 'draft', 'merged', 'closed']);
  const review = (by, state, at = '2026-12-01T10:00:00Z') => ({ by, state, at });
  assert.equal(of({ reviewDecision: 'CHANGES_REQUESTED' }).changes, true);
  assert.equal(of({ reviews: [review('ann', 'CHANGES_REQUESTED'), review('ann', 'COMMENTED')] }).changes, true, 'no decision without a rule for reviews');
  assert.equal(of({ reviews: [review('ann', 'CHANGES_REQUESTED'), review('ann', 'APPROVED')] }).changes, false);
  assert.equal(of({ comments: ['2026-12-01T10:00:00Z', 'x'], reviews: [review('me', 'COMMENTED'), review('ann', 'COMMENTED')] }).said.length, 2);
  for (const bad of ['', '{}', 'null', '{"state":"<b>"}']) assert.throws(() => R.standOf(bad), undefined, bad);
});

test('why gh gives no answer', () => {
  const of = (code, text = '') => R.troubleOf({ code }, text);
  assert.deepEqual([of('ENOENT'), of(4), of(1, 'HTTP 401: Bad credentials'), of(1, 'GraphQL: API rate limit exceeded'), of(1, 'HTTP 403: You have exceeded a secondary rate limit'),
    of(1, 'Unknown JSON field: "x"'), of(1, 'GraphQL: Could not resolve to a PullRequest with the number of 9.'), of(null), of(1, 'error connecting to api.github.com')],
  ['none', 'signedOut', 'signedOut', 'many', 'many', 'old', 'gone', 'failed', 'failed']);
});

test('gh is found by its full path, and never in the folder of the app', { skip: process.platform === 'win32' }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-gh-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { PATH: `.:relative:${dir}` };
  assert.equal(R.findGh({ platform: 'linux', env }), null);
  fs.mkdirSync(path.join(dir, 'gh'));
  assert.equal(R.findGh({ platform: 'linux', env }), null, 'a folder');
  fs.rmdirSync(path.join(dir, 'gh'));
  fs.writeFileSync(path.join(dir, 'gh'), '#!/bin/sh\n', { mode: 0o755 });
  assert.equal(R.findGh({ platform: 'linux', env }), path.join(dir, 'gh'));
});

test('a push is seen in the turn it was made in, and talk of one is none', async (t) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-push-')), 's.jsonl');
  t.after(() => fs.rmSync(path.dirname(file), { recursive: true, force: true }));
  const at = (s) => new Date(Date.UTC(2026, 11, 1, 10, 0, s)).toISOString();
  const tool = (s, input, name = 'Bash') => JSON.stringify({ type: 'assistant', timestamp: at(s), message: { content: [{ type: 'tool_use', name, input }] } });
  const says = async (since, ...lines) => { fs.writeFileSync(file, lines.join('\n') + '\n'); return pushedSince(file, Date.parse(at(since))); };
  assert.equal(await says(5, tool(6, { command: 'git add . && git -C x push -u origin y' })), true);
  assert.equal(await says(5, tool(4, { command: 'git push' }), tool(6, { command: 'ls' })), false, 'the turn before');
  assert.equal(await says(5, tool(6, { command: 'gh pr ready 12' })), true);
  assert.equal(await says(5, tool(6, { command: 'gh pr view 12' }), tool(7, { command: 'git stash; pushd x' })), false);
  assert.equal(await says(5, tool(6, {}, 'mcp__github__push_files')), true);
  assert.equal(await says(5, JSON.stringify({ type: 'user', timestamp: at(6), message: { content: 'git push' } })), false);
});

function boot({ stored = { pullChecks: true }, saved = null, gh = '/bin/gh' } = {}) {
  const h = { ms: 1e12, stored, saved, gh, sent: [], news: [], timers: new Map(), handlers: {}, looks: [], pushed: true,
    pulls: { a: [url(1)], b: [url(2)], far: ['https://git.example.com/a/b/pull/1'] } };
  let ids = 0;
  h.checks = createPullChecks({
    ipcMain: { handle: (name, f) => { h.handlers[name] = f; }, on: (name, f) => { h.handlers[name] = f; } },
    registry: { windowIdOf: (event) => event.window, broadcast: (_name, news) => h.sent.push(news), ownerWindow: (id) => (h.owner?.[id] ? { id: h.owner[id] } : null), sendTo: (...args) => h.news.push(args) },
    log: { info() {}, warn() {} }, home: '/home',
    isOn: () => h.stored.pullChecks, pullsOf: (id) => h.pulls[id] || [], pushedSince: async (_id, ms) => (h.pushedSince ? h.pushedSince(ms) : h.pushed),
    load: () => h.saved, save: (list) => { h.saved = JSON.parse(JSON.stringify(list)); },
    find: () => h.gh, run: (_file, args, _options, done) => h.looks.push({ number: Number(args[2]), done }),
    now: () => h.ms, setTimer: (f, ms) => { h.timers.set(++ids, { f, at: h.ms + ms }); return ids; }, clearTimer: (id) => h.timers.delete(id),
  });
  h.page = (window) => ({ window, sender: { on: (name, f) => { h.ends = { ...h.ends, [name]: f }; } } });
  const pages = {};
  h.shows = (list, window = 1) => h.handlers['pull-checks-watch'](pages[window] ||= h.page(window), list);
  /** Time goes on, and each timer runs at its time. */
  h.pass = (ms) => {
    const until = h.ms + ms;
    for (;;) {
      const [id, first] = [...h.timers].sort((x, y) => x[1].at - y[1].at)[0] || [];
      if (!first || first.at > until) break;
      h.timers.delete(id);
      h.ms = Math.max(h.ms, first.at);
      first.f();
    }
    h.ms = until;
  };
  h.say = (more) => h.looks.at(-1).done(null, answer(more), '');
  h.fail = (code, text) => h.looks.at(-1).done(Object.assign(new Error('x'), { code }), '', text);
  h.numbers = () => h.looks.map((look) => look.number);
  h.last = (n = 1) => h.sent.at(-1).pulls[url(n)];
  return h;
}

test('off, nothing is asked and nothing waits', () => {
  const h = boot({ stored: { pullChecks: false } });
  h.shows(['a']);
  h.checks.signals('a', { busy: true });
  h.checks.signals('a', { busy: false, live: true });
  h.pass(EVERY_MS * 3);
  assert.deepEqual([h.looks.length, h.timers.size, h.handlers['pull-checks']()], [0, 0, { on: false, trouble: null, pulls: {} }]);
});

test('one at a time, only what is on screen, each every five minutes, and none while hidden', () => {
  const h = boot();
  h.shows(['a', 'b', 'far']);
  h.pass(0);
  assert.deepEqual(h.numbers(), [1], 'the second waits for the answer of the first');
  h.pass(20000);
  assert.equal(h.looks.length, 1);
  h.say({});
  h.pass(APART_MS);
  h.say({ checks: [run('lint', 'FAILURE')] });
  assert.deepEqual([h.numbers(), h.last(2).checks, h.last(2).failed], [[1, 2], 'failed', ['lint']]);
  h.shows(['b']);
  h.pass(EVERY_MS - APART_MS * 2);
  assert.equal(h.looks.length, 2);
  h.pass(APART_MS * 2);
  h.say({});
  assert.deepEqual(h.numbers(), [1, 2, 2]);
  h.shows([]);
  assert.equal(h.timers.size, 0);
  h.shows(['b']);
  h.ends.destroyed();
  assert.equal(h.timers.size, 0, 'a page that is gone shows nothing');
});

test('a merged one is not asked for again, a closed one only after the next start', () => {
  const h = boot();
  h.shows(['a', 'b']);
  h.pass(0); h.say({ state: 'MERGED' });
  h.pass(APART_MS); h.say({ state: 'CLOSED' });
  h.pass(EVERY_MS * 5);
  assert.deepEqual([h.numbers(), h.timers.size], [[1, 2], 0]);
  const next = boot({ saved: h.saved });
  assert.equal(next.handlers['pull-checks']().pulls[url(1)].state, 'merged');
  next.shows(['a', 'b']);
  next.pass(EVERY_MS + APART_MS); next.say({ state: 'CLOSED' });
  next.pass(EVERY_MS * 5);
  assert.deepEqual(next.numbers(), [2]);
});

test('after a turn that pushed it is looked at sooner', async () => {
  const h = boot();
  const turn = async () => {
    h.checks.signals('a', { busy: true, busySinceMs: h.ms });
    h.checks.signals('a', { busy: false, live: true });
    h.pass(READ_AFTER_MS);
    await new Promise(setImmediate);
    h.pass(PUSHED_AFTER_MS);
  };
  h.shows(['a']);
  h.pass(0); h.say({});
  await turn();
  assert.equal(h.looks.length, 2);
  h.say({});
  h.pushed = false;
  await turn();
  assert.equal(h.looks.length, 2, 'a turn without a push');
});

test('checks that fail and a merge are told once; what was so at the first look is not', () => {
  const h = boot();
  const look = (more) => { h.pass(EVERY_MS); h.say(more); };
  const failed = { checks: [run('lint', 'FAILURE')] };
  h.shows(['a']);
  look(failed);
  look(failed);
  assert.deepEqual(h.news, []);
  look({ ...failed, head: 'b'.repeat(40) });
  look({ ...failed, head: 'b'.repeat(40) });
  assert.deepEqual(h.news, [[1, 'pull-checks-news', 'a', 'checks', 'Check failed on pull request #1: lint']]);
  look({});
  h.owner = { a: 7 };
  look({ checks: [run('lint', 'FAILURE'), run('test', 'FAILURE')] });
  look({ ...failed, state: 'MERGED' });
  assert.deepEqual(h.news.slice(1), [[7, 'pull-checks-news', 'a', 'checks', '2 checks failed on pull request #1'], [7, 'pull-checks-news', 'a', 'merged', 'Pull request #1 was merged']]);
});

test('comments are new since the first look, and since it was opened from here', () => {
  const h = boot();
  const at = (ms) => new Date(ms).toISOString();
  h.shows(['a']);
  h.pass(0);
  const early = at(h.ms - 1000);
  h.say({ comments: [early] });
  assert.equal(h.last().comments, 0);
  h.pass(EVERY_MS);
  const later = at(h.ms - 1000);
  h.say({ comments: [early, later] });
  assert.equal(h.last().comments, 1);
  assert.equal(h.last().said, undefined, 'the page gets the number alone');
  h.handlers['pull-checks-opened']({}, url(1));
  assert.equal(h.last().comments, 0);
  h.handlers['pull-checks-opened']({}, '__proto__');
});

test('without an answer everything rests: for a while, or until somebody has repaired it', async () => {
  for (const [code, text, kind] of [[1, 'rate limit', 'many'], [1, 'no network', 'failed']]) {
    const h = boot();
    h.shows(['a', 'b']);
    h.pass(0); h.fail(code, text);
    assert.equal(h.sent.at(-1).trouble, kind);
    h.pass(REST_MS[kind] - 1);
    assert.equal(h.looks.length, 1);
    h.pass(1); h.say({});
    assert.equal(h.sent.at(-1).trouble, null);
  }
  const h = boot({ gh: null });
  h.shows(['a']);
  h.pass(EVERY_MS * 100);
  assert.deepEqual([h.looks.length, h.timers.size, h.sent.at(-1).trouble, h.handlers['pull-checks-gh']()], [0, 0, 'none', 'none']);
  h.gh = '/bin/gh';
  assert.equal(h.handlers['pull-checks-gh'](), null, 'the settings are opened');
  h.pass(0); h.fail(4, '');
  h.pass(EVERY_MS * 100);
  assert.deepEqual([h.looks.length, h.handlers['pull-checks-gh']()], [1, 'signedOut']);
  h.pass(0); h.fail(1, 'Could not resolve to a Repository');
  h.pass(EVERY_MS * 100);
  assert.deepEqual([h.looks.length, h.sent.at(-1).trouble], [2, null], 'one that gh does not get is left alone');
});

test('turned off while gh is asked: its answer is nobody\'s, and turned on it begins anew', () => {
  const h = boot();
  h.shows(['a']);
  h.pass(0);
  h.stored = { pullChecks: false };
  h.checks.settingsSaved({ pullChecks: false });
  h.say({});
  assert.deepEqual([h.sent.at(-1), h.timers.size, h.saved], [{ on: false, trouble: null, pulls: {} }, 0, null]);
  h.stored = { pullChecks: true };
  h.checks.settingsSaved({ pullChecks: true });
  h.pass(APART_MS); h.say({});
  assert.equal(h.last().state, 'open');
  h.checks.shutdown();
  assert.equal(h.timers.size, 0);
});

test('a pull request that always fails does not keep the others from being looked at', () => {
  const h = boot();
  h.shows(['a', 'b']);
  for (let i = 0; i < 4; i++) {
    const count = h.looks.length;
    h.pass(REST_MS.failed);
    if (h.looks.length === count) continue;
    if (h.numbers().at(-1) === 1) h.fail(1, 'HTTP 502');
    else h.say({});
  }
  assert.ok(h.numbers().includes(2), h.numbers().join());
  assert.equal(h.last(2).state, 'open');
});

test('settings that are saved with the switch as it was begin nothing anew', () => {
  const h = boot();
  h.shows(['a', 'b']);
  h.pass(0); h.fail(1, 'Could not resolve to a PullRequest');
  h.pass(APART_MS); h.fail(1, 'API rate limit exceeded');
  h.checks.settingsSaved({ pullChecks: true, theme: 'x' }); // the settings page saves all it shows
  h.pass(REST_MS.many - 1);
  assert.deepEqual(h.numbers(), [1, 2]);
  assert.equal(h.sent.at(-1).trouble, 'many');
});

test('the limit of GitHub holds when the switch is turned off and on', () => {
  const h = boot();
  h.shows(['a']);
  h.pass(0); h.fail(1, 'API rate limit exceeded');
  for (const pullChecks of [false, true]) { h.stored = { pullChecks }; h.checks.settingsSaved({ pullChecks }); }
  h.pass(REST_MS.many - 1);
  assert.equal(h.looks.length, 1);
  h.pass(1);
  assert.equal(h.looks.length, 2);
});

test('one that gh did not get is asked for once more when the settings are opened: another account may be signed in', () => {
  const h = boot();
  h.shows(['a']);
  h.pass(0); h.fail(1, 'Could not resolve to a Repository');
  h.handlers['pull-checks-gh']();
  h.pass(APART_MS); h.say({});
  assert.deepEqual([h.numbers(), h.last().state], [[1, 1], 'open']);
});

test('what is known from long ago, or is not to be had any more, says of when it is', () => {
  const h = boot();
  h.shows(['a']);
  h.pass(0); h.say({});
  const seenMs = h.ms;
  assert.equal(h.last().oldMs, undefined);
  h.pass(EVERY_MS); h.fail(1, 'no network');
  assert.equal(h.last().oldMs, seenMs, 'gh gives no answer');
  h.pass(REST_MS.failed); h.say({});
  assert.equal(h.last().oldMs, undefined);
  h.pass(EVERY_MS); h.fail(1, 'Could not resolve to a Repository');
  assert.ok(h.last().oldMs, 'gone');

  const hidden = boot();
  hidden.shows(['a', 'b']);
  hidden.pass(0); hidden.say({});
  hidden.pass(APART_MS); hidden.say({ state: 'MERGED' });
  hidden.shows([]);
  hidden.pass(60 * 60 * 1000);
  const told = hidden.sent.length;
  hidden.shows(['a', 'b']);
  assert.deepEqual([hidden.sent.length, !!hidden.last(1).oldMs, hidden.last(2).oldMs], [told + 1, true, undefined], 'merged is the end');
  hidden.shows(['a']);
  assert.equal(hidden.sent.length, told + 1, 'said once');
});

test('after a sleep the old state is marked at once, and gh is asked when the network had time to come back', () => {
  const h = boot();
  h.shows(['a']);
  h.pass(0); h.say({});
  h.ms += 60 * 60 * 1000; // no timer ran
  h.checks.wake();
  assert.ok(h.last().oldMs);
  h.pass(APART_MS);
  assert.equal(h.looks.length, 1);
  h.pass(WAKE_MS);
  assert.equal(h.looks.length, 2);
  h.ms += 60 * 60 * 1000; // asleep while gh is asked
  h.checks.wake();
  h.fail(null, '');
  h.pass(WAKE_MS);
  assert.equal(h.looks.length, 3, 'that was no fault of gh');
  h.fail(1, 'no network');
  h.pass(1000);
  h.checks.wake();
  h.pass(WAKE_MS);
  assert.equal(h.looks.length, 4, 'nor is there still no network');
  h.say({});
  h.pass(EVERY_MS); h.fail(1, 'rate limit');
  h.checks.wake();
  h.pass(WAKE_MS);
  assert.equal(h.looks.length, 5, 'the limit of GitHub is not over by it');
});

test('one that was closed is looked at again when its session opened it again', async () => {
  const h = boot();
  h.shows(['a']);
  h.pass(0); h.say({ state: 'CLOSED' });
  h.checks.signals('a', { busy: true, busySinceMs: h.ms });
  h.checks.signals('a', { busy: false, live: true });
  h.pass(READ_AFTER_MS);
  await new Promise(setImmediate);
  h.pass(PUSHED_AFTER_MS);
  assert.equal(h.looks.length, 2);
  h.say({});
  assert.equal(h.last().state, 'open');
});

test('a push is looked at when its turn ends, though a workflow runs on, and once', async () => {
  const h = boot();
  const asked = [];
  h.pushedSince = (ms) => { asked.push(ms); return h.pushed; };
  const busy = { live: true, busy: true, busySinceMs: h.ms };
  const began = h.ms;
  const say = async (entry) => {
    h.checks.signals('a', entry);
    h.pass(READ_AFTER_MS);
    await new Promise(setImmediate);
    h.pass(PUSHED_AFTER_MS);
  };
  h.shows(['a']);
  h.pass(0); h.say({});
  await say(busy);
  assert.equal(h.looks.length, 1);
  const first = h.ms;
  await say({ ...busy, turnOverMs: first });
  assert.equal(h.looks.length, 2);
  h.say({});
  await say({ ...busy, turnOverMs: first }); // an agent of the workflow has ended
  await say({ ...busy, turnUnsure: true });
  await say(busy);
  h.pushed = false;
  await say({ ...busy, turnOverMs: h.ms });
  await say({ live: true, busy: false, turnOverMs: h.ms });
  assert.deepEqual([h.looks.length, asked.slice(0, 2)], [2, [began, first]], 'the push of the first turn is not one of the second');
});
