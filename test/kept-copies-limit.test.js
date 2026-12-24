'use strict';
// The limit for the copies of sessions: which go when they are over it, what is said, and what
// "Delete for good" does to a copy. Real files on a real disk; the worker's code runs in this process.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { createSessionKeep } = require('../session-keep');
const { createSessionCopies } = require('../session-copies');
const { createSessionDelete } = require('../session-delete');
const { RETRY_MS, RETRIES, QUIET_AFTER_MS } = require('../kept-copies-limit');
const { PATIENT_RETRY_MS } = require('../write-whole');
const { quickWaits } = require('../test-support/quick-timers');
const { overviewText, keepLines } = require('../public/session-keep');
const { noteText } = require('../public/kept-copies-note');

const KB = 1000, HOUR = 3600 * 1000;
const idOf = (n) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const [A, B, C, D] = [1, 2, 3, 4].map(idOf);
const errorOf = (code) => Object.assign(new Error(`${code}: refused, rename '/x/y'`), { code });

/** sizes: { id: bytes }, the one used first on top. limit: in bytes. */
function setup(t, sizes, { limit = 100 * KB, name = 'sb-limit-' } = {}) {
  const claudeDir = fs.mkdtempSync(path.join(os.tmpdir(), name));
  t.after(() => fs.rmSync(claudeDir, { recursive: true, force: true }));
  const dir = path.join(claudeDir, 'kept-sessions'), projectsDir = path.join(claudeDir, 'projects');
  fs.mkdirSync(path.join(projectsDir, '-w'), { recursive: true });
  const cached = new Map(), kept = new Map(), meta = new Map();
  const s = { told: true, clock: Date.now(), timers: [], warned: [], errors: [], tells: 0, open: new Set(), elsewhere: new Set(), runs: 0, limit, claudeDir, projectsDir, dir, cached, kept, meta };
  s.fileOf = (id) => path.join(projectsDir, '-w', `${id}.jsonl`);
  s.write = (id, bytes, used) => {
    fs.writeFileSync(s.fileOf(id), `{"uuid":"${id}"}`.padEnd(bytes, '.'));
    cached.set(id, { sessionId: id, folder: '-w', summary: id, modified: new Date(Date.UTC(2026, 0, used)).toISOString(), fileMtime: String(used).padStart(3, '0') });
  };
  Object.keys(sizes).forEach((id, i) => { s.write(id, sizes[id], i + 1); meta.set(id, { starred: 0, keepCopy: 1 }); });
  s.db = {
    listKept: () => [...kept.values()].map((one) => ({ ...one })), putKept: (one) => kept.set(one.sessionId, { ...one }), deleteKept: (id) => kept.delete(id),
    setKeepCopy: (id, on) => meta.set(id, { starred: 0, ...meta.get(id), keepCopy: on ? 1 : 0 }),
    keepIds: () => [...meta].filter(([, one]) => one.starred || one.keepCopy).map(([id]) => id),
    getMeta: (id) => meta.get(id) || null, getCachedFolder: (id) => cached.get(id)?.folder || null, getCachedSession: (id) => cached.get(id) || null,
    unpinnedKept: () => [...kept.keys()].filter((id) => cached.has(id) && meta.has(id) && !meta.get(id).starred).map((id) => ({ sessionId: id, folder: cached.get(id).folder, modified: cached.get(id).modified })),
  };
  s.make = () => createSessionKeep({
    db: s.db, log: { info() {}, warn: (text) => s.warned.push(text), error: (...args) => s.errors.push(args.join(' ')) }, claudeDir, dir,
    limitGb: () => s.limit / 1e9, changed() {}, indexed() {}, now: () => s.clock, isOpen: (id) => s.open.has(id), openAnywhere: async () => s.elsewhere, tell: () => { s.tells++; },
    isTold: () => s.told, setTold: () => { s.told = true; },
    setTimer: (fn, ms) => { const timer = { fn, ms, unref() {} }; s.timers.push(timer); return timer; }, clearTimer: (timer) => { s.timers = s.timers.filter((one) => one !== timer); },
    retention: async () => ({ days: 30, from: 'default', paused: false }),
    run: ({ projectsDir: from, copiesDir, jobs, limits }, told) => { s.runs++; return createSessionCopies({ projectsDir: from, copiesDir }).run(jobs, limits, told); },
  });
  s.copies = () => fs.readdirSync(dir).sort();
  s.pin = (id, on = 1) => meta.set(id, { keepCopy: 0, ...meta.get(id), starred: on });
  s.fire = async () => { const { fn } = s.timers.shift(); fn(); await s.keep.start(); };
  /** All of them have a copy, made while there was room. */
  s.full = async () => {
    const { limit: now } = s;
    s.limit = 1e9;
    s.keep = s.make();
    await s.keep.start();
    s.limit = now;
    s.keep = s.make(); // the app starts again
  };
  return s;
}

test('over the limit at the start: the ones used longest ago go, until it is below, and it is said once', async (t) => {
  const s = setup(t, { [B]: 40 * KB, [A]: 40 * KB, [D]: 40 * KB, [C]: 40 * KB });
  await s.full();
  assert.equal(s.copies().length, 4);
  await s.keep.start();
  assert.deepEqual([s.copies(), [...s.kept.keys()].sort()], [[C, D], [C, D]]);
  assert.equal(s.tells, 1);
  assert.deepEqual(s.keep.takeNote(), { count: 2, bytes: 80 * KB, stuck: false, limitGb: s.limit / 1e9 });
  assert.equal(s.keep.takeNote(), null, 'one window has it, and no other one');
  for (const id of [A, B]) assert.ok(fs.existsSync(s.fileOf(id)), 'the session itself stays');
  // Nothing goes back and forth: the next starts leave it as it is.
  for (let i = 0; i < 2; i++) { s.keep = s.make(); await s.keep.start(); }
  assert.deepEqual([s.copies(), s.tells], [[C, D], 1]);
  assert.equal((await s.keep.info(B)).why, 'full');
});

test('after a version that deleted none for the limit, none goes before it was said that they will', async (t) => {
  const s = setup(t, { [A]: 40 * KB, [B]: 40 * KB, [C]: 40 * KB, [D]: 40 * KB });
  await s.full();
  s.told = false;
  s.keep = s.make();
  await s.keep.start();
  assert.deepEqual([s.copies(), s.tells, s.told], [[A, B, C, D], 1, false]);
  s.keep = s.make(); // no window has said it yet
  await s.keep.start();
  assert.deepEqual([s.copies(), s.tells], [[A, B, C, D], 2]);
  const note = s.keep.takeNote();
  assert.equal(noteText({ ...note, limitGb: 2 }), 'Old copies of sessions will be deleted from the next start on: the space for them is full (2 GB).');
  s.pin(A);
  await s.keep.choiceChanged(A);
  assert.deepEqual([s.copies(), s.told], [[A, B, C, D], true], 'nor later in this run');
  assert.equal(s.keep.takeNote(), null);
  s.keep = s.make();
  await s.keep.start();
  assert.deepEqual(s.copies(), [A, D]);
});

test('it is not said when none would go: the one without room is older than all others', async (t) => {
  const s = setup(t, { [A]: 40 * KB, [B]: 40 * KB, [C]: 40 * KB });
  await s.full();
  s.keep = s.make();
  await s.keep.start();
  assert.deepEqual(s.copies(), [B, C]); // as a version leaves it that deletes for the limit already
  s.told = false;
  s.keep = s.make();
  await s.keep.start();
  assert.deepEqual([s.copies(), s.keep.takeNote()?.isComing, s.told], [[B, C], undefined, true]);
});

test('with room for all, or a limit the user has just set, nothing waits for that word', async (t) => {
  const s = setup(t, { [A]: 40 * KB, [B]: 40 * KB, [C]: 40 * KB });
  await s.full();
  Object.assign(s, { told: false, limit: 200 * KB });
  s.keep = s.make();
  await s.keep.start();
  assert.deepEqual([s.told, s.tells], [true, 0]);
  Object.assign(s, { told: false, limit: 100 * KB });
  s.keep = s.make();
  s.keep.settingsSaved({ keepCopiesGb: s.limit / 1e9 });
  await s.keep.start();
  assert.deepEqual([s.copies(), s.told], [[B, C], true]);
});

test('one that is open in another program stays', async (t) => {
  const s = setup(t, { [A]: 60 * KB, [B]: 60 * KB });
  await s.full();
  s.elsewhere.add(A);
  await s.keep.start();
  assert.deepEqual(s.copies(), [A]);
});

test('exactly at the limit nothing goes', async (t) => {
  const s = setup(t, { [A]: 50 * KB, [B]: 50 * KB });
  await s.full();
  await s.keep.start();
  assert.deepEqual([s.copies(), s.tells], [[A, B], 0]);
});

test('never one that is pinned, open or the last one of its session: the next one goes instead', async (t) => {
  const s = setup(t, { [A]: 40 * KB, [B]: 40 * KB, [C]: 40 * KB, [D]: 40 * KB });
  await s.full();
  s.pin(A);
  s.open.add(B);
  fs.rmSync(s.fileOf(C)); // Claude Code has just deleted it, and the list does not know it yet
  await s.keep.start();
  assert.deepEqual(s.copies(), [A, B, C]);
  // Now none is left that may go. It stays as it is, and that is said, once.
  assert.deepEqual(s.keep.takeNote(), { count: 1, bytes: 40 * KB, stuck: true, limitGb: s.limit / 1e9 });
  s.clock += 2 * HOUR;
  await s.keep.start();
  assert.deepEqual([s.copies(), s.keep.takeNote()], [[A, B, C], null]);
  assert.match(overviewText(await s.keep.overview()), /The limit is reached, and none of them may be deleted/);
});

test('one whose pins a repaired database has lost stays', async (t) => {
  const s = setup(t, { [A]: 80 * KB, [B]: 80 * KB });
  await s.full();
  s.meta.delete(A);
  await s.keep.start();
  assert.deepEqual(s.copies(), [A]);
});

test('a new copy makes room by the oldest, a pinned one by any, and an old one takes no newer one away', async (t) => {
  const s = setup(t, { [A]: 40 * KB, [B]: 40 * KB, [C]: 40 * KB, [D]: 40 * KB });
  s.meta.delete(C); s.meta.delete(D);
  await s.full();
  s.keep.choose(C, true);
  await s.keep.start();
  assert.deepEqual(s.copies(), [B, C]);
  s.keep.choose(A, true); // older than both
  await s.keep.start();
  assert.deepEqual([s.copies(), (await s.keep.info(A)).why], [[B, C], 'full']);
  s.pin(A);
  await s.keep.choiceChanged(A);
  assert.deepEqual(s.copies(), [A, C]);
});

test('one that had to go is not copied again with every change of another one', async (t) => {
  const s = setup(t, { [A]: 5 * KB, [B]: 60 * KB, [C]: 60 * KB }); // without B there is room for A again
  await s.full();
  await s.keep.start();
  assert.deepEqual(s.copies(), [C]);
  fs.appendFileSync(s.fileOf(C), 'more');
  await s.keep.choiceChanged(C);
  assert.deepEqual(s.copies(), [C]);
});

test('a copy larger than the whole limit is not made, and nothing goes for it', async (t) => {
  const s = setup(t, { [A]: 40 * KB, [B]: 300 * KB });
  s.meta.delete(B);
  await s.full();
  s.pin(B);
  await s.keep.choiceChanged(B);
  assert.deepEqual([s.copies(), (await s.keep.info(B)).why], [[A], 'full']);
  assert.deepEqual(s.keep.takeNote(), { count: 0, bytes: 0, stuck: true, limitGb: s.limit / 1e9 });
});

test('a copy that is larger than the whole limit already goes, and nothing else with it', async (t) => {
  const s = setup(t, { [A]: 300 * KB, [B]: 40 * KB });
  await s.full();
  await s.keep.start();
  assert.deepEqual(s.copies(), [B]);
});

test('0 makes no copies and deletes none; a lower limit in the settings counts at once', async (t) => {
  const s = setup(t, { [A]: 40 * KB, [B]: 40 * KB });
  await s.full();
  s.limit = 0;
  await s.keep.start();
  assert.deepEqual([s.copies(), s.tells], [[A, B], 0]);
  s.limit = 50 * KB;
  s.keep.settingsSaved({ keepCopiesGb: s.limit / 1e9 });
  await s.keep.start();
  assert.deepEqual([s.copies(), s.tells], [[B], 1]);
});

test('a row without its file uses nothing, also when the whole folder is gone', async (t) => {
  const s = setup(t, { [A]: 40 * KB, [B]: 40 * KB, [C]: 40 * KB });
  await s.full();
  fs.rmSync(path.join(s.dir, A), { recursive: true });
  s.cached.delete(A); // and its session is gone too
  fs.rmSync(s.fileOf(A));
  await s.keep.start();
  assert.deepEqual([s.copies(), s.tells, (await s.keep.overview()).bytes], [[B, C], 0, 80 * KB]);
  assert.equal((await s.keep.info(A)).why, 'missing');
  assert.match(keepLines(await s.keep.info(A))[0][1], /^made .+, but it is not in the data folder/);

  for (const id of [B, C]) { s.cached.delete(id); fs.rmSync(s.fileOf(id)); }
  fs.rmSync(s.dir, { recursive: true });
  s.keep = s.make();
  await s.keep.start();
  assert.equal((await s.keep.overview()).bytes, 0);
});

test('a copy of another size than its row says counts as it is, and is mended when the session is there', async (t) => {
  const s = setup(t, { [A]: 40 * KB, [B]: 40 * KB });
  await s.full();
  for (const id of [A, B]) s.kept.get(id).bytes = 500 * KB; // by these numbers one would have to go
  await s.keep.start();
  assert.deepEqual([s.copies(), (await s.keep.overview()).bytes, s.tells], [[A, B], 80 * KB, 0]);
  fs.truncateSync(path.join(s.dir, A, `${A}.jsonl`), 5);
  s.keep = s.make();
  await s.keep.start();
  assert.equal(fs.statSync(path.join(s.dir, A, `${A}.jsonl`)).size, 40 * KB);
});

test('files without a row count, and one nobody can name is never deleted', async (t) => {
  const s = setup(t, { [A]: 40 * KB, [B]: 40 * KB });
  await s.full();
  s.kept.delete(A); // about.json beside it says what it is
  s.keep = s.make();
  fs.mkdirSync(path.join(s.dir, D));
  fs.writeFileSync(path.join(s.dir, D, `${D}.jsonl`), 'x'.repeat(30 * KB)); // nothing says what this is
  await s.keep.start();
  assert.deepEqual([s.copies(), (await s.keep.overview()).bytes], [[B, D], 70 * KB]);
});

test('a second deletion within the hour says nothing, one after it does', async (t) => {
  const s = setup(t, { [A]: 60 * KB, [B]: 60 * KB, [C]: 60 * KB });
  s.meta.delete(C);
  await s.full();
  await s.keep.start();
  assert.equal(s.keep.takeNote().count, 1);
  s.clock += QUIET_AFTER_MS - 1000;
  s.keep.choose(C, true);
  await s.keep.start();
  assert.deepEqual([s.copies(), s.tells, s.keep.takeNote()], [[C], 1, null]);
  s.clock += 2000;
  s.write(D, 60 * KB, 9);
  s.keep.choose(D, true);
  await s.keep.start();
  assert.deepEqual([s.copies(), s.tells, s.keep.takeNote().count], [[D], 2, 1]);
});

test('one that another program holds stays with its row, no newer one goes for it, and it is tried again some times and no more', async (t) => {
  const s = setup(t, { [A]: 60 * KB, [B]: 60 * KB });
  await s.full();
  const { rename } = fsp;
  let held = true;
  t.mock.method(fsp, 'rename', (from, to) => (held && from === path.join(s.dir, A) ? Promise.reject(errorOf('EBUSY')) : rename(from, to)));
  const waits = quickWaits(t, PATIENT_RETRY_MS);
  await s.keep.start();
  assert.deepEqual(waits, PATIENT_RETRY_MS, 'it is patient each time');
  assert.deepEqual([s.copies(), [...s.kept.keys()].sort(), s.tells], [[A, B], [A, B], 0]);
  assert.ok(s.warned.length && !s.warned.join().includes('/x/'), 'no folders in the log');
  assert.equal((await s.keep.info(A)).why, '', 'it has a copy');
  for (let i = 0; i < RETRIES; i++) {
    assert.deepEqual(s.timers.map(({ ms }) => ms), [RETRY_MS]);
    const { fn } = s.timers.shift();
    fn();
    await s.keep.settled();
  }
  assert.equal(waits.length, PATIENT_RETRY_MS.length * (RETRIES + 1));
  assert.equal(s.timers.length, 0, 'it is left alone until something else is to be done');
  held = false;
  await s.keep.start();
  assert.deepEqual([s.copies(), s.keep.takeNote().count], [[B], 1]);
});

test('what is left of a deleted copy is cleared away later', async (t) => {
  const s = setup(t, { [A]: 60 * KB, [B]: 60 * KB });
  await s.full();
  const { rm } = fsp;
  let held = true;
  t.mock.method(fsp, 'rm', (file, ...rest) => (held && file.endsWith('.part') && fs.existsSync(file) ? Promise.reject(errorOf('EPERM')) : rm(file, ...rest)));
  await s.keep.start();
  assert.deepEqual([s.copies(), [...s.kept.keys()]], [[`.${A}.part`, B], [B]]);
  held = false;
  s.timers.shift().fn();
  await s.keep.settled();
  assert.deepEqual([s.copies(), s.timers.length], [[B], 0]);
});

test('on a read-only disk everything stays, in the folder and in the list', async (t) => {
  const s = setup(t, { [A]: 60 * KB, [B]: 60 * KB });
  await s.full();
  for (const name of ['rename', 'rm', 'mkdir', 'writeFile', 'copyFile']) t.mock.method(fsp, name, () => Promise.reject(errorOf('EROFS')));
  await s.keep.start();
  assert.deepEqual([s.copies(), s.kept.size, s.tells, s.timers.length], [[A, B], 2, 0, 1]);
});

test('the same on a disk that is really read-only', { skip: process.platform !== 'linux' || process.getuid() !== 0 }, async (t) => {
  const s = setup(t, { [A]: 60 * KB, [B]: 60 * KB });
  await s.full();
  try {
    execFileSync('mount', ['--bind', s.dir, s.dir], { stdio: 'pipe' });
  } catch { t.skip('no mount here'); return; }
  try {
    execFileSync('mount', ['-o', 'remount,ro,bind', s.dir], { stdio: 'pipe' });
    await s.keep.start();
    assert.deepEqual([s.copies(), s.kept.size, s.tells], [[A, B], 2, 0]);
  } finally { execFileSync('umount', [s.dir]); }
  await s.keep.start();
  assert.deepEqual(s.copies(), [B]);
});

test('in a folder with accents, with paths of more than 260 characters', async (t) => {
  const s = setup(t, { [A]: 60 * KB, [B]: 60 * KB }, { name: 'sb-Größe-é-日本-' });
  for (const id of [A, B]) {
    const deep = path.join(s.projectsDir, '-w', id, 'é'.repeat(60), 'x'.repeat(100), 'y'.repeat(100));
    fs.mkdirSync(deep, { recursive: true });
    fs.writeFileSync(path.join(deep, 'agent.jsonl'), 'agent');
  }
  await s.full();
  assert.equal(s.kept.get(A).bytes, 60 * KB + 5);
  await s.keep.start();
  assert.deepEqual([s.copies(), s.keep.takeNote().bytes], [[B], 60 * KB + 5]);
});

test('nothing is deleted while a copy is written', async (t) => {
  const s = setup(t, { [A]: 40 * KB, [B]: 40 * KB, [C]: 40 * KB, [D]: 40 * KB });
  s.meta.delete(C); s.meta.delete(D);
  await s.full();
  const { copyFile, rename } = fsp;
  let writing = 0;
  t.mock.method(fsp, 'copyFile', async (...args) => { writing++; await new Promise((done) => setTimeout(done, 20)); await copyFile(...args); writing--; });
  t.mock.method(fsp, 'rename', (from, to) => { if (to.endsWith('.part')) assert.equal(writing, 0); return rename(from, to); });
  s.keep.choose(C, true);
  s.keep.choose(D, true);
  await s.keep.start();
  assert.deepEqual([s.copies(), s.errors], [[C, D], []]);
});

// --- "Delete for good" ---

/** As main.js joins them, with a bin that takes everything. scanning: the list does not see that a transcript is gone. */
function deleting(s, { scanning = false } = {}) {
  let ended;
  const { look, remove } = createSessionDelete({
    claudeDir: s.claudeDir, projectsDir: s.projectsDir, log: { info() {}, warn() {}, error: (...args) => assert.fail(args.join(' ')) },
    trash: (file) => fsp.rm(file, { recursive: true }), isArchived: () => true, runsHere: () => false, elsewhere: async () => null, oneAtATime: (_id, fn) => fn(),
    deleted: (id) => { if (!scanning) s.cached.delete(id); ended = s.keep.sessionDeleted(id); },
  });
  return async (id) => {
    assert.deepEqual(await remove(id, (await look(id)).usedMs), { ok: true, left: [] });
    await ended;
  };
}

for (const scanning of [false, true]) {
  test(`"Delete for good" deletes the kept copy too${scanning ? ', while the list is still being read' : ''}: pinned, with the pin taken off, and with the copy already gone`, async (t) => {
    const s = setup(t, { [A]: KB, [B]: KB, [C]: KB, [D]: KB });
    for (const id of [A, B, C, D]) s.meta.set(id, { starred: 1, keepCopy: 0 });
    await s.full();
    await s.keep.start();
    const forGood = deleting(s, { scanning });

    await forGood(A);
    assert.deepEqual([s.copies(), s.kept.has(A)], [[B, C, D], false], 'a pinned one');

    s.pin(B, 0);
    s.keep.choiceChanged(B); // the pin goes, and at once the session
    await forGood(B);
    assert.deepEqual([s.copies(), s.kept.has(B)], [[C, D], false], 'one whose pin was taken off');

    fs.rmSync(path.join(s.dir, C), { recursive: true });
    await forGood(C);
    assert.deepEqual([s.copies(), s.kept.has(C)], [[D], false], 'one whose copy is gone');

    for (const id of [A, B, C]) s.cached.delete(id);
    s.keep = s.make();
    await s.keep.start();
    assert.deepEqual([s.keep.goneRows(), s.copies()], [[], [D]], 'and none comes back at the next start');
  });
}

test('one whose pin was taken off keeps no copy that could not be dropped, once it is deleted for good', async (t) => {
  const s = setup(t, { [A]: KB });
  await s.full();
  await s.keep.start();
  fs.writeFileSync(s.fileOf(A), `{"uuid":"other"}`); // another conversation: without the pin the copy stays
  s.keep.choose(A, false);
  await s.keep.start();
  assert.deepEqual(s.copies(), [A]);
  await deleting(s)(A);
  assert.deepEqual([s.copies(), s.kept.size], [[], 0]);
});

test('a copy that cannot be deleted with its session is an error, not silence', async (t) => {
  const s = setup(t, { [A]: KB });
  await s.full();
  s.cached.delete(A);
  t.mock.method(fsp, 'rename', () => Promise.reject(errorOf('EBUSY')));
  const waits = quickWaits(t, PATIENT_RETRY_MS);
  await assert.rejects(s.keep.sessionDeleted(A), /EBUSY/);
  assert.deepEqual(waits, PATIENT_RETRY_MS);
  assert.equal(s.kept.has(A), true);
});

test('what is left of the copy of a session that was deleted for good goes some minutes later', async (t) => {
  const s = setup(t, { [A]: KB });
  await s.full();
  s.cached.delete(A);
  const { rm } = fsp;
  let held = true;
  t.mock.method(fsp, 'rm', (file, ...rest) => (held && file.endsWith('.part') && fs.existsSync(file) ? Promise.reject(errorOf('EBUSY')) : rm(file, ...rest)));
  await s.keep.sessionDeleted(A);
  assert.deepEqual([s.copies(), s.timers.map(({ ms }) => ms)], [[`.${A}.part`], [RETRY_MS]]);
  held = false;
  s.timers.shift().fn();
  await s.keep.settled();
  assert.deepEqual(s.copies(), []);
});

test('main asks for the copy to go with a deleted session', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main.slice(main.indexOf("require('./session-delete').registerSessionDelete(")), /^[^]{0,1000}sessionKeep\.sessionDeleted\(id\)/);
});

// --- The table ---

test('the database names the kept ones that are not pinned, with their last use', () => {
  const electron = require('electron');
  const script = `
    const db = new (require('better-sqlite3'))(':memory:');
    db.exec("CREATE TABLE session_meta (sessionId TEXT PRIMARY KEY, starred INTEGER DEFAULT 0); CREATE TABLE session_cache (sessionId TEXT PRIMARY KEY, folder TEXT, modified TEXT)");
    const table = require('./session-keep').createKeepTable(db, { ensureColumns: (name, columns) => columns.forEach((one) => db.exec('ALTER TABLE ' + name + ' ADD COLUMN ' + one)) });
    for (const id of ['a', 'pinned', 'gone', 'lost']) table.putKept({ sessionId: id, folder: 'f', row: '{}', stamp: '', bytes: 1, copiedAt: 1 });
    db.exec("INSERT INTO session_meta (sessionId, starred) VALUES ('a', NULL), ('pinned', 1), ('gone', 0); INSERT INTO session_cache VALUES ('a', 'g', 'm'), ('pinned', 'g', 'm'), ('lost', 'g', 'm')");
    console.log(JSON.stringify(table.unpinnedKept()));`;
  const out = execFileSync(electron, ['-e', script], { cwd: path.join(__dirname, '..'), env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(out), [{ sessionId: 'a', folder: 'g', modified: 'm' }]);
});

// --- The words ---

test('the line says how many and how much, and that the sessions are still there', () => {
  assert.equal(noteText({ count: 3, bytes: 1.24e9, stuck: false, limitGb: 2 }), 'Deleted 3 old copies of sessions (1.2 GB). The sessions stay. All copies may use 2 GB.');
  assert.equal(noteText({ count: 1, bytes: 4e6, stuck: false, limitGb: 0.5 }), 'Deleted 1 old copy of a session (4 MB). The session stays. All copies may use 500 MB.');
  assert.match(noteText({ count: 0, bytes: 0, stuck: true, limitGb: 2 }), /^No space left for copies of sessions\. All copies may use 2 GB, and none may be deleted\.$/);
  assert.match(noteText({ count: 1, bytes: 4e6, stuck: true, limitGb: 2 }), /^Deleted 1 old copy .* and no other one may be deleted\.$/);
  assert.equal(keepLines({ deletes: '', copiedAt: null, why: 'full' })[1][1], 'none: the space for copies is full');
});
