const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readSessionFile } = require('../harnesses/claude');
const { createScriptedRuns } = require('../public/scripted-runs');

// Runs of "claude -p" and of the Agent SDK: how a transcript says so, and what
// the lists are without them.

const line = (entrypoint, type = 'user') => JSON.stringify({ type, cwd: '/work/app', ...(entrypoint ? { entrypoint } : {}), message: { role: type, content: 'hello' } }) + '\n';

function reader(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-scripted-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 's1.jsonl');
  return (text, prev = null) => { fs.appendFileSync(file, text); return readSessionFile(file, '-work-app', '/work/app', prev); };
}

test('a transcript says how Claude Code was started', (t) => {
  for (const [entrypoint, scripted] of [['sdk-cli', 1], ['sdk-ts', 1], ['sdk-py', 1], ['cli', 0], ['claude-vscode', 0], ['remote_trigger', 0], [null, null]]) {
    assert.equal(reader(t)(line(entrypoint)).scripted, scripted, String(entrypoint));
  }
  assert.equal(reader(t)(line(null) + line('sdk-cli', 'assistant')).scripted, 1, 'the first record need not say it');
});

test('a scripted run that somebody goes on with is a session like others, and stays one', (t) => {
  const read = reader(t);
  let row = read(line('sdk-cli').repeat(3));
  assert.equal(row.scripted, 1);
  row = read(line('sdk-cli', 'assistant'), row);
  assert.equal(row.scripted, 1);
  assert.ok(row.indexedBytes > 0);
  row = read(line('cli'), row);
  assert.equal(row.scripted, 0, 'also when only the new lines are read');
  assert.equal(read(line('sdk-cli'), row).scripted, 0);
});

function setup(open = []) {
  const calls = [];
  const runs = createScriptedRuns({ isOpen: (id) => open.includes(id), reload: () => { calls.push('reload'); }, onChange: () => { calls.push('change'); } });
  return { runs, calls };
}

const S = (sessionId, more) => ({ sessionId, scripted: false, ...more });
const lists = () => {
  const [own, run, pinned, only] = [S('own'), S('run', { scripted: true }), S('pinned', { scripted: true, starred: 1 }), S('only', { scripted: true })];
  return [
    [{ projectPath: '/a', sessions: [own, run, pinned] }, { projectPath: '/scripts', sessions: [only] }, { projectPath: '/new', sessions: [] }],
    { projects: [{ sessions: [own, run], tracks: [{ sessions: [only] }], sessionCount: 3 }] },
  ];
};
const seen = (folders) => folders.map((f) => [f.projectPath, f.sessions.map((s) => s.sessionId).join()]);

test('they are not listed; a folder with nothing else goes, a folder without a session stays, a pinned one too', () => {
  const { calls, runs } = setup();
  assert.equal(runs.count, 0);
  const [folders, tree] = lists();
  runs.leaveOut([folders], [tree, undefined]);
  assert.deepEqual(seen(folders), [['/a', 'own,pinned'], ['/new', '']]);
  assert.deepEqual(tree.projects[0].sessions.map((s) => s.sessionId), ['own']);
  assert.deepEqual(tree.projects[0].tracks[0].sessions, []);
  assert.equal(tree.projects[0].sessionCount, 1);
  assert.deepEqual(runs.leftOut.map((s) => s.sessionId), ['run', 'only'], 'known by their id all the same');
  assert.equal(runs.count, 3, 'also the pinned one, and each once');
  assert.deepEqual(calls, ['change']);
});

test('one that was named or put into a project stays: an older version listed it, and there somebody chose it', () => {
  const { runs } = setup();
  const [plain, named, filed] = [S('plain', { scripted: true }), S('named', { scripted: true, name: 'Nightly count' }), S('filed', { scripted: true, projectId: 'p1' })];
  const list = [{ projectPath: '/a', sessions: [plain, named, filed] }];
  const tree = { projects: [{ sessions: [filed], tracks: [] }] };
  runs.leaveOut([list], [tree]);
  assert.deepEqual(list[0].sessions, [named, filed]);
  assert.deepEqual([tree.projects[0].sessions, tree.projects[0].sessionCount], [[filed], 1]);
  assert.deepEqual([runs.count, runs.leftOut], [3, [plain]]);
});

test('the View menu shows them, and takes them away again', () => {
  const { runs, calls } = setup();
  runs.toggle();
  assert.deepEqual(calls, ['change', 'reload']);
  assert.equal(runs.isShown(), true);
  const [folders, tree] = lists();
  runs.leaveOut([folders], [tree]);
  assert.deepEqual(seen(folders), [['/a', 'own,run,pinned'], ['/scripts', 'only'], ['/new', '']]);
  assert.deepEqual(runs.leftOut, []);
  runs.toggle();
  const [again] = lists();
  runs.leaveOut([again], []);
  assert.deepEqual(seen(again), [['/a', 'own,pinned'], ['/new', '']]);
});

test('one that is open in this window stays', () => {
  const [folders] = lists();
  setup(['run']).runs.leaveOut([folders], []);
  assert.deepEqual(seen(folders)[0], ['/a', 'own,run,pinned']);
});
