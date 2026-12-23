'use strict';
// "Delete for good…": what goes to the recycle bin, in which order, and when
// nothing may go. On real files, with a bin that is a list.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createSessionDelete } = require('../session-delete');
const { createLaunchGate } = require('../launch-gate');
const vm = require('vm');

const ID = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

function setUp(t, more = {}) {
  const claudeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-delete-'));
  t.after(() => fs.rmSync(claudeDir, { recursive: true, force: true }));
  const write = (...names) => {
    const file = path.join(claudeDir, ...names);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'x'.repeat(10));
  };
  for (const id of [ID, OTHER]) {
    write('projects', 'one', `${id}.jsonl`);
    write('projects', 'one', id, 'subagents', 'agent-1.jsonl');
    write('file-history', id, 'a@v1');
    write('tasks', id, '1.json');
    write('todos', `${id}-agent-${id}.json`);
    write('debug', `${id}.txt`);
  }
  const binned = [];
  const state = { archived: true, running: false, elsewhere: null, deleted: [], full: () => false };
  const run = createSessionDelete({
    claudeDir, projectsDir: path.join(claudeDir, 'projects'), log: { info() {}, warn() {} },
    trash: async (file) => {
      if (state.full(file)) throw new Error('no bin on this drive');
      binned.push(path.relative(claudeDir, file).split(path.sep).join('/'));
      fs.rmSync(file, { recursive: true });
      if (state.late?.(file)) throw new Error('it took too long');
    },
    isArchived: () => state.archived, runsHere: () => state.running, elsewhere: async () => state.elsewhere,
    oneAtATime: createLaunchGate(), deleted: (...args) => state.deleted.push(args), ...more,
  });
  return { ...run, state, binned, claudeDir, write };
}

test('all that belongs to the session goes to the bin, the transcript first, and nothing of another one', async (t) => {
  const s = setUp(t);
  const found = await s.look(ID);
  assert.equal(found.bytes, 60);
  assert.equal(found.usedMs, fs.statSync(path.join(s.claudeDir, 'projects', 'one', `${ID}.jsonl`)).mtimeMs);
  assert.deepEqual(s.binned, [], 'a look moves nothing');
  assert.deepEqual(await s.remove(ID, found.usedMs), { ok: true, left: [] });
  assert.deepEqual(s.binned, [`projects/one/${ID}.jsonl`, `projects/one/${ID}`, `file-history/${ID}`, `tasks/${ID}`, `debug/${ID}.txt`, `todos/${ID}-agent-${ID}.json`]);
  assert.deepEqual(s.state.deleted, [[ID, ['one']]]);
  assert.equal((await s.look(OTHER)).bytes, 60);
});

test('not one that is not archived, runs here, or is open in another program: also when that came with the question', async (t) => {
  for (const [change, words] of [[{ archived: false }, /Archive it first/], [{ running: true }, /running/], [{ elsewhere: { background: false } }, /another program/]]) {
    const s = setUp(t);
    const { usedMs } = await s.look(ID);
    Object.assign(s.state, change);
    assert.match((await s.look(ID)).error, words);
    assert.match((await s.remove(ID, usedMs)).error, words);
    assert.deepEqual([s.binned, s.state.deleted], [[], []]);
  }
});

test('one that was written on while the question was open stays', async (t) => {
  const s = setUp(t);
  const { usedMs } = await s.look(ID);
  fs.utimesSync(path.join(s.claudeDir, 'projects', 'one', `${ID}.jsonl`), new Date(), new Date(Date.now() + 5000));
  assert.match((await s.remove(ID, usedMs)).error, /used in the meantime/);
  assert.deepEqual(s.binned, []);
});

test('what the bin does not take is not deleted: without the transcript nothing goes, else it is named', async (t) => {
  let s = setUp(t);
  s.state.full = () => true;
  assert.match((await s.remove(ID, (await s.look(ID)).usedMs)).error, /nothing was deleted.*no bin on this drive/);
  assert.ok(fs.existsSync(path.join(s.claudeDir, 'projects', 'one', `${ID}.jsonl`)));
  assert.deepEqual(s.state.deleted, []);
  s = setUp(t);
  s.state.full = (file) => file.includes('file-history');
  assert.deepEqual(await s.remove(ID, (await s.look(ID)).usedMs), { ok: true, left: [path.join(s.claudeDir, 'file-history', ID)] });
  assert.ok(fs.existsSync(path.join(s.claudeDir, 'file-history', ID)));
});

test('a project folder reached under two names, a link and its target: nothing is said to be left', async (t) => {
  const s = setUp(t);
  fs.symlinkSync(path.join(s.claudeDir, 'projects', 'one'), path.join(s.claudeDir, 'projects', 'two'), 'junction');
  const { bytes, usedMs } = await s.look(ID);
  assert.equal(bytes, 60, 'each file counts once');
  assert.deepEqual(await s.remove(ID, usedMs), { ok: true, left: [] });
  assert.deepEqual(s.state.deleted, [[ID, ['one', 'two']]], 'both folders are looked at again');
  assert.ok(fs.existsSync(path.join(s.claudeDir, 'projects', 'one', `${OTHER}.jsonl`)));
});

test('a second transcript that the bin does not take keeps what belongs to it', async (t) => {
  const s = setUp(t);
  s.write('projects', 'two', `${ID}.jsonl`);
  s.state.full = (file) => file.includes(`${path.sep}two${path.sep}`);
  const { left } = await s.remove(ID, (await s.look(ID)).usedMs);
  assert.deepEqual(s.binned, [`projects/one/${ID}.jsonl`]);
  assert.equal(left[0], path.join(s.claudeDir, 'projects', 'two', `${ID}.jsonl`));
  assert.ok(left.every((file) => fs.existsSync(file)) && left.length === 6);
});

test('it is in the bin, and the lists cannot be brought up to date: that is no "not deleted"', async (t) => {
  const s = setUp(t, { deleted: () => { throw new Error('database is locked'); }, log: { info() {}, warn() {}, error() {} } });
  assert.deepEqual(await s.remove(ID, (await s.look(ID)).usedMs), { ok: true, left: [] });
  assert.equal(s.binned.length, 6);
});

test('what went although the bin said no is not said to be still there', async (t) => {
  const s = setUp(t);
  s.state.late = (file) => file.includes(`${path.sep}${ID}`) && !file.endsWith('.jsonl');
  assert.deepEqual(await s.remove(ID, (await s.look(ID)).usedMs), { ok: true, left: [] });
});

test('an id that is none reaches no file', async (t) => {
  const s = setUp(t);
  for (const id of ['', '..', '../projects', `${ID}/..`, null, { toString: () => ID }]) {
    assert.match((await s.look(id)).error, /cannot be deleted/);
    assert.match((await s.remove(id, 0)).error, /cannot be deleted/);
  }
  assert.deepEqual(s.binned, []);
});

test('main has no other way to delete a session than the bin', () => {
  const root = path.join(__dirname, '..');
  assert.match(fs.readFileSync(path.join(root, 'main.js'), 'utf8'), /trash: \(file\) => shell\.trashItem\(file\)/);
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'session-delete.js'), 'utf8'), /unlink|rmSync|\.rm\(|rmdir/);
});

test('the page: the question names title, size and last use; No and a refusal delete nothing', async () => {
  const usedMs = Date.parse('2026-03-04T05:06:00Z');
  const session = { sessionId: ID, name: 'Paint <b>', archived: 1 };
  const run = async ({ answer = true, found = { bytes: 2048, usedMs }, result = { ok: true, left: [] } } = {}) => {
    const seen = { asked: [], told: [], notes: [], deleted: [], dropped: [] };
    const page = vm.createContext({
      window: { api: { platform: 'win32', lookAtSessionToDelete: async () => found, deleteSession: async (...args) => { seen.deleted.push(args); return result; } } },
      confirmDialog: async (...args) => { seen.asked.push(args); return answer; },
      alertDialog: async (...args) => { seen.told.push(args); }, archivedName: (s) => s.name,
      FileBrowser: { formatBytes: (n) => `${n / 1024} KB` }, showStatusNote: (note) => seen.notes.push(note.text),
      openSessions: new Map([[ID, {}]]), dropUnopened: (id) => seen.dropped.push(id), loadProjects() {},
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'session-delete.js'), 'utf8'), page);
    await page.deleteSessionForGood(session);
    return seen;
  };
  const yes = await run();
  assert.match(yes.asked[0][0], /^2 KB, last used .*2026.* It goes to the Recycle Bin\.$/);
  assert.equal(yes.asked[0][1].title, 'Delete “Paint <b>”?');
  assert.equal(yes.asked[0][1].danger, true);
  assert.deepEqual(yes.deleted, [[ID, usedMs]]);
  assert.deepEqual(yes.notes, ['Deleted “Paint <b>”. It is in the Recycle Bin.']);
  assert.deepEqual(yes.dropped, [ID]);
  assert.deepEqual((await run({ answer: false })).deleted, []);
  const refused = await run({ found: { error: 'It is running.' } });
  assert.deepEqual([refused.asked, refused.deleted, refused.told[0][0]], [[], [], 'It is running.']);
  assert.match((await run({ result: { ok: true, left: ['/x/y'] } })).told[0][0], /still there:\n\n\/x\/y/);
});
