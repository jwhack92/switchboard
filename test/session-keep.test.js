'use strict';
// Which sessions have a copy, when it is made, and what the page is told (session-keep.js,
// public/session-keep.js). The files: test/session-copies.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createSessionKeep, whenText, QUIET_MS, LONGEST_MS } = require('../session-keep');
const { createSessionCopies } = require('../session-copies');
const { keepLines, overviewText } = require('../public/session-keep');

const DAY = 86400000;

function setup(t, { limitGb = 1, ids = ['a', 'b'] } = {}) {
  const claudeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-keep-'));
  t.after(() => fs.rmSync(claudeDir, { recursive: true, force: true }));
  const dir = path.join(claudeDir, 'copies'), folder = path.join(claudeDir, 'projects', '-w');
  fs.mkdirSync(folder, { recursive: true });
  const cached = new Map(), kept = new Map(), wanted = new Set();
  const s = { clock: Date.now(), timers: [], runs: [], told: 0, limitGb, indexed: [], days: 30, dir, cached, kept, wanted };
  for (const id of ids) {
    fs.writeFileSync(path.join(folder, `${id}.jsonl`), `hello ${id}\n`);
    cached.set(id, { sessionId: id, folder: '-w', summary: `Session ${id}`, modified: '2026-01-01T00:00:00.000Z', fileMtime: id, textContent: 'not kept' });
  }
  s.lose = (id) => { fs.rmSync(path.join(folder, `${id}.jsonl`)); cached.delete(id); };
  s.touch = (id) => fs.appendFileSync(path.join(folder, `${id}.jsonl`), 'more\n');
  s.db = {
    listKept: () => [...kept.values()], putKept: (one) => kept.set(one.sessionId, one), deleteKept: (id) => kept.delete(id),
    setKeepCopy: (id, on) => { if (on) wanted.add(id); else wanted.delete(id); }, keepIds: () => [...wanted],
    getMeta: () => ({}), getCachedFolder: (id) => cached.get(id)?.folder || null,
    getCachedSession: (id) => cached.get(id) || null, unpinnedKept: () => [],
  };
  s.make = () => createSessionKeep({
    db: s.db, log: { info() {}, warn() {}, error: (...args) => { if (!s.mayFail) assert.fail(args.join(' ')); } }, claudeDir, dir,
    limitGb: () => s.limitGb, changed: () => { s.told++; }, indexed: (...args) => s.indexed.push(args), now: () => s.clock,
    setTimer: (fn, ms) => { s.timers.push({ fn, ms }); return { unref() {} }; }, clearTimer() {},
    retention: async () => ({ days: s.days, paused: s.days === null }),
    run: ({ projectsDir, copiesDir, jobs, limits }, told) => { if (s.mayFail) return Promise.reject(new Error('no space left')); if (jobs.length) s.runs.push(jobs.map((job) => `${job.does} ${job.id}`)); return createSessionCopies({ projectsDir, copiesDir }).run(jobs, limits, told); },
  });
  s.keep = s.make();
  return s;
}

test('only the wanted ones are copied, the oldest pinned one first, and again only after a change', async (t) => {
  const s = setup(t, { ids: ['b', 'a', 'c'] });
  s.wanted.add('a').add('b');
  s.db.getMeta = () => ({ starred: 1 });
  s.keep = s.make();
  await s.keep.start();
  assert.deepEqual(s.runs, [['copy a', 'copy b']]);
  assert.deepEqual([...s.kept.keys()], ['a', 'b']);
  assert.equal(s.kept.get('a').row.includes('not kept'), false);
  const { copiedAt } = s.kept.get('a');
  s.clock += 5000;
  await s.keep.start();
  assert.equal(s.kept.get('a').copiedAt, copiedAt);
});

test('when the original is gone the row stays, is read from the copy, and goes with it only', async (t) => {
  const s = setup(t);
  assert.deepEqual(s.keep.choose('a', true), { ok: true });
  await s.keep.start();
  assert.deepEqual(s.keep.goneRows(), []);
  s.lose('a');
  const [row] = s.keep.goneRows();
  assert.deepEqual([row.sessionId, row.summary, row.onlyCopy], ['a', 'Session a', true]);
  assert.equal(fs.readFileSync(s.keep.placeOf('a') + '.jsonl', 'utf8'), 'hello a\n');
  assert.equal(s.keep.placeOf('b'), null);
  s.wanted.clear(); // unpinned: the last copy is not taken away for that
  await s.keep.choiceChanged('a');
  assert.equal(s.make().goneRows().length, 1, 'after a new start too');
  assert.deepEqual(await s.keep.deleteCopy('a'), { ok: true });
  assert.deepEqual([s.keep.goneRows(), fs.readdirSync(s.dir)], [[], []]);
});

test('a session that is deleted while its first copy is made has none afterwards, and no row at the next start', async (t) => {
  const s = setup(t);
  s.wanted.add('a');
  s.keep = s.make();
  const made = s.keep.start();
  while (!s.runs.length) await new Promise(setImmediate); // the copying has begun
  s.cached.delete('a');
  await s.keep.deleteCopy('a');
  await made;
  assert.deepEqual(fs.readdirSync(s.dir), []);
  s.keep = s.make();
  await s.keep.start();
  assert.deepEqual(s.keep.goneRows(), []);
});

test('a session that is not wanted any more loses its copy while the original is there', async (t) => {
  const s = setup(t);
  s.keep.choose('a', true);
  await s.keep.start();
  s.keep.choose('a', false);
  await s.keep.start();
  assert.deepEqual([[...s.kept], fs.readdirSync(s.dir)], [[], []]);
});

test('put back, and not when Claude Code has it again', async (t) => {
  const s = setup(t);
  s.keep.choose('a', true);
  await s.keep.start();
  assert.equal((await s.keep.putBack('a')).ok, false);
  assert.equal((await s.keep.deleteCopy('a')).ok, false);
  s.lose('a');
  assert.deepEqual(await s.keep.putBack('a'), { ok: true });
  assert.deepEqual(s.indexed, [['-w', 'a']]);
  const again = await s.keep.putBack('a'); // not indexed yet, but on the disk
  assert.match(again.error, /nothing is written over it/);
});

test('after a change it waits until the session is quiet, or for some hours; without one there is no timer', async (t) => {
  const s = setup(t);
  s.keep.choose('a', true);
  await s.keep.start();
  s.runs.length = 0;
  s.keep.noteTranscript('-w/b.jsonl');
  s.keep.noteTranscript('memory');
  assert.equal(s.timers.length, 0);
  s.keep.noteTranscript(path.join('-w', 'a', 'subagents', 'agent-1.jsonl'));
  s.keep.noteTranscript('-w/a.jsonl');
  assert.deepEqual(s.timers.map(({ ms }) => ms), [QUIET_MS]);
  // It goes on and on: looked at again and again, and copied after the longest time.
  const began = s.clock;
  while (!s.runs.length) {
    const { fn, ms } = s.timers.shift();
    s.clock += ms - 1000;
    s.keep.noteTranscript('-w/a.jsonl');
    s.clock += 1000;
    fn();
    await new Promise(setImmediate);
    assert.ok(s.clock - began <= LONGEST_MS + 1000, 'it was never copied');
  }
  assert.ok(s.clock - began >= LONGEST_MS);
  assert.equal(s.timers.length, 0);
  await s.keep.start(); // the run it began is over
});

test('without room there is no copy, and it is said', async (t) => {
  const s = setup(t, { limitGb: 1e-9 });
  s.keep.choose('a', true);
  await s.keep.start();
  assert.equal((await s.keep.info('a')).why, 'full');
  assert.equal((await s.keep.overview()).full, 1);
  s.limitGb = 1;
  s.keep.settingsSaved({ keepCopiesGb: 1 });
  await s.keep.start();
  assert.deepEqual([(await s.keep.info('a')).why, (await s.keep.overview()).count], ['', 1]);
  s.limitGb = 0;
  s.runs.length = 0;
  await s.keep.start();
  assert.deepEqual([s.runs, (await s.keep.info('a')).why, s.kept.size], [[], 'off', 1]);
});

test('the card says when Claude Code deletes a session, only when that is near', async (t) => {
  const s = setup(t);
  assert.equal((await s.keep.info('b')).deletes, '');
  s.clock += 26.5 * DAY;
  assert.equal((await s.keep.info('b')).deletes, 'in 3 days');
  s.days = null;
  assert.equal((await s.keep.info('b')).deletes, '');
  assert.equal(await s.keep.info('../b'), null);
  assert.deepEqual([[8, 30], [7, 30], [1.9, 30], [0.5, 30], [0, 30], [4, 7], [3, 7], [1.5, 1]].map(([left, days]) => whenText(left * DAY, days)),
    ['', 'in 7 days', 'in 1 day', 'in less than a day', 'the next time it starts', '', 'in 3 days', '']);
});

test('a /clear takes the choice along, and what cannot be noted any more is made again', async (t) => {
  const s = setup(t);
  s.wanted.add('b'); // by copyKeepCopy, or with the pin
  await s.keep.choiceChanged('b');
  assert.deepEqual([...s.kept.keys()], ['b']);
  s.wanted.add('a');
  const { putKept } = s.db;
  s.db.putKept = () => { throw new Error('The database connection is not open'); };
  await s.keep.choiceChanged('a');
  s.db.putKept = putKept;
  assert.equal(s.kept.has('a'), false);
  await s.make().start();
  assert.equal(s.kept.has('a'), true);
});

test('a copy the database does not know is in the list again', async (t) => {
  const s = setup(t);
  s.keep.choose('a', true);
  await s.keep.start();
  s.kept.clear(); // the app ended before it was noted, or the database is one from before
  s.wanted.clear();
  s.lose('a');
  const again = s.make();
  await again.start();
  const [row] = again.goneRows();
  assert.deepEqual([row?.sessionId, row?.summary, row?.folder, s.kept.size], ['a', 'Session a', '-w', 1]);
  assert.deepEqual(await again.putBack('a'), { ok: true });
});

test('a copy that had to move when the app was killed comes back at the next start, also when nothing else is to be done', async (t) => {
  const s = setup(t);
  s.keep.choose('a', true);
  await s.keep.start();
  s.lose('a');
  fs.renameSync(path.join(s.dir, 'a'), path.join(s.dir, '.a.old'));
  const again = s.make();
  await again.start();
  assert.equal(fs.readFileSync(again.placeOf('a') + '.jsonl', 'utf8'), 'hello a\n');
});

test('a copy that is gone from the data folder is said to be gone', async (t) => {
  const s = setup(t);
  s.keep.choose('a', true);
  await s.keep.start();
  s.lose('a');
  fs.rmSync(path.join(s.dir, 'a'), { recursive: true });
  const again = s.make();
  await again.start();
  const info = await again.info('a');
  assert.equal(info.why, 'missing');
  assert.match(keepLines(info)[0][1], /not in the data folder any more/);
});

test('pins that a repaired database lost are no reason to delete the copies', async (t) => {
  const s = setup(t);
  s.keep.choose('a', true);
  await s.keep.start();
  s.wanted.clear();
  s.db.getMeta = () => null;
  await s.make().start();
  assert.equal(fs.readFileSync(path.join(s.dir, 'a', 'a.jsonl'), 'utf8'), 'hello a\n');
  s.db.getMeta = () => ({ starred: 0 });
  await s.make().start();
  assert.deepEqual(fs.readdirSync(s.dir), []);
});

test('when the copying fails as a whole it is said, and tried again with the next one', async (t) => {
  const s = setup(t);
  s.mayFail = true;
  s.keep.choose('a', true);
  await s.keep.start();
  assert.equal((await s.keep.info('a')).why, 'no space left');
  assert.equal((await s.keep.overview()).failed, 1);
  assert.match(overviewText({ ...await s.keep.overview(), from: 'default' }), /1 session has no newest copy for another reason/);
  s.mayFail = false;
  s.wanted.add('b');
  await s.keep.choiceChanged('b');
  assert.deepEqual([[...s.kept.keys()].sort(), (await s.keep.info('a')).why], [['a', 'b'], '']);
});

test('a session that is not wanted any more is not counted among those without room', async (t) => {
  const s = setup(t, { limitGb: 1e-9 });
  s.keep.choose('a', true);
  await s.keep.start();
  s.keep.choose('a', false);
  assert.equal((await s.keep.overview()).full, 0);
});

test('a clock that is set back does not put the copy off', async (t) => {
  const s = setup(t);
  s.keep.choose('a', true);
  await s.keep.start();
  s.runs.length = 0;
  s.keep.noteTranscript('-w/a.jsonl');
  s.clock -= 100 * DAY;
  for (let i = 0; i < 2; i++) {
    const { fn, ms } = s.timers.shift();
    assert.ok(ms <= QUIET_MS, `waits ${ms} ms`); // more than 2^31 would be no wait at all, over and over
    s.clock += ms;
    fn();
  }
  await s.keep.start();
  assert.deepEqual(s.runs[0], ['copy a']);
});

test('the list asks for no whole rows', async (t) => {
  const s = setup(t);
  s.keep.choose('a', true);
  await s.keep.start();
  s.db.getCachedSession = () => assert.fail('that has all the text for the search');
  assert.deepEqual(s.keep.goneRows(), []);
});

test('the words on the card and in Settings', () => {
  const lines = (info) => keepLines(info, { timeText: () => 'noon' }).map(([, value]) => value);
  assert.deepEqual(lines(null), []);
  assert.deepEqual(lines({ deletes: 'in 3 days', copiedAt: 1, why: '' }), ['Claude Code deletes this in 3 days', 'made noon']);
  assert.deepEqual(lines({ deletes: '', copiedAt: 1, why: 'full' }), ['', 'made noon, no newer one: the space for copies is full']);
  assert.match(lines({ onlyCopy: true, copiedAt: 1 })[0], /^made noon\. Claude Code has deleted this session/);
  const base = { days: 30, from: 'default', paused: false, count: 0, bytes: 0, full: 0 };
  assert.match(overviewText(base), /30 days after its last change .*not set, so its default.*There is no copy yet\.$/);
  assert.match(overviewText({ ...base, days: 1, from: 'user', count: 1, bytes: 2.4e6, full: 2 }), /a session 1 day after .*from your settings.* 1 copy uses 2 MB\. 2 sessions have no newest copy/);
  assert.match(overviewText({ ...base, days: null, paused: true, file: '/x/settings.json' }), /deletes nothing until it is repaired: \/x\/settings\.json/);
});

test('a second start of the app, which quits at once, leaves the copies alone', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const from = main.indexOf('if (!gotSingleInstanceLock) {'), at = main.search(/^.*sessionKeep\.start\b(?!,)/m);
  assert.ok(at > main.indexOf('} else {', from), 'its run would clear away what the first one is copying');
});
